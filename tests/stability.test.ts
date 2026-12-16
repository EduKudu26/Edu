import { describe, expect, test } from 'vitest';
import { guide } from '../src/composition/guidance';
import { HintStabilizer, HorizonFilter, SubjectSmoother } from '../src/composition/stability';
import { salientBox, computeSaliency } from '../src/vision/saliency';
import type { Subject } from '../src/core/types';

const full = { x: 0, y: 0, w: 1, h: 1 };
const subj = (x: number, kind: Subject['kind'] = 'saliency'): Subject => ({ box: { x, y: 0.3, w: 0.2, h: 0.3 }, kind, label: 'Motiv', score: 0.5 });

describe('Guidance in Grenzfällen', () => {
  test('schwarzes Bild rastet nie ein und zeigt nur „Zu dunkel“', () => {
    const g = guide({ current: full, target: full, tilt: 0, zoom: 1, mirrored: false, luma: 0.03, clipped: 0, score: 96 });
    expect(g.locked).toBe(false);
    expect(g.hints.map((h) => h.text)).toEqual(['Zu dunkel – kein Motiv zu erkennen']);
  });

  test('ohne Motiv kein Einrasten und keine Richtungshinweise', () => {
    const g = guide({ current: full, target: full, tilt: 0, zoom: 1, mirrored: false, luma: 0.5, clipped: 0, score: 90, hasSubject: false });
    expect(g.locked).toBe(false);
    expect(g.hints.some((h) => h.arrow === 'left' || h.arrow === 'right')).toBe(false);
  });

  test('einmal eingerastet bleibt der Rahmen bei kleinem Wackeln eingerastet', () => {
    const target = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    const cur = { x: 0.06, y: 0.1, w: 0.8, h: 0.8 }; // IoU ≈ 0.9 → rastet ein
    const wobble = { x: 0.03, y: 0.12, w: 0.8, h: 0.8 }; // IoU ≈ 0.78
    const base = { tilt: 0, zoom: 1, mirrored: false, luma: 0.5, clipped: 0, score: 70 };
    expect(guide({ ...base, current: cur, target }).locked).toBe(true);
    expect(guide({ ...base, current: wobble, target }).locked).toBe(false);
    expect(guide({ ...base, current: wobble, target, wasLocked: true }).locked).toBe(true);
  });
});

describe('SubjectSmoother', () => {
  test('ein springendes Auffälligkeits-Motiv wechselt erst nach Bestätigung', () => {
    const s = new SubjectSmoother();
    expect(s.update(subj(0.1))).toBeNull(); // noch unbestätigt
    expect(s.update(subj(0.1))?.box.x).toBeCloseTo(0.1);
    // einmal ein anderes Motiv → altes bleibt
    expect(s.update(subj(0.7))?.box.x).toBeCloseTo(0.1);
    // wieder das alte → bleibt
    expect(s.update(subj(0.1))?.box.x).toBeCloseTo(0.1);
    // zweimal das neue → Wechsel
    s.update(subj(0.7));
    expect(s.update(subj(0.7))?.box.x).toBeCloseTo(0.7);
  });

  test('kleine Bewegungen werden weich nachgeführt', () => {
    const s = new SubjectSmoother();
    s.update(subj(0.3)); s.update(subj(0.3));
    const r = s.update(subj(0.36))!;
    expect(r.box.x).toBeGreaterThan(0.3);
    expect(r.box.x).toBeLessThan(0.36);
  });

  test('Personen übernehmen sofort', () => {
    const s = new SubjectSmoother();
    s.update(subj(0.1)); s.update(subj(0.1));
    expect(s.update(subj(0.6, 'person'))?.kind).toBe('person');
  });
});

describe('HorizonFilter', () => {
  test('schräge Tischkante (15°) gilt nicht als Horizont', () => {
    const f = new HorizonFilter();
    let r = null;
    for (let i = 0; i < 6; i++) r = f.update({ angle: 15, y: 0.6, confidence: 0.9 });
    expect(r).toBeNull();
  });
  test('stabiler, leicht schiefer Horizont wird nach 3 Analysen erkannt', () => {
    const f = new HorizonFilter();
    expect(f.update({ angle: 4, y: 0.5, confidence: 0.8 })).toBeNull();
    expect(f.update({ angle: 4.5, y: 0.5, confidence: 0.8 })).toBeNull();
    expect(f.update({ angle: 3.8, y: 0.5, confidence: 0.8 })?.angle).toBeCloseTo(4.1, 1);
  });
  test('zufällige Linien ergeben keinen Horizont', () => {
    const f = new HorizonFilter();
    let r = null;
    for (const a of [-8, 6, -2, 9, -7]) r = f.update({ angle: a, y: 0.5, confidence: 0.8 });
    expect(r).toBeNull();
  });
});

describe('HintStabilizer', () => {
  const h = (text: string, arrow: 'left' | 'right' | null = null) => ({ text, arrow, strength: 0.8 });
  test('ein Hinweis erscheint erst beim zweiten Mal', () => {
    const s = new HintStabilizer();
    expect(s.update([h('Etwas nach links', 'left')], 0)).toEqual([]);
    expect(s.update([h('Etwas nach links', 'left')], 220).map((x) => x.text)).toEqual(['Etwas nach links']);
  });
  test('ein angezeigter Hinweis bleibt mindestens kurz stehen', () => {
    const s = new HintStabilizer();
    s.update([h('A')], 0); s.update([h('A')], 220);
    expect(s.update([], 440).map((x) => x.text)).toEqual(['A']);
    expect(s.update([], 2000)).toEqual([]);
  });
  test('links und rechts nie gleichzeitig', () => {
    const s = new HintStabilizer();
    s.update([h('Etwas nach links', 'left')], 0); s.update([h('Etwas nach links', 'left')], 220);
    s.update([h('Etwas nach rechts', 'right')], 440);
    const out = s.update([h('Etwas nach rechts', 'right')], 660).map((x) => x.text);
    expect(out).toEqual(['Etwas nach rechts']);
  });
});

describe('Auffälligkeit', () => {
  const img = (f: (x: number, y: number) => number[]) => {
    const W = 96, H = 128, d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [r, g, b] = f(x, y); const i = (y * W + x) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
    return { width: W, height: H, data: d };
  };
  test('schwarzes, rauschendes Bild liefert kein Motiv', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 8;
    expect(salientBox(computeSaliency(img(() => [12 + rnd(), 10 + rnd(), 6 + rnd()])))).toBeNull();
  });
  test('ein klares Objekt wird weiterhin gefunden', () => {
    expect(salientBox(computeSaliency(img((x, y) => (x > 30 && x < 60 && y > 40 && y < 90 ? [200, 60, 40] : [128, 128, 128]))))).not.toBeNull();
  });
});
