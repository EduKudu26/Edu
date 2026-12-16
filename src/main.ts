import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/caveat/latin-500.css';
import '@fontsource/special-elite/latin-400.css';
import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { App } from './ui/app';
import { toast } from './ui/dom';
import { vision } from './vision/engine';

// Schriften für die Rahmen vorladen (Canvas braucht sie fertig geladen)
void Promise.all([
  document.fonts.load('48px "Caveat"'),
  document.fonts.load('48px "Special Elite"'),
  document.fonts.load('48px "Instrument Serif"'),
]).catch(() => undefined);

const app = new App(document.getElementById('app')!);
(window as any).__motiv = app; // für automatische Tests
(window as any).__vision = vision;

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onOfflineReady() { toast('Motiv funktioniert jetzt auch offline.', 3000); },
  });
}
