// Baut aus den rohen Erkennungsergebnissen eine „Szene“ für die Bewertung:
// Hauptmotiv wählen, Blickrichtung schätzen, Ankerpunkt bestimmen.

import { area, iou, type Rect } from '../core/geometry';
import type { Analysis, Landmark, Subject } from '../core/types';
import { salientBox } from '../vision/saliency';
import { anchorFor, headTop, type Scene } from './scoring';

/** Umschließendes Rechteck der sichtbaren Körperpunkte (+ Kopf). */
export function poseBox(pose: Landmark[]): Rect | null {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0, n = 0;
  for (const p of pose) {
    if (p.v < 0.5) continue;
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); n++;
  }
  if (n < 5) return null;
  const top = headTop(pose);
  if (top) y0 = Math.min(y0, top.y);
  const padX = (x1 - x0) * 0.08;
  x0 -= padX; x1 += padX;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Blickrichtung aus der Pose: Nase gegenüber der Mitte zwischen den Ohren. */
export function facingFromPose(pose: Landmark[]): number {
  const nose = pose[0], le = pose[7], re = pose[8], ls = pose[11], rs = pose[12];
  if (!nose || nose.v < 0.5) return 0;
  const sw = ls && rs ? Math.abs(ls.x - rs.x) : 0.1;
  let mid: number | null = null;
  if (le && re && le.v > 0.3 && re.v > 0.3) mid = (le.x + re.x) / 2;
  else if (ls && rs) mid = (ls.x + rs.x) / 2;
  if (mid === null) return 0;
  return Math.max(-1, Math.min(1, ((nose.x - mid) / Math.max(0.03, sw)) * 2.5));
}

export interface SceneOptions {
  imgAspect: number;
  tilt: number | null;
  /** vom Nutzer angetipptes bzw. verfolgtes Motiv */
  focus?: Rect | null;
}

export function buildScene(a: Analysis, opts: SceneOptions): Scene {
  const subjects: Subject[] = [...a.subjects];
  // Personen aus Posen ergänzen (genauer als der Objektdetektor)
  const poseSubjects: { s: Subject; pose: Landmark[] }[] = [];
  for (const pose of a.poses) {
    const box = poseBox(pose);
    if (!box) continue;
    const s: Subject = { box, kind: 'person', label: 'Person', score: 0.9, facing: facingFromPose(pose) };
    poseSubjects.push({ s, pose });
  }
  // Doppelte Personen-Boxen (Detektor + Pose) zusammenführen
  const merged: Subject[] = subjects.filter(
    (s) => !(s.kind === 'person' && poseSubjects.some((p) => iou(p.s.box, s.box) > 0.3)),
  );
  for (const p of poseSubjects) merged.push(p.s);

  let primary: Subject | null = null;
  let pose: Landmark[] | null = null;

  const pickBy = (pred: (s: Subject) => boolean) =>
    merged.filter(pred).sort((x, y) => area(y.box) * y.score - area(x.box) * x.score)[0] ?? null;

  if (opts.focus) {
    primary = merged.slice().sort((x, y) => iou(y.box, opts.focus!) - iou(x.box, opts.focus!))[0] ?? null;
    if (primary && iou(primary.box, opts.focus) < 0.2) {
      primary = { box: opts.focus, kind: 'object', label: 'Motiv', score: 1 };
    }
  }
  if (!primary) primary = pickBy((s) => s.kind === 'person');
  if (!primary) primary = pickBy((s) => s.kind === 'face');
  if (!primary) primary = pickBy((s) => s.kind === 'object' && area(s.box) > 0.004);
  if (!primary && a.saliency) {
    const sb = salientBox(a.saliency);
    if (sb && area(sb.box) < 0.6) primary = { box: sb.box, kind: 'saliency', label: 'Motiv', score: sb.strength };
  }
  if (primary && primary.kind === 'person') {
    pose = poseSubjects.find((p) => p.s === primary)?.pose ?? null;
  }
  // Blickrichtung für Gesichter, wenn eine Pose fehlt
  if (primary && primary.kind === 'face' && primary.facing === undefined) primary.facing = 0;

  const others = merged.filter((s) => s !== primary);
  return {
    imgAspect: opts.imgAspect,
    primary,
    others,
    anchor: primary ? anchorFor(primary, pose) : null,
    pose,
    horizon: a.horizon,
    saliency: a.saliency,
    tilt: opts.tilt,
  };
}
