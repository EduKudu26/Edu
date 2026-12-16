// Einfache Auffälligkeitskarte (Saliency) ohne KI-Modell.
//
// Idee (angelehnt an „frequency-tuned saliency“):
//  1. Bild in einen Gegenfarben-Raum umrechnen (Helligkeit, Rot-Grün, Blau-Gelb).
//  2. Leicht weichzeichnen, damit Rauschen verschwindet.
//  3. Auffällig ist, was sich farblich stark vom Bild-Durchschnitt UND
//     von seiner weiteren Umgebung unterscheidet, sowie Stellen mit vielen Kanten.
//  4. Ein leichter Mitten-Bonus, weil Motive selten ganz am Rand liegen.
//
// Eingabe ist ein kleines RGBA-Bild (z. B. 96×72), Ausgabe eine Karte 0..1.

import type { Rect } from '../core/geometry';
import type { SaliencyMap } from '../core/types';

export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < w) { s += src[y * w + xx]; n++; }
      }
      tmp[y * w + x] = s / n;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++; }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

export function buildIntegral(data: Float32Array, w: number, h: number): Float64Array {
  const W = w + 1;
  const I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      I[(y + 1) * W + (x + 1)] = I[y * W + (x + 1)] + row;
    }
  }
  return I;
}

/** Summe der Karte innerhalb eines normalisierten Rechtecks (mit Teilpixel-Rundung). */
export function sumRect(map: SaliencyMap, r: Rect): number {
  const { w, h, integral: I } = map;
  const W = w + 1;
  const x0 = Math.max(0, Math.min(w, Math.round(r.x * w)));
  const y0 = Math.max(0, Math.min(h, Math.round(r.y * h)));
  const x1 = Math.max(0, Math.min(w, Math.round((r.x + r.w) * w)));
  const y1 = Math.max(0, Math.min(h, Math.round((r.y + r.h) * h)));
  if (x1 <= x0 || y1 <= y0) return 0;
  return I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
}

export function computeSaliency(img: Pixels): SaliencyMap {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4] / 255, g = data[i * 4 + 1] / 255, b = data[i * 4 + 2] / 255;
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    A[i] = r - g;
    B[i] = (r + g) / 2 - b;
  }
  const Ls = boxBlur(L, w, h, 1), As = boxBlur(A, w, h, 1), Bs = boxBlur(B, w, h, 1);
  const big = Math.max(3, Math.round(Math.min(w, h) / 6));
  const Lb = boxBlur(Ls, w, h, big), Ab = boxBlur(As, w, h, big), Bb = boxBlur(Bs, w, h, big);

  let mL = 0, mA = 0, mB = 0;
  for (let i = 0; i < n; i++) { mL += Ls[i]; mA += As[i]; mB += Bs[i]; }
  mL /= n; mA /= n; mB /= n;

  // Kantenstärke (Sobel auf Helligkeit)
  const edge = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -Ls[i - w - 1] - 2 * Ls[i - 1] - Ls[i + w - 1] + Ls[i - w + 1] + 2 * Ls[i + 1] + Ls[i + w + 1];
      const gy = -Ls[i - w - 1] - 2 * Ls[i - w] - Ls[i - w + 1] + Ls[i + w - 1] + 2 * Ls[i + w] + Ls[i + w + 1];
      edge[i] = Math.hypot(gx, gy);
    }
  }
  const edgeDensity = boxBlur(edge, w, h, 2);

  const raw = new Float32Array(n);
  let max = 1e-6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // Farbunterschiede werden stärker gewichtet als reine Helligkeit
      const global = Math.hypot((Ls[i] - mL) * 0.8, (As[i] - mA) * 1.6, (Bs[i] - mB) * 1.6);
      const local = Math.hypot((Ls[i] - Lb[i]) * 1.0, (As[i] - Ab[i]) * 1.8, (Bs[i] - Bb[i]) * 1.8);
      const cx = x / (w - 1) - 0.5, cy = y / (h - 1) - 0.5;
      const centerBias = 0.75 + 0.25 * Math.exp(-(cx * cx + cy * cy) / 0.18);
      const v = (0.45 * global + 0.9 * local + 0.25 * edgeDensity[i]) * centerBias;
      raw[i] = v;
      if (v > max) max = v;
    }
  }
  // Normalisieren und Kontrast der Karte erhöhen (quadrieren), damit
  // Hintergrund-Rauschen weniger zählt.
  for (let i = 0; i < n; i++) { const v = raw[i] / max; raw[i] = v * v; }
  return { w, h, data: raw, integral: buildIntegral(raw, w, h), peak: max };
}

/**
 * Findet die auffälligste zusammenhängende Region und gibt ihr umschließendes
 * Rechteck zurück (oder null, wenn das Bild gleichförmig ist).
 */
/** Mindest-Kontrast, ab dem die Auffälligkeitskarte ein Motiv liefern darf. */
export const MIN_PEAK = 0.08;

export function salientBox(map: SaliencyMap): { box: Rect; strength: number } | null {
  const { w, h, data } = map;
  // Gleichförmiges Bild (Wand, Himmel, schwarzer Sucher): kein Motiv erfinden.
  if (map.peak !== undefined && map.peak < MIN_PEAK) return null;
  const n = w * h;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += data[i];
  mean /= n;
  let varr = 0;
  for (let i = 0; i < n; i++) varr += (data[i] - mean) ** 2;
  const std = Math.sqrt(varr / n);
  const thr = Math.max(mean + 1.2 * std, 0.12);

  const label = new Int32Array(n).fill(-1);
  let best: { mass: number; x0: number; y0: number; x1: number; y1: number } | null = null;
  const stack: number[] = [];
  let id = 0;
  for (let i = 0; i < n; i++) {
    if (label[i] !== -1 || data[i] < thr) continue;
    let mass = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack.push(i); label[i] = id;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % w, y = (j / w) | 0;
      mass += data[j];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const nb = [j - 1, j + 1, j - w, j + w];
      for (let k = 0; k < 4; k++) {
        const q = nb[k];
        if (q < 0 || q >= n) continue;
        if ((k === 0 && x === 0) || (k === 1 && x === w - 1)) continue;
        if (label[q] === -1 && data[q] >= thr) { label[q] = id; stack.push(q); }
      }
    }
    if (!best || mass > best.mass) best = { mass, x0, y0, x1, y1 };
    id++;
  }
  if (!best) return null;
  const total = map.integral[map.integral.length - 1] || 1;
  const strength = best.mass / total;
  if (strength < 0.04) return null;
  return {
    box: { x: best.x0 / w, y: best.y0 / h, w: (best.x1 - best.x0 + 1) / w, h: (best.y1 - best.y0 + 1) / h },
    strength,
  };
}

/** Mittlere Helligkeit und Anteil ausgebrannter Pixel. */
export interface ExposureStats {
  luma: number;
  clipped: number;
  /** mittlere Farbe 0..1 */
  color: { r: number; g: number; b: number };
  /** Helligkeit oberes Drittel / Bildmitte (für Gegenlicht) */
  topLuma: number;
  centerLuma: number;
}

export function exposureStats(img: Pixels): ExposureStats {
  const { width: w, height: h, data } = img;
  const n = w * h;
  let s = 0, c = 0, R = 0, G = 0, B = 0, top = 0, nt = 0, mid = 0, nm = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      s += l; R += r; G += g; B += b;
      if (l > 0.97) c++;
      if (y < h / 3) { top += l; nt++; }
      if (y > h * 0.3 && y < h * 0.7 && x > w * 0.3 && x < w * 0.7) { mid += l; nm++; }
    }
  }
  return {
    luma: s / n, clipped: c / n, color: { r: R / n, g: G / n, b: B / n },
    topLuma: nt ? top / nt : s / n, centerLuma: nm ? mid / nm : s / n,
  };
}

/**
 * Die auffälligsten zusammenhängenden Regionen (für Vorschläge ohne erkanntes
 * Objekt), stärkste zuerst.
 */
export function salientRegions(map: SaliencyMap, max = 3): { box: Rect; strength: number }[] {
  if (map.peak !== undefined && map.peak < MIN_PEAK) return [];
  const { w, h, data } = map;
  const n = w * h;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += data[i];
  mean /= n;
  let varr = 0;
  for (let i = 0; i < n; i++) varr += (data[i] - mean) ** 2;
  const thr = Math.max(mean + 1.2 * Math.sqrt(varr / n), 0.12);
  const label = new Int32Array(n).fill(-1);
  const blobs: { mass: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (label[i] !== -1 || data[i] < thr) continue;
    let mass = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack.push(i); label[i] = blobs.length;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % w, y = (j / w) | 0;
      mass += data[j];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [q, ok] of [[j - 1, x > 0], [j + 1, x < w - 1], [j - w, y > 0], [j + w, y < h - 1]] as [number, boolean][]) {
        if (ok && label[q] === -1 && data[q] >= thr) { label[q] = blobs.length; stack.push(q); }
      }
    }
    blobs.push({ mass, x0, y0, x1, y1 });
  }
  const total = map.integral[map.integral.length - 1] || 1;
  return blobs
    .map((b) => ({ box: { x: b.x0 / w, y: b.y0 / h, w: (b.x1 - b.x0 + 1) / w, h: (b.y1 - b.y0 + 1) / h }, strength: b.mass / total }))
    .filter((b) => b.strength >= 0.04 && b.box.w * b.box.h < 0.5 && b.box.w * b.box.h > 0.002)
    .sort((a, b) => b.strength - a.strength)
    .slice(0, max);
}
