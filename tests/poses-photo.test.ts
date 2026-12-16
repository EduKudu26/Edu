import { describe, expect, it } from 'vitest';
import type { Landmark } from '../src/core/types';
import { matchPose, POSES, skeleton, templateFromLandmarks, type PoseTemplate } from '../src/poses/library';
import { displayCrop, sourceCrop, fitRotatedCrop } from '../src/photo';

/** Erzeugt MediaPipe-artige Landmarks aus einer Pose-Vorlage. */
function landmarksFor(t: PoseTemplate, aspect: number): Landmark[][] {
  return t.figures.map((f) => {
    const s = skeleton(f, aspect);
    const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
    const set = (i: number, p: { x: number; y: number }) => { lm[i] = { x: p.x, y: p.y, v: 0.99 }; };
    // Person schaut zur Kamera: ihre linke Seite ist im Bild rechts
    set(0, s.nose); set(11, s.shR); set(12, s.shL); set(13, s.elR); set(14, s.elL); set(15, s.whR); set(16, s.whL);
    set(23, s.hipR); set(24, s.hipL); set(25, s.knR); set(26, s.knL); set(27, s.anR); set(28, s.anL);
    set(7, { x: s.nose.x + 0.01, y: s.nose.y }); set(8, { x: s.nose.x - 0.01, y: s.nose.y });
    return lm;
  });
}

describe('Posen', () => {
  it('Bibliothek hat mindestens 30 Posen in allen Kategorien', () => {
    expect(POSES.length).toBeGreaterThanOrEqual(30);
    for (const c of ['Einzelperson', 'Stehen', 'Sitzen', 'Paar', 'Gruppe', 'Urlaub']) {
      expect(POSES.some((p) => p.category === c)).toBe(true);
    }
    expect(new Set(POSES.map((p) => p.id)).size).toBe(POSES.length);
  });

  it('eine exakt nachgestellte Pose passt fast vollständig', () => {
    for (const t of POSES) {
      expect(matchPose(t, landmarksFor(t, 3 / 4), 3 / 4)).toBeGreaterThanOrEqual(95);
    }
  });

  it('eine andere Pose passt deutlich schlechter', () => {
    const up = POSES.find((p) => p.id === 'jubel')!;
    const crossed = POSES.find((p) => p.id === 'verschraenkt')!;
    expect(matchPose(up, landmarksFor(crossed, 3 / 4), 3 / 4)).toBeLessThan(80);
  });

  it('Gruppenpose ohne genug Personen bleibt niedrig', () => {
    const g = POSES.find((p) => p.id === 'reihe')!;
    const single = POSES.find((p) => p.id === 'locker')!;
    expect(matchPose(g, landmarksFor(single, 3 / 4), 3 / 4)).toBeLessThan(50);
  });

  it('eigene Pose aus erkannten Punkten', () => {
    const src = POSES.find((p) => p.id === 'winken')!;
    const t = templateFromLandmarks('Test', landmarksFor(src, 3 / 4), 3 / 4)!;
    expect(t.figures).toHaveLength(1);
    expect(matchPose(t, landmarksFor(src, 3 / 4), 3 / 4)).toBeGreaterThanOrEqual(95);
  });
});

describe('Zuschnitt mit Drehung', () => {
  it('ohne Drehung unverändert', () => {
    const c = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 };
    expect(sourceCrop(c, 0, 1000, 800)).toEqual(c);
  });
  it('Hin- und Rückrechnung stimmt', () => {
    const c = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const back = displayCrop(sourceCrop(c, 5, 1000, 800), 5, 1000, 800);
    expect(back.x + back.w / 2).toBeCloseTo(c.x + c.w / 2, 3);
    expect(back.y + back.h / 2).toBeCloseTo(c.y + c.h / 2, 3);
  });
  it('gedrehter Vollbild-Zuschnitt wird verkleinert, damit keine Ecken fehlen', () => {
    const r = fitRotatedCrop({ x: 0, y: 0, w: 1, h: 1 }, 8, 1000, 800);
    expect(r.w).toBeLessThan(0.9);
    const a = (8 * Math.PI) / 180;
    const w = r.w * 1000, h = r.h * 800;
    expect((w * Math.cos(a) + h * Math.sin(a)) / 2).toBeLessThanOrEqual(500.6);
    expect((w * Math.sin(a) + h * Math.cos(a)) / 2).toBeLessThanOrEqual(400.6);
  });
});
