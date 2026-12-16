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
