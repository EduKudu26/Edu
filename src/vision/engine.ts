// Schnittstelle zur Bildanalyse: bevorzugt im Web Worker, sonst im Hauptthread.

import type { Analysis } from '../core/types';
import type { AnalyzeOptions } from './core';

export type EngineState = 'idle' | 'loading' | 'ready' | 'error';

function baseUrl(): string {
  return new URL(import.meta.env.BASE_URL, location.href).href;
}

export class VisionEngine {
  state: EngineState = 'idle';
  error = '';
  mode: 'worker' | 'main' | '' = '';
  lastMs = 0;
  private worker: Worker | null = null;
  private main: import('./core').VisionCore | null = null;
  private pending = new Map<number, { resolve: (a: Analysis) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private initP: Promise<void> | null = null;
  busy = false;

  init(): Promise<void> {
    if (this.initP) return this.initP;
    this.state = 'loading';
    this.initP = this.initWorker()
      .catch((err) => {
        console.warn('Worker-Analyse nicht verfügbar, nutze Hauptthread:', err);
        this.worker?.terminate();
        this.worker = null;
        return this.initMain();
      })
      .then(() => { this.state = 'ready'; })
      .catch((err) => {
        this.state = 'error';
        this.error = String(err?.message ?? err);
        throw err;
      });
    return this.initP;
  }

  private initWorker(): Promise<void> {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => reject(new Error('Zeitüberschreitung beim Laden der Modelle')), 45000);
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') { clearTimeout(timer); this.worker = w; this.mode = 'worker'; resolve(); }
        else if (m.type === 'error') { clearTimeout(timer); reject(new Error(m.message)); }
        else if (m.type === 'result') {
          const p = this.pending.get(m.id);
          if (!p) return;
          this.pending.delete(m.id);
          this.lastMs = m.ms ?? 0;
          if (m.error) p.reject(new Error(m.error)); else p.resolve(m.analysis);
        }
      };
      w.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || 'Worker-Fehler')); };
      w.postMessage({ type: 'init', base: baseUrl() });
    });
  }

  private async initMain() {
    const { VisionCore } = await import('./core');
    this.main = new VisionCore();
    await this.main.init(baseUrl());
    this.mode = 'main';
  }

  /** Analysiert ein (kleines) Bild. Der Puffer von `img` wird übertragen. */
  async analyze(img: ImageData, options: AnalyzeOptions = {}): Promise<Analysis> {
    await this.init();
    this.busy = true;
    try {
      if (this.worker) {
        const id = this.nextId++;
        const p = new Promise<Analysis>((resolve, reject) => this.pending.set(id, { resolve, reject }));
        this.worker.postMessage(
          { type: 'analyze', id, buffer: img.data.buffer, width: img.width, height: img.height, options },
          [img.data.buffer],
        );
        return await p;
      }
      const t0 = performance.now();
      const a = await this.main!.analyze(img, options);
      this.lastMs = performance.now() - t0;
      return a;
    } finally {
      this.busy = false;
    }
  }
}

export const vision = new VisionEngine();

/** Zeichnet eine Bildquelle verkleinert und liefert die Pixel. */
export function grabPixels(
  src: CanvasImageSource, sw: number, sh: number, maxSide: number,
  crop?: { x: number; y: number; w: number; h: number },
): ImageData {
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const w0 = sw * c.w, h0 = sh * c.h;
  const s = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * s)), h = Math.max(1, Math.round(h0 * s));
  const cv = grabCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, c.x * sw, c.y * sh, w0, h0, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

let _grab: HTMLCanvasElement | null = null;
function grabCanvas(w: number, h: number) {
  _grab ??= document.createElement('canvas');
  if (_grab.width !== w) _grab.width = w;
  if (_grab.height !== h) _grab.height = h;
  return _grab;
}
