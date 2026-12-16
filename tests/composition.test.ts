import { describe, expect, it } from 'vitest';
import { cropAt, iou, maxCrop, toCrop, type Rect } from '../src/core/geometry';
import type { Landmark } from '../src/core/types';
import { findBestCrop, scoreCrop, type Scene } from '../src/composition/scoring';
import { guide } from '../src/composition/guidance';
import { buildScene, facingFromPose } from '../src/composition/scene';

const IMG_ASPECT = 3 / 4; // Hochformat-Kamerabild

/** Einfache stehende Person als 33-Punkte-Pose. cx = Mitte, top/bottom = Kopf/Füße. */
function standingPose(cx: number, top: number, bottom: number, facing = 0): Landmark[] {
  const H = bottom - top;
  const pts: Landmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: top + H / 2, v: 0 }));
  const set = (i: number, x: number, y: number) => { pts[i] = { x, y, v: 0.95 }; };
  const sw = H * 0.12;
  set(0, cx + facing * sw * 0.5, top + H * 0.08); // Nase
  set(7, cx - sw * 0.35, top + H * 0.08); set(8, cx + sw * 0.35, top + H * 0.08); // Ohren
  set(11, cx - sw, top + H * 0.2); set(12, cx + sw, top + H * 0.2);
  set(13, cx - sw * 1.2, top + H * 0.36); set(14, cx + sw * 1.2, top + H * 0.36);
  set(15, cx - sw * 1.2, top + H * 0.5); set(16, cx + sw * 1.2, top + H * 0.5);
  set(23, cx - sw * 0.7, top + H * 0.52); set(24, cx + sw * 0.7, top + H * 0.52);
  set(25, cx - sw * 0.7, top + H * 0.75); set(26, cx + sw * 0.7, top + H * 0.75);
  set(27, cx - sw * 0.7, top + H * 0.96); set(28, cx + sw * 0.7, top + H * 0.96);
  set(31, cx - sw * 0.8, bottom); set(32, cx + sw * 0.8, bottom);
  return pts;
}

function personScene(cx: number, top: number, bottom: number, facing: number, horizonY: number | null = null): Scene {
  return buildScene(
    {
      width: 300, height: 400, subjects: [], poses: [standingPose(cx, top, bottom, facing)],
      horizon: horizonY === null ? null : { angle: 0, y: horizonY, confidence: 0.9 },
      saliency: null, luma: 0.5, clipped: 0, time: 0,
    },
    { imgAspect: IMG_ASPECT, tilt: 0 },
  );
}

describe('Geometrie', () => {
  it('maxCrop passt das Seitenverhältnis ein', () => {
    const m = maxCrop(1, IMG_ASPECT); // quadratisch aus 3:4
    expect(m.w).toBeCloseTo(1);
    expect(m.h).toBeCloseTo(0.75);
    expect(m.y).toBeCloseTo(0.125);
  });
  it('cropAt bleibt im Bild', () => {
    const c = cropAt({ x: 0.95, y: 0.5 }, 3 / 4, IMG_ASPECT, 2);
    expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(c.w).toBeCloseTo(0.5);
  });
});

describe('Szene', () => {
  it('erkennt die Blickrichtung aus der Pose', () => {
    expect(facingFromPose(standingPose(0.5, 0.2, 0.9, 1))).toBeGreaterThan(0.3);
    expect(facingFromPose(standingPose(0.5, 0.2, 0.9, -1))).toBeLessThan(-0.3);
    expect(Math.abs(facingFromPose(standingPose(0.5, 0.2, 0.9, 0)))).toBeLessThan(0.1);
  });
  it('wählt die Person als Hauptmotiv', () => {
    const s = personScene(0.5, 0.2, 0.9, 0);
    expect(s.primary?.kind).toBe('person');
    expect(s.anchor!.y).toBeLessThan(0.3);
  });
});

describe('Bewertung', () => {
  it('Person, die nach rechts schaut, bekommt Platz auf der rechten Seite', () => {
    const scene = personScene(0.5, 0.3, 0.8, 1);
    const best = findBestCrop(scene, { aspect: 3 / 4 });
    const a = toCrop(scene.anchor!, best.crop);
    expect(a.x).toBeLessThan(0.45); // Person eher links
    expect(a.y).toBeGreaterThan(0.2);
    expect(a.y).toBeLessThan(0.45); // Augen nahe oberer Drittellinie
  });

  it('Person, die nach links schaut, wird rechts platziert', () => {
    const scene = personScene(0.5, 0.3, 0.8, -1);
    const best = findBestCrop(scene, { aspect: 3 / 4 });
    expect(toCrop(scene.anchor!, best.crop).x).toBeGreaterThan(0.55);
  });

  it('Füße abgeschnitten ist schlechter als ganze Person', () => {
    const scene = personScene(0.5, 0.25, 0.85, 0);
    const whole: Rect = { x: 0.05, y: 0.1, w: 0.9, h: 0.9 * IMG_ASPECT / IMG_ASPECT * 0.9 };
    whole.h = 0.85;
    const atAnkles: Rect = { ...whole, h: 0.25 + 0.6 * 0.96 - 0.1 }; // Unterkante genau an den Knöcheln
    expect(scoreCrop(whole, scene).parts.limbs!).toBeGreaterThan(scoreCrop(atAnkles, scene).parts.limbs!);
  });

  it('Ausschnitt ohne Motiv bekommt einen sehr niedrigen Wert', () => {
    const scene = personScene(0.25, 0.3, 0.8, 0);
    const empty: Rect = { x: 0.55, y: 0.2, w: 0.45, h: 0.45 };
    expect(scoreCrop(empty, scene).score).toBeLessThan(15);
  });

  it('Horizont wandert von der Mitte auf eine Drittellinie', () => {
    const scene = buildScene(
      { width: 300, height: 400, subjects: [], poses: [], horizon: { angle: 0, y: 0.5, confidence: 0.9 }, saliency: null, luma: 0.5, clipped: 0, time: 0 },
      { imgAspect: IMG_ASPECT, tilt: 0 },
    );
    const best = findBestCrop(scene, { aspect: 3 / 4 });
    const v = (0.5 - best.crop.y) / best.crop.h;
    expect(Math.min(Math.abs(v - 1 / 3), Math.abs(v - 2 / 3))).toBeLessThan(0.08);
  });

  it('Schiefe Kamera kostet Punkte', () => {
    const a = personScene(0.4, 0.3, 0.8, 1);
    const b = { ...a, tilt: 8 };
    const crop = findBestCrop(a, { aspect: 3 / 4 }).crop;
    expect(scoreCrop(crop, b).score).toBeLessThan(scoreCrop(crop, a).score);
  });

  it('Gewichte lassen sich abschalten', () => {
    const scene = personScene(0.5, 0.3, 0.8, 1);
    const crop: Rect = { x: 0, y: 0, w: 1, h: 1 };
    const r = scoreCrop(crop, scene, { placement: 0, leadRoom: 0, horizon: 0, limbs: 0, margin: 0, balance: 0, size: 1, clutter: 0 });
    expect(r.score).toBeGreaterThan(0);
  });
});

describe('Hinweise', () => {
  const cur: Rect = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
  const base = { tilt: 0, zoom: 1, mirrored: false, luma: 0.5, clipped: 0, score: 80 };

  it('Ziel links → „nach links“', () => {
    const g = guide({ ...base, current: cur, target: { ...cur, x: 0.05 } });
    expect(g.hints[0].arrow).toBe('left');
    expect(g.hints[0].text).toMatch(/links/);
  });
  it('Frontkamera spiegelt die Richtung', () => {
    const g = guide({ ...base, mirrored: true, current: cur, target: { ...cur, x: 0.05 } });
    expect(g.hints[0].arrow).toBe('right');
  });
  it('kleineres Ziel → näher ran / zoomen', () => {
    const g = guide({ ...base, current: cur, target: { x: 0.35, y: 0.35, w: 0.3, h: 0.3 } });
    expect(g.hints.some((h) => h.arrow === 'in' && /2× zoomen/.test(h.text))).toBe(true);
  });
  it('schief → Horizont gerade', () => {
    const g = guide({ ...base, tilt: 6, current: cur, target: cur });
    expect(g.hints[0].text).toBe('Horizont gerade');
    expect(g.locked).toBe(false);
  });
  it('passender Ausschnitt rastet ein', () => {
    const g = guide({ ...base, current: cur, target: { ...cur, x: 0.21 } });
    expect(g.locked).toBe(true);
    expect(g.hints).toHaveLength(0);
    expect(iou(cur, { ...cur, x: 0.21 })).toBeGreaterThan(0.9);
  });
});
