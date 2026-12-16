// Szenen-Erkennung: lädt das Modell erst bei Bedarf (nach der Motiv-Erkennung)
// und beantwortet „Was ist das für eine Szene?“ für ganze Bilder oder Ausschnitte.

import type { Rect } from '../core/geometry';
import { pickScene, sceneProbs, type SceneGuess } from '../composition/sceneLabels';

export type SceneState = 'idle' | 'loading' | 'ready' | 'error';

export class SceneEngine {
  state: SceneState = 'idle';
  error = '';
  lastMs = 0;
  busy = false;
  private worker: Worker | null = null;
  private text: Float32Array | null = null;
  private initP: Promise<void> | null = null;
  private pending = new Map<number, { resolve: (e: Float32Array) => void; reject: (e: Error) => void }>();
  private nextId = 1;

  init(): Promise<void> {
    if (this.initP) return this.initP;
    this.state = 'loading';
    this.initP = new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL('./scene.worker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => reject(new Error('Zeitüberschreitung beim Laden des Szenen-Modells')), 60000);
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') { clearTimeout(timer); this.text = m.text; this.worker = w; resolve(); }
        else if (m.type === 'error') { clearTimeout(timer); reject(new Error(m.message)); }
        else if (m.type === 'result') {
          const p = this.pending.get(m.id);
          if (!p) return;
          this.pending.delete(m.id);
          this.lastMs = m.ms ?? 0;
          if (m.error) p.reject(new Error(m.error)); else p.resolve(m.emb);
        }
      };
      w.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || 'Worker-Fehler')); };
      w.postMessage({ type: 'init', base: new URL(import.meta.env.BASE_URL, location.href).href });
    }).then(() => { this.state = 'ready'; }, (err) => {
      this.state = 'error';
      this.error = String(err?.message ?? err);
      this.worker?.terminate();
      this.worker = null;
      console.warn('Szenen-Erkennung nicht verfügbar:', err);
    });
    return this.initP;
  }

  /**
   * Wahrscheinlichkeiten je Szene für jeden Bereich (der Puffer von `img` wird übertragen).
   * Liefert null, wenn das Modell (noch) nicht bereit ist.
   */
  async probs(img: ImageData, rects: Rect[] = [{ x: 0, y: 0, w: 1, h: 1 }]): Promise<Float32Array[] | null> {
    if (this.state !== 'ready' || !this.worker || !this.text) return null;
    this.busy = true;
    try {
      const id = this.nextId++;
      const p = new Promise<Float32Array>((resolve, reject) => this.pending.set(id, { resolve, reject }));
      this.worker.postMessage({ type: 'embed', id, buffer: img.data.buffer, width: img.width, height: img.height, rects }, [img.data.buffer]);
      const emb = await p;
      return rects.map((_, i) => sceneProbs(emb.subarray(i * 512, (i + 1) * 512), this.text!));
    } finally {
      this.busy = false;
    }
  }

  async classify(img: ImageData, rects?: Rect[]): Promise<(SceneGuess | null)[] | null> {
    const p = await this.probs(img, rects);
    return p ? p.map((x) => pickScene(x)) : null;
  }
}

export const scenes = new SceneEngine();
