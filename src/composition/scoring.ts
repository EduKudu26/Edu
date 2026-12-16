// ─────────────────────────────────────────────────────────────────────────────
// Bewertung von Bildausschnitten nach klassischen Fotoregeln.
//
// Jede Regel liefert einen Teilwert zwischen 0 (schlecht) und 1 (gut) – oder
// `null`, wenn sie für die Szene keine Rolle spielt (z. B. Blickraum ohne
// erkennbare Blickrichtung). Der Gesamtwert ist der gewichtete Mittelwert der
// zutreffenden Regeln, multipliziert mit zwei „harten“ Faktoren:
//   • Abdeckung: Das Hauptmotiv muss zum Großteil im Ausschnitt liegen.
//   • Neigung:   Eine schiefe Kamera kostet Punkte (betrifft alle Ausschnitte).
//
// Alle Koordinaten sind normalisiert (0..1) bezogen auf das ganze Kamerabild.
// ─────────────────────────────────────────────────────────────────────────────

import { area, clamp, coverage, maxCrop, toCrop, type Point, type Rect } from '../core/geometry';
import type { Horizon, Landmark, SaliencyMap, Subject } from '../core/types';
import { sumRect } from '../vision/saliency';

/** Gewichte der einzelnen Regeln – in den Einstellungen änderbar. */
export interface Weights {
  /** Motiv auf Drittellinien bzw. Goldenem Schnitt */
  placement: number;
  /** Platz in Blickrichtung */
  leadRoom: number;
  /** Horizont nicht in der Bildmitte */
  horizon: number;
  /** Keine Gelenke/Köpfe am Bildrand abschneiden */
  limbs: number;
  /** Abstand des Motivs zum Rand */
  margin: number;
  /** Ausgewogene Bildhälften */
  balance: number;
  /** Motivgröße im Bild */
  size: number;
  /** Wenig Ablenkendes am Rand */
  clutter: number;
}

export const DEFAULT_WEIGHTS: Weights = {
  placement: 1.0,
  leadRoom: 0.7,
  horizon: 0.6,
  limbs: 1.0,
  margin: 0.6,
  balance: 0.3,
  size: 0.7,
  clutter: 0.35,
};

export type GuideMode = 'thirds' | 'golden';

/** Alles, was die Bewertung über die Szene wissen muss. */
export interface Scene {
  /** Breite/Höhe des Kamerabildes in Pixeln */
  imgAspect: number;
  /** Hauptmotiv (oder null bei reiner Landschaft) */
  primary: Subject | null;
  /** Weitere erkannte Motive */
  others: Subject[];
  /** Ankerpunkt des Hauptmotivs (z. B. Augen bei Personen) */
  anchor: Point | null;
  /** Körperpunkte des Hauptmotivs (MediaPipe, 33 Punkte) */
  pose: Landmark[] | null;
  horizon: Horizon | null;
  saliency: SaliencyMap | null;
  /** Kameraneigung in Grad (Sensor oder Horizont), null = unbekannt */
  tilt: number | null;
}

export interface ScoreResult {
  score: number; // 0..100
  parts: Partial<Record<keyof Weights, number>>;
  coverage: number;
}

const gauss = (d: number, sigma: number) => Math.exp(-(d * d) / (2 * sigma * sigma));

function lines(mode: GuideMode): number[] {
  return mode === 'golden' ? [0.382, 0.618] : [1 / 3, 2 / 3];
}

// MediaPipe-Pose-Indizes
const P = {
  nose: 0, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28, lFoot: 31, rFoot: 32,
};

/** Geschätzter Scheitelpunkt des Kopfes aus Nase und Schultern. */
export function headTop(pose: Landmark[]): Point | null {
  const n = pose[P.nose], ls = pose[P.lShoulder], rs = pose[P.rShoulder];
  if (!n || n.v < 0.4) return null;
  if (ls && rs && ls.v > 0.4 && rs.v > 0.4) {
    const sy = (ls.y + rs.y) / 2;
    const d = Math.max(0.01, sy - n.y);
    return { x: n.x, y: n.y - d * 0.95 };
  }
  return { x: n.x, y: n.y - 0.05 };
}

/** Ankerpunkt eines Motivs: Augen-/Kopfhöhe bei Personen, sonst Mitte. */
export function anchorFor(s: Subject, pose: Landmark[] | null): Point {
  if (s.kind === 'face') return { x: s.box.x + s.box.w / 2, y: s.box.y + s.box.h * 0.42 };
  if (s.kind === 'person') {
    if (pose && pose[P.nose] && pose[P.nose].v > 0.4) {
      // Augenhöhe ≈ knapp über der Nase
      return { x: pose[P.nose].x, y: pose[P.nose].y - 0.01 };
    }
    return { x: s.box.x + s.box.w / 2, y: s.box.y + s.box.h * 0.12 };
  }
  return { x: s.box.x + s.box.w / 2, y: s.box.y + s.box.h / 2 };
}

/** Platzierung des Ankerpunkts auf Drittellinien/Goldenem Schnitt. */
function placementScore(crop: Rect, scene: Scene, mode: GuideMode): number | null {
  if (!scene.anchor) return null;
  const a = toCrop(scene.anchor, crop);
  if (a.x < 0 || a.x > 1 || a.y < 0 || a.y > 1) return 0;
  const L = lines(mode);
  let dx = Math.min(Math.abs(a.x - L[0]), Math.abs(a.x - L[1]));
  const big = scene.primary ? scene.primary.box.w / crop.w : 0;
  // Große Motive oder frontale Personen dürfen auch mittig stehen
  const frontal = scene.primary && Math.abs(scene.primary.facing ?? 0) < 0.25;
  if (big > 0.45 || frontal) dx = Math.min(dx, Math.abs(a.x - 0.5) * (big > 0.45 ? 0.6 : 0.9));
  // Personen: Augen auf der oberen Linie; sonst irgendeine Linie
  let dy: number;
  if (scene.primary && (scene.primary.kind === 'person' || scene.primary.kind === 'face')) {
    dy = Math.abs(a.y - L[0]);
    if (a.y < L[0]) dy *= 1.4; // zu weit oben ist schlimmer (kein Kopfraum)
  } else {
    dy = Math.min(Math.abs(a.y - L[0]), Math.abs(a.y - L[1]), Math.abs(a.y - 0.5) * 1.3);
  }
  return gauss(Math.hypot(dx, dy), 0.085);
}

/** Blickraum: Schaut das Motiv nach rechts, soll rechts mehr Platz sein. */
function leadRoomScore(crop: Rect, scene: Scene): number | null {
  const f = scene.primary?.facing ?? 0;
  if (!scene.anchor || Math.abs(f) < 0.25) return null;
  const a = toCrop(scene.anchor, crop);
  const desired = 0.5 - 0.17 * Math.sign(f);
  // Asymmetrisch: auf der „richtigen“ Seite darf es etwas mehr sein
  const d = a.x - desired;
  const wrongSide = Math.sign(d) === Math.sign(f);
  return gauss(d, wrongSide ? 0.09 : 0.16);
}

/** Horizont nicht genau in der Mitte, sondern auf einer Drittellinie. */
function horizonScore(crop: Rect, scene: Scene, mode: GuideMode): number | null {
  const hz = scene.horizon;
  if (!hz || hz.confidence < 0.25) return null;
  const v = (hz.y - crop.y) / crop.h;
  if (v < 0.04 || v > 0.96) return 0.75; // Horizont nicht (sichtbar) im Bild: neutral
  const L = lines(mode);
  const d = Math.min(Math.abs(v - L[0]), Math.abs(v - L[1]));
  const middlePenalty = gauss(v - 0.5, 0.05) * 0.5;
  return clamp(gauss(d, 0.07) - middlePenalty, 0, 1);
}

/**
 * Abgeschnittene Gliedmaßen: Ein Bildrand, der genau durch ein Gelenk
 * (Handgelenk, Knie, Knöchel …) oder durch den Kopf läuft, wirkt unschön.
 * Ein Schnitt mitten durch Oberschenkel oder Unterarm ist dagegen in Ordnung.
 */
function limbsScore(crop: Rect, scene: Scene): number | null {
  const pose = scene.pose;
  if (!pose || pose.length < 33) return null;
  let s = 1;
  const tolX = 0.06 * crop.w, tolY = 0.05 * crop.h;
  const joints = [P.lElbow, P.rElbow, P.lWrist, P.rWrist, P.lKnee, P.rKnee, P.lAnkle, P.rAnkle, P.lFoot, P.rFoot];
  const near = (p: Point) => {
    // Abstand zum nächstgelegenen Rand (positiv innen, negativ außen)
    const dl = p.x - crop.x, dr = crop.x + crop.w - p.x;
    const dt = p.y - crop.y, db = crop.y + crop.h - p.y;
    const pen = (d: number, tol: number) => (Math.abs(d) < tol ? 1 - Math.abs(d) / tol : 0);
    // Nur Ränder zählen, an denen der Punkt „vorbeischrammt“
    const inY = p.y > crop.y - tolY && p.y < crop.y + crop.h + tolY;
    const inX = p.x > crop.x - tolX && p.x < crop.x + crop.w + tolX;
    return Math.max(inY ? pen(dl, tolX) : 0, inY ? pen(dr, tolX) : 0, inX ? pen(dt, tolY) : 0, inX ? pen(db, tolY) : 0);
  };
  for (const j of joints) {
    const p = pose[j];
    if (!p || p.v < 0.5 || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) continue;
    s *= 1 - 0.35 * near(p);
  }
  const top = headTop(pose);
  const nose = pose[P.nose];
  if (top && nose && nose.v > 0.5) {
    const n = toCrop(nose, crop);
    if (n.x < 0 || n.x > 1 || n.y < 0 || n.y > 1) s *= 0.05; // Gesicht abgeschnitten
    else if (top.y < crop.y) {
      // Kopf oben angeschnitten – bei engen Porträts teils gewollt, sonst schlecht
      const cut = (crop.y - top.y) / Math.max(0.01, nose.y - top.y);
      s *= cut > 0.5 ? 0.25 : 0.55;
    }
  }
  return s;
}

/** Hauptmotiv soll vollständig und mit etwas Luft im Bild sein. */
function marginScore(crop: Rect, scene: Scene): number | null {
  const p = scene.primary;
  if (!p) return null;
  const b = p.box;
  const m = 0.03;
  let s = 1;
  const gaps = [
    (b.x - crop.x) / crop.w,
    (crop.x + crop.w - (b.x + b.w)) / crop.w,
    (b.y - crop.y) / crop.h,
    (crop.y + crop.h - (b.y + b.h)) / crop.h,
  ];
  for (const g of gaps) {
    if (g < 0) s *= 0.75; // Motiv ragt über den Rand
    else if (g < m) s *= 0.85 + 0.15 * (g / m);
  }
  // Nebenmotive, die am Rand angeschnitten werden, stören leicht
  for (const o of scene.others) {
    const c = coverage(o.box, crop);
    if (c > 0.15 && c < 0.8 && area(o.box) > 0.01) s *= 0.9;
  }
  return s;
}

/** Ausgewogenheit: Auffälligkeit links/rechts nicht extrem einseitig. */
function balanceScore(crop: Rect, scene: Scene): number | null {
  const map = scene.saliency;
  if (!map) return null;
  const left = sumRect(map, { x: crop.x, y: crop.y, w: crop.w / 2, h: crop.h });
  const right = sumRect(map, { x: crop.x + crop.w / 2, y: crop.y, w: crop.w / 2, h: crop.h });
  const tot = left + right;
  if (tot <= 1e-6) return null;
  return 1 - 0.6 * Math.abs(left - right) / tot;
}

/** Unruhe am Rand: viel Auffälliges in einem schmalen Randstreifen. */
function clutterScore(crop: Rect, scene: Scene): number | null {
  const map = scene.saliency;
  if (!map) return null;
  const tot = sumRect(map, crop);
  if (tot <= 1e-6) return null;
  const bx = crop.w * 0.07, by = crop.h * 0.07;
  const inner = sumRect(map, { x: crop.x + bx, y: crop.y + by, w: crop.w - 2 * bx, h: crop.h - 2 * by });
  const edgeFrac = (tot - inner) / tot; // Fläche des Streifens ≈ 26 %
  return clamp(1 - Math.max(0, edgeFrac - 0.2) * 2.2, 0, 1);
}

/** Motivgröße: weder winzig noch formatfüllend gequetscht. */
function sizeScore(crop: Rect, scene: Scene): number | null {
  const p = scene.primary;
  if (!p) return null;
  if (p.kind === 'person') {
    const hf = p.box.h / crop.h;
    if (hf < 0.4) return gauss(0.4 - hf, 0.14);
    if (hf > 1.15) return gauss(hf - 1.15, 0.25);
    return 1;
  }
  if (p.kind === 'face') {
    const hf = p.box.h / crop.h;
    if (hf < 0.18) return gauss(0.18 - hf, 0.08);
    if (hf > 0.6) return gauss(hf - 0.6, 0.15);
    return 1;
  }
  const af = area(p.box) / area(crop);
  if (af < 0.06) return gauss(0.06 - af, 0.05);
  if (af > 0.55) return gauss(af - 0.55, 0.2);
  return 1;
}

export function scoreCrop(crop: Rect, scene: Scene, weights: Weights = DEFAULT_WEIGHTS, mode: GuideMode = 'thirds'): ScoreResult {
  const parts: Partial<Record<keyof Weights, number>> = {};
  const add = (k: keyof Weights, v: number | null) => { if (v !== null && Number.isFinite(v)) parts[k] = v; };
  add('placement', placementScore(crop, scene, mode));
  add('leadRoom', leadRoomScore(crop, scene));
  add('horizon', horizonScore(crop, scene, mode));
  add('limbs', limbsScore(crop, scene));
  add('margin', marginScore(crop, scene));
  add('balance', balanceScore(crop, scene));
  add('clutter', clutterScore(crop, scene));
  add('size', sizeScore(crop, scene));

  let sum = 0, wsum = 0;
  for (const k of Object.keys(parts) as (keyof Weights)[]) {
    const w = weights[k];
    if (w <= 0) continue;
    sum += w * parts[k]!;
    wsum += w;
  }
  let total = wsum > 0 ? sum / wsum : 0.5;

  // Harte Faktoren
  const cov = scene.primary ? coverage(scene.primary.box, crop) : 1;
  if (scene.primary) total *= clamp((cov - 0.35) / 0.5, 0.05, 1);
  if (scene.tilt !== null) total *= 0.75 + 0.25 * gauss(scene.tilt, 2);

  return { score: Math.round(clamp(total, 0, 1) * 100), parts, coverage: cov };
}

export interface SearchOptions {
  /** gewünschtes Seitenverhältnis (Breite/Höhe) */
  aspect: number;
  /** aktueller Sucher-Ausschnitt – Vorschläge nahe daran werden leicht bevorzugt */
  current?: Rect;
  /** kleinster erlaubter Ausschnitt relativ zum größtmöglichen (entspricht max. Zoom) */
  minScale?: number;
  weights?: Weights;
  mode?: GuideMode;
  /** Rasterschritt der Suche */
  step?: number;
}

export interface CropSuggestion { crop: Rect; score: number; result: ScoreResult }

/**
 * Durchsucht viele mögliche Ausschnitte (verschiedene Größen und Positionen)
 * und liefert den besten. Ca. 5.000 Bewertungen – wenige Millisekunden.
 */
export function findBestCrop(scene: Scene, opts: SearchOptions): CropSuggestion {
  const weights = opts.weights ?? DEFAULT_WEIGHTS;
  const mode = opts.mode ?? 'thirds';
  const m = maxCrop(opts.aspect, scene.imgAspect);
  const minScale = opts.minScale ?? 0.4;
  const step = opts.step ?? 0.025;
  let best: CropSuggestion | null = null;
  const cur = opts.current;
  const evaluate = (crop: Rect) => {
    const r = scoreCrop(crop, scene, weights, mode);
    let s = r.score;
    if (cur) {
      // Nähe zum aktuellen Bild: kleine Vorliebe, damit der Vorschlag nicht springt
      const d = Math.hypot(crop.x + crop.w / 2 - (cur.x + cur.w / 2), crop.y + crop.h / 2 - (cur.y + cur.h / 2));
      const ds = Math.abs(Math.log(crop.w / cur.w));
      s *= 0.92 + 0.08 * gauss(d, 0.3) * gauss(ds, 0.5);
    }
    if (!best || s > best.score) best = { crop, score: s, result: r };
  };
  for (let scale = 1; scale >= minScale - 1e-9; scale -= 0.05) {
    const w = m.w * scale, h = m.h * scale;
    const nx = Math.max(1, Math.round((1 - w) / step));
    const ny = Math.max(1, Math.round((1 - h) / step));
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        evaluate({ x: (1 - w) * (nx ? ix / nx : 0.5), y: (1 - h) * (ny ? iy / ny : 0.5), w, h });
      }
    }
  }
  // Feinsuche um den besten Kandidaten
  const b0 = best!.crop;
  for (let ds = -0.03; ds <= 0.031; ds += 0.015) {
    const w = clamp(b0.w * (1 + ds), m.w * minScale, m.w), h = w * (m.h / m.w);
    for (let dx = -step; dx <= step + 1e-9; dx += step / 3) {
      for (let dy = -step; dy <= step + 1e-9; dy += step / 3) {
        evaluate({ x: clamp(b0.x + dx, 0, 1 - w), y: clamp(b0.y + dy, 0, 1 - h), w, h });
      }
    }
  }
  const out = best as unknown as CropSuggestion;
  return { crop: out.crop, score: out.result.score, result: out.result };
}
