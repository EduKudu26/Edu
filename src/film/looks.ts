// Film-Looks: eigene Presets (Namen und Abstimmung frei erfunden).
// Jeder Look ist eine reine Datenbeschreibung – der Shader setzt sie um.

import type { CurvePoints } from './curves';

export type RGB = [number, number, number];

export interface Look {
  id: string;
  name: string;
  description: string;
  curves?: { rgb?: CurvePoints; r?: CurvePoints; g?: CurvePoints; b?: CurvePoints };
  /** Anhebung der Schwarzwerte (verblasster Look) 0..0.25 */
  fade?: number;
  /** Farbsättigung (1 = unverändert) */
  saturation?: number;
  /** Wärme-Verschiebung -1..1 */
  warmth?: number;
  shadowTint?: RGB;
  shadowAmount?: number;
  highlightTint?: RGB;
  highlightAmount?: number;
  /** Schwarzweiß mit Kanalgewichten (Filter-Effekt) */
  mono?: RGB;
  grain?: number;
  grainSize?: number;
  halation?: number;
  vignette?: number;
  soften?: number;
  /** eigener Look aus einer .cube-Datei (ID der gespeicherten LUT) */
  lutId?: string;
}

export const LOOKS: Look[] = [
  {
    id: 'original',
    name: 'Original',
    description: 'Unverändert',
  },
  {
    id: 'sommerkorn',
    name: 'Sommerkorn',
    description: 'Warmer Farbfilm, hohe Empfindlichkeit, viel Korn',
    curves: {
      rgb: [[0, 0.04], [0.25, 0.22], [0.5, 0.52], [0.75, 0.8], [1, 0.97]],
      r: [[0, 0.02], [0.5, 0.53], [1, 1]],
      b: [[0, 0.06], [0.5, 0.46], [1, 0.9]],
    },
    saturation: 1.08,
    warmth: 0.25,
    shadowTint: [0.25, 0.18, 0.12], shadowAmount: 0.12,
    highlightTint: [1, 0.85, 0.6], highlightAmount: 0.1,
    grain: 0.6, grainSize: 1.6,
    halation: 0.45,
    vignette: 0.2,
  },
  {
    id: 'pfirsich',
    name: 'Pfirsich',
    description: 'Weicher Porträtfilm in Pastell, schmeichelt der Haut',
    curves: {
      rgb: [[0, 0.07], [0.3, 0.33], [0.7, 0.74], [1, 0.96]],
      r: [[0, 0.03], [0.5, 0.52], [1, 1]],
      g: [[0, 0.02], [0.5, 0.505], [1, 0.98]],
    },
    saturation: 0.86,
    warmth: 0.1,
    highlightTint: [1, 0.86, 0.82], highlightAmount: 0.12,
    shadowTint: [0.5, 0.45, 0.55], shadowAmount: 0.06,
    grain: 0.22, grainSize: 1.2,
    soften: 0.25,
    halation: 0.15,
  },
  {
    id: 'dachboden',
    name: 'Dachboden',
    description: 'Verblasster Abzug aus der Kiste, warm und milchig',
    curves: {
      rgb: [[0, 0.12], [0.35, 0.36], [0.75, 0.74], [1, 0.9]],
      b: [[0, 0.14], [0.5, 0.45], [1, 0.8]],
      g: [[0, 0.08], [1, 0.95]],
    },
    fade: 0.06,
    saturation: 0.68,
    warmth: 0.3,
    shadowTint: [0.35, 0.25, 0.15], shadowAmount: 0.15,
    highlightTint: [1, 0.93, 0.75], highlightAmount: 0.15,
    grain: 0.35, grainSize: 1.4,
    vignette: 0.4,
  },
  {
    id: 'kohle',
    name: 'Kohle',
    description: 'Kräftiges Schwarzweiß mit tiefen Schatten',
    mono: [0.32, 0.5, 0.18],
    curves: { rgb: [[0, 0], [0.22, 0.12], [0.5, 0.5], [0.78, 0.88], [1, 1]] },
    grain: 0.5, grainSize: 1.5,
    vignette: 0.3,
  },
  {
    id: 'nachtfahrt',
    name: 'Nachtfahrt',
    description: 'Kühler Kinolook mit petrolfarbenen Schatten',
    curves: {
      rgb: [[0, 0.03], [0.25, 0.2], [0.5, 0.5], [0.8, 0.83], [1, 0.97]],
      r: [[0, 0], [0.5, 0.49], [1, 1]],
      b: [[0, 0.05], [0.5, 0.52], [1, 0.95]],
    },
    saturation: 0.9,
    warmth: -0.15,
    shadowTint: [0.05, 0.35, 0.4], shadowAmount: 0.22,
    highlightTint: [1, 0.78, 0.55], highlightAmount: 0.14,
    halation: 0.3,
    grain: 0.25, grainSize: 1.2,
    vignette: 0.25,
  },
  {
    id: 'sofort',
    name: 'Sofort',
    description: 'Wie ein Sofortbild: weich, cremig, leicht grünliche Schatten',
    curves: {
      rgb: [[0, 0.1], [0.3, 0.32], [0.7, 0.75], [1, 0.95]],
      g: [[0, 0.04], [0.5, 0.51], [1, 0.98]],
      b: [[0, 0.06], [0.5, 0.48], [1, 0.88]],
    },
    fade: 0.03,
    saturation: 0.82,
    shadowTint: [0.15, 0.4, 0.35], shadowAmount: 0.14,
    highlightTint: [1, 0.95, 0.82], highlightAmount: 0.18,
    soften: 0.3,
    vignette: 0.35,
    grain: 0.2, grainSize: 1.1,
  },
  {
    id: 'silber',
    name: 'Silber',
    description: 'Sanftes, helles Schwarzweiß',
    mono: [0.3, 0.55, 0.15],
    curves: { rgb: [[0, 0.08], [0.5, 0.53], [1, 0.97]] },
    highlightTint: [1, 0.98, 0.94], highlightAmount: 0.1,
    grain: 0.25, grainSize: 1.1,
    soften: 0.1,
  },
  {
    id: 'klar',
    name: 'Klar',
    description: 'Dezent: etwas mehr Kontrast und Wärme',
    curves: { rgb: [[0, 0.01], [0.25, 0.22], [0.75, 0.79], [1, 1]] },
    saturation: 1.05,
    warmth: 0.08,
    vignette: 0.1,
    grain: 0.08,
  },
];

export function lookById(id: string, custom: Look[] = []): Look {
  return LOOKS.find((l) => l.id === id) ?? custom.find((l) => l.id === id) ?? LOOKS[0];
}

/** Manuelle Anpassungen im Editor (alle 0 = neutral). */
export interface Adjustments {
  exposure: number;   // -2..2 Blendenstufen
  contrast: number;   // -1..1
  highlights: number; // -1..1
  shadows: number;    // -1..1
  warmth: number;     // -1..1
  tint: number;       // -1..1 (positiv = magenta)
  saturation: number; // -1..1
  grain: number;      // 0..1 zusätzlich
  vignette: number;   // 0..1 zusätzlich
  sharpness: number;  // 0..1
}

export const NEUTRAL: Adjustments = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, warmth: 0, tint: 0, saturation: 0, grain: 0, vignette: 0, sharpness: 0,
};
