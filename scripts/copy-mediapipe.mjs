// Kopiert die MediaPipe-WASM-Laufzeit aus node_modules
// nach public/, damit sie mit der App ausgeliefert werden (kein CDN zur Laufzeit).
import { mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const sets = [
  ['node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe', ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']],
];
for (const [src, dst, files] of sets) {
  mkdirSync(dst, { recursive: true });
  for (const f of files) {
    const from = join(src, f);
    const to = join(dst, f);
    if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
    copyFileSync(from, to);
    console.log('kopiert:', to);
  }
}
