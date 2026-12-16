// Übersetzt „aktueller Ausschnitt“ vs. „empfohlener Ausschnitt“ in kurze,
// verständliche Hinweise mit Pfeilrichtung.
//
// Die Richtungen beziehen sich immer auf das, was man auf dem Bildschirm sieht:
// Liegt der gelbe Rahmen rechts, schwenkt man die Kamera nach rechts. Das gilt
// auch für die Frontkamera (Spiegelbild), daher wird `mirrored` berücksichtigt.

import { center, iou, type Rect } from '../core/geometry';

export type Arrow = 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'rotate-cw' | 'rotate-ccw' | null;

export interface Hint { text: string; arrow: Arrow; strength: number }

export interface GuidanceInput {
  current: Rect;
  target: Rect;
  /** Kameraneigung in Grad (positiv = im Uhrzeigersinn gekippt) */
  tilt: number | null;
  /** aktueller Zoomfaktor im Sucher */
  zoom: number;
  mirrored: boolean;
  luma: number;
  clipped: number;
  /** Seiten, an denen das Hauptmotiv das Kamerabild berührt */
  touching?: { left: boolean; right: boolean; top: boolean; bottom: boolean };
  score: number;
  /** Gibt es überhaupt ein erkanntes Hauptmotiv? (Standard: ja) */
  hasSubject?: boolean;
  /** War der Rahmen in der letzten Analyse eingerastet? (für Hysterese) */
  wasLocked?: boolean;
}

export interface Guidance {
  hints: Hint[];
  /** Ausschnitt passt – Rahmen „rastet ein“ */
  locked: boolean;
  /** Überdeckung aktueller/empfohlener Ausschnitt 0..1 */
  match: number;
}

export const LOCK_IOU = 0.82;
/** Einmal eingerastet, löst sich der Rahmen erst unter diesem Wert wieder. */
export const UNLOCK_IOU = 0.74;
export const LOCK_TILT = 1.5;
export const UNLOCK_TILT = 2.5;
/** Darunter ist das Bild praktisch schwarz – dann wird nichts bewertet. */
export const TOO_DARK = 0.1;

function fmtZoom(z: number): string {
  const r = Math.round(z * 10) / 10;
  return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',')) + '×';
}

export function guide(g: GuidanceInput): Guidance {
  const hints: Hint[] = [];
  const darkHint: Hint = { text: 'Zu dunkel – mehr Licht oder auf das Motiv tippen', arrow: null, strength: 0.35 };
  // Fast schwarzes Bild (Objektiv startet, Hand vor der Linse, Nacht): nichts bewerten.
  if (g.luma < TOO_DARK) {
    return { hints: [{ ...darkHint, text: 'Zu dunkel – kein Motiv zu erkennen', strength: 1 }], locked: false, match: 0 };
  }
  const c = center(g.current), t = center(g.target);
  let dx = (t.x - c.x) / g.current.w;
  const dy = (t.y - c.y) / g.current.h;
  if (g.mirrored) dx = -dx;
  const ratio = g.target.w / g.current.w;
  const match = iou(g.current, g.target);

  if (g.tilt !== null && Math.abs(g.tilt) > LOCK_TILT) {
    hints.push({
      text: 'Horizont gerade',
      arrow: g.tilt > 0 ? 'rotate-ccw' : 'rotate-cw',
      strength: Math.min(1, Math.abs(g.tilt) / 8) + 0.3,
    });
  }

  // Ohne Motiv gibt es keine Richtung – nur Horizont und Licht.
  if (g.hasSubject === false) {
    hints.push({ text: 'Kein klares Motiv – tippe darauf', arrow: null, strength: 0.25 });
    if (g.luma < 0.18) hints.push(darkHint);
    hints.sort((a, b) => b.strength - a.strength);
    return { hints: hints.slice(0, 2), locked: false, match: 0 };
  }

  // Motiv am Rand des Kamerabildes angeschnitten → in diese Richtung schwenken
  const tch = g.touching;
  if (tch) {
    const l = g.mirrored ? tch.right : tch.left, r = g.mirrored ? tch.left : tch.right;
    if (l && !r) hints.push({ text: 'Motiv angeschnitten – nach links schwenken', arrow: 'left', strength: 0.9 });
    if (r && !l) hints.push({ text: 'Motiv angeschnitten – nach rechts schwenken', arrow: 'right', strength: 0.9 });
    if (tch.top && !tch.bottom) hints.push({ text: 'Oben ist zu wenig Platz', arrow: 'up', strength: 0.8 });
  }

  if (Math.abs(dx) > 0.06) {
    const s = Math.abs(dx);
    hints.push({
      text: `${s > 0.25 ? 'Weiter' : 'Etwas'} nach ${dx < 0 ? 'links' : 'rechts'}`,
      arrow: dx < 0 ? 'left' : 'right',
      strength: Math.min(1, s * 2.5),
    });
  }
  if (Math.abs(dy) > 0.06) {
    const s = Math.abs(dy);
    hints.push({
      text: dy < 0 ? (s > 0.25 ? 'Kamera höher halten' : 'Etwas höher') : (s > 0.25 ? 'Kamera tiefer halten' : 'Etwas tiefer'),
      arrow: dy < 0 ? 'up' : 'down',
      strength: Math.min(1, s * 2.5),
    });
  }
  if (ratio < 0.85) {
    const z = g.zoom / ratio;
    hints.push({
      text: z >= 1.35 ? `Näher ran oder ${fmtZoom(z)} zoomen` : 'Etwas näher ran',
      arrow: 'in',
      strength: Math.min(1, (1 - ratio) * 2.2),
    });
  } else if (ratio > 1.18) {
    hints.push({
      text: g.zoom > 1.05 ? 'Weniger zoomen oder zurückgehen' : 'Ein paar Schritte zurück',
      arrow: 'out',
      strength: Math.min(1, (ratio - 1) * 1.8),
    });
  }

  if (g.luma < 0.18) hints.push(darkHint);
  else if (g.clipped > 0.12) hints.push({ text: 'Sehr hell – auf helle Stelle tippen', arrow: null, strength: 0.3 });

  hints.sort((a, b) => b.strength - a.strength);
  const tiltLimit = g.wasLocked ? UNLOCK_TILT : LOCK_TILT;
  const tiltOk = g.tilt === null || Math.abs(g.tilt) <= tiltLimit;
  const locked = match >= (g.wasLocked ? UNLOCK_IOU : LOCK_IOU) && tiltOk && g.score >= (g.wasLocked ? 55 : 60);
  return { hints: locked ? [] : hints.slice(0, 2), locked, match };
}
