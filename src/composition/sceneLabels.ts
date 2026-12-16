// Szenen-Namen: aus den Ähnlichkeiten zwischen Bild und den festen
// Szenen-Beschreibungen (scenes.json) die passende Szene wählen.

import data from './scenes.json';

export interface SceneDef { index: number; id: string; name: string; tip: string }
export interface SceneGuess { id: string; name: string; tip: string; prob: number }

const ALL = data.scenes as { id?: string; name?: string; tip?: string; prompts: string[] }[];
/** Anzahl aller Einträge (auch der „Unklar“-Fänger) – so viele Zeilen hat scene_text.bin. */
export const SCENE_COUNT = ALL.length;
export const SCENES: SceneDef[] = ALL.flatMap((s, index) => (s.name ? [{ index, id: s.id!, name: s.name, tip: s.tip ?? '' }] : []));
const BY_INDEX = new Map(SCENES.map((s) => [s.index, s]));

/** Szenen, die auch als Name für einen Detail-Ausschnitt taugen. */
export const DETAIL_SCENES = new Set([
  'glass_facade', 'old_facade', 'staircase', 'graffiti', 'neon', 'shop', 'reflection', 'window', 'door',
  'flowers', 'plant', 'food', 'drink', 'pattern', 'shadow', 'art', 'church', 'bridge', 'skyscraper', 'waterfall',
]);

/** Wahrscheinlichkeiten aus normierten Bild- und Textvektoren (wie CLIP: Softmax über 100·cos). */
export function sceneProbs(image: Float32Array, text: Float32Array, dim = 512): Float32Array {
  const n = text.length / dim;
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += image[i] * image[i];
  norm = Math.sqrt(norm) || 1;
  const logits = new Float32Array(n);
  let max = -Infinity;
  for (let k = 0; k < n; k++) {
    let d = 0;
    for (let i = 0; i < dim; i++) d += image[i] * text[k * dim + i];
    logits[k] = (100 * d) / norm;
    if (logits[k] > max) max = logits[k];
  }
  let sum = 0;
  for (let k = 0; k < n; k++) { logits[k] = Math.exp(logits[k] - max); sum += logits[k]; }
  for (let k = 0; k < n; k++) logits[k] /= sum;
  return logits;
}

/** Beste Szene – oder null, wenn ein „Unklar“-Eintrag gewinnt oder das Modell unsicher ist. */
export function pickScene(probs: ArrayLike<number>, minProb = 0.3): SceneGuess | null {
  let best = 0;
  for (let k = 1; k < probs.length; k++) if (probs[k] > probs[best]) best = k;
  const s = BY_INDEX.get(best);
  if (!s || probs[best] < minProb) return null;
  return { id: s.id, name: s.name, tip: s.tip, prob: probs[best] };
}

/**
 * Glättet die Szene über mehrere Messungen, damit der Name nicht springt:
 * gleitender Mittelwert der Wahrscheinlichkeiten, ein neuer Name erst, wenn
 * er sich klar durchsetzt.
 */
export class SceneSmoother {
  private avg: Float32Array | null = null;
  current: SceneGuess | null = null;

  constructor(private alpha = 0.5) {}

  update(probs: Float32Array): SceneGuess | null {
    if (!this.avg || this.avg.length !== probs.length) this.avg = Float32Array.from(probs);
    else for (let k = 0; k < probs.length; k++) this.avg[k] += (probs[k] - this.avg[k]) * this.alpha;
    const next = pickScene(this.avg, this.current ? 0.25 : 0.35);
    if (!next) { this.current = null; return null; }
    // Wechsel nur mit klarem Vorsprung gegenüber der bisherigen Szene
    if (this.current && next.id !== this.current.id) {
      const cur = SCENES.find((s) => s.id === this.current!.id)!;
      if (next.prob < this.avg[cur.index] * 1.3) return this.current;
    }
    this.current = next;
    return next;
  }

  reset() { this.avg = null; this.current = null; }
}
