// Motiv-Verfolgung: Das gewählte Motiv wird von Analyse zu Analyse über die
// Überlappung (IoU) und den Abstand der Mittelpunkte wiedergefunden. Zwischen
// zwei Analysen wird die Position anhand der Geschwindigkeit fortgeschrieben,
// damit das Fadenkreuz flüssig mitläuft.
//
// Zusätzlich: Schätzung der globalen Bildverschiebung (Kameraschwenk) per
// Blockvergleich auf einem kleinen Graustufenbild. Damit bleibt ein selbst
// gezeichneter Rahmen „an der Szene kleben“, auch ohne erkanntes Motiv.

import { center, iou, lerpRect, type Point, type Rect } from '../core/geometry';
import type { Subject } from '../core/types';
import type { Pixels } from '../vision/saliency';

export class SubjectTracker {
  box: Rect | null = null;
  kind: Subject['kind'] | null = null;
  private vel: Point = { x: 0, y: 0 };
  private lastTime = 0;
  private lostSince = 0;

  get active() { return this.box !== null; }

  /** Motiv an einem Bildpunkt auswählen (Antippen). */
  select(subjects: Subject[], p: Point, time: number): Subject | null {
    const hits = subjects
      .filter((s) => p.x >= s.box.x && p.x <= s.box.x + s.box.w && p.y >= s.box.y && p.y <= s.box.y + s.box.h)
      .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
    const s = hits[0] ?? null;
    if (s) this.start(s, time);
    return s;
  }

  start(s: Subject, time: number) {
    this.box = { ...s.box };
    this.kind = s.kind;
    this.vel = { x: 0, y: 0 };
    this.lastTime = time;
    this.lostSince = 0;
  }

  reset() { this.box = null; this.kind = null; this.lostSince = 0; }

  /** Neue Erkennungen einarbeiten. Gibt false zurück, wenn das Motiv verloren ist. */
  update(subjects: Subject[], time: number): boolean {
    if (!this.box) return false;
    const prev = this.box;
    const pc = center(prev);
    let best: Subject | null = null, bestScore = 0;
    for (const s of subjects) {
      const sameKind = s.kind === this.kind || (this.kind === 'saliency' || s.kind === 'saliency') ? 1 : 0.6;
      const c = center(s.box);
      const dist = Math.hypot(c.x - pc.x, c.y - pc.y);
      const sizeRatio = Math.min(s.box.w / prev.w, prev.w / s.box.w);
      const sc = (iou(s.box, prev) * 0.6 + Math.max(0, 1 - dist / 0.25) * 0.3 + sizeRatio * 0.1) * sameKind;
      if (sc > bestScore) { bestScore = sc; best = s; }
    }
    const dt = Math.max(1, time - this.lastTime);
    if (best && bestScore > 0.25) {
      const nc = center(best.box);
      const v = { x: (nc.x - pc.x) / dt, y: (nc.y - pc.y) / dt };
      this.vel = { x: this.vel.x * 0.5 + v.x * 0.5, y: this.vel.y * 0.5 + v.y * 0.5 };
      this.box = lerpRect(prev, best.box, 0.7);
      this.lastTime = time;
      this.lostSince = 0;
      return true;
    }
    if (!this.lostSince) this.lostSince = time;
    this.vel = { x: this.vel.x * 0.5, y: this.vel.y * 0.5 };
    if (time - this.lostSince > 1500) { this.reset(); return false; }
    return true;
  }

  /** Vorhergesagte Position für flüssiges Zeichnen zwischen zwei Analysen. */
  predict(time: number): Rect | null {
    if (!this.box) return null;
    const dt = Math.min(400, time - this.lastTime);
    return { ...this.box, x: this.box.x + this.vel.x * dt, y: this.box.y + this.vel.y * dt };
  }

  get lost() { return this.lostSince > 0; }
}

/** Graustufen-Miniatur für die Bewegungsschätzung. */
export function toGray(img: Pixels): Float32Array {
  const n = img.width * img.height;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
  return g;
}

/**
 * Schätzt, um wie viel sich der Bildinhalt zwischen zwei Graustufenbildern
 * verschoben hat (normalisiert). Durchsucht ±range Pixel und vergleicht die
 * mittlere absolute Differenz im inneren Bereich.
 */
export function estimateShift(prev: Float32Array, next: Float32Array, w: number, h: number, range = 8): Point {
  let best = Infinity, bx = 0, by = 0;
  const m = range;
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      let s = 0, n = 0;
      for (let y = m; y < h - m; y += 2) {
        for (let x = m; x < w - m; x += 2) {
          s += Math.abs(next[(y + dy) * w + (x + dx)] - prev[y * w + x]);
          n++;
        }
      }
      const v = s / n + 0.02 * (dx * dx + dy * dy); // leichte Bevorzugung kleiner Bewegungen
      if (v < best) { best = v; bx = dx; by = dy; }
    }
  }
  return { x: bx / w, y: by / h };
}

/**
 * Wie estimateShift, aber mit Teilpixel-Genauigkeit (Parabel durch die
 * Nachbarwerte des besten Versatzes) – für das Verankern kleiner Rahmen
 * bei starkem Zoom.
 */
export function estimateShiftFine(prev: Float32Array, next: Float32Array, w: number, h: number, range = 6): Point {
  const m = range + 1;
  const cost = (dx: number, dy: number) => {
    let s = 0, n = 0;
    for (let y = m; y < h - m; y += 2) {
      for (let x = m; x < w - m; x += 2) {
        s += Math.abs(next[(y + dy) * w + (x + dx)] - prev[y * w + x]);
        n++;
      }
    }
    return n ? s / n : Infinity;
  };
  let best = Infinity, bx = 0, by = 0;
  const grid = new Map<string, number>();
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      const c = cost(dx, dy);
      grid.set(`${dx},${dy}`, c);
      const v = c + 0.02 * (dx * dx + dy * dy);
      if (v < best) { best = v; bx = dx; by = dy; }
    }
  }
  const sub = (a: number | undefined, b: number, c: number | undefined) => {
    if (a === undefined || c === undefined) return 0;
    const d = a - 2 * b + c;
    return d > 1e-6 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d))) : 0;
  };
  const c0 = grid.get(`${bx},${by}`)!;
  const fx = sub(grid.get(`${bx - 1},${by}`), c0, grid.get(`${bx + 1},${by}`));
  const fy = sub(grid.get(`${bx},${by - 1}`), c0, grid.get(`${bx},${by + 1}`));
  return { x: (bx + fx) / w, y: (by + fy) / h };
}
