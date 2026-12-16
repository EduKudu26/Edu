import { describe, expect, test } from 'vitest';
import { autoZoom, clusterSubjects, discover, fitZoom } from '../src/composition/discover';
import { coverage } from '../src/core/geometry';
import { cutByTile, fromTile, mergeDetections, tileRects } from '../src/vision/tiles';
import type { Subject } from '../src/core/types';

const cow = (x: number, y: number, w = 0.04, h = 0.03): Subject =>
  ({ box: { x, y, w, h }, kind: 'object', label: 'Kuh', category: 'cow', score: 0.7 });

describe('Entdecken', () => {
  test('zwei nahe Kühe werden zu einer Gruppe, ein Auto weit weg nicht', () => {
    const car: Subject = { box: { x: 0.1, y: 0.7, w: 0.1, h: 0.06 }, kind: 'object', label: 'Auto', category: 'car', score: 0.8 };
    const cl = clusterSubjects([cow(0.6, 0.5), cow(0.66, 0.51), car]);
    expect(cl).toHaveLength(2);
    expect(cl.find((c) => c.members.length === 2)?.label).toBe('Kühe');
  });

  test('kleines, weit entferntes Tier ergibt einen Vorschlag mit deutlichem Zoom', () => {
    const p = discover({ subjects: [cow(0.62, 0.55)], horizon: null, saliency: null },
      { aspect: 3 / 4, imgAspect: 3 / 4, maxZoom: 8 });
    expect(p).toHaveLength(1);
    expect(p[0].zoom).toBeGreaterThan(3);
    expect(p[0].zoom).toBeLessThanOrEqual(8.001);
    // das Motiv liegt komplett im Vorschlag
    expect(coverage(p[0].subject, p[0].crop)).toBeGreaterThan(0.95);
  });

  test('Tiere werden vor Alltagsgegenständen vorgeschlagen', () => {
    const bottle: Subject = { box: { x: 0.2, y: 0.6, w: 0.08, h: 0.15 }, kind: 'object', label: 'Flasche', category: 'bottle', score: 0.9 };
    const p = discover({ subjects: [bottle, cow(0.7, 0.4)], horizon: null, saliency: null },
      { aspect: 3 / 4, imgAspect: 3 / 4, maxZoom: 8 });
    expect(p[0].label).toBe('Kuh');
  });

  test('Vorschlag bleibt im Bild', () => {
    const p = discover({ subjects: [cow(0.95, 0.02)], horizon: null, saliency: null },
      { aspect: 3 / 4, imgAspect: 3 / 4, maxZoom: 8 })[0];
    expect(p.crop.x).toBeGreaterThanOrEqual(0);
    expect(p.crop.y).toBeGreaterThanOrEqual(0);
    expect(p.crop.x + p.crop.w).toBeLessThanOrEqual(1.0001);
    expect(p.crop.y + p.crop.h).toBeLessThanOrEqual(1.0001);
  });
});

describe('Auto-Zoom', () => {
  const target = { x: 0.45, y: 0.45, w: 0.1, h: 0.1 };
  test('mittiges Ziel → Zoom füllt den Sucher', () => {
    expect(fitZoom(target, 1, 1)).toBeCloseTo(10);
    expect(autoZoom(target, 1, 1, 8)).toBeCloseTo(8);
  });
  test('Ziel am Rand → kaum Zoom; je mittiger, desto mehr', () => {
    const far = autoZoom({ ...target, x: 0.85 }, 1, 1, 8);
    const near = autoZoom({ ...target, x: 0.6 }, 1, 1, 8);
    expect(far).toBeLessThan(1.5);
    expect(near).toBeGreaterThan(far);
    expect(near).toBeLessThan(8);
  });
});

describe('Kacheln', () => {
  test('Kacheln decken das ganze Bild ab', () => {
    const t = tileRects();
    for (const [x, y] of [[0.01, 0.01], [0.99, 0.01], [0.5, 0.5], [0.01, 0.99], [0.99, 0.99]]) {
      expect(t.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)).toBe(true);
    }
  });
  test('an der inneren Kachelkante abgeschnittene Box wird erkannt', () => {
    const tile = tileRects()[0]; // oben links, innere Kanten rechts und unten
    expect(cutByTile(fromTile({ x: 0.9, y: 0.2, w: 0.1, h: 0.1 }, tile), tile)).toBe(true);
    expect(cutByTile(fromTile({ x: 0, y: 0.2, w: 0.1, h: 0.1 }, tile), tile)).toBe(false); // Bildrand
    expect(cutByTile(fromTile({ x: 0.4, y: 0.4, w: 0.1, h: 0.1 }, tile), tile)).toBe(false);
  });
  test('doppelte Erkennungen aus mehreren Kacheln werden zusammengeführt', () => {
    const a = cow(0.5, 0.5), b = { ...cow(0.505, 0.5), score: 0.5 }, c = cow(0.1, 0.1);
    const m = mergeDetections([b, a, c]);
    expect(m).toHaveLength(2);
    expect(m[0].score).toBe(0.7);
  });
});

import { colorAdjective, lightComment } from '../src/composition/light';
import { computeSaliency } from '../src/vision/saliency';

describe('Details und Licht', () => {
  test('großes Auto bekommt zusätzlich einen Detail-Vorschlag', () => {
    const W = 64, H = 64, d = new Uint8ClampedArray(W * H * 4).fill(120);
    // heller Fleck (Scheinwerfer) im Auto
    for (let y = 40; y < 46; y++) for (let x = 20; x < 28; x++) { const i = (y * W + x) * 4; d[i] = 255; d[i + 1] = 250; d[i + 2] = 230; }
    for (let i = 3; i < d.length; i += 4) d[i] = 255;
    const sal = computeSaliency({ width: W, height: H, data: d });
    const car: Subject = { box: { x: 0.15, y: 0.45, w: 0.7, h: 0.35 }, kind: 'object', label: 'Auto', category: 'car', score: 0.9 };
    const p = discover({ subjects: [car], horizon: null, saliency: sal }, { aspect: 3 / 4, imgAspect: 1, maxZoom: 5 });
    expect(p.some((x) => x.label === 'Auto-Detail')).toBe(true);
  });

  test('ohne erkanntes Objekt: auffälliger Bereich mit Farbname', () => {
    const W = 64, H = 64, d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { d[i * 4] = 90; d[i * 4 + 1] = 110; d[i * 4 + 2] = 130; d[i * 4 + 3] = 255; }
    for (let y = 20; y < 32; y++) for (let x = 36; x < 46; x++) { const i = (y * W + x) * 4; d[i] = 220; d[i + 1] = 30; d[i + 2] = 30; }
    const sal = computeSaliency({ width: W, height: H, data: d });
    const p = discover({ subjects: [], horizon: null, saliency: sal, thumb: { w: W, h: H, data: d } }, { aspect: 3 / 4, imgAspect: 1, maxZoom: 5 });
    expect(p[0]?.label).toBe('Rotes Detail');
  });

  test('Farbnamen', () => {
    const one = (r: number, g: number, b: number) => ({ w: 1, h: 1, data: new Uint8ClampedArray([r, g, b, 255]) });
    const all = { x: 0, y: 0, w: 1, h: 1 };
    expect(colorAdjective(one(30, 80, 210), all)).toBe('Blaues');
    expect(colorAdjective(one(240, 240, 240), all)).toBe('Helles');
    expect(colorAdjective(one(230, 140, 20), all)).toBe('Oranges');
  });

  test('Licht-Kommentare', () => {
    expect(lightComment({ luma: 0.45, clipped: 0.01, color: { r: 0.7, g: 0.45, b: 0.3 }, topLuma: 0.5, centerLuma: 0.45 })).toMatch(/Goldenes Licht/);
    expect(lightComment({ luma: 0.22, clipped: 0, color: { r: 0.15, g: 0.2, b: 0.3 }, topLuma: 0.25, centerLuma: 0.2 })).toMatch(/Blaue Stunde/);
    expect(lightComment({ luma: 0.5, clipped: 0.1, color: { r: 0.5, g: 0.5, b: 0.5 }, topLuma: 0.85, centerLuma: 0.4 })).toMatch(/Gegenlicht/);
    expect(lightComment({ luma: 0.5, clipped: 0.01, color: { r: 0.5, g: 0.5, b: 0.5 }, topLuma: 0.5, centerLuma: 0.5 })).toBeNull();
  });
});
