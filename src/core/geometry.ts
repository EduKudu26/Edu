// Grundlegende Geometrie. Alle Rechtecke sind normalisiert (0..1) bezogen auf
// das analysierte Kamerabild, sofern nicht anders angegeben.

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function center(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

export function area(r: Rect): number {
  return Math.max(0, r.w) * Math.max(0, r.h);
}

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, x2 - x), h: Math.max(0, y2 - y) };
}

export function iou(a: Rect, b: Rect): number {
  const i = area(intersect(a, b));
  const u = area(a) + area(b) - i;
  return u > 0 ? i / u : 0;
}

/** Anteil von `a`, der innerhalb von `b` liegt. */
export function coverage(a: Rect, b: Rect): number {
  const ar = area(a);
  return ar > 0 ? area(intersect(a, b)) / ar : 0;
}

export function lerpRect(a: Rect, b: Rect, t: number): Rect {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) };
}

/** Punkt in Koordinaten relativ zum Ausschnitt (0..1 innerhalb). */
export function toCrop(p: Point, crop: Rect): Point {
  return { x: (p.x - crop.x) / crop.w, y: (p.y - crop.y) / crop.h };
}

/**
 * Größter Ausschnitt mit Seitenverhältnis `aspect` (Breite/Höhe in Pixeln),
 * der in ein Bild mit Seitenverhältnis `imgAspect` passt – zentriert.
 */
export function maxCrop(aspect: number, imgAspect: number): Rect {
  let w = 1, h = 1;
  if (imgAspect > aspect) w = aspect / imgAspect;
  else h = imgAspect / aspect;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Ausschnitt mit gegebenem Seitenverhältnis, Zoom und Mittelpunkt, ins Bild geschoben. */
export function cropAt(c: Point, aspect: number, imgAspect: number, zoom: number): Rect {
  const m = maxCrop(aspect, imgAspect);
  const w = m.w / zoom, h = m.h / zoom;
  return {
    x: clamp(c.x - w / 2, 0, 1 - w),
    y: clamp(c.y - h / 2, 0, 1 - h),
    w, h,
  };
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function expand(r: Rect, f: number): Rect {
  const dw = r.w * f, dh = r.h * f;
  return { x: r.x - dw / 2, y: r.y - dh / 2, w: r.w + dw, h: r.h + dh };
}
