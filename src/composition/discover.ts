// „Entdecken“: sucht in der ganzen Szene nach lohnenden Motiven – auch
// kleinen, weit entfernten – und schlägt für jedes einen schön komponierten
// Ausschnitt vor. Dazu: wie stark man zoomen muss und wie der Zoom beim
// Zielen automatisch mitgeht.

import { area, clamp, coverage, cropAt, maxCrop, type Point, type Rect } from '../core/geometry';
import type { Analysis, SaliencyMap, Subject } from '../core/types';
import { salientRegions } from '../vision/saliency';
import { colorAdjective } from './light';
import { anchorFor, DEFAULT_WEIGHTS, scoreCrop, type GuideMode, type Scene, type Weights } from './scoring';

/** Wie lohnend ist eine Objektklasse als Fotomotiv? (0..1) */
const INTEREST: Record<string, number> = {
  dog: 1, cat: 1, bird: 1, horse: 1, sheep: 1, cow: 1, elephant: 1, bear: 1, zebra: 1, giraffe: 1,
  person: 0.9,
  boat: 0.7, airplane: 0.7, kite: 0.7, train: 0.65, bicycle: 0.6, motorcycle: 0.6, car: 0.5, bus: 0.5, truck: 0.45,
  'hot air balloon': 0.8, umbrella: 0.5, surfboard: 0.6, 'sports ball': 0.5, frisbee: 0.5,
  pizza: 0.6, cake: 0.65, donut: 0.55, sandwich: 0.5, 'wine glass': 0.45, cup: 0.4, bowl: 0.4,
  vase: 0.45, 'potted plant': 0.4, clock: 0.35, 'teddy bear': 0.55, book: 0.25, bottle: 0.25,
  laptop: 0.15, 'cell phone': 0.15, keyboard: 0.1, mouse: 0.1, remote: 0.1, chair: 0.15,
};
const ANIMALS = new Set(['dog', 'cat', 'bird', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);

const PLURAL: Record<string, string> = {
  Kuh: 'Kühe', Schaf: 'Schafe', Pferd: 'Pferde', Vogel: 'Vögel', Hund: 'Hunde', Katze: 'Katzen',
  Person: 'Personen', Auto: 'Autos', Tier: 'Tiere', Boot: 'Boote', Elefant: 'Elefanten', Giraffe: 'Giraffen',
};

export function interestOf(s: Subject): number {
  if (s.kind === 'face') return 0.8;
  if (s.kind === 'saliency') return 0.4;
  if (s.kind === 'person') return INTEREST.person;
  return INTEREST[s.category ?? ''] ?? 0.3;
}

function family(s: Subject): string {
  if (s.kind === 'person' || s.kind === 'face') return 'mensch';
  if (s.category && ANIMALS.has(s.category)) return 'tier';
  return s.label;
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Lücke zwischen zwei Boxen (0, wenn sie sich überlappen). */
function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return Math.hypot(dx, dy);
}

export interface Cluster { box: Rect; members: Subject[]; label: string; interest: number; score: number; facing: number }

/**
 * Fasst nahe beieinander liegende, ähnliche Motive zu Gruppen zusammen
 * (zwei Kühe nebeneinander → ein Bild mit beiden).
 */
export function clusterSubjects(subjects: Subject[]): Cluster[] {
  const groups: Subject[][] = [];
  for (const s of subjects.slice().sort((a, b) => area(b.box) - area(a.box))) {
    const g = groups.find((grp) => grp.some((o) => family(o) === family(s)
      && gap(o.box, s.box) < 0.8 * Math.max(Math.min(o.box.w, s.box.w), Math.min(o.box.h, s.box.h))));
    if (g) g.push(s); else groups.push([s]);
  }
  return groups.map((m) => {
    const box = m.reduce((r, s) => union(r, s.box), m[0].box);
    const labels = new Set(m.map((s) => s.label));
    // Unsichere Tier-Erkennung (klein, weit weg): lieber „Tier“ als falsch „Katze“ statt „Hund“
    const unsure = family(m[0]) === 'tier' && Math.max(...m.map((x) => x.score)) < 0.6;
    const one = unsure ? 'Tier' : m[0].label;
    const label = m.length === 1 ? one : labels.size === 1 && !unsure ? (PLURAL[one] ?? one) : family(m[0]) === 'tier' ? 'Tiere' : 'Gruppe';
    return {
      box, members: m, label,
      interest: Math.max(...m.map(interestOf)) * (m.length > 1 ? 1.08 : 1),
      score: Math.max(...m.map((s) => s.score)),
      facing: m.length === 1 ? (m[0].facing ?? 0) : 0,
    };
  });
}

export interface Proposal {
  /** Vorschlag im Kamerabild (normalisiert) */
  crop: Rect;
  /** dafür nötiger Zoom gegenüber dem ganzen Bild */
  zoom: number;
  label: string;
  /** Bewertung der Komposition 0..100 */
  score: number;
  /** Gesamtrang (Komposition × Interesse) */
  rank: number;
  subject: Rect;
  /** Klassen der Motive (zum Wiederfinden, z. B. „dog“, „cat“) */
  categories: string[];
  /** Anzahl der Motive im Vorschlag */
  members: number;
}

export interface DiscoverOptions {
  /** Seitenverhältnis des Fotos (Breite/Höhe) */
  aspect: number;
  /** Seitenverhältnis des Kamerabildes */
  imgAspect: number;
  maxZoom: number;
  weights?: Weights;
  mode?: GuideMode;
  max?: number;
}

function sceneFor(c: Cluster, all: Subject[], a: Pick<Analysis, 'horizon' | 'saliency'>, imgAspect: number): Scene {
  const primary: Subject = {
    box: c.box,
    kind: c.members.length === 1 ? c.members[0].kind : 'object',
    label: c.label, score: c.score, facing: c.facing,
  };
  return {
    imgAspect, primary,
    others: all.filter((s) => !c.members.includes(s)),
    anchor: anchorFor(primary, null),
    pose: null, horizon: a.horizon, saliency: a.saliency, tilt: null,
  };
}

/**
 * Komponiert einen Ausschnitt um ein Motiv: Größe so, dass das Motiv gut
 * zur Geltung kommt, dann lokale Suche nach der besten Position/Größe.
 */
export function composeAround(scene: Scene, opts: DiscoverOptions): { crop: Rect; score: number } {
  const p = scene.primary!;
  const m = maxCrop(opts.aspect, opts.imgAspect);
  const minS = 1 / opts.maxZoom;
  // Startgröße: Motiv nimmt ca. 55 % der Höhe bzw. Breite ein
  // kleine Dinge mit etwas mehr Umgebung, damit das Bild nicht zu eng wird
  const fill = p.kind === 'person' ? 0.7 : 0.5;
  const s0 = clamp(Math.max(p.box.w / m.w, p.box.h / m.h) / fill, minS, 1);
  const c = { x: p.box.x + p.box.w / 2, y: p.box.y + p.box.h / 2 };
  let best: { crop: Rect; score: number } | null = null;
  for (const f of [0.75, 0.85, 1, 1.15, 1.35, 1.6]) {
    const s = clamp(s0 * f, minS, 1);
    const w = m.w * s, h = m.h * s;
    for (let ix = -4; ix <= 4; ix++) {
      for (let iy = -3; iy <= 3; iy++) {
        const cx = c.x + (ix / 4) * w * 0.3, cy = c.y + (iy / 3) * h * 0.22;
        const crop = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
        let sc = scoreCrop(crop, scene, opts.weights ?? DEFAULT_WEIGHTS, opts.mode ?? 'thirds').score;
        // leichte Vorliebe für die Startgröße, damit Vorschläge nicht zu weit werden
        sc *= 0.9 + 0.1 * Math.exp(-((Math.log(f)) ** 2) / 0.08);
        if (!best || sc > best.score) best = { crop, score: sc };
      }
    }
  }
  return best!;
}

/**
 * Findet bis zu `max` lohnende Motive und liefert Vorschläge, beste zuerst.
 */
export function discover(a: Pick<Analysis, 'subjects' | 'horizon' | 'saliency' | 'thumb'>, opts: DiscoverOptions): Proposal[] {
  const m = maxCrop(opts.aspect, opts.imgAspect);
  let subjects = a.subjects.filter((s) => s.score >= 0.3 && interestOf(s) >= 0.2);
  // Gesichter, die in einer Person stecken, nicht doppelt
  subjects = subjects.filter((s) => s.kind !== 'face' || !subjects.some((o) => o.kind === 'person'
    && s.box.x >= o.box.x - 0.01 && s.box.x + s.box.w <= o.box.x + o.box.w + 0.01));
  const proposals: Proposal[] = [];
  // Starker Zoom macht Fotos unscharf – bis 4× ohne Abzug, darüber zunehmend
  const zoomPenalty = (z: number) => (z <= 4 ? 1 : Math.max(0.45, 1 - (z - 4) * 0.12));
  const push = (scene: Scene, label: string, interest: number, conf: number, cats: Set<string>, members: number, subject: Rect) => {
    const { crop, score } = composeAround(scene, opts);
    const zoom = m.w / crop.w;
    // Was ohne Zoom schon wirkt, ist kein „Entdecken“ – leicht abwerten
    const wholeFrame = zoom < 1.15 ? 0.85 : 1;
    const rank = (score / 100) * interest * (0.6 + 0.4 * conf) * wholeFrame * zoomPenalty(zoom);
    proposals.push({ crop, zoom, label, score, rank, subject, categories: [...cats], members });
  };

  // 1) Erkannte Motive (einzeln oder als Gruppe)
  for (const c of clusterSubjects(subjects)) {
    const cats = new Set(c.members.map((x) => x.category ?? x.kind));
    // Tiere werden beim Wiederfinden oft verwechselt (Hund ↔ Katze) – alle Tiere zählen
    if ([...cats].some((k) => ANIMALS.has(k))) ANIMALS.forEach((k) => cats.add(k));
    push(sceneFor(c, subjects, a, opts.imgAspect), c.label, c.interest, c.score, cats, c.members.length, c.box);

    // 2) Große Objekte: zusätzlich ein Detail (Scheinwerfer, Rad, Blüte …)
    const big = c.members.length === 1 && c.members[0].kind === 'object' && area(c.box) > 0.12;
    if (big && a.saliency) {
      const peak = salientPeak(a.saliency, c.box);
      if (peak) {
        const dw = c.box.w * 0.32, dh = c.box.h * 0.32;
        const box = { x: peak.x - dw / 2, y: peak.y - dh / 2, w: dw, h: dh };
        const detail: Subject = { box, kind: 'object', label: `${c.label}-Detail`, score: c.score, category: c.members[0].category };
        const sc = sceneFor({ ...c, box, members: [detail], label: detail.label }, subjects, a, opts.imgAspect);
        push(sc, detail.label, c.interest * 0.85, c.score, new Set(), 1, box);
      }
    }
  }

  // 3) Auffällige Bereiche ohne erkanntes Objekt (Strukturen, Farben, Licht)
  if (a.saliency) {
    for (const r of salientRegions(a.saliency, 3)) {
      if (subjects.some((s) => coverage(r.box, s.box) > 0.5 || coverage(s.box, r.box) > 0.6)) continue;
      const adj = a.thumb ? colorAdjective(a.thumb, r.box) : '';
      const label = adj ? `${adj} Detail` : 'Detail';
      const s: Subject = { box: r.box, kind: 'saliency', label, score: Math.min(1, r.strength * 3) };
      const c: Cluster = { box: r.box, members: [s], label, interest: 0.45, score: s.score, facing: 0 };
      push(sceneFor(c, subjects, a, opts.imgAspect), label, 0.45, s.score, new Set(), 1, r.box);
    }
  }

  proposals.sort((x, y) => y.rank - x.rank);
  // Fast gleiche Vorschläge nur einmal
  const out: Proposal[] = [];
  for (const p of proposals) {
    if (out.some((o) => overlapRatio(o.crop, p.crop) > 0.8)) continue;
    out.push(p);
    if (out.length >= (opts.max ?? 4)) break;
  }
  return out;
}

/** Hellster Punkt der Auffälligkeitskarte innerhalb eines Bereichs. */
function salientPeak(map: SaliencyMap, r: Rect): Point | null {
  let best = -1, bx = 0, by = 0;
  const x0 = Math.floor(r.x * map.w), x1 = Math.ceil((r.x + r.w) * map.w);
  const y0 = Math.floor(r.y * map.h), y1 = Math.ceil((r.y + r.h) * map.h);
  for (let y = Math.max(0, y0); y < Math.min(map.h, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(map.w, x1); x++) {
      // leicht geglättet: 3×3-Nachbarschaft
      let v = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = Math.min(map.h - 1, Math.max(0, y + dy)), xx = Math.min(map.w - 1, Math.max(0, x + dx));
        v += map.data[yy * map.w + xx];
      }
      if (v > best) { best = v; bx = x; by = y; }
    }
  }
  return best > 0 ? { x: (bx + 0.5) / map.w, y: (by + 0.5) / map.h } : null;
}

function overlapRatio(a: Rect, b: Rect): number {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(area(a), area(b));
}

// ── Auto-Zoom ──

/**
 * Zoom, bei dem das Ziel (in Koordinaten des ungezoomten Kamerabildes)
 * – mittig vor der Kamera – den Sucher ausfüllt.
 */
export function fitZoom(target: Rect, aspect: number, imgAspect: number): number {
  const m = maxCrop(aspect, imgAspect);
  return Math.max(1, Math.min(m.w / target.w, m.h / target.h));
}

/**
 * Automatischer Zoom beim Zielen: so weit hineinzoomen, wie das Ziel noch
 * komplett im (mittig gezoomten) Sucher bleibt – höchstens bis es ihn füllt.
 * Je genauer man auf das Ziel hält, desto weiter geht der Zoom.
 */
export function autoZoom(target: Rect, aspect: number, imgAspect: number, maxZoom: number): number {
  const m = maxCrop(aspect, imgAspect);
  const fit = fitZoom(target, aspect, imgAspect);
  const c: Point = { x: target.x + target.w / 2, y: target.y + target.h / 2 };
  // Sucher bei Zoom z: zentriert, Breite m.w / z → Ziel bleibt sichtbar, solange
  // |c - 0.5| + t/2 ≤ m/(2z)
  const zx = m.w / (2 * (Math.abs(c.x - 0.5) + target.w / 2));
  const zy = m.h / (2 * (Math.abs(c.y - 0.5) + target.h / 2));
  return clamp(Math.min(fit, zx, zy), 1, maxZoom);
}

/** Sichtbarer Ausschnitt des ungezoomten Kamerabildes bei Zoom z (mittig). */
export function viewAt(aspect: number, imgAspect: number, z: number): Rect {
  return cropAt({ x: 0.5, y: 0.5 }, aspect, imgAspect, z);
}

/**
 * Vorschlag für die ganze Szene, wenn kein einzelnes Motiv heraussticht
 * (z. B. eine Glasfassade oder ein Treppenhaus): der stärkste auffällige
 * Bereich – oder die Bildmitte – schön ins Bild gesetzt.
 */
export function sceneProposal(a: Pick<Analysis, 'subjects' | 'horizon' | 'saliency'>, opts: DiscoverOptions, label: string): Proposal {
  const region = a.saliency ? salientRegions(a.saliency, 1)[0] : undefined;
  const box = region && area(region.box) > 0.04 ? region.box : { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
  const s: Subject = { box, kind: 'saliency', label, score: 0.6 };
  const c: Cluster = { box, members: [s], label, interest: 0.5, score: 0.6, facing: 0 };
  const scene = sceneFor(c, a.subjects, a, opts.imgAspect);
  const { crop, score } = composeAround(scene, opts);
  const m = maxCrop(opts.aspect, opts.imgAspect);
  return { crop, zoom: m.w / crop.w, label, score, rank: score / 200, subject: box, categories: [], members: 1 };
}
