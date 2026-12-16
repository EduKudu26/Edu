import type { Rect } from './geometry';

export type SubjectKind = 'person' | 'face' | 'object' | 'saliency';

export interface Subject {
  box: Rect;
  kind: SubjectKind;
  label: string;
  score: number;
  /** Rohe Klasse des Objektdetektors (englisch, z. B. „cow“) */
  category?: string;
  /** Blickrichtung: -1 = schaut nach links (im Bild), +1 = nach rechts, 0 = frontal/unbekannt */
  facing?: number;
}

/** Ein Körperpunkt (MediaPipe-Pose, 33 Punkte), normalisiert. */
export interface Landmark { x: number; y: number; v: number }

export interface Horizon {
  /** Neigung der Linie in Grad. Positiv = fällt nach rechts ab (im Uhrzeigersinn). */
  angle: number;
  /** Höhe der Linie in der Bildmitte (0..1). */
  y: number;
  /** 0..1 */
  confidence: number;
}

export interface SaliencyMap {
  w: number;
  h: number;
  data: Float32Array;
  /** Summierte Flächentabelle (w+1)*(h+1) für schnelle Rechtecksummen. */
  integral: Float64Array;
  /** Stärkster Rohwert vor dem Normalisieren – klein bei gleichförmigen Bildern. */
  peak?: number;
}

export interface Thumb { w: number; h: number; data: Uint8ClampedArray }

export interface Analysis {
  /** Pixelgröße des analysierten Bildes */
  width: number;
  height: number;
  subjects: Subject[];
  poses: Landmark[][];
  horizon: Horizon | null;
  saliency: SaliencyMap | null;
  /** mittlere Helligkeit 0..1 */
  luma: number;
  /** Anteil sehr heller Pixel */
  clipped: number;
  /** Zeitpunkt in ms */
  time: number;
  /** Maske der Personensegmentierung (nur beim Scan), w*h Werte 0..1 */
  personMask?: { w: number; h: number; data: Float32Array } | null;
  /** mittlere Farbe 0..1 */
  color?: { r: number; g: number; b: number };
  /** Helligkeit oberes Drittel bzw. Bildmitte */
  topLuma?: number;
  centerLuma?: number;
  /** Mini-Farbbild (ca. 32 px) für Farbnamen von Regionen */
  thumb?: Thumb;
}
