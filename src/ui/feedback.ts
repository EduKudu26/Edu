// Akustische und (wo möglich) haptische Rückmeldung.

import { settings } from '../store/settings';

let ac: AudioContext | null = null;
function ctx(): AudioContext | null {
  try {
    ac ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ac.state === 'suspended') void ac.resume();
    return ac;
  } catch {
    return null;
  }
}

/** Muss einmal in einer Nutzeraktion aufgerufen werden (iOS-Audio-Freischaltung). */
export function unlockAudio() { ctx(); }

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.08, at = 0) {
  const a = ctx();
  if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function lockSound() {
  if (!settings.sound) return;
  tone(880, 0.12, 'sine', 0.07);
  tone(1320, 0.16, 'sine', 0.06, 0.07);
}

export function tickSound() {
  if (!settings.sound) return;
  tone(1000, 0.05, 'square', 0.03);
}

export function shutterSound() {
  if (!settings.sound) return;
  const a = ctx();
  if (!a) return;
  // kurzes Rauschen wie ein Verschluss
  const len = Math.floor(a.sampleRate * 0.06);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = a.createBufferSource();
  const g = a.createGain();
  g.gain.value = 0.25;
  src.buffer = buf;
  src.connect(g).connect(a.destination);
  src.start();
}

export function vibrate(ms = 15) {
  try { navigator.vibrate?.(ms); } catch { /* iOS unterstützt das nicht */ }
}
