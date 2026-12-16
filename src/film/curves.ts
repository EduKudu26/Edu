// Farbkurven: Aus wenigen Stützpunkten wird eine glatte, monotone Kurve
// (Fritsch-Carlson-Interpolation) und daraus eine Tabelle mit 256 Einträgen.

export type CurvePoints = [number, number][];

export function monotoneCurve(points: CurvePoints, size = 256): Float32Array {
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  if (pts[0][0] > 0) pts.unshift([0, pts[0][1]]);
  if (pts[pts.length - 1][0] < 1) pts.push([1, pts[pts.length - 1][1]]);
  const n = pts.length;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const d: number[] = [], m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  const out = new Float32Array(size);
  let k = 0;
  for (let j = 0; j < size; j++) {
    const x = j / (size - 1);
    while (k < n - 2 && x > xs[k + 1]) k++;
    const h = xs[k + 1] - xs[k];
    const t = h > 0 ? (x - xs[k]) / h : 0;
    const t2 = t * t, t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h * m[k + 1];
    out[j] = Math.min(1, Math.max(0, y));
  }
  return out;
}

/** Kombiniert Gesamtkurve und Kanalkurven zu einer RGBA-Tabelle (256×1). */
export function curvesTexture(rgb?: CurvePoints, r?: CurvePoints, g?: CurvePoints, b?: CurvePoints): Uint8Array {
  const id: CurvePoints = [[0, 0], [1, 1]];
  const M = monotoneCurve(rgb ?? id), R = monotoneCurve(r ?? id), G = monotoneCurve(g ?? id), B = monotoneCurve(b ?? id);
  const out = new Uint8Array(256 * 4);
  const at = (c: Float32Array, v: number) => c[Math.min(255, Math.max(0, Math.round(v * 255)))];
  for (let i = 0; i < 256; i++) {
    const v = M[i];
    out[i * 4] = Math.round(at(R, v) * 255);
    out[i * 4 + 1] = Math.round(at(G, v) * 255);
    out[i * 4 + 2] = Math.round(at(B, v) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}
