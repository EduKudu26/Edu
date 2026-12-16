import { describe, expect, it } from 'vitest';
import { computeSaliency, salientBox, sumRect, exposureStats } from '../src/vision/saliency';
import { detectHorizon } from '../src/vision/horizon';
import { estimateShift, SubjectTracker, toGray } from '../src/composition/tracker';

function image(w: number, h: number, fn: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y);
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { width: w, height: h, data };
}

describe('Saliency', () => {
  it('findet ein rotes Objekt auf grauem Grund', () => {
    // leichtes Rauschen im Hintergrund
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const img = image(96, 72, (x, y) => {
      if (x >= 60 && x < 75 && y >= 20 && y < 40) return [220, 30, 30];
      const n = rnd() * 12;
      return [120 + n, 125 + n, 120 + n];
    });
    const map = computeSaliency(img);
    const sb = salientBox(map)!;
    expect(sb).not.toBeNull();
    const cx = sb.box.x + sb.box.w / 2, cy = sb.box.y + sb.box.h / 2;
    expect(cx).toBeGreaterThan(60 / 96);
    expect(cx).toBeLessThan(75 / 96);
    expect(cy).toBeGreaterThan(20 / 72);
    expect(cy).toBeLessThan(40 / 72);
    // Integralbild stimmt mit direkter Summe überein
    let direct = 0;
    for (const v of map.data) direct += v;
    expect(sumRect(map, { x: 0, y: 0, w: 1, h: 1 })).toBeCloseTo(direct, 3);
  });

  it('Belichtungswerte', () => {
    const s = exposureStats(image(10, 10, () => [255, 255, 255]));
    expect(s.luma).toBeCloseTo(1);
    expect(s.clipped).toBe(1);
  });
});

describe('Horizont', () => {
  for (const angle of [0, 5, -8]) {
    it(`erkennt eine um ${angle}° geneigte Kante`, () => {
      const w = 128, h = 96;
      const t = Math.tan((angle * Math.PI) / 180);
      const img = image(w, h, (x, y) => {
        const yl = h * 0.4 + (x - w / 2) * t;
        return y < yl ? [150, 190, 235] : [40, 90, 110];
      });
      const hz = detectHorizon(img)!;
      expect(hz).not.toBeNull();
      expect(hz.angle).toBeCloseTo(angle, 0);
      expect(hz.y).toBeCloseTo(0.4, 1);
      expect(hz.confidence).toBeGreaterThan(0.3);
    });
  }
  it('meldet nichts bei gleichförmigem Bild', () => {
    expect(detectHorizon(image(64, 48, () => [100, 100, 100]))).toBeNull();
  });
});

describe('Bewegung & Verfolgung', () => {
  it('schätzt eine Verschiebung des Bildinhalts', () => {
    const w = 64, h = 48;
    const pattern = (x: number, y: number): [number, number, number] => {
      const v = (Math.sin(x * 0.7) + Math.cos(y * 0.5) + Math.sin((x + y) * 0.3)) * 60 + 128;
      return [v, v, v];
    };
    const a = toGray(image(w, h, pattern));
    const b = toGray(image(w, h, (x, y) => pattern(x - 3, y + 2)));
    const s = estimateShift(a, b, w, h);
    expect(Math.round(s.x * w)).toBe(3);
    expect(Math.round(s.y * h)).toBe(-2);
  });

  it('verfolgt ein Motiv über mehrere Bilder', () => {
    const t = new SubjectTracker();
    const sub = (x: number) => ({ box: { x, y: 0.3, w: 0.2, h: 0.4 }, kind: 'person' as const, label: 'Person', score: 0.9 });
    t.select([sub(0.4), { ...sub(0.0), kind: 'object' as const }], { x: 0.5, y: 0.5 }, 0);
    expect(t.active).toBe(true);
    for (let i = 1; i <= 5; i++) t.update([sub(0.4 + i * 0.03)], i * 250);
    expect(t.box!.x).toBeGreaterThan(0.5);
    // verloren nach > 1,5 s ohne Treffer
    t.update([], 2000);
    t.update([], 3600);
    expect(t.active).toBe(false);
  });
});
