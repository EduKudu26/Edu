// Kurzer Kommentar zum Licht – aus mittlerer Farbe und Helligkeitsverteilung.
// Kein KI-Modell nötig: warme Farbstiche deuten auf tiefe Sonne, kühle bei
// wenig Licht auf die blaue Stunde, ein heller oberer Bildteil mit dunkler
// Mitte auf Gegenlicht.

import type { Rect } from '../core/geometry';
import type { Analysis, Thumb } from '../core/types';

export type LightInfo = Pick<Analysis, 'luma' | 'clipped' | 'color' | 'topLuma' | 'centerLuma'>;

export function lightComment(a: LightInfo): string | null {
  const c = a.color;
  if (!c) return null;
  const warm = (c.r + 0.01) / (c.b + 0.01);
  const backlight = (a.topLuma ?? a.luma) - (a.centerLuma ?? a.luma);
  if (a.luma < 0.12) return null; // „zu dunkel“ meldet die Führung selbst
  if (backlight > 0.28 && a.clipped > 0.04) return 'Gegenlicht – das Motiv wird dunkel, später im Editor aufhellen';
  if (warm > 1.45 && a.luma > 0.2 && a.luma < 0.75) return 'Goldenes Licht – genieß die Stimmung';
  if (warm > 1.25 && a.luma > 0.18) return 'Schönes warmes Licht';
  if (warm < 0.8 && a.luma < 0.32) return 'Blaue Stunde – Kamera ruhig halten';
  if (a.luma < 0.2) return 'Wenig Licht – Kamera ruhig halten';
  if (a.clipped > 0.12 && a.luma > 0.6) return 'Sehr helles Licht – auf harte Schatten achten';
  return null;
}

/** Farbname (als Adjektiv, sächlich) für einen Bildbereich, z. B. „Rotes“. */
export function colorAdjective(t: Thumb, r: Rect): string {
  let R = 0, G = 0, B = 0, n = 0;
  const x0 = Math.max(0, Math.floor(r.x * t.w)), x1 = Math.min(t.w, Math.ceil((r.x + r.w) * t.w));
  const y0 = Math.max(0, Math.floor(r.y * t.h)), y1 = Math.min(t.h, Math.ceil((r.y + r.h) * t.h));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * t.w + x) * 4;
      R += t.data[i]; G += t.data[i + 1]; B += t.data[i + 2]; n++;
    }
  }
  if (!n) return '';
  R /= n * 255; G /= n * 255; B /= n * 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2, sat = max - min;
  if (sat < 0.12) return l > 0.75 ? 'Helles' : l < 0.22 ? 'Dunkles' : 'Graues';
  let hue = 0;
  if (max === R) hue = ((G - B) / sat) % 6;
  else if (max === G) hue = (B - R) / sat + 2;
  else hue = (R - G) / sat + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 18 || hue >= 335) return 'Rotes';
  if (hue < 45) return 'Oranges';
  if (hue < 70) return 'Gelbes';
  if (hue < 165) return 'Grünes';
  if (hue < 255) return 'Blaues';
  if (hue < 300) return 'Violettes';
  return 'Pinkes';
}
