// Entwickeln & Bearbeiten: Film-Looks, Zuschnitt (mit Vorschlag), Licht,
// Farbe, Effekte und Print-Rahmen. Alles nicht-destruktiv: Das Original
// bleibt unverändert, gespeichert werden nur die Einstellungen.

import { clamp, type Point, type Rect } from '../core/geometry';
import { NEUTRAL, type Adjustments } from '../film/looks';
import { FilmRenderer } from '../film/renderer';
import { allLooks, decode, fileName, findLook, getRenderer, importLut, lutFor, metaText, renderEdited, renderFinal, shareBlob, updateThumb, validCrop } from '../photo';
import { FRAME_NAMES, type DateFormat, type FrameStyle } from '../print/layout';
import { canvasToBlob, renderPrint } from '../print/render';
import { db, type EditState, type PhotoRecord } from '../store/db';
import { save, settings } from '../store/settings';
import { button, chips, confirmSheet, el, fmtPct, fmtSigned, icon, iconButton, slider, toast, toggle } from './dom';
import type { App } from './app';

type Tab = 'looks' | 'zuschnitt' | 'licht' | 'farbe' | 'effekte' | 'rahmen';
const TABS: { id: Tab; label: string }[] = [
  { id: 'looks', label: 'Looks' }, { id: 'zuschnitt', label: 'Zuschnitt' }, { id: 'licht', label: 'Licht' },
  { id: 'farbe', label: 'Farbe' }, { id: 'effekte', label: 'Effekte' }, { id: 'rahmen', label: 'Rahmen' },
];
const CROP_ASPECTS: { value: string; label: string }[] = [
  { value: 'original', label: 'Original' }, { value: 'frei', label: 'Frei' }, { value: '3:4', label: '3:4' },
  { value: '1:1', label: '1:1' }, { value: '4:5', label: '4:5' }, { value: '9:16', label: '9:16' }, { value: '16:9', label: '16:9' },
];
const PREVIEW_SOURCE_MAX = 1600;
const PREVIEW_MAX = 1400;

export class EditorView {
  readonly root: HTMLElement;
  private rec: PhotoRecord | null = null;
  private src: HTMLCanvasElement | null = null; // verkleinertes Original für die Vorschau
  private renderer: FilmRenderer | null = null;
  private stage!: HTMLElement;
  private preview!: HTMLCanvasElement;
  private cropOverlay!: HTMLCanvasElement;
  private panel!: HTMLElement;
  private tabsEl!: HTMLElement;
  private banner!: HTMLElement;
  private favBtn!: HTMLButtonElement;
  private tab: Tab = 'looks';
  private dirty = false;
  private saveTimer = 0;
  private rafPending = false;
  private showOriginal = false;
  private tiles = new Map<string, HTMLCanvasElement>();
  private from: 'camera' | 'gallery' = 'camera';
  private suggestionPending = false;

  constructor(private app: App) {
    this.root = this.build();
  }

  private build(): HTMLElement {
    this.preview = el('canvas', { class: 'edit-preview', 'aria-label': 'Vorschau – gedrückt halten für das Original' });
    this.cropOverlay = el('canvas', { class: 'crop-overlay', hidden: true });
    this.stage = el('div', { class: 'edit-stage' }, this.preview, this.cropOverlay);
    this.banner = el('div', { class: 'suggest-banner', hidden: true });
    this.tabsEl = el('nav', { class: 'edit-tabs', role: 'tablist' });
    this.panel = el('div', { class: 'edit-panel' });
    this.favBtn = iconButton('heart', 'Favorit', () => void this.toggleFav());
    const top = el('header', { class: 'edit-top' },
      iconButton('back', 'Zurück', () => void this.close()),
      el('h1', { class: 'serif' }, 'Entwickeln'),
      el('div', { class: 'row' },
        this.favBtn,
        iconButton('more', 'Weitere Aktionen', () => this.moreMenu()),
        el('button', { type: 'button', class: 'btn primary small', onclick: () => this.exportMenu() }, icon('share'), 'Sichern'),
      ),
    );
    this.bindStage();
    new ResizeObserver(() => { if (this.rec) this.scheduleRender(); }).observe(this.stage);
    return el('section', { class: 'view editor-view' }, top, this.stage, this.banner, this.tabsEl, this.panel);
  }

  // ── Öffnen / Schließen ──

  async open(rec: PhotoRecord, from: 'camera' | 'gallery', suggestion?: Promise<{ crop: Rect; before: number; after: number } | null>) {
    this.rec = rec;
    this.from = from;
    this.tab = 'looks';
    this.tiles.clear();
    this.banner.hidden = true;
    this.showOriginal = false;
    this.favBtn.replaceChildren(icon(rec.favorite ? 'heartFill' as any : 'heart'));
    this.favBtn.classList.toggle('on', rec.favorite);
    if (!this.renderer) {
      try { this.renderer = getRenderer('editor'); } catch (err) {
        toast('WebGL2 fehlt – Bearbeitung nicht möglich: ' + (err as Error).message, 5000);
        return;
      }
    }
    const bmp = await decode(rec.original);
    const s = Math.min(1, PREVIEW_SOURCE_MAX / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    this.src = c;
    this.renderer.setSource(c, c.width, c.height);
    this.renderTabs();
    this.renderPanel();
    this.scheduleRender();
    if (suggestion) {
      this.suggestionPending = true;
      this.showBanner('Ausschnitt wird geprüft …', null);
      void suggestion.then((adv) => {
        this.suggestionPending = false;
        if (this.rec !== rec) return;
        if (adv) {
          rec.suggestion = adv.crop;
          rec.suggestionScore = { before: adv.before, after: adv.after };
          void db.putPhoto(rec);
          this.offerSuggestion();
        } else {
          this.showBanner('Der Ausschnitt passt schon gut.', null, 2200);
        }
        if (this.tab === 'zuschnitt') this.renderPanel();
      });
    } else if (rec.suggestion && isFull(rec.edit.crop)) {
      this.offerSuggestion();
    }
  }

  private offerSuggestion() {
    const r = this.rec!;
    if (!r.suggestion) return;
    const sc = r.suggestionScore;
    this.showBanner(
      sc ? `Besserer Ausschnitt ${sc.before}→${sc.after}` : 'Besserer Ausschnitt gefunden',
      [
        { label: 'Anwenden', act: () => this.applySuggestion(true) },
        { label: 'Original', act: () => { this.banner.hidden = true; } },
      ],
    );
  }

  private applySuggestion(on: boolean) {
    const r = this.rec!;
    if (on && r.suggestion) {
      r.edit.crop = { ...r.suggestion };
      r.edit.angle = 0;
      r.edit.cropAspect = 'original';
      toast('Zuschnitt angewendet – das Original bleibt erhalten', 2000);
    } else {
      r.edit.crop = { x: 0, y: 0, w: 1, h: 1 };
    }
    this.banner.hidden = true;
    this.changed();
    if (this.tab === 'zuschnitt') this.renderPanel();
  }

  private showBanner(text: string, actions: { label: string; act: () => void }[] | null, autoHide = 0) {
    this.banner.hidden = false;
    this.banner.replaceChildren(
      el('span', { class: 'banner-text' }, el('span', { class: 'dot' }), text),
      ...(actions ?? []).map((a, i) => button(a.label, a.act, { class: `btn small ${i === 0 ? 'primary' : 'ghost'}` })),
    );
    if (autoHide) setTimeout(() => { if (this.banner.textContent?.includes(text)) this.banner.hidden = true; }, autoHide);
  }

  async close() {
    await this.flush();
    if (this.rec) {
      try { await updateThumb(this.rec); } catch (err) { console.warn(err); }
    }
    this.rec = null;
    this.app.show(this.from === 'gallery' ? 'gallery' : 'camera');
  }

  // ── Speichern ──

  private changed() {
    this.dirty = true;
    this.scheduleRender();
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flush(), 700);
  }

  private async flush() {
    clearTimeout(this.saveTimer);
    if (!this.dirty || !this.rec) return;
    this.dirty = false;
    const r = this.rec;
    r.updated = Date.now();
    await db.putPhoto(r);
    const p = r.edit.print;
    save({
      lastLook: r.edit.look, lastIntensity: r.edit.intensity,
      print: { ...settings.print, style: p.style, captionFont: p.captionFont, dateStamp: p.dateStamp, dateFormat: p.dateFormat, showMeta: p.showMeta, location: p.location },
    });
  }

  // ── Vorschau ──

  private scheduleRender() {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => { this.rafPending = false; this.render(); });
  }

  private render() {
    const r = this.rec, src = this.src, R = this.renderer;
    if (!r || !src || !R) return;
    const sw = src.width, sh = src.height;
    const cropMode = this.tab === 'zuschnitt';
    const ctx = this.preview.getContext('2d')!;
    if (this.showOriginal) {
      R.render({ look: findLook('original'), intensity: 0, adjust: NEUTRAL }, sw, sh);
      this.blit(ctx, R.canvas as HTMLCanvasElement, sw, sh);
      return;
    }
    if (cropMode) {
      // Ganzes (begradigtes) Bild zeigen, Zuschnitt als Rahmen darüber
      const s = Math.min(1, PREVIEW_MAX / Math.max(sw, sh));
      const look = findLook(r.edit.look);
      R.render({ look, intensity: r.edit.intensity, adjust: r.edit.adjust, lut: lutFor(look) }, Math.round(sw * s), Math.round(sh * s), { crop: { x: 0, y: 0, w: 1, h: 1 }, angle: r.edit.angle });
      this.blit(ctx, R.canvas as HTMLCanvasElement, Math.round(sw * s), Math.round(sh * s));
      this.drawCropOverlay();
      return;
    }
    const { canvas, w, h } = renderEdited(R, null, sw, sh, r.edit, PREVIEW_MAX);
    const { canvas: print } = renderPrint(canvas as CanvasImageSource, w, h, r.edit.print, { date: r.created, meta: metaText(r) }, 2_400_000);
    this.blit(ctx, print, print.width, print.height);
  }

  private blit(ctx: CanvasRenderingContext2D, c: CanvasImageSource, w: number, h: number) {
    if (this.preview.width !== w) this.preview.width = w;
    if (this.preview.height !== h) this.preview.height = h;
    ctx.drawImage(c, 0, 0, w, h);
    this.fitPreview();
    this.preview.classList.toggle('framed', this.tab !== 'zuschnitt' && !this.showOriginal && this.rec?.edit.print.style !== 'ohne');
  }

  /** Vorschau so skalieren, dass sie komplett in die Bühne passt. */
  private fitPreview() {
    const st = this.stage.getBoundingClientRect();
    const aw = Math.max(50, st.width - 36), ah = Math.max(50, st.height - 20);
    const s = Math.min(aw / this.preview.width, ah / this.preview.height);
    this.preview.style.width = `${Math.floor(this.preview.width * s)}px`;
    this.preview.style.height = `${Math.floor(this.preview.height * s)}px`;
  }

  // ── Zuschnitt-Interaktion ──

  /** Position des Vorschaubildes im Element (object-fit: contain). */
  private previewBox(): { x: number; y: number; w: number; h: number } {
    const b = this.preview.getBoundingClientRect();
    const s = Math.min(b.width / this.preview.width, b.height / this.preview.height);
    const w = this.preview.width * s, h = this.preview.height * s;
    return { x: (b.width - w) / 2, y: (b.height - h) / 2, w, h };
  }

  private drawCropOverlay() {
    const o = this.cropOverlay;
    const b = this.stage.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    o.width = Math.round(b.width * dpr); o.height = Math.round(b.height * dpr);
    const ctx = o.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, b.width, b.height);
    const pb = this.previewBox();
    const pr = this.preview.getBoundingClientRect();
    const ox = pr.left - b.left + pb.x, oy = pr.top - b.top + pb.y;
    const c = this.rec!.edit.crop;
    const r = { x: ox + c.x * pb.w, y: oy + c.y * pb.h, w: c.w * pb.w, h: c.h * pb.h };
    ctx.fillStyle = 'rgba(20,18,15,0.55)';
    ctx.beginPath();
    ctx.rect(ox, oy, pb.w, pb.h);
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (const f of [1 / 3, 2 / 3]) {
      ctx.moveTo(r.x + r.w * f, r.y); ctx.lineTo(r.x + r.w * f, r.y + r.h);
      ctx.moveTo(r.x, r.y + r.h * f); ctx.lineTo(r.x + r.w, r.y + r.h * f);
    }
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.lineWidth = 4;
    const l = 18;
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[r.x, r.y, 1, 1], [r.x + r.w, r.y, -1, 1], [r.x, r.y + r.h, 1, -1], [r.x + r.w, r.y + r.h, -1, -1]]) {
      ctx.moveTo(x, y + dy * l); ctx.lineTo(x, y); ctx.lineTo(x + dx * l, y);
    }
    ctx.stroke();
    // Vorschlag als gelbe Linie
    const sg = this.rec!.suggestion;
    if (sg && this.rec!.edit.angle === 0) {
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#f5c518';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ox + sg.x * pb.w, oy + sg.y * pb.h, sg.w * pb.w, sg.h * pb.h);
      ctx.setLineDash([]);
    }
  }

  private cropAspectValue(): number | null {
    const r = this.rec!, src = this.src!;
    const a = r.edit.cropAspect;
    if (a === 'frei') return null;
    if (a === 'original') return src.width / src.height;
    const [w, h] = a.split(':').map(Number);
    return w / h;
  }

  private setCropAspect(a: string) {
    const r = this.rec!, src = this.src!;
    r.edit.cropAspect = a;
    const ar = this.cropAspectValue();
    if (ar) {
      // größtmöglicher Zuschnitt mit diesem Verhältnis um die aktuelle Mitte
      const imgA = src.width / src.height;
      let w = 1, h = 1;
      if (imgA > ar) w = ar / imgA; else h = imgA / ar;
      const c = r.edit.crop;
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
      r.edit.crop = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
      r.edit.crop = validCrop(r.edit.crop, r.edit.angle, src.width, src.height);
    }
    this.changed();
  }

  private bindStage() {
    let mode: 'move' | 'nw' | 'ne' | 'sw' | 'se' | null = null;
    let start: Point = { x: 0, y: 0 };
    let startCrop: Rect | null = null;
    let holdTimer = 0;
    const local = (e: PointerEvent): Point => {
      const b = this.preview.getBoundingClientRect();
      const pb = this.previewBox();
      return { x: (e.clientX - b.left - pb.x) / pb.w, y: (e.clientY - b.top - pb.y) / pb.h };
    };
    this.stage.addEventListener('pointerdown', (e) => {
      if (!this.rec) return;
      if (this.tab !== 'zuschnitt') {
        // gedrückt halten = Original zeigen
        holdTimer = window.setTimeout(() => { this.showOriginal = true; this.scheduleRender(); }, 160);
        return;
      }
      const p = local(e);
      const c = this.rec.edit.crop;
      const pb = this.previewBox();
      const tol = 28 / Math.max(1, Math.min(pb.w, pb.h));
      const near = (x: number, y: number) => Math.abs(p.x - x) < tol && Math.abs(p.y - y) < tol;
      if (near(c.x, c.y)) mode = 'nw';
      else if (near(c.x + c.w, c.y)) mode = 'ne';
      else if (near(c.x, c.y + c.h)) mode = 'sw';
      else if (near(c.x + c.w, c.y + c.h)) mode = 'se';
      else if (p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h) mode = 'move';
      else mode = null;
      if (mode) {
        this.stage.setPointerCapture(e.pointerId);
        start = p; startCrop = { ...c };
      }
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (!mode || !startCrop || !this.rec || !this.src) return;
      const p = local(e);
      const dx = p.x - start.x, dy = p.y - start.y;
      const sc = startCrop;
      let n: Rect;
      if (mode === 'move') {
        n = { ...sc, x: clamp(sc.x + dx, 0, 1 - sc.w), y: clamp(sc.y + dy, 0, 1 - sc.h) };
      } else {
        const ax = mode === 'nw' || mode === 'sw' ? sc.x + sc.w : sc.x; // feste Ecke
        const ay = mode === 'nw' || mode === 'ne' ? sc.y + sc.h : sc.y;
        let x2 = clamp(p.x, 0, 1), y2 = clamp(p.y, 0, 1);
        const ar = this.cropAspectValue();
        if (ar) {
          const imgA = this.src.width / this.src.height;
          // in Pixel-Seitenverhältnis umrechnen: w/h (normalisiert) = ar / imgA
          const k = ar / imgA;
          let w = Math.abs(x2 - ax), h = Math.abs(y2 - ay);
          if (w / h > k) h = w / k; else w = h * k;
          x2 = ax + Math.sign(x2 - ax || 1) * w;
          y2 = ay + Math.sign(y2 - ay || 1) * h;
          if (x2 < 0 || x2 > 1 || y2 < 0 || y2 > 1) return;
        }
        n = { x: Math.min(ax, x2), y: Math.min(ay, y2), w: Math.abs(x2 - ax), h: Math.abs(y2 - ay) };
        if (n.w < 0.08 || n.h < 0.08) return;
      }
      this.rec.edit.crop = validCrop(n, this.rec.edit.angle, this.src.width, this.src.height);
      this.changed();
    });
    const end = () => {
      clearTimeout(holdTimer);
      if (this.showOriginal) { this.showOriginal = false; this.scheduleRender(); }
      mode = null; startCrop = null;
    };
    this.stage.addEventListener('pointerup', end);
    this.stage.addEventListener('pointercancel', end);
    this.stage.addEventListener('pointerleave', end);
  }

  // ── Tabs & Panels ──

  private renderTabs() {
    this.tabsEl.replaceChildren(...TABS.map((t) =>
      el('button', {
        type: 'button', role: 'tab', class: `tab ${t.id === this.tab ? 'on' : ''}`, 'aria-selected': String(t.id === this.tab),
        onclick: () => { this.tab = t.id; this.renderTabs(); this.renderPanel(); this.scheduleRender(); },
      }, t.label)));
    this.cropOverlay.hidden = this.tab !== 'zuschnitt';
  }

  private renderPanel() {
    const r = this.rec;
    if (!r) return;
    const e = r.edit;
    const adj = (k: keyof Adjustments, label: string, min: number, max: number, step: number, fmt = fmtSigned(0), scale = 100) =>
      slider({
        label, min: min * scale, max: max * scale, step: step * scale, value: e.adjust[k] * scale, format: (v) => fmt(v),
        onInput: (v) => { e.adjust[k] = v / scale; this.changed(); },
      });
    let body: HTMLElement;
    switch (this.tab) {
      case 'looks': body = this.looksPanel(); break;
      case 'zuschnitt': body = this.cropPanel(); break;
      case 'licht':
        body = el('div', { class: 'sliders' },
          slider({ label: 'Belichtung', min: -2, max: 2, step: 0.05, value: e.adjust.exposure, format: fmtSigned(2), onInput: (v) => { e.adjust.exposure = v; this.changed(); } }),
          adj('contrast', 'Kontrast', -1, 1, 0.01), adj('highlights', 'Lichter', -1, 1, 0.01), adj('shadows', 'Schatten', -1, 1, 0.01));
        break;
      case 'farbe':
        body = el('div', { class: 'sliders' },
          adj('warmth', 'Wärme', -1, 1, 0.01), adj('tint', 'Tönung', -1, 1, 0.01), adj('saturation', 'Sättigung', -1, 1, 0.01));
        break;
      case 'effekte':
        body = el('div', { class: 'sliders' },
          adj('grain', 'Körnung', 0, 1, 0.01, fmtPct, 1), adj('vignette', 'Vignette', 0, 1, 0.01, fmtPct, 1), adj('sharpness', 'Schärfe', 0, 1, 0.01, fmtPct, 1));
        // fmtPct erwartet 0..1 – deshalb scale 1
        break;
      case 'rahmen': body = this.framePanel(); break;
    }
    const reset = this.tab === 'licht' || this.tab === 'farbe' || this.tab === 'effekte'
      ? button('Zurücksetzen', () => {
        const keys: (keyof Adjustments)[] = this.tab === 'licht' ? ['exposure', 'contrast', 'highlights', 'shadows'] : this.tab === 'farbe' ? ['warmth', 'tint', 'saturation'] : ['grain', 'vignette', 'sharpness'];
        for (const k of keys) e.adjust[k] = 0;
        this.changed(); this.renderPanel();
      }, { class: 'btn ghost small reset' })
      : null;
    this.panel.replaceChildren(body!, reset ?? '');
    if (this.tab !== 'zuschnitt') this.cropOverlay.hidden = true;
  }

  private looksPanel(): HTMLElement {
    const r = this.rec!;
    const list = el('div', { class: 'look-tiles', role: 'listbox' });
    const looks = allLooks();
    for (const l of looks) {
      const tile = this.tileFor(l.id);
      list.append(el('button', {
        type: 'button', class: `look-tile ${r.edit.look === l.id ? 'on' : ''}`, role: 'option', 'aria-selected': String(r.edit.look === l.id), title: l.description,
        onclick: () => { r.edit.look = l.id; this.changed(); this.renderPanel(); },
      }, tile, el('span', {}, l.name)));
    }
    const lutInput = el('input', { type: 'file', accept: '.cube', hidden: true }) as HTMLInputElement;
    lutInput.addEventListener('change', async () => {
      const f = lutInput.files?.[0];
      if (!f) return;
      try {
        const look = await importLut(f);
        r.edit.look = look.id;
        this.tiles.clear();
        toast(`LUT „${look.name}“ importiert`);
        this.changed(); this.renderPanel();
      } catch (err) {
        toast('LUT konnte nicht gelesen werden: ' + (err as Error).message, 4000);
      }
    });
    list.append(el('button', { type: 'button', class: 'look-tile add', onclick: () => lutInput.click() }, el('div', { class: 'tile-add' }, icon('plus')), el('span', {}, '.cube-LUT')), lutInput);
    const sel = list.querySelector('.look-tile.on') as HTMLElement | null;
    if (sel) requestAnimationFrame(() => sel.scrollIntoView({ inline: 'center', block: 'nearest' }));
    return el('div', {},
      list,
      el('p', { class: 'look-desc muted small' }, findLook(r.edit.look).description),
      slider({ label: 'Intensität', min: 0, max: 100, step: 1, value: Math.round(r.edit.intensity * 100), neutral: 100, format: (v) => `${Math.round(v)} %`, onInput: (v) => { r.edit.intensity = v / 100; this.changed(); } }),
    );
  }

  /** Kleine Vorschau jedes Looks auf dem eigenen Foto. */
  private tileFor(id: string): HTMLCanvasElement {
    const cached = this.tiles.get(id);
    if (cached) return cached;
    const c = el('canvas', { class: 'tile-canvas', width: 120, height: 150 }) as HTMLCanvasElement;
    this.tiles.set(id, c);
    const src = this.src, rec = this.rec;
    if (!src || !rec) return c;
    // Tiles nacheinander rendern, damit die Oberfläche flüssig bleibt
    requestAnimationFrame(() => {
      try {
        const R = getRenderer('tiles');
        const key = (R as any)._srcKey;
        if (key !== rec.id) {
          const s = Math.min(1, 320 / Math.max(src.width, src.height));
          const small = document.createElement('canvas');
          small.width = Math.round(src.width * s); small.height = Math.round(src.height * s);
          small.getContext('2d')!.drawImage(src, 0, 0, small.width, small.height);
          R.setSource(small, small.width, small.height);
          (R as any)._srcKey = rec.id;
        }
        const look = findLook(id);
        const sw = R.sourceSize.w, sh = R.sourceSize.h;
        // mittiger Ausschnitt im Kachelformat 4:5
        const ta = 120 / 150, ia = sw / sh;
        const crop = ia > ta ? { x: (1 - ta / ia) / 2, y: 0, w: ta / ia, h: 1 } : { x: 0, y: (1 - ia / ta) / 2, w: 1, h: ia / ta };
        R.render({ look, intensity: 1, adjust: NEUTRAL, lut: lutFor(look) }, 120, 150, { crop, angle: 0 });
        c.getContext('2d')!.drawImage(R.canvas as CanvasImageSource, 0, 0);
      } catch (err) { console.warn(err); }
    });
    return c;
  }

  private cropPanel(): HTMLElement {
    const r = this.rec!;
    const e = r.edit;
    this.cropOverlay.hidden = false;
    const sug = r.suggestion
      ? el('div', { class: 'suggest-card' },
        el('div', {}, el('strong', {}, 'Vorschlag'), el('span', { class: 'muted small' },
          r.suggestionScore ? ` Bildwert ${r.suggestionScore.before} → ${r.suggestionScore.after}` : '')),
        el('div', { class: 'row gap' },
          button('Anwenden', () => this.applySuggestion(true), { class: 'btn small primary' }),
          button('Ganzes Bild', () => this.applySuggestion(false), { class: 'btn small ghost' })))
      : this.suggestionPending ? el('p', { class: 'muted small' }, 'Ausschnitt wird geprüft …')
        : el('p', { class: 'muted small' }, 'Ziehe den Rahmen oder seine Ecken. Kein Zuschnitt-Vorschlag für dieses Foto.');
    return el('div', {},
      sug,
      chips(CROP_ASPECTS as { value: string; label: string }[], e.cropAspect, (v) => this.setCropAspect(v)),
      slider({
        label: 'Begradigen', min: -15, max: 15, step: 0.1, value: e.angle, format: (v) => `${fmtSigned(1)(v)}°`,
        onInput: (v) => { e.angle = v; e.crop = validCrop(e.crop, v, this.src!.width, this.src!.height); this.changed(); },
      }),
      button('Zuschnitt zurücksetzen', () => { e.crop = { x: 0, y: 0, w: 1, h: 1 }; e.angle = 0; e.cropAspect = 'original'; this.changed(); this.renderPanel(); }, { class: 'btn ghost small' }),
    );
  }

  private framePanel(): HTMLElement {
    const p = this.rec!.edit.print;
    const upd = () => this.changed();
    const caption = el('input', { type: 'text', class: 'text-input', placeholder: 'Bildunterschrift, z. B. „Sommer am See“', maxlength: '48', value: p.caption }) as HTMLInputElement;
    caption.addEventListener('input', () => { p.caption = caption.value; upd(); });
    const loc = el('input', { type: 'text', class: 'text-input', placeholder: 'Ort (optional)', maxlength: '40', value: p.location }) as HTMLInputElement;
    loc.addEventListener('input', () => { p.location = loc.value; upd(); });
    return el('div', { class: 'frame-panel' },
      chips((Object.keys(FRAME_NAMES) as FrameStyle[]).map((k) => ({ value: k, label: FRAME_NAMES[k] })), p.style, (v) => { p.style = v; upd(); }),
      caption,
      chips([{ value: 'hand', label: 'Handschrift' }, { value: 'schreibmaschine', label: 'Schreibmaschine' }], p.captionFont, (v) => { p.captionFont = v as any; upd(); }, 'small'),
      loc,
      toggle('Datumsstempel', p.dateStamp, (v) => { p.dateStamp = v; upd(); this.renderPanel(); }),
      p.dateStamp ? chips<DateFormat>([{ value: 'retro', label: "9 05 '26" }, { value: 'punkt', label: '09.05.2026' }, { value: 'iso', label: '26 05 09' }], p.dateFormat, (v) => { p.dateFormat = v; upd(); }, 'small') : '',
      toggle('Format & Zoom anzeigen', p.showMeta, (v) => { p.showMeta = v; upd(); }),
    );
  }

  // ── Aktionen ──

  private async toggleFav() {
    const r = this.rec;
    if (!r) return;
    r.favorite = !r.favorite;
    this.favBtn.replaceChildren(icon(r.favorite ? 'heartFill' as any : 'heart'));
    this.favBtn.classList.toggle('on', r.favorite);
    await db.putPhoto(r);
    toast(r.favorite ? 'Zu Favoriten hinzugefügt' : 'Aus Favoriten entfernt', 1200);
  }

  private moreMenu() {
    const r = this.rec;
    if (!r) return;
    this.app.openSheet('Foto', (close) => el('div', { class: 'menu' },
      button(el('span', { class: 'row' }, icon('copy'), 'Duplizieren'), async () => {
        close();
        await this.flush();
        const copy: PhotoRecord = { ...r, id: r.id + '-' + Math.random().toString(36).slice(2, 6), created: r.created, updated: Date.now(), edit: structuredClone(r.edit), favorite: false };
        await db.putPhoto(copy);
        await updateThumb(copy);
        toast('Kopie in der Galerie angelegt');
      }, { class: 'menu-item' }),
      button(el('span', { class: 'row' }, icon('photo'), 'Original sichern (ohne Bearbeitung)'), async () => {
        close();
        await shareBlob(r.original, fileName(r, '_original'));
      }, { class: 'menu-item' }),
      button(el('span', { class: 'row' }, icon('trash'), 'Löschen'), async () => {
        close();
        if (await confirmSheet('Foto löschen?', 'Das Foto wird aus der App entfernt. Bereits in die Fotos-App gesicherte Bilder bleiben erhalten.', 'Löschen', true)) {
          await db.deletePhoto(r.id);
          this.rec = null;
          this.dirty = false;
          toast('Gelöscht');
          this.app.show(this.from === 'gallery' ? 'gallery' : 'camera');
        }
      }, { class: 'menu-item danger' }),
    ));
  }

  private exportMenu() {
    this.app.openSheet('Sichern & Teilen', (close) => el('div', { class: 'menu' },
      button(el('span', { class: 'row' }, icon('share'), el('span', {}, 'Foto sichern', el('small', {}, 'volle Auflösung mit Rahmen'))), () => { close(); void this.doExport(false); }, { class: 'menu-item' }),
      button(el('span', { class: 'row' }, icon('photo'), el('span', {}, 'Story 9:16', el('small', {}, 'für Instagram & Co.'))), () => { close(); void this.doExport(true); }, { class: 'menu-item' }),
      el('p', { class: 'muted small' }, 'Tipp: Im Teilen-Menü auf „Bild sichern“ tippen – dann liegt das Foto in deiner Fotos-App.'),
    ));
  }

  private async doExport(story: boolean) {
    const r = this.rec;
    if (!r) return;
    await this.flush();
    const busy = el('div', { class: 'busy' }, el('div', { class: 'spinner' }), el('p', {}, 'Wird entwickelt …'));
    document.body.append(busy);
    try {
      const c = await renderFinal(r, { story });
      const blob = await canvasToBlob(c, 'image/jpeg', 0.92);
      busy.remove();
      const res = await shareBlob(blob, fileName(r, story ? '_story' : ''));
      if (res === 'downloaded') toast('Datei wurde heruntergeladen');
      void updateThumb(r);
    } catch (err) {
      busy.remove();
      toast('Export fehlgeschlagen: ' + (err as Error).message, 4000);
    }
  }

  /** Für Tests */
  debugState() {
    return { id: this.rec?.id, edit: this.rec?.edit, suggestion: this.rec?.suggestion, tab: this.tab };
  }
}

function isFull(c: Rect) {
  return c.x < 0.001 && c.y < 0.001 && c.w > 0.999 && c.h > 0.999;
}

export type { EditState };
