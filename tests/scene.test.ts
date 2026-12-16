import { describe, expect, test } from 'vitest';
import { pickScene, SCENE_COUNT, SCENES, sceneProbs, SceneSmoother } from '../src/composition/sceneLabels';
import { toTensor } from '../src/vision/scenePrep';
import { sceneProposal } from '../src/composition/discover';

const idx = (id: string) => SCENES.find((s) => s.id === id)!.index;
const probsWith = (peaks: Record<number, number>) => {
  const p = new Float32Array(SCENE_COUNT).fill(0.001);
  for (const [k, v] of Object.entries(peaks)) p[Number(k)] = v;
  return p;
};

describe('Szenen-Namen', () => {
  test('Text-Vektoren passen zur Szenen-Liste', async () => {
    const { statSync } = await import('fs' as string);
    expect(statSync('public/models/scene_text.bin').size).toBe(SCENE_COUNT * 512 * 4);
    expect(SCENES.every((s) => s.name && s.tip)).toBe(true);
  });

  test('Softmax über Ähnlichkeiten: gleicher Vektor gewinnt klar', () => {
    const text = new Float32Array(3 * 512);
    text[0] = 1; text[512 + 1] = 1; text[1024 + 2] = 1;
    const img = new Float32Array(512); img[1] = 2; // nicht normiert – wird normiert
    const p = sceneProbs(img, text);
    expect(p[1]).toBeGreaterThan(0.99);
    expect(p[0] + p[1] + p[2]).toBeCloseTo(1, 5);
  });

  test('Unsicher oder „Unklar“ → kein Name', () => {
    expect(pickScene(probsWith({ [idx('beach')]: 0.2 }))).toBeNull();
    expect(pickScene(probsWith({ [SCENE_COUNT - 1]: 0.8 }))).toBeNull();
    expect(pickScene(probsWith({ [idx('staircase')]: 0.7 }))?.name).toBe('Treppe');
  });

  test('Glättung: kein Springen bei einem Ausreißer', () => {
    const sm = new SceneSmoother();
    const facade = probsWith({ [idx('glass_facade')]: 0.8 });
    expect(sm.update(facade)?.name).toBe('Glasfassade');
    sm.update(facade);
    expect(sm.update(probsWith({ [idx('sky')]: 0.8 }))?.name).toBe('Glasfassade');
    let last = null;
    for (let i = 0; i < 4; i++) last = sm.update(probsWith({ [idx('sky')]: 0.8 }));
    expect(last?.name).toBe('Wolkenhimmel');
  });
});

describe('Bildvorbereitung', () => {
  test('quadratischer Ausschnitt aus der Mitte, Werte 0..1, CHW', () => {
    const W = 40, H = 20, d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4; d[i] = x < 20 ? 255 : 0; d[i + 1] = 0; d[i + 2] = 255; d[i + 3] = 255;
    }
    const t = toTensor({ width: W, height: H, data: d }, undefined, 8);
    expect(t.length).toBe(3 * 64);
    // Mitte 20×20 (x 10..30): linke Hälfte rot, rechte nicht; Blau überall 1
    expect(t[0]).toBeCloseTo(1, 3);
    expect(t[7]).toBeCloseTo(0, 3);
    expect(t[128 + 5]).toBeCloseTo(1, 3);
    expect(t[64 + 3]).toBe(0);
  });
});

describe('Szenen-Vorschlag', () => {
  test('ganze Szene ohne Motiv ergibt einen gültigen Ausschnitt', () => {
    const p = sceneProposal({ subjects: [], horizon: null, saliency: null }, { aspect: 3 / 4, imgAspect: 3 / 4, maxZoom: 5 }, 'Treppe');
    expect(p.label).toBe('Treppe');
    expect(p.crop.x).toBeGreaterThanOrEqual(0);
    expect(p.crop.x + p.crop.w).toBeLessThanOrEqual(1.0001);
    expect(p.zoom).toBeGreaterThanOrEqual(1);
  });
});
