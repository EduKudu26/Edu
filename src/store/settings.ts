// Einstellungen – lokal im Browser gespeichert (localStorage).

import { DEFAULT_WEIGHTS, type GuideMode, type Weights } from '../composition/scoring';
import { DEFAULT_PRINT, type PrintSettings } from '../print/layout';

export type AspectId = '3:4' | '1:1' | '4:5' | '9:16' | '16:9';
export type GridId = 'aus' | 'drittel' | 'gold' | 'kreuz' | 'diagonal';

export const ASPECTS: Record<AspectId, number> = {
  '3:4': 3 / 4, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16, '16:9': 16 / 9,
};

export interface Settings {
  aspect: AspectId;
  grid: GridId;
  guideMode: GuideMode;
  weights: Weights;
  sound: boolean;
  autoShutter: boolean;
  /** Beim Öffnen der Kamera direkt „Entdecken“ starten */
  autoExplore: boolean;
  /** Szenen benennen (Glasfassade, Treppe …) – nutzt das Szenen-Modell */
  sceneNames: boolean;
  mirrorFront: boolean;
  liveLook: string | null;
  levelInvert: boolean;
  showLevel: boolean;
  lastLook: string;
  lastIntensity: number;
  print: PrintSettings;
  welcomed: boolean;
  installHintShown: boolean;
  /** Zeigt Diagnose-Infos (Auflösung, Analysezeit) */
  debug: boolean;
}

const DEFAULTS: Settings = {
  aspect: '3:4',
  grid: 'drittel',
  guideMode: 'thirds',
  weights: { ...DEFAULT_WEIGHTS },
  sound: true,
  autoShutter: false,
  autoExplore: true,
  sceneNames: true,
  mirrorFront: true,
  liveLook: null,
  levelInvert: false,
  showLevel: true,
  lastLook: 'sommerkorn',
  lastIntensity: 0.85,
  print: { ...DEFAULT_PRINT },
  welcomed: false,
  installHintShown: false,
  debug: false,
};

const KEY = 'motiv.settings.v1';

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const s = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULTS),
      ...s,
      weights: { ...DEFAULT_WEIGHTS, ...(s.weights ?? {}) },
      print: { ...DEFAULT_PRINT, ...(s.print ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const settings: Settings = load();

const listeners = new Set<() => void>();
export function onSettings(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }

export function save(patch: Partial<Settings> = {}) {
  Object.assign(settings, patch);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* voll – ignorieren */ }
  listeners.forEach((f) => f());
}

export function resetWeights() {
  save({ weights: { ...DEFAULT_WEIGHTS } });
}
