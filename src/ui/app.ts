// App-Steuerung: Ansichten wechseln, Blätter öffnen, Fotos anlegen.

import { savePhoto, suggestCrop, photoFromFile, loadCustomLooks } from '../photo';
import type { PoseTemplate } from '../poses/library';
import { db, type PhotoRecord } from '../store/db';
import { save, settings } from '../store/settings';
import { vision } from '../vision/engine';
import { CameraView } from './cameraView';
import { el, iconButton, toast } from './dom';
import { EditorView } from './editorView';
import { GalleryView } from './galleryView';
import { posePicker, settingsPanel } from './sheets';

export type ViewName = 'camera' | 'editor' | 'gallery' | 'welcome';

export class App {
  readonly root: HTMLElement;
  camera: CameraView;
  editor: EditorView;
  gallery: GalleryView;
  private welcome: HTMLElement;
  current: ViewName | null = null;
  private thumbUrl: string | null = null;

  constructor(mount: HTMLElement) {
    this.camera = new CameraView(this);
    this.editor = new EditorView(this);
    this.gallery = new GalleryView(this);
    this.welcome = this.buildWelcome();
    this.root = el('main', { class: 'app' }, this.welcome, this.camera.root, this.editor.root, this.gallery.root);
    mount.replaceChildren(this.root);
    void loadCustomLooks();
    // Modelle früh im Hintergrund laden
    setTimeout(() => void vision.init().catch(() => undefined), 800);
    this.show(settings.welcomed ? 'camera' : 'welcome');
  }

  show(v: ViewName) {
    if (this.current === v) return;
    const prev = this.current;
    if (prev === 'camera') this.camera.leave();
    if (prev === 'gallery') this.gallery.leave();
    this.current = v;
    for (const [name, node] of [['welcome', this.welcome], ['camera', this.camera.root], ['editor', this.editor.root], ['gallery', this.gallery.root]] as const) {
      node.classList.toggle('active', name === v);
      node.toggleAttribute('hidden', name !== v);
    }
    if (v === 'camera') void this.camera.enter();
    if (v === 'gallery') void this.gallery.enter();
  }

  private buildWelcome(): HTMLElement {
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    return el('section', { class: 'view welcome-view' },
      el('div', { class: 'welcome-inner' },
        el('img', { src: 'icons/icon.svg', alt: '', class: 'welcome-icon' }),
        el('h1', { class: 'serif hero' }, 'Motiv'),
        el('p', { class: 'lead' }, 'Deine Kamera, die mitdenkt.'),
        el('ul', { class: 'features' },
          el('li', {}, el('b', {}, 'Scan'), ' – findet den besten Ausschnitt und zeigt dir mit einem gelben Rahmen, wohin du schwenken oder zoomen solltest.'),
          el('li', {}, el('b', {}, 'Posen'), ' – Vorlagen direkt im Sucher, mit Live-Übereinstimmung.'),
          el('li', {}, el('b', {}, 'Film-Looks & Abzüge'), ' – analoge Farben, Korn, Datumsstempel und schöne Rahmen.'),
        ),
        el('p', { class: 'muted small' }, 'Alles bleibt auf deinem Gerät. Kein Konto, kein Abo, keine Werbung.'),
        !standalone && ios ? el('p', { class: 'install-hint' }, 'Tipp: In Safari auf ', el('b', {}, 'Teilen'), ' → ', el('b', {}, 'Zum Home-Bildschirm'), ' tippen – dann startet Motiv wie eine echte App.') : '',
        el('button', {
          type: 'button', class: 'btn primary wide big',
          onclick: () => { save({ welcomed: true }); this.show('camera'); },
        }, 'Kamera starten'),
      ),
    );
  }

  /** Blatt von unten mit beliebigem Inhalt. */
  openSheet(title: string, content: (close: () => void) => HTMLElement) {
    const close = () => { back.classList.add('closing'); setTimeout(() => back.remove(), 180); };
    const sheet = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('div', { class: 'sheet-head' }, el('h2', {}, title), iconButton('close', 'Schließen', close)),
      el('div', { class: 'sheet-body' }, content(close)),
    );
    const back = el('div', { class: 'sheet-backdrop', onclick: (e: Event) => { if (e.target === back) close(); } }, sheet);
    document.body.append(back);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
    document.addEventListener('keydown', onKey);
  }

  openSettings() {
    this.openSheet('Einstellungen', (close) => settingsPanel(close, () => undefined));
  }

  openPosePicker(pick: (p: PoseTemplate | null) => void, current: PoseTemplate | null) {
    this.openSheet('Posen', (close) => posePicker(current, pick, close));
  }

  /** Neue Aufnahme speichern und direkt entwickeln. */
  async openNewPhoto(canvas: HTMLCanvasElement, meta: PhotoRecord['meta']) {
    const rec = await savePhoto(canvas, meta);
    const suggestion = suggestCrop(canvas, canvas.width, canvas.height);
    this.show('editor');
    await this.editor.open(rec, 'camera', suggestion);
  }

  async importFile(file: File) {
    try {
      const canvas = await photoFromFile(file);
      await this.openNewPhoto(canvas, { aspect: `${canvas.width}×${canvas.height}`, zoom: 1, lens: '', source: 'datei' });
    } catch (err) {
      toast('Foto konnte nicht geöffnet werden: ' + (err as Error).message, 4000);
    }
  }

  async openPhoto(id: string) {
    const rec = await db.getPhoto(id);
    if (!rec) { toast('Foto nicht gefunden'); return; }
    this.show('editor');
    await this.editor.open(rec, 'gallery');
  }

  async latestThumbUrl(): Promise<string | null> {
    const list = await db.listPhotos();
    const p = list.find((x) => x.thumb);
    if (this.thumbUrl) URL.revokeObjectURL(this.thumbUrl);
    this.thumbUrl = p?.thumb ? URL.createObjectURL(p.thumb) : null;
    return this.thumbUrl;
  }
}
