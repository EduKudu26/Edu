// Einstellungen und Posen-Auswahl als Blätter von unten.

import { DEFAULT_WEIGHTS, type Weights } from '../composition/scoring';
import { loadCustomLooks, photoFromFile } from '../photo';
import { drawPose, POSES, templateFromLandmarks, type PoseCategory, type PoseTemplate } from '../poses/library';
import { db } from '../store/db';
import { resetWeights, save, settings } from '../store/settings';
import { grabPixels, vision } from '../vision/engine';
import { button, chips, el, icon, slider, toast, toggle } from './dom';
import { Level } from './level';

const WEIGHT_LABELS: Record<keyof Weights, string> = {
  placement: 'Motiv auf Drittellinien',
  leadRoom: 'Platz in Blickrichtung',
  horizon: 'Horizont-Lage',
  limbs: 'Nichts abschneiden',
  margin: 'Abstand zum Rand',
  balance: 'Ausgewogenheit',
  size: 'Motivgröße',
  clutter: 'Ruhige Ränder',
};

export function settingsPanel(close: () => void, onChange: () => void): HTMLElement {
  const weights = el('div', { class: 'sliders' });
  const renderWeights = () => weights.replaceChildren(...(Object.keys(DEFAULT_WEIGHTS) as (keyof Weights)[]).map((k) =>
    slider({
      label: WEIGHT_LABELS[k], min: 0, max: 2, step: 0.05, value: settings.weights[k], neutral: DEFAULT_WEIGHTS[k],
      format: (v) => v.toFixed(2).replace('.', ','),
      onInput: (v) => save({ weights: { ...settings.weights, [k]: v } }),
    })));
  renderWeights();

  const luts = el('div', { class: 'list' });
  const renderLuts = async () => {
    const all = await db.listLuts();
    luts.replaceChildren(...(all.length ? all.map((l) => el('div', { class: 'list-row' }, el('span', {}, l.name),
      button(icon('trash'), async () => { await db.deleteLut(l.id); await loadCustomLooks(); void renderLuts(); }, { class: 'icon-btn', 'aria-label': `${l.name} löschen` })))
      : [el('p', { class: 'muted small' }, 'Keine eigenen LUTs. Importiere .cube-Dateien im Editor unter „Looks“.')]));
  };
  void renderLuts();

  const poses = el('div', { class: 'list' });
  const renderPoses = async () => {
    const all = await db.listPoses();
    poses.replaceChildren(...(all.length ? all.map((p) => el('div', { class: 'list-row' }, el('span', {}, p.name),
      button(icon('trash'), async () => { await db.deletePose(p.id); void renderPoses(); }, { class: 'icon-btn', 'aria-label': `${p.name} löschen` })))
      : [el('p', { class: 'muted small' }, 'Keine eigenen Posen. Lege sie in der Posen-Auswahl aus einem Foto an.')]));
  };
  void renderPoses();

  const storage = el('p', { class: 'muted small' }, 'Speicher wird ermittelt …');
  void (async () => {
    try {
      const est = await navigator.storage?.estimate?.();
      const persisted = await navigator.storage?.persisted?.();
      const mb = (n?: number) => (n ? (n / 1024 / 1024).toFixed(0) : '?');
      storage.textContent = `Belegt: ${mb(est?.usage)} MB von ca. ${mb(est?.quota)} MB · ${persisted ? 'dauerhaft gespeichert' : 'Browser darf bei Platzmangel löschen'}`;
    } catch { storage.textContent = 'Speicherinfo nicht verfügbar.'; }
  })();

  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;

  return el('div', { class: 'settings' },
    el('h3', {}, 'Kompositions-Regeln'),
    el('p', { class: 'muted small' }, 'Wie stark jede Regel in die Bewertung eingeht. 0 = ignorieren. Doppeltippen setzt zurück.'),
    chips([{ value: 'thirds', label: 'Drittelregel' }, { value: 'golden', label: 'Goldener Schnitt' }], settings.guideMode, (v) => save({ guideMode: v as any })),
    weights,
    button('Standardwerte', () => { resetWeights(); renderWeights(); }, { class: 'btn ghost small' }),

    el('h3', {}, 'Aufnahme'),
    toggle('Automatisch auslösen, wenn der Rahmen einrastet', settings.autoShutter, (v) => save({ autoShutter: v })),
    toggle('Beim Öffnen direkt nach Motiven suchen (Entdecken)', settings.autoExplore, (v) => save({ autoExplore: v })),
    toggle('Szenen benennen (z. B. Glasfassade, Treppe) mit Foto-Tipp', settings.sceneNames, (v) => save({ sceneNames: v })),
    toggle('Töne', settings.sound, (v) => save({ sound: v })),
    toggle('Frontkamera-Fotos spiegeln (wie im Sucher)', settings.mirrorFront, (v) => save({ mirrorFront: v })),

    el('h3', {}, 'Wasserwaage'),
    toggle('Wasserwaage anzeigen', settings.showLevel, (v) => { save({ showLevel: v }); onChange(); }),
    toggle('Richtung umkehren (falls sie falsch herum anzeigt)', settings.levelInvert, (v) => save({ levelInvert: v })),
    Level.needsPermission() ? button('Bewegungssensor erlauben', async () => {
      const r = await new Level().start();
      toast(r === 'ok' ? 'Bewegungssensor erlaubt' : 'Nicht erlaubt – in den iOS-Einstellungen unter Safari → Bewegung & Ausrichtung aktivieren', 3500);
      onChange();
    }, { class: 'btn small' }) : '',

    el('h3', {}, 'Eigene LUTs'), luts,
    el('h3', {}, 'Eigene Posen'), poses,

    el('h3', {}, 'Speicher & Datenschutz'),
    storage,
    el('p', { class: 'muted small' }, 'Motiv arbeitet komplett auf deinem Gerät: keine Konten, keine Werbung, keine Analyse-Dienste. Fotos, Einstellungen und Modelle bleiben lokal.'),
    !standalone ? el('div', { class: 'install-hint' }, el('strong', {}, 'Als App installieren: '), 'In Safari unten auf ', el('b', {}, 'Teilen'), ' tippen → ', el('b', {}, 'Zum Home-Bildschirm'), '.') : '',

    el('h3', {}, 'Diagnose'),
    toggle('Technische Infos im Sucher', settings.debug, (v) => { save({ debug: v }); onChange(); }),
    el('p', { class: 'muted small' }, `Bilderkennung: ${vision.state === 'ready' ? 'bereit' : vision.state === 'error' ? 'Fehler – ' + vision.error : vision.state === 'loading' ? 'lädt …' : 'noch nicht geladen'}${vision.mode ? ` (${vision.mode === 'worker' ? 'Hintergrund-Thread' : 'Hauptthread'})` : ''}`),
    el('p', { class: 'muted small' }, `Version ${__APP_VERSION__}`),
    button('Schließen', close, { class: 'btn primary wide' }),
  );
}

declare const __APP_VERSION__: string;

const CATS: (PoseCategory | 'Alle')[] = ['Alle', 'Einzelperson', 'Stehen', 'Sitzen', 'Paar', 'Gruppe', 'Urlaub', 'Eigene'];

function poseCard(p: PoseTemplate, on: boolean, pick: () => void): HTMLElement {
  const c = el('canvas', { width: 150, height: 200, class: 'pose-canvas' }) as HTMLCanvasElement;
  const ctx = c.getContext('2d')!;
  drawPose(ctx, p, 3 / 4, (q) => ({ x: q.x * 150, y: q.y * 200 }), '#2b2925', 0.85);
  return el('button', { type: 'button', class: `pose-card ${on ? 'on' : ''}`, onclick: pick }, c, el('span', {}, p.name));
}

export function posePicker(current: PoseTemplate | null, pick: (p: PoseTemplate | null) => void, close: () => void): HTMLElement {
  let cat: PoseCategory | 'Alle' = 'Alle';
  let custom: PoseTemplate[] = [];
  const grid = el('div', { class: 'pose-grid' });
  const render = () => {
    const all = [...POSES, ...custom].filter((p) => cat === 'Alle' || p.category === cat);
    grid.replaceChildren(...all.map((p) => poseCard(p, current?.id === p.id, () => { pick(p); close(); })));
    if (!all.length) grid.append(el('p', { class: 'muted small' }, 'Noch keine Posen in dieser Kategorie.'));
  };
  void db.listPoses().then((c) => { custom = c; render(); });
  render();

  const file = el('input', { type: 'file', accept: 'image/*', hidden: true }) as HTMLInputElement;
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    toast('Pose wird erkannt …', 2000);
    try {
      const canvas = await photoFromFile(f);
      const img = grabPixels(canvas, canvas.width, canvas.height, 512);
      const a = await vision.analyze(img, { objects: false, faces: false, poses: true });
      const name = (prompt('Name für die Pose:', 'Meine Pose') || 'Meine Pose').slice(0, 30);
      const t = templateFromLandmarks(name, a.poses, canvas.width / canvas.height);
      if (!t) { toast('Keine Person erkannt – versuche ein Foto, auf dem die ganze Person zu sehen ist.', 4000); return; }
      await db.putPose(t);
      custom = await db.listPoses();
      pick(t);
      close();
    } catch (err) {
      toast('Pose konnte nicht erkannt werden: ' + (err as Error).message, 4000);
    }
  });

  return el('div', { class: 'pose-picker' },
    chips(CATS.map((c) => ({ value: c, label: c })), cat, (v) => { cat = v; render(); }, 'scroll'),
    grid,
    el('div', { class: 'row gap' },
      button('Keine Pose', () => { pick(null); close(); }, { class: 'btn ghost grow' }),
      button(el('span', { class: 'row' }, icon('plus'), 'Aus Foto'), () => file.click(), { class: 'btn grow' }),
    ),
    file,
  );
}
