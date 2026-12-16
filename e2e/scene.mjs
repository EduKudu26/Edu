// Ende-zu-Ende-Test „Szenen-Namen“: spielt Beispielfotos als Kamera ein
// und prüft, ob das Szenen-Modell im Browser läuft und passende Namen liefert.
// Aufruf: npm run build && npm run e2e:scene
// Fotos: OpenCV-Beispielbilder (samples/data), nur für den Test.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const OUT = resolve('e2e/out');
mkdirSync(OUT, { recursive: true });
const PORT = 4183;
const CASES = [
  ['graf1.png', /Street-Art|Kunst/],
  ['building.jpg', /Glasfassade|Hochhaus|Altbau/],
  ['fruits.jpg', /Essen|Markt/],
  ['home.jpg', /Altbau|Kirche/],
];
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('Server startet nicht')), 20000);
  server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) { clearTimeout(t); res(); } });
});
const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' – ' + info : ''}`); };
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errors = [];
try {
  for (const [file, want] of CASES) {
    const ext = file.endsWith('.png') ? 'png' : 'jpeg';
    const src = `data:image/${ext};base64,` + readFileSync(`e2e/fixtures/scenes/${file}`).toString('base64');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, permissions: ['camera'], locale: 'de-DE' });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !/TensorFlow|XNNPACK|INFO:/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript((src) => {
      localStorage.setItem('motiv.settings.v1', JSON.stringify({ welcomed: true }));
      const img = new Image(); img.src = src;
      const cv = document.createElement('canvas'); cv.width = 720; cv.height = 960;
      const g = cv.getContext('2d');
      const draw = () => {
        if (img.complete && img.width) {
          // Bild füllend (wie ein Kamerabild), Mitte
          const s = Math.max(720 / img.width, 960 / img.height);
          g.drawImage(img, (720 - img.width * s) / 2, (960 - img.height * s) / 2, img.width * s, img.height * s);
        }
        requestAnimationFrame(draw);
      };
      draw();
      navigator.mediaDevices.getUserMedia = async () => cv.captureStream(30);
      navigator.mediaDevices.enumerateDevices = async () => [];
    }, src);
    await page.goto(`http://localhost:${PORT}/`);
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < 60000) {
      s = await page.evaluate(() => window.__motiv?.camera?.debugState());
      if (s?.scene || s?.sceneState === 'error') break;
      await page.waitForTimeout(300);
    }
    check(`Szene ${file}`, !!s?.scene && want.test(s.scene),
      `${s?.scene ?? '–'} (Modell: ${s?.sceneState}, ${s?.sceneMs} ms) · Vorschläge: ${s?.explore?.proposals.map((p) => p.label).join(', ') || '–'} · Status: ${s?.status}`);
    await page.waitForTimeout(2600);
    await page.screenshot({ path: `${OUT}/20-szene-${file.split('.')[0]}.png` });
    await ctx.close();
  }
  check('Keine JavaScript-Fehler', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  server.kill();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} Prüfungen bestanden.`);
process.exit(ok === results.length ? 0 : 1);
