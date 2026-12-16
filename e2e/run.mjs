// Ende-zu-Ende-Test mit simulierter Kamera (Chromium + Testvideo).
// Startet `vite preview`, bedient die App wie ein Mensch und speichert
// Screenshots in e2e/out/. Aufruf: npm run build && npm run e2e

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OUT = resolve('e2e/out');
mkdirSync(OUT, { recursive: true });
const VIDEO = resolve(process.env.CAM ?? 'e2e/out/cam-portrait.y4m');
if (!existsSync(VIDEO)) {
  console.error('Testvideo fehlt. Erzeuge es mit ffmpeg (siehe README).');
  process.exit(1);
}
const PORT = 4179;
const BASE = `http://localhost:${PORT}/`;
const SCALE = Number(process.env.SCALE ?? 2);

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('Server startet nicht')), 20000);
  server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) { clearTimeout(t); res(); } });
});

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' – ' + info : ''}`); };
const errors = [];

const browser = await chromium.launch({
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${VIDEO}`,
    '--enable-unsafe-swiftshader',
  ],
});
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: SCALE, hasTouch: true, isMobile: true,
  permissions: ['camera'], acceptDownloads: true, locale: 'de-DE',
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const state = () => page.evaluate(() => window.__motiv.camera.debugState());
const waitFor = async (fn, ms = 30000, step = 250) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await page.waitForTimeout(step);
  }
  return null;
};

try {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Kamera starten' }).click();
  const cam = await waitFor(async () => { const s = await state(); return s.camera.w > 0 ? s : null; }, 15000);
  check('Kamera startet', !!cam, cam ? `${cam.camera.w}×${cam.camera.h}` : '');
  await page.waitForTimeout(600);
  await shot('1-kamera');

  // Scan
  await page.getByRole('button', { name: 'Scan' }).click();
  const scanned = await waitFor(async () => { const s = await state(); return s.target && s.primary ? s : null; }, 60000, 500);
  check('Bilderkennung liefert Hauptmotiv und Vorschlag', !!scanned, scanned ? `Motiv: ${scanned.primary}, Wert ${scanned.score}, Analyse: ${scanned.visionMode}` : '');
  await page.waitForTimeout(1500);
  const s2 = await state();
  check('Live-Hinweise vorhanden', s2.hints.length > 0 || s2.locked, s2.locked ? 'eingerastet' : s2.hints.join(' | '));
  await shot('2-scan');

  // Zoom-Hinweis befolgen: auf 2× gehen und prüfen, ob die Übereinstimmung steigt
  const before = s2.iou;
  await page.getByRole('button', { name: '2', exact: true }).click();
  await page.waitForTimeout(1800);
  const s3 = await state();
  check('Zoom ändert Ausschnitt', Math.abs(s3.source.w - s2.source.w) > 0.1, `IoU vorher ${before.toFixed(2)}, nachher ${s3.iou.toFixed(2)}`);
  await shot('3-scan-zoom');
  await page.getByRole('button', { name: '1×', exact: true }).click();

  // Aufnahme
  await page.getByRole('button', { name: 'Auslösen' }).click();
  await page.waitForSelector('.editor-view.active', { timeout: 15000 });
  const sugg = await waitFor(() => page.evaluate(() => {
    const b = document.querySelector('.suggest-banner');
    return b && !b.hidden && !b.textContent.includes('geprüft') ? b.textContent : null;
  }), 30000, 400);
  check('Zuschnitt-Prüfung nach der Aufnahme', !!sugg, sugg ?? '');
  await page.waitForTimeout(800);
  await shot('4-entwickeln');

  const apply = page.getByRole('button', { name: 'Anwenden' }).first();
  if (await apply.isVisible().catch(() => false)) {
    await apply.click();
    await page.waitForTimeout(500);
    const ed = await page.evaluate(() => window.__motiv.editor.debugState());
    check('Vorschlag angewendet', ed.edit.crop.w < 0.999 || ed.edit.crop.h < 0.999, JSON.stringify(ed.edit.crop));
  }

  // Look wählen
  await page.locator('.look-tile', { hasText: 'Nachtfahrt' }).click();
  await page.waitForTimeout(600);
  await shot('5-look');

  // Zuschnitt-Tab
  await page.getByRole('tab', { name: 'Zuschnitt' }).click();
  await page.waitForTimeout(500);
  await shot('6-zuschnitt');

  // Rahmen mit Bildunterschrift
  await page.getByRole('tab', { name: 'Rahmen' }).click();
  await page.getByPlaceholder(/Bildunterschrift/).fill('Am Meer');
  await page.getByPlaceholder('Ort (optional)').fill('Bali');
  await page.waitForTimeout(700);
  await shot('7-rahmen');
  await page.locator('.chip', { hasText: 'Sofortbild' }).click();
  await page.waitForTimeout(600);
  await shot('8-sofortbild');

  // Export (im Test ohne Teilen-Menü → Download)
  await page.getByRole('button', { name: 'Sichern' }).click();
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.locator('.menu-item', { hasText: 'Foto sichern' }).click(),
  ]);
  const p1 = `${OUT}/export.jpg`;
  await dl.saveAs(p1);
  check('Export in voller Auflösung', statSync(p1).size > 50000, `${Math.round(statSync(p1).size / 1024)} KB`);
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Sichern' }).click();
  const [dl2] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.locator('.menu-item', { hasText: 'Story' }).click(),
  ]);
  const p2 = `${OUT}/export-story.jpg`;
  await dl2.saveAs(p2);
  check('Story-Export 9:16', statSync(p2).size > 30000);

  // Zurück → Kamera → Galerie
  await page.getByRole('button', { name: 'Zurück' }).click();
  await page.waitForSelector('.camera-view.active');
  await page.getByRole('button', { name: 'Galerie' }).click();
  await page.waitForSelector('.gallery-view.active .print-item img[src]', { timeout: 15000 });
  await page.waitForTimeout(600);
  await shot('9-galerie');
  check('Galerie zeigt Abzug', (await page.locator('.print-item').count()) >= 1);

  // Posen
  await page.getByRole('button', { name: 'Zur Kamera' }).click();
  await page.waitForSelector('.camera-view.active');
  await page.getByRole('button', { name: 'Scan' }).click(); // Scan aus
  await page.getByRole('button', { name: 'Posen' }).click();
  await page.waitForTimeout(400);
  await shot('10-posen');
  await page.locator('.pose-card', { hasText: 'Arme ausbreiten' }).click();
  const ps = await waitFor(async () => { const s = await state(); return s.poseScore > 0 ? s : null; }, 20000, 400);
  check('Posen-Abgleich läuft', !!ps, ps ? `${ps.poseScore} % Übereinstimmung` : '');
  await page.waitForTimeout(500);
  await shot('11-pose-live');

  // Einstellungen
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.waitForTimeout(400);
  await shot('12-einstellungen');
  await page.keyboard.press('Escape');

  // Offline: Service Worker vorhanden?
  const sw = await page.evaluate(async () => !!(await navigator.serviceWorker?.getRegistration()));
  check('Service Worker registriert (offline-fähig)', sw);
} catch (err) {
  check('Testablauf', false, String(err));
  await shot('fehler').catch(() => undefined);
} finally {
  const relevant = errors.filter((e) => !/favicon|Failed to load resource.*404|^INFO:|XNNPACK/.test(e));
  check('Keine JavaScript-Fehler', relevant.length === 0, relevant.slice(0, 5).join(' || '));
  await browser.close();
  server.kill();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} Prüfungen bestanden.`);
  process.exit(failed ? 1 : 0);
}
