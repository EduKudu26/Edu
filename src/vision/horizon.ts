// Horizont- bzw. Linienerkennung mit einer kleinen Hough-Transformation.
//
// Gesucht wird die stärkste, möglichst lange, annähernd waagerechte Kante
// (±25°) im Bild – typischerweise der Horizont, eine Tischkante oder eine
// Dachlinie. Zurückgegeben werden Neigung, Höhe und eine Zuverlässigkeit.

import type { Horizon } from '../core/types';
import type { Pixels } from './saliency';

const MAX_ANGLE = 25; // Grad
const ANGLE_STEP = 0.5;

export function detectHorizon(img: Pixels): Horizon | null {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    g[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
  }

  const angles: number[] = [];
  for (let a = -MAX_ANGLE; a <= MAX_ANGLE + 1e-9; a += ANGLE_STEP) angles.push(a);
  const cos = angles.map((a) => Math.cos(((a + 90) * Math.PI) / 180));
  const sin = angles.map((a) => Math.sin(((a + 90) * Math.PI) / 180));
  // rho-Bereich: Abstand vom Bildmittelpunkt
  const diag = Math.hypot(w, h);
  const rhoBins = Math.ceil(diag) * 2 + 1;
  const acc = new Float32Array(angles.length * rhoBins);
  const cx = w / 2, cy = h / 2;

  let totalMag = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1] + g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1];
      const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
      const mag = Math.hypot(gx, gy);
      if (mag < 0.25) continue;
      // Kante muss eher waagerecht verlaufen => Gradient eher senkrecht
      const gradAngle = Math.atan2(gy, gx) * 180 / Math.PI; // ±90 = senkrechter Gradient
      const dev = Math.abs(Math.abs(gradAngle) - 90);
      if (dev > MAX_ANGLE + 5) continue;
      totalMag += mag;
      const px = x - cx, py = y - cy;
      for (let k = 0; k < angles.length; k++) {
        // Nur Winkel in der Nähe der Gradientenrichtung abstimmen lassen
        const lineAngle = gradAngle > 0 ? gradAngle - 90 : gradAngle + 90;
        if (Math.abs(lineAngle - angles[k]) > 12) continue;
        const rho = px * cos[k] + py * sin[k];
        const bin = Math.round(rho + diag);
        acc[k * rhoBins + bin] += mag;
      }
    }
  }
  if (totalMag <= 0) return null;

  // Kleines Glätten entlang rho, dann Maximum suchen
  let best = -1, bestK = 0, bestBin = 0;
  for (let k = 0; k < angles.length; k++) {
    for (let b = 1; b < rhoBins - 1; b++) {
      const v = acc[k * rhoBins + b - 1] * 0.5 + acc[k * rhoBins + b] + acc[k * rhoBins + b + 1] * 0.5;
      if (v > best) { best = v; bestK = k; bestBin = b; }
    }
  }
  const angle = angles[bestK];
  const rho = bestBin - diag;
  // Linie: px*cos + py*sin = rho  ->  bei px = 0: py = rho / sin
  const s = sin[bestK];
  const yAtCenter = (cy + rho / s) / h;
  // Zuverlässigkeit: wie viel der Linienlänge ist mit starker Kante belegt
  const lineLen = w / Math.cos((angle * Math.PI) / 180);
  const confidence = Math.max(0, Math.min(1, best / (lineLen * 1.6)));
  if (yAtCenter < 0.03 || yAtCenter > 0.97) return null;
  return { angle, y: yAtCenter, confidence };
}
