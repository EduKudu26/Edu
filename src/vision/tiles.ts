// Kachel-Erkennung: Der Objektdetektor arbeitet intern mit 320×320 Pixeln.
// Weit entfernte Motive (Kühe auf der Weide, ein Vogel im Baum) sind darin
// nur wenige Pixel groß und werden übersehen. Deshalb lassen wir ihn beim
// „Entdecken“ zusätzlich auf überlappenden Ausschnitten laufen und führen
// die Ergebnisse wieder zusammen.

import { area, intersect, iou, type Rect } from '../core/geometry';
import type { Subject } from '../core/types';

/** Überlappende Kacheln (normalisiert): 2×2-Raster plus Mitte. */
export function tileRects(size = 0.6): Rect[] {
  const o = 1 - size;
  return [
    { x: 0, y: 0, w: size, h: size },
    { x: o, y: 0, w: size, h: size },
    { x: 0, y: o, w: size, h: size },
    { x: o, y: o, w: size, h: size },
    { x: (1 - size) / 2, y: (1 - size) / 2, w: size, h: size },
  ];
}

/** Rechnet eine Box aus Kachel-Koordinaten in Bild-Koordinaten um. */
export function fromTile(box: Rect, tile: Rect): Rect {
  return { x: tile.x + box.x * tile.w, y: tile.y + box.y * tile.h, w: box.w * tile.w, h: box.h * tile.h };
}

/**
 * Liegt die Box an einer Kachelkante, die NICHT der Bildrand ist?
 * Dann ist das Objekt dort abgeschnitten und die Box unvollständig.
 */
export function cutByTile(box: Rect, tile: Rect, eps = 0.01): boolean {
  const l = box.x - tile.x < eps * tile.w && tile.x > 0;
  const t = box.y - tile.y < eps * tile.h && tile.y > 0;
  const r = tile.x + tile.w - (box.x + box.w) < eps * tile.w && tile.x + tile.w < 1;
  const b = tile.y + tile.h - (box.y + box.h) < eps * tile.h && tile.y + tile.h < 1;
  return l || t || r || b;
}

/**
 * Führt Erkennungen zusammen (Non-Maximum-Suppression je Bezeichnung):
 * stark überlappende oder ineinander liegende Boxen gleicher Art → die mit
 * dem höheren Wert bleibt.
 */
export function mergeDetections(list: Subject[]): Subject[] {
  const sorted = list.slice().sort((a, b) => b.score - a.score);
  const out: Subject[] = [];
  for (const s of sorted) {
    const dup = out.some((o) => {
      if (o.label !== s.label) return false;
      if (iou(o.box, s.box) > 0.4) return true;
      const inter = intersect(o.box, s.box);
      const small = Math.min(area(o.box), area(s.box));
      return small > 0 && area(inter) / small > 0.7;
    });
    if (!dup) out.push(s);
  }
  return out;
}
