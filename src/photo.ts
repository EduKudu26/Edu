// Foto-Pipeline: Aufnahme speichern, Zuschnitt vorschlagen, fertig rendern, teilen.

import { area, clamp, iou, type Rect } from './core/geometry';
import { buildScene } from './composition/scene';
import { findBestCrop, scoreCrop } from './composition/scoring';
import { parseCube, type Lut3D } from './film/cube';
import { LOOKS, NEUTRAL, lookById, type Look } from './film/looks';
import { FilmRenderer } from './film/renderer';
import { fitPixels } from './print/layout';
import { canvasToBlob, renderPrint, renderStory } from './print/render';
import { db, requestPersistence, uid, type EditState, type PhotoRecord } from './store/db';
import { settings } from './store/settings';
import { grabPixels, vision } from './vision/engine';

const renderers = new Map<string, FilmRenderer>();
/** Getrennte Renderer für Editor-Vorschau, Kamera und Export, damit sie sich nicht stören. */
export function getRenderer(key: 'editor' | 'export' | 'tiles' | 'live' = 'export'): FilmRenderer {
  let r = renderers.get(key);
  if (!r) { r = new FilmRenderer(); renderers.set(key, r); }
  return r;
}

// ── Eigene LUT-Looks ──
let customLooks: Look[] = [];
const lutCache = new Map<string, Lut3D>();

export async function loadCustomLooks(): Promise<Look[]> {
  const luts = await db.listLuts();
  customLooks = luts.sort((a, b) => a.created - b.created).map((l) => {
    if (!lutCache.has(l.id)) {
      try { lutCache.set(l.id, parseCube(l.text)); } catch { /* defekt – überspringen */ }
    }
    return { id: 'lut-' + l.id, name: l.name, description: 'Eigene LUT', lutId: l.id };
  }).filter((l) => lutCache.has(l.lutId!));
  return customLooks;
}

export function allLooks(): Look[] { return [...LOOKS, ...customLooks]; }
export function findLook(id: string): Look { return lookById(id, customLooks); }
export function lutFor(look: Look): Lut3D | null { return look.lutId ? lutCache.get(look.lutId) ?? null : null; }

export async function importLut(file: File): Promise<Look> {
  const text = await file.text();
  const lut = parseCube(text); // wirft bei Fehlern
  const id = uid();
  const name = (lut.title || file.name.replace(/\.cube$/i, '')).slice(0, 24);
  await db.putLut({ id, name, text, created: Date.now() });
  lutCache.set(id, lut);
  await loadCustomLooks();
  return findLook('lut-' + id);
}

// ── Hilfen ──

export function defaultEdit(): EditState {
  return {
    look: settings.lastLook,
    intensity: settings.lastIntensity,
    adjust: { ...NEUTRAL },
    crop: { x: 0, y: 0, w: 1, h: 1 },
    angle: 0,
    cropAspect: 'original',
    print: { ...settings.print, caption: '', location: settings.print.location },
  };
}

export async function decode(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  } catch {
    return await createImageBitmap(blob);
  }
}

/**
 * Begrenzt die Größe des Zuschnitts so, dass die gedrehte Fläche komplett im
 * Bild liegt (keine leeren Ecken beim Begradigen).
 */
export function fitRotatedCrop(crop: Rect, angleDeg: number, imgW: number, imgH: number): Rect {
  const a = (Math.abs(angleDeg) * Math.PI) / 180;
  if (a < 1e-4) return crop;
  const cx = (crop.x + crop.w / 2) * imgW, cy = (crop.y + crop.h / 2) * imgH;
  let w = crop.w * imgW, h = crop.h * imgH;
  const c = Math.cos(a), s = Math.sin(a);
  // halbe Ausdehnung des gedrehten Rechtecks
  for (let i = 0; i < 40; i++) {
    const ex = (w * c + h * s) / 2, ey = (w * s + h * c) / 2;
    if (cx - ex >= -0.5 && cx + ex <= imgW + 0.5 && cy - ey >= -0.5 && cy + ey <= imgH + 0.5) break;
    w *= 0.97; h *= 0.97;
  }
  return { x: (cx - w / 2) / imgW, y: (cy - h / 2) / imgH, w: w / imgW, h: h / imgH };
}

/**
 * Der Zuschnitt wird im begradigten (gedrehten) Bild festgelegt. Für den
 * Renderer, der um die Zuschnittmitte dreht, rechnen wir die Mitte in
 * Quellkoordinaten um und verkleinern bei Bedarf.
 */
export function sourceCrop(crop: Rect, angleDeg: number, sw: number, sh: number): Rect {
  if (Math.abs(angleDeg) < 1e-4) return crop;
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = (crop.x + crop.w / 2) * sw - sw / 2, dy = (crop.y + crop.h / 2) * sh - sh / 2;
  const cx = c * dx - s * dy + sw / 2, cy = s * dx + c * dy + sh / 2;
  return fitRotatedCrop({ x: cx / sw - crop.w / 2, y: cy / sh - crop.h / 2, w: crop.w, h: crop.h }, angleDeg, sw, sh);
}

/** Umkehrung von sourceCrop: Quell-Zuschnitt → Zuschnitt im begradigten Bild. */
export function displayCrop(src: Rect, angleDeg: number, sw: number, sh: number): Rect {
  if (Math.abs(angleDeg) < 1e-4) return src;
  const a = (-angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = (src.x + src.w / 2) * sw - sw / 2, dy = (src.y + src.h / 2) * sh - sh / 2;
  const cx = c * dx - s * dy + sw / 2, cy = s * dx + c * dy + sh / 2;
  return { x: cx / sw - src.w / 2, y: cy / sh - src.h / 2, w: src.w, h: src.h };
}

/** Sorgt dafür, dass ein Zuschnitt nach dem Drehen keine leeren Ecken hat. */
export function validCrop(crop: Rect, angleDeg: number, sw: number, sh: number): Rect {
  return displayCrop(sourceCrop(crop, angleDeg, sw, sh), angleDeg, sw, sh);
}

// ── Zuschnitt-Vorschlag ──

export interface CropAdvice { crop: Rect; before: number; after: number }

export async function suggestCrop(src: CanvasImageSource, w: number, h: number): Promise<CropAdvice | null> {
  try {
    const img = grabPixels(src, w, h, 384);
    const a = await vision.analyze(img, { segment: true });
    const scene = buildScene(a, { imgAspect: w / h, tilt: a.horizon && a.horizon.confidence > 0.5 ? -a.horizon.angle : null });
    if (!scene.primary && !scene.horizon) return null;
    const full: Rect = { x: 0, y: 0, w: 1, h: 1 };
    const before = scoreCrop(full, scene, settings.weights, settings.guideMode).score;
    const best = findBestCrop(scene, { aspect: w / h, minScale: 0.55, weights: settings.weights, mode: settings.guideMode, current: full });
    if (best.score - before < 6 || iou(best.crop, full) > 0.93 || area(best.crop) < 0.25) return null;
    return { crop: best.crop, before, after: best.score };
  } catch (err) {
    console.warn('Kein Zuschnitt-Vorschlag:', err);
    return null;
  }
}

// ── Speichern ──

export async function savePhoto(canvas: HTMLCanvasElement, meta: PhotoRecord['meta']): Promise<PhotoRecord> {
  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.95);
  const rec: PhotoRecord = {
    id: uid(), created: Date.now(), updated: Date.now(),
    original: blob, width: canvas.width, height: canvas.height,
    edit: defaultEdit(), favorite: false, meta, suggestion: null, suggestionScore: null,
  };
  await db.putPhoto(rec);
  void requestPersistence();
  return rec;
}

/** Bild aus Datei (iPhone-Kamera im Modus „Volle Auflösung“ oder Mediathek). */
export async function photoFromFile(file: File): Promise<HTMLCanvasElement> {
  const bmp = await decode(file);
  const f = fitPixels(bmp.width, bmp.height, 16_000_000, 4096);
  const c = document.createElement('canvas');
  c.width = f.w; c.height = f.h;
  c.getContext('2d')!.drawImage(bmp, 0, 0, f.w, f.h);
  bmp.close?.();
  return c;
}

// ── Rendern ──

/** Rendert das bearbeitete Foto (ohne Rahmen) in die WebGL-Leinwand. */
export function renderEdited(
  r: FilmRenderer, source: TexImageSource | null, sw: number, sh: number, edit: EditState, maxSide: number,
): { canvas: HTMLCanvasElement | OffscreenCanvas; w: number; h: number } {
  if (source) r.setSource(source, sw, sh);
  const crop = sourceCrop(edit.crop, edit.angle, sw, sh);
  const cw = crop.w * sw, ch = crop.h * sh;
  const f = fitPixels(cw, ch, 16_000_000, Math.min(maxSide, r.maxSize));
  const look = findLook(edit.look);
  r.render({ look, intensity: edit.intensity, adjust: edit.adjust, lut: lutFor(look) }, f.w, f.h, { crop, angle: edit.angle });
  return { canvas: r.canvas, w: f.w, h: f.h };
}

export function metaText(rec: PhotoRecord): string {
  const z = rec.meta.zoom;
  return [rec.meta.aspect, z && Math.abs(z - 1) > 0.05 ? `${String(Math.round(z * 10) / 10).replace('.', ',')}×` : '', rec.meta.lens]
    .filter(Boolean).join(' · ');
}

export async function renderFinal(rec: PhotoRecord, opts: { story?: boolean; maxSide?: number } = {}): Promise<HTMLCanvasElement> {
  const bmp = await decode(rec.original);
  const { canvas, w, h } = renderEdited(getRenderer('export'), bmp, bmp.width, bmp.height, rec.edit, opts.maxSide ?? 4096);
  bmp.close?.();
  const { canvas: print } = renderPrint(canvas as CanvasImageSource, w, h, rec.edit.print, { date: rec.created, meta: metaText(rec) });
  return opts.story ? renderStory(print) : print;
}

export async function updateThumb(rec: PhotoRecord): Promise<PhotoRecord> {
  const c = await renderFinal(rec, { maxSide: 720 });
  rec.thumb = await canvasToBlob(c, 'image/jpeg', 0.85);
  rec.updated = Date.now();
  await db.putPhoto(rec);
  return rec;
}

// ── Teilen / Sichern ──

export function fileName(rec: PhotoRecord, suffix = '') {
  const d = new Date(rec.created);
  const p = (n: number) => String(n).padStart(2, '0');
  return `Motiv_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${suffix}.jpg`;
}

export async function shareBlob(blob: Blob, name: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], name, { type: blob.type || 'image/jpeg' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return 'shared';
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

export function clampCrop(r: Rect): Rect {
  const w = clamp(r.w, 0.05, 1), h = clamp(r.h, 0.05, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}
