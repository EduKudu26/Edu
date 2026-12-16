/// <reference lib="webworker" />
// Eigener Worker für das Szenen-Modell, damit die Motiv-Erkennung nicht wartet.
// Läuft komplett lokal: Laufzeit (WASM) und Modell kommen mit der App.

import { toTensor } from './scenePrep';

type Ort = typeof import('onnxruntime-web/wasm');
let ort: Ort | null = null;
let session: import('onnxruntime-web/wasm').InferenceSession | null = null;
let text: Float32Array | null = null;
let ready: Promise<void> | null = null;
const SIZE = 256;

async function init(base: string) {
  ort = await import('onnxruntime-web/wasm');
  // Die WASM-Laufzeit bindet Vite als Datei der App ein (kein CDN)
  ort.env.wasm.numThreads = 1; // GitHub Pages erlaubt keine geteilten Threads
  const [model, vec] = await Promise.all([
    fetch(base + 'models/scene_s0.onnx').then((r) => { if (!r.ok) throw new Error('Szenen-Modell fehlt'); return r.arrayBuffer(); }),
    fetch(base + 'models/scene_text.bin').then((r) => { if (!r.ok) throw new Error('Szenen-Liste fehlt'); return r.arrayBuffer(); }),
  ]);
  session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  text = new Float32Array(vec);
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'init') {
    ready = init(m.base);
    try { await ready; (self as any).postMessage({ type: 'ready', text }); }
    catch (err) { (self as any).postMessage({ type: 'error', message: String((err as Error)?.message ?? err) }); }
    return;
  }
  if (m.type === 'embed') {
    try {
      await ready;
      const img = { width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) };
      const rects = m.rects as { x: number; y: number; w: number; h: number }[];
      const n = rects.length, plane = 3 * SIZE * SIZE;
      const input = new Float32Array(n * plane);
      rects.forEach((r, i) => toTensor(img, r, SIZE, input.subarray(i * plane, (i + 1) * plane)));
      const t0 = performance.now();
      const out = await session!.run({ pixel_values: new ort!.Tensor('float32', input, [n, 3, SIZE, SIZE]) });
      const emb = out.image_embeds.data as Float32Array;
      (self as any).postMessage({ type: 'result', id: m.id, emb, ms: performance.now() - t0 });
    } catch (err) {
      (self as any).postMessage({ type: 'result', id: m.id, error: String((err as Error)?.message ?? err) });
    }
  }
};
