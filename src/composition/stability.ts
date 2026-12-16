// Beruhigt die Live-Analyse, damit Rahmen, Hinweise und Horizont nicht von
// Bild zu Bild springen. Alle Klassen bekommen pro Analyse einen Wert und
// geben einen geglätteten bzw. „bestätigten“ Wert zurück.

import { area, iou, lerpRect } from '../core/geometry';
import type { Horizon, Subject } from '../core/types';
import type { Hint } from './guidance';

// ── Hauptmotiv ──

/**
 * Glättet das Hauptmotiv über mehrere Analysen.
 * - Bleibt es dasselbe Motiv (Überlappung), wird die Box weich nachgeführt.
 * - Ein anderes Motiv übernimmt erst, wenn es zweimal hintereinander gewinnt.
 * - Verschwindet das Motiv kurz, wird es noch zwei Analysen gehalten.
 */
export class SubjectSmoother {
  private cur: Subject | null = null;
  private pending: Subject | null = null;
  private pendingCount = 0;
  private missing = 0;

  constructor(private alpha = 0.4, private confirm = 2, private hold = 2) {}

  reset() { this.cur = null; this.pending = null; this.pendingCount = 0; this.missing = 0; }

  update(next: Subject | null): Subject | null {
    if (!next) {
      this.pending = null; this.pendingCount = 0;
      if (this.cur && ++this.missing <= this.hold) return this.cur;
      this.cur = null;
      return null;
    }
    this.missing = 0;
    if (!this.cur) {
      // erstes Motiv: Personen und Gesichter sofort, alles andere nach Bestätigung
      if (next.kind === 'person' || next.kind === 'face' || this.sameAsPending(next)) {
        this.cur = next; this.pending = null; this.pendingCount = 0;
        return this.cur;
      }
      this.pending = next; this.pendingCount = 1;
      return null;
    }
    if (iou(this.cur.box, next.box) > 0.25 || (sameKind(this.cur, next) && iou(this.cur.box, next.box) > 0.1)) {
      // gleiches Motiv → weich nachführen. Personen sind genau erkannt und dürfen schneller folgen.
      const a = next.kind === 'person' || next.kind === 'face' ? Math.max(this.alpha, 0.6) : this.alpha;
      this.cur = { ...next, box: lerpRect(this.cur.box, next.box, a) };
      this.pending = null; this.pendingCount = 0;
      return this.cur;
    }
    // anderes Motiv: Personen verdrängen Auffälligkeiten sofort
    if ((next.kind === 'person' || next.kind === 'face') && this.cur.kind !== 'person' && this.cur.kind !== 'face') {
      this.cur = next; this.pending = null; this.pendingCount = 0;
      return this.cur;
    }
    if (this.sameAsPending(next)) {
      if (++this.pendingCount >= this.confirm) {
        this.cur = next; this.pending = null; this.pendingCount = 0;
      } else {
        this.pending = next;
      }
    } else {
      this.pending = next; this.pendingCount = 1;
    }
    return this.cur;
  }

  private sameAsPending(s: Subject): boolean {
    return !!this.pending && iou(this.pending.box, s.box) > 0.25;
  }
}

function sameKind(a: Subject, b: Subject) { return a.kind === b.kind && a.label === b.label; }

// ── Horizont aus dem Bild ──

/** Größter Winkel, den wir einer Linie im Bild als „Horizont“ glauben. */
export const MAX_IMAGE_HORIZON = 10;

/**
 * Ein im Bild erkannter Horizont zählt nur, wenn er
 *  - fast waagerecht liegt (Tischkanten u. ä. sind meist schräger),
 *  - deutlich erkannt wurde und
 *  - in mindestens 3 der letzten 5 Analysen ähnlich auftaucht.
 * Rückgabe: geglätteter Horizont (Median) oder null.
 */
export class HorizonFilter {
  private hist: (Horizon | null)[] = [];

  reset() { this.hist = []; }

  update(h: Horizon | null): Horizon | null {
    const ok = h && h.confidence > 0.6 && Math.abs(h.angle) <= MAX_IMAGE_HORIZON ? h : null;
    this.hist.push(ok);
    if (this.hist.length > 5) this.hist.shift();
    const good = this.hist.filter(Boolean) as Horizon[];
    if (good.length < 3) return null;
    const angles = good.map((g) => g.angle).sort((a, b) => a - b);
    const med = angles[angles.length >> 1];
    const agree = good.filter((g) => Math.abs(g.angle - med) < 2.5);
    if (agree.length < 3) return null;
    const ys = agree.map((g) => g.y).sort((a, b) => a - b);
    return {
      angle: agree.reduce((s, g) => s + g.angle, 0) / agree.length,
      y: ys[ys.length >> 1],
      confidence: Math.min(...agree.map((g) => g.confidence)),
    };
  }
}

// ── Hinweise ──

/**
 * Zeigt einen Hinweis erst, wenn er zweimal hintereinander vorkommt, und
 * lässt ihn mindestens `minShow` ms stehen. So flackern die Texte nicht.
 */
export class HintStabilizer {
  private seen = new Map<string, number>();
  private shown = new Map<string, { hint: Hint; since: number; lastSeen: number }>();

  constructor(private confirm = 2, private minShow = 1200, private max = 2) {}

  reset() { this.seen.clear(); this.shown.clear(); }

  update(hints: Hint[], now: number): Hint[] {
    const present = new Set(hints.map((h) => h.text));
    for (const k of [...this.seen.keys()]) if (!present.has(k)) this.seen.delete(k);
    for (const h of hints) {
      const n = (this.seen.get(h.text) ?? 0) + 1;
      this.seen.set(h.text, n);
      const s = this.shown.get(h.text);
      if (s) { s.hint = h; s.lastSeen = now; }
      else if (n >= this.confirm) this.shown.set(h.text, { hint: h, since: now, lastSeen: now });
    }
    for (const [k, s] of [...this.shown]) {
      if (!present.has(k) && now - s.since >= this.minShow && now - s.lastSeen > 350) this.shown.delete(k);
    }
    // Gegensätzliche Richtungen nie gleichzeitig zeigen – der neuere Hinweis gewinnt.
    const list = [...this.shown.values()].sort((a, b) => b.lastSeen - a.lastSeen || b.hint.strength - a.hint.strength);
    const out: Hint[] = [];
    const usedArrows = new Set<string>();
    for (const s of list) {
      const ax = axis(s.hint.arrow);
      if (ax && usedArrows.has(ax)) { if (!present.has(s.hint.text)) this.shown.delete(s.hint.text); continue; }
      if (ax) usedArrows.add(ax);
      out.push(s.hint);
    }
    out.sort((a, b) => b.strength - a.strength);
    return out.slice(0, this.max);
  }
}

function axis(a: Hint['arrow']): string | null {
  if (a === 'left' || a === 'right') return 'h';
  if (a === 'up' || a === 'down') return 'v';
  if (a === 'in' || a === 'out') return 'z';
  if (a === 'rotate-cw' || a === 'rotate-ccw') return 'r';
  return null;
}

/** Glättet eine Zahl (z. B. die Punktzahl) exponentiell. */
export class Ema {
  value: number | null = null;
  constructor(private alpha = 0.35) {}
  reset() { this.value = null; }
  update(v: number): number {
    this.value = this.value === null ? v : this.value + (v - this.value) * this.alpha;
    return this.value;
  }
}

/** Ist ein Motiv groß genug, dass „angeschnitten“ am Rand normal ist? */
export function fillsFrame(s: Subject): boolean {
  return area(s.box) > 0.45 || s.box.w > 0.85 || s.box.h > 0.85;
}
