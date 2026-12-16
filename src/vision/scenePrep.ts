// Bildvorbereitung für das Szenen-Modell: quadratischer Ausschnitt aus der
// Mitte eines Bereichs, bilinear auf size×size, Werte 0..1, Kanäle getrennt (CHW).

import type { Rect } from '../core/geometry';

export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

export function toTensor(img: Pixels, rect: Rect = { x: 0, y: 0, w: 1, h: 1 }, size = 256, out?: Float32Array): Float32Array {
  const W = img.width, H = img.height, d = img.data;
  const rw = rect.w * W, rh = rect.h * H;
  const side = Math.min(rw, rh);
  const x0 = rect.x * W + (rw - side) / 2, y0 = rect.y * H + (rh - side) / 2;
  const t = out ?? new Float32Array(3 * size * size);
  const plane = size * size, step = side / size;
  for (let y = 0; y < size; y++) {
    const fy = Math.min(H - 1, Math.max(0, y0 + (y + 0.5) * step - 0.5));
    const yi = Math.floor(fy), yj = Math.min(H - 1, yi + 1), wy = fy - yi;
    for (let x = 0; x < size; x++) {
      const fx = Math.min(W - 1, Math.max(0, x0 + (x + 0.5) * step - 0.5));
      const xi = Math.floor(fx), xj = Math.min(W - 1, xi + 1), wx = fx - xi;
      const a = (yi * W + xi) * 4, b = (yi * W + xj) * 4, c = (yj * W + xi) * 4, e = (yj * W + xj) * 4;
      const o = y * size + x;
      for (let ch = 0; ch < 3; ch++) {
        const top = d[a + ch] + (d[b + ch] - d[a + ch]) * wx;
        const bot = d[c + ch] + (d[e + ch] - d[c + ch]) * wx;
        t[ch * plane + o] = (top + (bot - top) * wy) / 255;
      }
    }
  }
  return t;
}
