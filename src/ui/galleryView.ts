// Galerie: alle Aufnahmen als „Abzüge auf dem Tisch“ oder als Raster.

import { updateThumb } from '../photo';
import { db, type PhotoRecord } from '../store/db';
import { el, icon, iconButton } from './dom';
import type { App } from './app';

export class GalleryView {
  readonly root: HTMLElement;
  private list!: HTMLElement;
  private mode: 'tisch' | 'raster' = (localStorage.getItem('motiv.gallery') as 'tisch' | 'raster') || 'tisch';
  private favOnly = false;
  private urls: string[] = [];
  private modeBtn!: HTMLButtonElement;
  private favBtn!: HTMLButtonElement;

  constructor(private app: App) {
    this.root = this.build();
  }

  private build() {
    this.list = el('div', { class: 'gallery' });
    this.modeBtn = iconButton(this.mode === 'tisch' ? 'rows' : 'table', 'Ansicht wechseln', () => this.toggleMode());
    this.favBtn = iconButton('heart', 'Nur Favoriten', () => { this.favOnly = !this.favOnly; this.favBtn.classList.toggle('on', this.favOnly); void this.refresh(); });
    return el('section', { class: 'view gallery-view' },
      el('header', { class: 'gal-top' },
        iconButton('back', 'Zur Kamera', () => this.app.show('camera')),
        el('h1', { class: 'serif' }, 'Abzüge'),
        el('div', { class: 'row' }, this.favBtn, this.modeBtn),
      ),
      el('p', { class: 'storage-note' }, icon('info'), el('span', {}, 'Die Fotos liegen nur in dieser App. Sichere fertige Bilder über „Sichern“ in deine Fotos-App – Safari kann App-Daten bei Speichermangel löschen.')),
      this.list,
    );
  }

  private toggleMode() {
    this.mode = this.mode === 'tisch' ? 'raster' : 'tisch';
    localStorage.setItem('motiv.gallery', this.mode);
    this.modeBtn.replaceChildren(icon(this.mode === 'tisch' ? 'rows' : 'table'));
    void this.refresh();
  }

  async enter() { await this.refresh(); }
  leave() { this.revoke(); }

  private revoke() { this.urls.forEach((u) => URL.revokeObjectURL(u)); this.urls = []; }

  async refresh() {
    this.revoke();
    let photos = await db.listPhotos();
    if (this.favOnly) photos = photos.filter((p) => p.favorite);
    this.list.className = `gallery ${this.mode}`;
    if (!photos.length) {
      this.list.replaceChildren(el('div', { class: 'empty-state' },
        el('p', { class: 'serif big' }, this.favOnly ? 'Noch keine Favoriten.' : 'Noch keine Abzüge.'),
        el('p', { class: 'muted' }, 'Mach ein Foto – es landet hier als Abzug.'),
        el('button', { type: 'button', class: 'btn primary', onclick: () => this.app.show('camera') }, 'Zur Kamera')));
      return;
    }
    this.list.replaceChildren(...photos.map((p) => this.item(p)));
  }

  private item(p: PhotoRecord) {
    const img = el('img', { alt: p.edit.print.caption || 'Foto', loading: 'lazy', decoding: 'async' }) as HTMLImageElement;
    const set = (r: PhotoRecord) => {
      if (!r.thumb) return;
      const u = URL.createObjectURL(r.thumb);
      this.urls.push(u);
      img.src = u;
    };
    if (p.thumb) set(p);
    else void updateThumb(p).then(set).catch(() => undefined);
    // Leichte, aber stabile Drehung je Foto
    let h = 0;
    for (const ch of p.id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const rot = ((h % 700) / 100) - 3.5;
    const d = new Date(p.created);
    return el('button', {
      type: 'button', class: 'print-item', style: `--rot:${rot.toFixed(2)}deg`,
      'aria-label': `Foto vom ${d.toLocaleDateString('de-DE')}`,
      onclick: () => void this.app.openPhoto(p.id),
    }, img, p.favorite ? el('span', { class: 'fav' }, icon('heartFill')) : '');
  }
}
