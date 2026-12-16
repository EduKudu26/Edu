import { describe, expect, it } from 'vitest';
import { curvesTexture, monotoneCurve } from '../src/film/curves';
import { identityCube, parseCube } from '../src/film/cube';
import { LOOKS } from '../src/film/looks';
import { fitPixels, formatDate, layoutPrint, DEFAULT_PRINT } from '../src/print/layout';

describe('Kurven', () => {
  it('Identität bleibt Identität', () => {
    const c = monotoneCurve([[0, 0], [1, 1]]);
    expect(c[0]).toBeCloseTo(0);
    expect(c[128]).toBeCloseTo(128 / 255, 3);
    expect(c[255]).toBeCloseTo(1);
  });
  it('S-Kurve ist monoton und trifft die Stützpunkte', () => {
    const c = monotoneCurve([[0, 0.05], [0.25, 0.2], [0.75, 0.82], [1, 0.97]]);
    for (let i = 1; i < 256; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1] - 1e-6);
    expect(c[0]).toBeCloseTo(0.05, 2);
    expect(c[255]).toBeCloseTo(0.97, 2);
    expect(c[Math.round(0.25 * 255)]).toBeCloseTo(0.2, 1);
  });
  it('alle Looks erzeugen gültige Kurventabellen', () => {
    for (const l of LOOKS) {
      const t = curvesTexture(l.curves?.rgb, l.curves?.r, l.curves?.g, l.curves?.b);
      expect(t.length).toBe(1024);
    }
    expect(LOOKS.filter((l) => l.id !== 'original').length).toBeGreaterThanOrEqual(6);
  });
});

describe('.cube-LUT', () => {
  it('liest eine Identitäts-LUT', () => {
    const lut = parseCube('# Test\nTITLE "Neutral"\n' + identityCube(5));
    expect(lut.size).toBe(5);
    expect(lut.title).toBe('Neutral');
    // letzter Eintrag = Weiß
    expect(Array.from(lut.data.slice(-4))).toEqual([255, 255, 255, 255]);
    // Rot läuft am schnellsten
    expect(lut.data[4]).toBe(64);
    expect(lut.data[5]).toBe(0);
  });
  it('meldet fehlerhafte Dateien verständlich', () => {
    expect(() => parseCube('LUT_3D_SIZE 4\n0 0 0')).toThrow(/Zu wenige/);
    expect(() => parseCube('hallo')).toThrow(/LUT_3D_SIZE/);
  });
});

describe('Print-Layout', () => {
  it('Galerie-Weiß: gleichmäßiger Rand, unten mehr Platz mit Text', () => {
    const a = layoutPrint(3000, 4000, { ...DEFAULT_PRINT, style: 'galerie' });
    expect(a.photo.x).toBe(a.photo.y);
    expect(a.height - a.photo.y - a.photo.h).toBe(a.photo.y);
    const b = layoutPrint(3000, 4000, { ...DEFAULT_PRINT, style: 'galerie', caption: 'Wangenkuss' });
    expect(b.height - b.photo.y - b.photo.h).toBeGreaterThan(b.photo.y * 2);
    expect(b.text).not.toBeNull();
    expect(b.text!.y).toBeGreaterThanOrEqual(b.photo.y + b.photo.h);
  });
  it('Sofortbild hat unten einen breiten Rand', () => {
    const l = layoutPrint(1000, 1000, { ...DEFAULT_PRINT, style: 'sofort' });
    expect(l.height - l.photo.h - l.photo.y).toBeGreaterThan(l.photo.x * 4);
  });
  it('ohne Rahmen = Fotogröße', () => {
    const l = layoutPrint(1200, 900, { ...DEFAULT_PRINT, style: 'ohne' });
    expect(l.width).toBe(1200);
    expect(l.height).toBe(900);
  });
  it('Datumsstempel liegt im Foto', () => {
    const l = layoutPrint(1000, 1300, { ...DEFAULT_PRINT });
    expect(l.date!.right).toBeLessThan(l.photo.x + l.photo.w);
    expect(l.date!.bottom).toBeLessThan(l.photo.y + l.photo.h);
  });
  it('Datum im Retro-Format', () => {
    expect(formatDate(new Date(2026, 4, 9), 'retro')).toBe("9 05 '26");
    expect(formatDate(new Date(2026, 4, 9), 'punkt')).toBe('09.05.2026');
  });
  it('begrenzt die Pixelzahl für iOS', () => {
    const f = fitPixels(4032, 6000);
    expect(f.w * f.h).toBeLessThanOrEqual(16_000_000);
    expect(Math.max(f.w, f.h)).toBeLessThanOrEqual(4096);
  });
});
