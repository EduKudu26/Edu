// Kopiert die MediaPipe-WASM-Dateien aus node_modules nach public/mediapipe,
// damit sie mit der App ausgeliefert werden (kein CDN zur Laufzeit).
import { mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dst = 'public/mediapipe';
mkdirSync(dst, { recursive: true });
for (const f of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) {
  const from = join(src, f);
  const to = join(dst, f);
  if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
  copyFileSync(from, to);
  console.log('kopiert:', to);
}
