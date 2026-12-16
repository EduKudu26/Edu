// Erzeugt die PNG-App-Icons aus public/icons/icon.svg (mit Playwright/Chromium).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright'); // vorinstalliert oder per npm i -D playwright
import { readFileSync } from 'node:fs';

const svg = readFileSync('public/icons/icon.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();
async function shot(size, file, { maskable = false, square = false } = {}) {
  await page.setViewportSize({ width: size, height: size });
  const inner = maskable
    ? `<div style="width:${size}px;height:${size}px;background:#ebe4d7;display:grid;place-items:center"><div style="width:${size * 0.8}px;height:${size * 0.8}px">${svg.replace('rx="112"', 'rx="0"')}</div></div>`
    : `<div style="width:${size}px;height:${size}px">${square ? svg.replace('rx="112"', 'rx="0"') : svg}</div>`;
  await page.setContent(`<html><body style="margin:0;background:transparent">${inner}</body></html>`);
  await page.addStyleTag({ content: 'svg{width:100%;height:100%;display:block}' });
  await page.screenshot({ path: `public/icons/${file}`, omitBackground: !maskable && !square });
}
await shot(192, 'icon-192.png');
await shot(512, 'icon-512.png');
await shot(512, 'icon-maskable-512.png', { maskable: true });
await shot(180, 'apple-touch-icon.png', { square: true }); // iOS rundet selbst ab
await browser.close();
console.log('Icons erstellt.');
