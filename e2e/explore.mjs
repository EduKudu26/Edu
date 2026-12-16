// Ende-zu-Ende-Test „Entdecken“: Testlandschaft mit kleinem, weit entferntem
// Hund. Prüft Motivsuche, Vorschlagsrahmen, Rahmen verschieben, Auto-Zoom und
// Einrasten. Aufruf: npm run build && npm run e2e:explore

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OUT = resolve('e2e/out');
mkdirSync(OUT, { recursive: true });
import { readFileSync } from 'node:fs';
// Steuerbare Testkamera: zeichnet die Landschaft auf ein Canvas und liefert es
// als Kamerastrom. Der Test kann die „Kamera schwenken“ (window.__pan).
const LAND = 'data:image/jpeg;base64,' + readFileSync('e2e/fixtures/landschaft.jpg').toString('base64');
const PORT = 4182;
const SCALE = Number(process.env.SCALE ?? 2);
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('Server startet nicht')), 20000);
  server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) { clearTimeout(t); res(); } });
});

const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' – ' + info : ''}`); };
const errors = [];
const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: SCALE, hasTouch: true, isMobile: true,
  permissions: ['camera'], locale: 'de-DE',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/TensorFlow|XNNPACK|INFO:/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
const state = () => page.evaluate(() => window.__motiv.camera.debugState());
const waitFor = async (fn, ms = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await page.waitForTimeout(200); }
  return null;
};

try {
  await page.addInitScript((src) => {
    localStorage.setItem('motiv.settings.v1', JSON.stringify({ welcomed: true }));
    window.__pan = { x: 0, y: 0 };
    const img = new Image();
    img.src = src;
    const cv = document.createElement('canvas');
    cv.width = 720; cv.height = 960;
    const ctx = cv.getContext('2d');
    const draw = () => {
      // Szene 1080×1440 auf 720×960 verkleinert, um __pan (Anteil der Bildbreite) verschoben
      ctx.fillStyle = '#2f8a3a';
      ctx.fillRect(0, 0, 720, 960);
      if (img.complete) ctx.drawImage(img, -window.__pan.x * 720, -window.__pan.y * 960, 720, 960);
      requestAnimationFrame(draw);
    };
    draw();
    navigator.mediaDevices.getUserMedia = async () => cv.captureStream(30);
    navigator.mediaDevices.enumerateDevices = async () => [];
  }, LAND);
  await page.goto(`http://localhost:${PORT}/`);
  await waitFor(async () => (await state()).camera.w > 0);
  await waitFor(() => page.evaluate(() => window.__vision?.state === 'ready'), 60000);

  // „Entdecken“ startet beim Öffnen der Kamera von selbst
  const found = await waitFor(async () => { const s = await state(); return s.explore?.phase === 'aim' || s.explore?.phase === 'empty' ? s : null; }, 30000);
  const ex = found?.explore;
  check('Motivsuche findet den kleinen Hund', ex?.phase === 'aim' && /Hund|Tier/.test(ex.label ?? ''),
    ex ? `${ex.proposals.map((p) => `${p.label} ${p.zoom}× (${p.score})`).join(', ')}` : 'keine Antwort');
  check('Vorschlag braucht deutlichen Zoom', (ex?.proposals?.[0]?.zoom ?? 0) > 2.5, `${ex?.proposals?.[0]?.zoom}×`);
  await page.waitForTimeout(1200);
  const s1 = await state();
  check('Statuszeile sagt, wohin', /Handy .*bewegen/.test(s1.explore?.hint ?? ''), s1.explore?.hint);
  check('Noch kein Zoom, solange nicht angepeilt', s1.zoom < 1.15, `Zoom ${s1.zoom.toFixed(2)}×`);
  await page.screenshot({ path: `${OUT}/13-entdecken.png` });

  // Rahmen am Griff vergrößern (vor dem Schwenken, Zoom 1×)
  {
    const s0 = await state();
    const tb = s0.explore.target, sv = s0.source;
    const box = await page.locator('.finder').boundingBox();
    const toView = (x, y) => ({ x: box.x + ((x - sv.x) / sv.w) * box.width, y: box.y + ((y - sv.y) / sv.h) * box.height });
    const h = toView(tb.x + tb.w, tb.y + tb.h);
    const c = toView(tb.x + tb.w / 2, tb.y + tb.h / 2);
    await page.mouse.move(h.x - 2, h.y - 2); await page.mouse.down();
    await page.mouse.move(h.x + (h.x - c.x) * 0.3, h.y + (h.y - c.y) * 0.3, { steps: 6 }); await page.mouse.up();
    const s1 = await state();
    check('Rahmen lässt sich am Griff vergrößern', s1.explore.target.w > tb.w * 1.1, `${tb.w.toFixed(3)} → ${s1.explore.target.w.toFixed(3)}`);
    // erscheint mit dem nächsten gezeichneten Bild
    const cd = await waitFor(() => page.evaluate(() => { const c = document.querySelector('.countdown'); return c && !c.hidden ? c.textContent : null; }), 500);
    check('Countdown nach dem Loslassen', cd === '2' || cd === '1', `zeigt ${cd}`);
    await page.waitForTimeout(1800);
  }

  // Kamera langsam zum Vorschlag schwenken → Rahmen wandert mit, Auto-Zoom zieht nach
  const st = await state();
  const t = st.explore.target;
  const goal = { x: t.x + t.w / 2 - 0.5, y: t.y + t.h / 2 - 0.5 };
  for (let i = 1; i <= 40; i++) {
    const f = i / 40, e = f * f * (3 - 2 * f);
    await page.evaluate(([x, y]) => { window.__pan = { x, y }; }, [goal.x * e, goal.y * e]);
    await page.waitForTimeout(90);
  }
  const locked = await waitFor(async () => { const s = await state(); return s.explore?.locked ? s : null; }, 15000);
  const s2 = locked ?? await state();
  { const t2 = s2.explore.target; console.log('  Ziel-Mitte nach Schwenk:', (t2.x + t2.w / 2).toFixed(3), (t2.y + t2.h / 2).toFixed(3), 'Schwenk', goal.x.toFixed(3), goal.y.toFixed(3)); }
  check('Auto-Zoom zoomt beim Schwenken heran', s2.zoom > 2, `Zoom ${s2.zoom.toFixed(2)}×`);
  check('Rahmen rastet ein', !!locked, s2.explore?.hint);
  await page.screenshot({ path: `${OUT}/14-entdecken-eingerastet.png` });
  // Zurückschwenken → Zoom geht wieder raus, Rahmen bleibt auf dem Motiv
  for (let i = 1; i <= 25; i++) {
    const f = 1 - i / 25;
    await page.evaluate(([x, y]) => { window.__pan = { x, y }; }, [goal.x * f, goal.y * f]);
    await page.waitForTimeout(90);
  }
  const back = await waitFor(async () => { const s = await state(); return s.zoom < 1.3 ? s : null; }, 8000);
  const s4 = back ?? await state();
  const t4 = s4.explore.target, p0 = st.explore.target;
  check('Beim Wegschwenken zoomt es wieder raus', !!back, `Zoom ${s4.zoom.toFixed(2)}×`);
  check('Rahmen bleibt auf dem Motiv', Math.abs(t4.x + t4.w / 2 - (p0.x + p0.w / 2)) < 0.03 && Math.abs(t4.y + t4.h / 2 - (p0.y + p0.h / 2)) < 0.03,
    `Abweichung ${(t4.x + t4.w / 2 - (p0.x + p0.w / 2)).toFixed(3)}, ${(t4.y + t4.h / 2 - (p0.y + p0.h / 2)).toFixed(3)}`);
  // wieder hin und auslösen
  for (let i = 1; i <= 30; i++) {
    const f = i / 30, e = f * f * (3 - 2 * f);
    await page.evaluate(([x, y]) => { window.__pan = { x, y }; }, [goal.x * e, goal.y * e]);
    await page.waitForTimeout(90);
  }
  await waitFor(async () => (await state()).explore?.locked, 10000);
  // Auslösen → Foto im Editor
  await page.click('button.shutter');
  const inEditor = await waitFor(() => page.evaluate(() => !!window.__motiv.editor?.debugState()?.id), 15000);
  check('Foto aufgenommen', !!inEditor);
  check('Keine JavaScript-Fehler', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  check('Ablauf', false, String(err));
  await page.screenshot({ path: `${OUT}/fehler-entdecken.png` }).catch(() => {});
} finally {
  await browser.close();
  server.kill();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} Prüfungen bestanden.`);
process.exit(ok === results.length ? 0 : 1);
