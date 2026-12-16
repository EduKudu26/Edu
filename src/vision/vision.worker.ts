/// <reference lib="webworker" />
// Web Worker: führt die Bildanalyse aus, damit die Oberfläche flüssig bleibt.

import { VisionCore, type AnalyzeOptions } from './core';

const core = new VisionCore();
let ready: Promise<void> | null = null;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'init') {
    ready = core.init(m.base);
    try {
      await ready;
      (self as any).postMessage({ type: 'ready' });
    } catch (err) {
      (self as any).postMessage({ type: 'error', message: String((err as Error)?.message ?? err) });
    }
    return;
  }
  if (m.type === 'analyze') {
    try {
      await ready;
      const img = new ImageData(new Uint8ClampedArray(m.buffer), m.width, m.height);
      const t0 = performance.now();
      const a = await core.analyze(img, m.options as AnalyzeOptions);
      (self as any).postMessage({ type: 'result', id: m.id, analysis: a, ms: performance.now() - t0 });
    } catch (err) {
      (self as any).postMessage({ type: 'result', id: m.id, error: String((err as Error)?.message ?? err) });
    }
  }
};
