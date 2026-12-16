// Zeichnet Rahmen, Bildunterschrift, Datumsstempel und das Story-Format.

import { fitPixels, formatDate, layoutPrint, type PrintLayout, type PrintSettings } from './layout';

type Ctx = CanvasRenderingContext2D;

export const FONT_HAND = '"Caveat", "Bradley Hand", cursive';
export const FONT_TYPE = '"Special Elite", "American Typewriter", "Courier New", monospace';

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// ── Sieben-Segment-Ziffern (wie bei alten Kompaktkameras) ──
//    a
//  f   b
//    g
//  e   c
//    d
const SEGMENTS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd',
  '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', '-': 'g',
};

function segPath(ctx: Ctx, x: number, y: number, len: number, t: number, horizontal: boolean) {
  const h = t / 2;
  ctx.beginPath();
  if (horizontal) {
    ctx.moveTo(x, y); ctx.lineTo(x + h, y - h); ctx.lineTo(x + len - h, y - h);
    ctx.lineTo(x + len, y); ctx.lineTo(x + len - h, y + h); ctx.lineTo(x + h, y + h);
  } else {
    ctx.moveTo(x, y); ctx.lineTo(x + h, y + h); ctx.lineTo(x + h, y + len - h);
    ctx.lineTo(x, y + len); ctx.lineTo(x - h, y + len - h); ctx.lineTo(x - h, y + h);
  }
  ctx.closePath();
  ctx.fill();
}

/** Breite eines Zeichens relativ zur Ziffernhöhe. */
function charWidth(ch: string, size: number) {
  if (ch === ' ') return size * 0.32;
  if (ch === "'" || ch === '.') return size * 0.28;
  return size * 0.62;
}

export function measureSegments(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, size) + size * 0.12;
  return w - size * 0.12;
}

function drawSegmentText(ctx: Ctx, text: string, x: number, y: number, size: number) {
  const t = size * 0.13; // Segmentdicke
  const sl = size * 0.5 - t * 0.3; // Segmentlänge
  let cx = x;
  for (const ch of text) {
    const cw = charWidth(ch, size);
    // leichte Schrägstellung wie bei echten Anzeigen
    ctx.save();
    ctx.translate(cx, y);
    ctx.transform(1, 0, -0.08, 1, 0, 0);
    if (ch === "'") {
      ctx.fillRect(cw * 0.35, 0, t * 0.8, size * 0.3);
    } else if (ch === '.') {
      ctx.fillRect(cw * 0.3, size - t, t, t);
    } else if (SEGMENTS[ch]) {
      const segs = SEGMENTS[ch];
      const left = t * 0.6, right = cw - t * 0.6;
      const top = t * 0.6, mid = size / 2, bot = size - t * 0.6;
      const gap = t * 0.15;
      const hl = right - left - gap * 2;
      if (segs.includes('a')) segPath(ctx, left + gap, top, hl, t, true);
      if (segs.includes('g')) segPath(ctx, left + gap, mid, hl, t, true);
      if (segs.includes('d')) segPath(ctx, left + gap, bot, hl, t, true);
      if (segs.includes('f')) segPath(ctx, left, top + gap, sl, t, false);
      if (segs.includes('b')) segPath(ctx, right, top + gap, sl, t, false);
      if (segs.includes('e')) segPath(ctx, left, mid + gap, sl, t, false);
      if (segs.includes('c')) segPath(ctx, right, mid + gap, sl, t, false);
    }
    ctx.restore();
    cx += cw + size * 0.12;
  }
}

/** Orangefarbener Datumsstempel mit leichtem Glühen. */
export function drawDateStamp(ctx: Ctx, text: string, right: number, bottom: number, size: number) {
  const w = measureSegments(text, size);
  const x = right - w, y = bottom - size;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.shadowColor = 'rgba(255, 120, 30, 0.9)';
  ctx.shadowBlur = size * 0.45;
  ctx.fillStyle = 'rgba(255, 150, 60, 0.95)';
  drawSegmentText(ctx, text, x, y, size);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255, 196, 120, 0.85)';
  drawSegmentText(ctx, text, x, y, size);
  ctx.restore();
}

let paperPattern: HTMLCanvasElement | null = null;
/** Feine Papierstruktur (Fasern + Körnung), einmal erzeugt und gekachelt. */
function paperTexture(): HTMLCanvasElement {
  if (paperPattern) return paperPattern;
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(s, s);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < s * s; i++) {
    const v = 128 + (rnd() - 0.5) * 40;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.globalAlpha = 0.18;
  ctx.strokeStyle = '#555';
  for (let i = 0; i < 90; i++) {
    ctx.lineWidth = 0.3 + rnd() * 0.6;
    ctx.beginPath();
    const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI, l = 6 + rnd() * 20;
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + rnd() * 3, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
    ctx.stroke();
  }
  paperPattern = c;
  return c;
}

function frameColors(style: PrintSettings['style']) {
  switch (style) {
    case 'galerie': return { paper: '#fbfaf7', ink: '#2b2925' };
    case 'papier': return { paper: '#f3ecdf', ink: '#3a332a' };
    case 'sofort': return { paper: '#f7f5ef', ink: '#2e2c29' };
    default: return { paper: '#000', ink: '#fff' };
  }
}

export interface PrintInfo {
  date: number;
  /** z. B. „3:4 · 2×“ */
  meta?: string;
}

/**
 * Zeichnet den fertigen Abzug. `photo` ist das bereits bearbeitete Foto.
 * Gibt eine neue Leinwand zurück (begrenzt auf iOS-taugliche Größe).
 */
export function renderPrint(
  photo: CanvasImageSource, pw: number, ph: number, s: PrintSettings, info: PrintInfo, maxPixels = 16_000_000,
): { canvas: HTMLCanvasElement; layout: PrintLayout } {
  const full = layoutPrint(pw, ph, s);
  const fit = fitPixels(full.width, full.height, maxPixels);
  const k = fit.scale;
  const L = layoutPrint(Math.round(pw * k), Math.round(ph * k), s);
  const c = makeCanvas(L.width, L.height);
  const ctx = c.getContext('2d')!;
  const col = frameColors(s.style);

  if (s.style !== 'ohne') {
    ctx.fillStyle = col.paper;
    ctx.fillRect(0, 0, L.width, L.height);
    if (s.style === 'papier' || s.style === 'sofort') {
      ctx.save();
      ctx.globalAlpha = s.style === 'papier' ? 0.11 : 0.06;
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = ctx.createPattern(paperTexture(), 'repeat')!;
      ctx.fillRect(0, 0, L.width, L.height);
      ctx.restore();
      // leicht abgedunkelte Kanten wie bei einem echten Abzug
      const g = ctx.createRadialGradient(L.width / 2, L.height / 2, Math.min(L.width, L.height) * 0.3, L.width / 2, L.height / 2, Math.max(L.width, L.height) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, s.style === 'papier' ? 'rgba(90,60,20,0.12)' : 'rgba(0,0,0,0.05)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, L.width, L.height);
    }
  }

  ctx.drawImage(photo, L.photo.x, L.photo.y, L.photo.w, L.photo.h);

  if (s.style === 'papier' || s.style === 'sofort') {
    // feine Kante, als wäre das Bild in das Papier eingelassen
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = Math.max(1, L.photo.w * 0.0015);
    ctx.strokeRect(L.photo.x, L.photo.y, L.photo.w, L.photo.h);
    ctx.restore();
  }

  if (L.date) {
    drawDateStamp(ctx, formatDate(info.date, s.dateFormat), L.date.right, L.date.bottom, L.date.size);
  }

  if (L.text) {
    const base = Math.min(L.photo.w, L.photo.h);
    const ink = s.style === 'ohne' ? '#fff' : col.ink;
    ctx.save();
    if (s.style === 'ohne') { ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = base * 0.01; }
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    const cap = s.caption.trim();
    const sub = [s.location.trim(), s.showMeta ? info.meta ?? '' : ''].filter(Boolean).join('  ·  ');
    const capSize = s.captionFont === 'hand' ? base * 0.075 : base * 0.05;
    const subSize = base * 0.03;
    const t = L.text;
    const centered = s.style === 'sofort';
    ctx.textAlign = centered ? 'center' : 'left';
    const x = centered ? t.x + t.w / 2 : t.x + (s.style === 'ohne' ? 0 : base * 0.01);
    if (cap) {
      ctx.font = `${capSize}px ${s.captionFont === 'hand' ? FONT_HAND : FONT_TYPE}`;
      const cy = sub ? t.y + t.h * 0.38 : t.y + t.h * 0.5;
      fitText(ctx, cap, x, cy, t.w);
    }
    if (sub) {
      ctx.font = `${subSize}px ${FONT_TYPE}`;
      ctx.globalAlpha = 0.7;
      const sy = cap ? t.y + t.h * 0.8 : t.y + t.h * 0.5;
      fitText(ctx, sub, x, sy, t.w);
    }
    ctx.restore();
  }
  return { canvas: c, layout: L };
}

function fitText(ctx: Ctx, text: string, x: number, y: number, maxW: number) {
  let t = text;
  while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -2) + '…';
  ctx.fillText(t, x, y);
}

/**
 * Story-Format 9:16: Abzug mittig auf ruhigem Hintergrund mit weichem Schatten.
 */
export function renderStory(print: HTMLCanvasElement, background = '#e9e2d6', width = 1440): HTMLCanvasElement {
  const H = Math.round(width * 16 / 9);
  const c = makeCanvas(width, H);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, H);
  const maxW = width * 0.82, maxH = H * 0.7;
  const s = Math.min(maxW / print.width, maxH / print.height);
  const w = print.width * s, h = print.height * s;
  ctx.save();
  ctx.translate(width / 2, H / 2);
  ctx.rotate(-0.012);
  ctx.shadowColor = 'rgba(40, 30, 20, 0.28)';
  ctx.shadowBlur = width * 0.04;
  ctx.shadowOffsetY = width * 0.012;
  ctx.drawImage(print, -w / 2, -h / 2, w, h);
  ctx.restore();
  return c;
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', quality = 0.92): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export fehlgeschlagen'))), type, quality));
}
