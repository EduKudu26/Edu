// Posen-Bibliothek, Abgleich mit der erkannten Körperhaltung und Zeichnen.
//
// Eine Pose besteht aus einer oder mehreren Figuren. Jede Figur wird über die
// Winkel ihrer „Knochen“ beschrieben (0° = nach unten, 90° = nach rechts,
// 180° = nach oben, -90° = nach links – jeweils im Bild). Links/rechts meint
// immer die Bildseite, nicht die Körperseite der Person.

import type { Landmark } from '../core/types';

export type PoseCategory = 'Einzelperson' | 'Stehen' | 'Sitzen' | 'Paar' | 'Gruppe' | 'Urlaub' | 'Eigene';

export interface Bones {
  torso: number; head: number;
  uArmL: number; fArmL: number; uArmR: number; fArmR: number;
  thighL: number; shinL: number; thighR: number; shinR: number;
}

export interface Figure {
  /** Hüftmitte (normalisiert im Bild) */
  x: number; y: number;
  /** Körpergröße stehend, relativ zur Bildhöhe */
  h: number;
  bones: Bones;
}

export interface PoseTemplate {
  id: string;
  name: string;
  category: PoseCategory;
  figures: Figure[];
  custom?: boolean;
  created?: number;
}

const STAND: Bones = {
  torso: 180, head: 180,
  uArmL: -8, fArmL: -5, uArmR: 8, fArmR: 5,
  thighL: -4, shinL: -2, thighR: 4, shinR: 2,
};

const LEN = { torso: 0.3, head: 0.12, shoulder: 0.11, hip: 0.07, uArm: 0.17, fArm: 0.15, thigh: 0.245, shin: 0.245 };

const f = (x: number, y: number, h: number, b: Partial<Bones> = {}): Figure => ({ x, y, h, bones: { ...STAND, ...b } });
const HANDS_HIPS: Partial<Bones> = { uArmL: -45, fArmL: 55, uArmR: 45, fArmR: -55 };
const ARMS_UP: Partial<Bones> = { uArmL: -150, fArmL: -170, uArmR: 150, fArmR: 170 };
const CROSSED: Partial<Bones> = { uArmL: -6, fArmL: 88, uArmR: 6, fArmR: -88 };
const SIT_SIDE: Partial<Bones> = { thighL: 80, shinL: 2, thighR: 86, shinR: 6, uArmL: 18, fArmL: 75, uArmR: 24, fArmR: 82 };

export const POSES: PoseTemplate[] = [
  // Stehen / Einzelperson
  { id: 'locker', name: 'Locker stehen', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { thighR: 9, shinR: -8 })] },
  { id: 'huefte', name: 'Hand in die Hüfte', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { uArmL: -45, fArmL: 55, thighR: 8, shinR: -6 })] },
  { id: 'huefte2', name: 'Beide Hände in die Hüften', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { ...HANDS_HIPS, thighL: -12, thighR: 12, shinL: -8, shinR: 8 })] },
  { id: 'verschraenkt', name: 'Arme verschränkt', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, CROSSED)] },
  { id: 'denker', name: 'Hand am Kinn', category: 'Einzelperson', figures: [f(0.5, 0.58, 0.72, { uArmL: -5, fArmL: 85, uArmR: 12, fArmR: -165 })] },
  { id: 'winken', name: 'Winken', category: 'Einzelperson', figures: [f(0.5, 0.6, 0.7, { uArmR: 118, fArmR: 172 })] },
  { id: 'jubel', name: 'Arme hoch', category: 'Einzelperson', figures: [f(0.5, 0.64, 0.62, ARMS_UP)] },
  { id: 'schritt', name: 'Im Gehen', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { thighL: -16, shinL: -30, thighR: 20, shinR: 4, uArmL: 18, fArmL: 30, uArmR: -18, fArmR: -8 })] },
  { id: 'kopfneigen', name: 'Kopf leicht geneigt', category: 'Einzelperson', figures: [f(0.5, 0.58, 0.72, { head: 165, uArmL: -10, fArmL: 30 })] },
  { id: 'anlehnen', name: 'An der Wand lehnen', category: 'Stehen', figures: [f(0.48, 0.58, 0.72, { torso: 172, thighL: 6, shinL: 18, thighR: -3, shinR: -2, ...CROSSED })] },
  { id: 'taschen', name: 'Hände in den Taschen', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { uArmL: -16, fArmL: 18, uArmR: 16, fArmR: -18, thighR: 7, shinR: -5 })] },
  { id: 'stern', name: 'Hampelmann-Sprung', category: 'Einzelperson', figures: [f(0.5, 0.56, 0.62, { uArmL: -135, fArmL: -140, uArmR: 135, fArmR: 140, thighL: -24, shinL: -26, thighR: 24, shinR: 26 })] },
  { id: 'haare', name: 'Hände am Hinterkopf', category: 'Einzelperson', figures: [f(0.5, 0.6, 0.7, { uArmL: -150, fArmL: 110, uArmR: 150, fArmR: -110 })] },
  { id: 'power', name: 'Breitbeinig & selbstbewusst', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { ...HANDS_HIPS, thighL: -16, shinL: -12, thighR: 16, shinR: 12 })] },
  { id: 'kreuzbein', name: 'Beine überkreuzt', category: 'Stehen', figures: [f(0.5, 0.58, 0.72, { thighL: 7, shinL: 14, thighR: -2, shinR: -1, uArmR: 14, fArmR: -16 })] },
  // Sitzen
  { id: 'stufe', name: 'Auf einer Stufe', category: 'Sitzen', figures: [f(0.45, 0.6, 0.8, SIT_SIDE)] },
  { id: 'schneider', name: 'Schneidersitz', category: 'Sitzen', figures: [f(0.5, 0.72, 0.85, { thighL: -72, shinL: 78, thighR: 72, shinR: -78, uArmL: -15, fArmL: -42, uArmR: 15, fArmR: 42 })] },
  { id: 'knie', name: 'Knie angezogen', category: 'Sitzen', figures: [f(0.42, 0.72, 0.85, { thighL: 132, shinL: 8, thighR: 138, shinR: 12, uArmL: 55, fArmL: 105, uArmR: 62, fArmR: 112 })] },
  { id: 'stuhl', name: 'Beine übereinander', category: 'Sitzen', figures: [f(0.45, 0.6, 0.8, { torso: 176, thighL: 82, shinL: 4, thighR: 72, shinR: 24, uArmL: 15, fArmL: 70, uArmR: 20, fArmR: 76 })] },
  { id: 'zurueck', name: 'Am Boden zurückgelehnt', category: 'Sitzen', figures: [f(0.4, 0.74, 0.85, { torso: -158, head: -165, uArmL: -25, fArmL: -20, uArmR: -18, fArmR: -12, thighL: 76, shinL: 84, thighR: 72, shinR: 98 })] },
  // Paar
  { id: 'arm-schulter', name: 'Arm um die Schulter', category: 'Paar', figures: [f(0.37, 0.6, 0.68, { uArmR: 115, fArmR: 92 }), f(0.63, 0.6, 0.66, { uArmL: -12, fArmL: 20 })] },
  { id: 'ruecken', name: 'Rücken an Rücken', category: 'Paar', figures: [f(0.4, 0.6, 0.68, CROSSED), f(0.6, 0.6, 0.66, CROSSED)] },
  { id: 'hand-hand', name: 'Hand in Hand gehen', category: 'Paar', figures: [
    f(0.36, 0.6, 0.66, { uArmR: 24, fArmR: 30, thighL: -14, shinL: -26, thighR: 16, shinR: 4 }),
    f(0.64, 0.6, 0.66, { uArmL: -24, fArmL: -30, thighL: -14, shinL: -26, thighR: 16, shinR: 4 })] },
  { id: 'wange', name: 'Wangenkuss', category: 'Paar', figures: [f(0.43, 0.66, 0.7, { head: 160, uArmR: 40, fArmR: 70 }), f(0.57, 0.66, 0.68, { head: -168 })] },
  { id: 'gegenueber', name: 'Hände halten, gegenüber', category: 'Paar', figures: [f(0.34, 0.6, 0.68, { uArmR: 68, fArmR: 82 }), f(0.66, 0.6, 0.66, { uArmL: -68, fArmL: -82 })] },
  { id: 'paar-sitzt', name: 'Zusammen sitzen', category: 'Paar', figures: [f(0.36, 0.64, 0.75, SIT_SIDE), f(0.58, 0.64, 0.72, { ...SIT_SIDE, head: 168 })] },
  // Gruppe
  { id: 'reihe', name: 'In einer Reihe', category: 'Gruppe', figures: [f(0.22, 0.6, 0.58), f(0.5, 0.6, 0.6), f(0.78, 0.6, 0.58)] },
  { id: 'arm-in-arm', name: 'Arm in Arm', category: 'Gruppe', figures: [
    f(0.27, 0.6, 0.58, { uArmR: 110, fArmR: 92 }), f(0.5, 0.6, 0.6, { uArmL: -110, fArmL: -92, uArmR: 110, fArmR: 92 }), f(0.73, 0.6, 0.58, { uArmL: -110, fArmL: -92 })] },
  { id: 'gestaffelt', name: 'Gestaffelt', category: 'Gruppe', figures: [f(0.28, 0.55, 0.52, CROSSED), f(0.5, 0.62, 0.64, HANDS_HIPS), f(0.72, 0.55, 0.52, CROSSED)] },
  { id: 'gruppe-jubel', name: 'Alle jubeln', category: 'Gruppe', figures: [f(0.22, 0.64, 0.54, ARMS_UP), f(0.5, 0.64, 0.56, ARMS_UP), f(0.78, 0.64, 0.54, ARMS_UP)] },
  // Urlaub
  { id: 'ausbreiten', name: 'Arme ausbreiten', category: 'Urlaub', figures: [f(0.5, 0.6, 0.66, { uArmL: -95, fArmL: -92, uArmR: 95, fArmR: 92 })] },
  { id: 'zeigen', name: 'Auf etwas zeigen', category: 'Urlaub', figures: [f(0.42, 0.6, 0.68, { uArmR: 128, fArmR: 136, head: 170 })] },
  { id: 'gelaender', name: 'Am Geländer lehnen', category: 'Urlaub', figures: [f(0.45, 0.6, 0.72, { torso: 160, head: 150, uArmR: 42, fArmR: 72, uArmL: 36, fArmL: 66, thighL: -6, thighR: 2 })] },
  { id: 'hut', name: 'Hand am Hut', category: 'Urlaub', figures: [f(0.5, 0.6, 0.7, { uArmR: 150, fArmR: -118, thighR: 8, shinR: -6 })] },
  { id: 'rueckansicht', name: 'Rückenansicht, Blick in die Ferne', category: 'Urlaub', figures: [f(0.5, 0.66, 0.5, { uArmL: -4, fArmL: -2, uArmR: 4, fArmR: 2 })] },
];

// ── Geometrie einer Figur ──

export interface Skeleton {
  hip: P; hipL: P; hipR: P; neck: P; shL: P; shR: P; nose: P; head: P;
  elL: P; whL: P; elR: P; whR: P; knL: P; anL: P; knR: P; anR: P;
}
type P = { x: number; y: number };

/** Berechnet die Gelenkpunkte einer Figur (normalisiert). aspect = Bildbreite/Bildhöhe */
export function skeleton(fig: Figure, aspect: number): Skeleton {
  const H = fig.h;
  const d = (a: number) => ({ x: Math.sin((a * Math.PI) / 180), y: Math.cos((a * Math.PI) / 180) });
  // Arbeiten in „Höheneinheiten“: x muss durch das Seitenverhältnis geteilt werden
  const step = (p: P, ang: number, len: number): P => {
    const v = d(ang);
    return { x: p.x + (v.x * len * H) / aspect, y: p.y + v.y * len * H };
  };
  const b = fig.bones;
  const hip = { x: fig.x, y: fig.y };
  const neck = step(hip, b.torso, LEN.torso);
  const perp = b.torso + 90; // Schulterlinie senkrecht zum Rumpf
  const shL = step(neck, perp, LEN.shoulder), shR = step(neck, perp + 180, LEN.shoulder);
  const hipL = step(hip, perp, LEN.hip), hipR = step(hip, perp + 180, LEN.hip);
  // shL soll links liegen
  const [SL, SR] = shL.x <= shR.x ? [shL, shR] : [shR, shL];
  const [HL, HR] = hipL.x <= hipR.x ? [hipL, hipR] : [hipR, hipL];
  const nose = step(neck, b.head, LEN.head);
  const head = step(neck, b.head, LEN.head * 0.85);
  const elL = step(SL, b.uArmL, LEN.uArm), whL = step(elL, b.fArmL, LEN.fArm);
  const elR = step(SR, b.uArmR, LEN.uArm), whR = step(elR, b.fArmR, LEN.fArm);
  const knL = step(HL, b.thighL, LEN.thigh), anL = step(knL, b.shinL, LEN.shin);
  const knR = step(HR, b.thighR, LEN.thigh), anR = step(knR, b.shinR, LEN.shin);
  return { hip, hipL: HL, hipR: HR, neck, shL: SL, shR: SR, nose, head, elL, whL, elR, whR, knL, anL, knR, anR };
}

/** Winkel eines Vektors in der Knochen-Konvention (Pixelraum). */
function boneAngle(a: P, b: P, aspect: number): number {
  return (Math.atan2((b.x - a.x) * aspect, b.y - a.y) * 180) / Math.PI;
}

const angDiff = (a: number, b: number) => {
  let d = ((a - b) % 360 + 540) % 360 - 180;
  return Math.abs(d);
};

export interface DetectedBones { bones: Partial<Bones>; vis: Partial<Record<keyof Bones, number>>; hip: P; height: number }

/** Wandelt MediaPipe-Landmarks in Knochenwinkel um (Bildseiten-Zuordnung). */
export function bonesFromLandmarks(lm: Landmark[], aspect: number, mirror = false): DetectedBones | null {
  if (!lm || lm.length < 29) return null;
  const pts = lm.map((p) => ({ x: mirror ? 1 - p.x : p.x, y: p.y, v: p.v }));
  const ls = pts[11], rs = pts[12], lh = pts[23], rh = pts[24];
  if (Math.min(ls.v, rs.v) < 0.3) return null;
  // Bildseiten bestimmen
  const swapArms = ls.x > rs.x;
  const swapLegs = lh.x > rh.x;
  const A = swapArms ? { s: 12, e: 14, w: 16 } : { s: 11, e: 13, w: 15 };
  const B = swapArms ? { s: 11, e: 13, w: 15 } : { s: 12, e: 14, w: 16 };
  const L = swapLegs ? { h: 24, k: 26, a: 28 } : { h: 23, k: 25, a: 27 };
  const R = swapLegs ? { h: 23, k: 25, a: 27 } : { h: 24, k: 26, a: 28 };
  const mid = (a: P, b: P) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const neck = mid(ls, rs), hip = mid(lh, rh);
  const bones: Partial<Bones> = {};
  const vis: Partial<Record<keyof Bones, number>> = {};
  const set = (k: keyof Bones, a: number, b: number, from?: P) => {
    const pa = from ?? pts[a], pb = pts[b];
    bones[k] = boneAngle(pa, pb, aspect);
    vis[k] = Math.min(from ? 1 : pts[a].v, pts[b].v);
  };
  bones.torso = boneAngle(hip, neck, aspect);
  vis.torso = Math.min(lh.v, rh.v, ls.v, rs.v);
  set('head', 0, 0, neck); vis.head = pts[0].v;
  set('uArmL', A.s, A.e); set('fArmL', A.e, A.w);
  set('uArmR', B.s, B.e); set('fArmR', B.e, B.w);
  set('thighL', L.h, L.k); set('shinL', L.k, L.a);
  set('thighR', R.h, R.k); set('shinR', R.k, R.a);
  const height = Math.max(0.05, (Math.max(pts[27].y, pts[28].y) - pts[0].y) * 1.08);
  return { bones, vis, hip, height };
}

/** Ähnlichkeit einer erkannten Haltung mit einer Figur (0..1). */
export function figureSimilarity(fig: Figure, det: DetectedBones): number {
  let s = 0, w = 0;
  for (const k of Object.keys(fig.bones) as (keyof Bones)[]) {
    const v = det.vis[k] ?? 0;
    const a = det.bones[k];
    if (a === undefined || v < 0.35) continue;
    const weight = k === 'torso' ? 1.5 : k === 'head' ? 0.5 : 1;
    const dd = angDiff(fig.bones[k], a);
    s += weight * Math.exp(-(dd * dd) / (2 * 28 * 28));
    w += weight;
  }
  if (w < 4) return 0; // zu wenig sichtbar
  const shape = s / w;
  const dist = Math.hypot(fig.x - det.hip.x, fig.y - det.hip.y);
  const pos = Math.exp(-(dist * dist) / (2 * 0.16 * 0.16));
  return 0.82 * shape + 0.18 * pos;
}

/** Übereinstimmung einer ganzen Pose (auch mehrere Personen) in Prozent. */
export function matchPose(t: PoseTemplate, detected: Landmark[][], aspect: number, mirror = false): number {
  const dets = detected.map((d) => bonesFromLandmarks(d, aspect, mirror)).filter(Boolean) as DetectedBones[];
  if (!dets.length) return 0;
  const used = new Set<number>();
  let total = 0;
  // Figuren von links nach rechts der jeweils besten freien Person zuordnen
  for (const fig of t.figures) {
    let best = 0, bi = -1;
    dets.forEach((d, i) => {
      if (used.has(i)) return;
      const s = figureSimilarity(fig, d);
      if (s > best) { best = s; bi = i; }
    });
    if (bi >= 0) used.add(bi);
    total += best;
  }
  return Math.round((total / t.figures.length) * 100);
}

/** Erzeugt eine eigene Pose aus erkannten Landmarks (z. B. aus einem Referenzfoto). */
export function templateFromLandmarks(name: string, poses: Landmark[][], aspect: number): PoseTemplate | null {
  const figs: Figure[] = [];
  for (const lm of poses) {
    const det = bonesFromLandmarks(lm, aspect);
    if (!det) continue;
    const bones = { ...STAND };
    for (const k of Object.keys(bones) as (keyof Bones)[]) {
      if (det.bones[k] !== undefined && (det.vis[k] ?? 0) > 0.3) bones[k] = Math.round(det.bones[k]!);
    }
    figs.push({ x: det.hip.x, y: det.hip.y, h: Math.min(1, det.height), bones });
  }
  if (!figs.length) return null;
  figs.sort((a, b) => a.x - b.x);
  return { id: 'eigen-' + Date.now().toString(36), name, category: 'Eigene', figures: figs, custom: true, created: Date.now() };
}

let tmpCanvas: HTMLCanvasElement | null = null;

/**
 * Zeichnet eine Pose als weiche Silhouette auf eine 2D-Leinwand.
 * map wandelt normalisierte Bildkoordinaten in Leinwand-Pixel.
 */
export function drawPose(
  ctx: CanvasRenderingContext2D, t: PoseTemplate, aspect: number, map: (p: P) => P, color: string, alpha = 0.55,
) {
  // Erst deckend auf eine Zwischenleinwand zeichnen, dann als Ganzes
  // halbtransparent einblenden – so überlagern sich die Teile nicht sichtbar.
  const target = ctx;
  tmpCanvas ??= document.createElement('canvas');
  const tmp = tmpCanvas;
  if (tmp.width !== target.canvas.width) tmp.width = target.canvas.width;
  if (tmp.height !== target.canvas.height) tmp.height = target.canvas.height;
  ctx = tmp.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, tmp.width, tmp.height);
  ctx.setTransform(target.getTransform());
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const fig of t.figures) {
    const s = skeleton(fig, aspect);
    const pxH = Math.abs(map({ x: 0, y: fig.h }).y - map({ x: 0, y: 0 }).y);
    const line = (pts: P[], w: number) => {
      ctx.lineWidth = w;
      ctx.beginPath();
      pts.forEach((p, i) => { const q = map(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
      ctx.stroke();
    };
    // Rumpf als gefülltes Viereck
    ctx.beginPath();
    [s.shL, s.shR, s.hipR, s.hipL].forEach((p, i) => { const q = map(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.closePath();
    ctx.lineWidth = pxH * 0.06;
    ctx.fill();
    ctx.stroke();
    line([s.shL, s.elL, s.whL], pxH * 0.055);
    line([s.shR, s.elR, s.whR], pxH * 0.055);
    line([s.hipL, s.knL, s.anL], pxH * 0.075);
    line([s.hipR, s.knR, s.anR], pxH * 0.075);
    line([s.neck, s.head], pxH * 0.05);
    const h = map(s.head);
    ctx.beginPath();
    ctx.arc(h.x, h.y - pxH * 0.02, pxH * 0.062, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  target.save();
  target.setTransform(1, 0, 0, 1, 0, 0);
  target.globalAlpha = alpha;
  target.drawImage(tmp, 0, 0);
  target.restore();
}
