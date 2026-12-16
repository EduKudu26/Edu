// Layout der Print-Rahmen (reine Berechnung, ohne Zeichnen – gut testbar).

export type FrameStyle = 'galerie' | 'papier' | 'sofort' | 'ohne';
export type CaptionFont = 'hand' | 'schreibmaschine';
export type DateFormat = 'retro' | 'punkt' | 'iso';

export interface PrintSettings {
  style: FrameStyle;
  caption: string;
  captionFont: CaptionFont;
  dateStamp: boolean;
  dateFormat: DateFormat;
  location: string;
  showMeta: boolean;
}

export const DEFAULT_PRINT: PrintSettings = {
  style: 'galerie',
  caption: '',
  captionFont: 'hand',
  dateStamp: true,
  dateFormat: 'retro',
  location: '',
  showMeta: false,
};

export const FRAME_NAMES: Record<FrameStyle, string> = {
  galerie: 'Galerie-Weiß',
  papier: 'Papierabzug',
  sofort: 'Sofortbild',
  ohne: 'Ohne Rahmen',
};

export interface Box { x: number; y: number; w: number; h: number }

export interface PrintLayout {
  width: number;
  height: number;
  photo: Box;
  /** Bereich für Bildunterschrift / Metadaten (auf dem Rand) */
  text: Box | null;
  /** Position des Datumsstempels (unten rechts im Foto), Ziffernhöhe */
  date: { right: number; bottom: number; size: number } | null;
}

/** Abstände relativ zur Fotobreite (bzw. kürzeren Seite) */
export function layoutPrint(pw: number, ph: number, s: PrintSettings): PrintLayout {
  const base = Math.min(pw, ph);
  const hasText = !!(s.caption.trim() || s.location.trim() || s.showMeta);
  let side = 0, top = 0, bottom = 0;
  switch (s.style) {
    case 'galerie':
      side = top = Math.round(base * 0.08);
      bottom = Math.round(base * (hasText ? 0.2 : 0.08));
      break;
    case 'papier':
      side = top = Math.round(base * 0.055);
      bottom = Math.round(base * (hasText ? 0.17 : 0.055));
      break;
    case 'sofort':
      side = top = Math.round(base * 0.065);
      bottom = Math.round(base * 0.3);
      break;
    case 'ohne':
      break;
  }
  const width = pw + side * 2;
  const height = ph + top + bottom;
  const photo = { x: side, y: top, w: pw, h: ph };
  let text: Box | null = null;
  if (s.style === 'ohne') {
    if (hasText) text = { x: Math.round(base * 0.05), y: ph - Math.round(base * 0.16), w: pw - Math.round(base * 0.1), h: Math.round(base * 0.12) };
  } else if (bottom > top && hasText) {
    text = { x: side, y: top + ph + Math.round(bottom * 0.12), w: pw, h: Math.round(bottom * 0.76) };
  }
  const date = s.dateStamp
    ? { right: side + pw - Math.round(base * 0.05), bottom: top + ph - Math.round(base * 0.045), size: Math.max(10, Math.round(base * 0.042)) }
    : null;
  return { width, height, photo, text, date };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Datumstext im gewählten Format, z. B. „9 05 '26“. */
export function formatDate(t: number | Date, f: DateFormat): string {
  const d = new Date(t);
  const day = d.getDate(), mon = d.getMonth() + 1, yr = d.getFullYear();
  switch (f) {
    case 'retro': return `${day} ${pad(mon)} '${String(yr).slice(2)}`;
    case 'punkt': return `${pad(day)}.${pad(mon)}.${yr}`;
    case 'iso': return `${String(yr).slice(2)} ${pad(mon)} ${pad(day)}`;
  }
}

/** Passt ein Bild in eine maximale Pixelzahl (iOS-Safari begrenzt Canvas-Flächen). */
export function fitPixels(w: number, h: number, maxPixels = 16_000_000, maxSide = 4096): { w: number; h: number; scale: number } {
  let s = Math.min(1, maxSide / Math.max(w, h));
  if (w * h * s * s > maxPixels) s = Math.sqrt(maxPixels / (w * h));
  return { w: Math.max(1, Math.floor(w * s)), h: Math.max(1, Math.floor(h * s)), scale: s };
}
