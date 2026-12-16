// Einlesen von 3D-LUT-Dateien im .cube-Format (Adobe/Resolve).
// Reihenfolge der Daten: Rot läuft am schnellsten, dann Grün, dann Blau.

export interface Lut3D { size: number; data: Uint8Array; title: string }

export function parseCube(text: string): Lut3D {
  let size = 0;
  let title = '';
  let min = [0, 0, 0], max = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'TITLE') { title = line.slice(5).trim().replace(/^"|"$/g, ''); continue; }
    if (key === 'LUT_3D_SIZE') { size = parseInt(parts[1], 10); continue; }
    if (key === 'LUT_1D_SIZE') throw new Error('1D-LUTs werden nicht unterstützt – bitte eine 3D-LUT verwenden.');
    if (key === 'DOMAIN_MIN') { min = parts.slice(1, 4).map(Number); continue; }
    if (key === 'DOMAIN_MAX') { max = parts.slice(1, 4).map(Number); continue; }
    if (/^[A-Z_]+$/.test(key)) continue; // unbekannte Schlüsselwörter ignorieren
    if (parts.length >= 3) values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!size || size < 2 || size > 128) throw new Error('Keine gültige LUT_3D_SIZE gefunden.');
  const count = size * size * size;
  if (values.length < count * 3) throw new Error(`Zu wenige Einträge: erwartet ${count}, gefunden ${Math.floor(values.length / 3)}.`);
  const data = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) {
      const v = (values[i * 3 + c] - min[c]) / Math.max(1e-6, max[c] - min[c]);
      data[i * 4 + c] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
    data[i * 4 + 3] = 255;
  }
  return { size, data, title };
}

/** Identitäts-LUT (für Tests und als Platzhalter). */
export function identityCube(size = 17): string {
  const lines = [`LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    lines.push(`${(r / (size - 1)).toFixed(6)} ${(g / (size - 1)).toFixed(6)} ${(b / (size - 1)).toFixed(6)}`);
  }
  return lines.join('\n');
}
