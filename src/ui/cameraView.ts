// Kamera-Ansicht: Sucher, Raster, Kompositions-Scan mit Live-Führung,
// Motiv-Verfolgung, eigener Rahmen, Posen-Hilfe, Zoom und Auslöser.

import { Camera, type Lens } from '../camera/camera';
import { clamp, cropAt, iou, lerpRect, rectFromPoints, type Point, type Rect } from '../core/geometry';
import type { Analysis, Horizon, Landmark } from '../core/types';
import { guide, TOO_DARK, type Arrow, type Guidance } from '../composition/guidance';
import { Ema, fillsFrame, HintStabilizer, HorizonFilter, SubjectSmoother } from '../composition/stability';
import { buildScene } from '../composition/scene';
import { anchorFor, findBestCrop, scoreCrop, type Scene } from '../composition/scoring';
import { estimateShift, estimateShiftFine, SubjectTracker, toGray } from '../composition/tracker';
import { discover, fitZoom, sceneProposal, type DiscoverOptions, type Proposal } from '../composition/discover';
import { lightComment } from '../composition/light';
import { DETAIL_SCENES, pickScene, SceneSmoother, type SceneGuess } from '../composition/sceneLabels';
import { scenes } from '../vision/sceneEngine';
import { drawPose, matchPose, type PoseTemplate } from '../poses/library';
import { allLooks, findLook, getRenderer, lutFor } from '../photo';
import { ASPECTS, save, settings, type AspectId, type GridId } from '../store/settings';
import { grabPixels, vision } from '../vision/engine';
import { downsample } from '../vision/pixels';
import { el, icon, iconButton, toast, type IconName } from './dom';
import { lockSound, shutterSound, tickSound, unlockAudio, vibrate } from './feedback';
import { Level } from './level';
import type { App } from './app';

const GRID_NAMES: Record<GridId, string> = {
  aus: 'Kein Raster', drittel: 'Drittelregel', gold: 'Goldener Schnitt', kreuz: 'Mittelkreuz', diagonal: 'Diagonalen',
};
const ASPECT_ORDER: AspectId[] = ['3:4', '1:1', '4:5', '9:16', '16:9'];
const ARROW_ICON: Record<Exclude<Arrow, null>, IconName> = {
  left: 'arrowL', right: 'arrowR', up: 'arrowU', down: 'arrowD', in: 'zoomIn', out: 'zoomOut', 'rotate-cw': 'rotCw', 'rotate-ccw': 'rotCcw',
};

interface ExploreState {
  phase: 'searching' | 'empty' | 'aim';
  proposals: Proposal[];
  index: number;
  /** Ziel im Kamerabild bei Zoom 1 („Basis-Koordinaten“) */
  target: Rect;
  /** Verschiebung der Szene seit der Suche (Basis-Koordinaten) */
  shift: Point;
  /** Wo das Motiv selbst gerade vermutet wird (Basis-Koordinaten) */
  subject: Rect | null;
  /** Bezeichnung/Kategorie des Motivs für das Wiederfinden */
  match: { label: string; categories: string[]; single: boolean } | null;
  label: string;
  /** Hardware-Zoom zum Zeitpunkt der Suche */
  refHw: number;
  /** anpeilen → heranzoomen → eingerastet; „hold“ = Countdown nach dem Anpassen */
  stage: 'approach' | 'framing' | 'locked' | 'hold';
  stageSince: number;
  holdUntil: number;
  /** Fehlversuche beim Wiederfinden in der Nähe */
  misses: number;
}

export class CameraView {
  readonly root: HTMLElement;
  private cam = new Camera();
  private level = new Level();
  private levelState: 'off' | 'ok' | 'denied' | 'unsupported' = 'off';
  private tracker = new SubjectTracker();

  private finder!: HTMLElement;
  private layer!: HTMLElement; // gespiegelter Bereich (Video + Live-Look)
  private overlay!: HTMLCanvasElement;
  private liveCanvas: HTMLCanvasElement | null = null;
  private hintsEl!: HTMLElement;
  private scoreEl!: HTMLElement;
  private infoEl!: HTMLElement;
  private stateEl!: HTMLElement;
  private countdownEl!: HTMLElement;
  private zoomRow!: HTMLElement;
  private galleryBtn!: HTMLButtonElement;
  private modeBtns: Record<string, HTMLButtonElement> = {};
  private topBtns: Record<string, HTMLButtonElement> = {};
  private poseBadge!: HTMLElement;
  private fileInput!: HTMLInputElement;

  private active = false;
  private starting = false;
  private zoom = 1;
  private scanning = false;
  private drawing = false;
  private pose: PoseTemplate | null = null;
  private poseScore = 0;
  private timer: 0 | 3 | 10 = 0;
  private light = false;
  private capturing = false;

  private scene: Scene | null = null;
  private rawTarget: Rect | null = null;
  private shownTarget: Rect | null = null;
  private customTarget: Rect | null = null;
  private guidance: Guidance | null = null;
  private currentScore = 0;
  private lockedSince = 0;
  private wasLocked = false;
  // Beruhigung der Live-Analyse
  private subjectSmooth = new SubjectSmoother();
  private horizonFilter = new HorizonFilter();
  private hintStab = new HintStabilizer();
  private scoreEma = new Ema(0.35);
  private stableHorizon: Horizon | null = null;
  private hintKey = '';
  // Entdecken
  private explore: ExploreState | null = null;
  private exploreBar!: HTMLElement;
  private exploreEdit: null | { mode: 'move' | 'resize'; start: Point; orig: Rect } = null;
  private exploreShown: Rect | null = null;
  private explorePrev: Float32Array | null = null;
  private exploreRegion: Rect | null = null;
  private exploreRegionHw = 1;
  private exploreLocked = false;
  private exploreLockedSince = 0;
  private manualZoomUntil = 0;
  private lastHwApply = 0;
  private lastZoomRow = 0;
  private exploreDetecting = false;
  private exploreLastDetect = 0;
  private exploreLight: string | null = null;
  private exploreEmpty = '';
  // Szenen-Namen
  private sceneSmooth = new SceneSmoother();
  private sceneNow: SceneGuess | null = null;
  private sceneLast = 0;
  private sceneChip!: HTMLElement;
  private prevGray: Float32Array | null = null;
  private prevGrayW = 0;
  private firstScan = true;
  private dragRect: Rect | null = null;
  private loopTimer = 0;
  private raf = 0;

  constructor(private app: App) {
    this.root = this.build();
    // iOS fragt den Bewegungssensor nur nach einem Tipp ab – also beim ersten Tipp in der Kamera.
    const askLevel = () => { void this.ensureLevel(); };
    this.root.addEventListener('touchend', askLevel, { once: true });
    this.root.addEventListener('click', askLevel, { once: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.active) return;
      if (document.hidden) this.cam.stop();
      else void this.startCamera();
    });
    window.addEventListener('resize', () => this.layout());
  }

  // ── Aufbau ──

  private build(): HTMLElement {
    const video = this.cam.video;
    video.className = 'finder-video';
    this.layer = el('div', { class: 'finder-layer' }, video);
    this.overlay = el('canvas', { class: 'finder-overlay' });
    this.hintsEl = el('div', { class: 'hints status-line', 'aria-live': 'polite' });
    this.scoreEl = el('div', { class: 'score-badge', hidden: true });
    this.infoEl = el('div', { class: 'info-badge' });
    this.stateEl = el('div', { class: 'finder-state', hidden: true });
    this.countdownEl = el('div', { class: 'countdown', hidden: true });
    this.poseBadge = el('div', { class: 'pose-badge', hidden: true });
    this.exploreBar = el('div', { class: 'explore-bar', hidden: true });
    this.sceneChip = el('div', { class: 'scene-chip', hidden: true });
    this.finder = el('div', { class: 'finder' }, this.layer, this.overlay, this.scoreEl, this.poseBadge, this.infoEl, this.sceneChip, this.exploreBar, this.countdownEl, this.stateEl);
    this.bindPointer();

    const top = el('header', { class: 'cam-top' },
      this.topBtns.aspect = el('button', { type: 'button', class: 'pill-btn', 'aria-label': 'Seitenverhältnis', onclick: () => this.cycleAspect() }, settings.aspect),
      this.topBtns.grid = iconButton('grid', 'Raster', () => this.cycleGrid()),
      this.topBtns.timer = iconButton('timer', 'Selbstauslöser', () => this.cycleTimer()),
      this.topBtns.light = iconButton('light', 'Bildschirmblitz', () => this.toggleLight()),
      this.topBtns.film = iconButton('film', 'Film-Look im Sucher', () => this.pickLiveLook()),
      iconButton('more', 'Einstellungen', () => this.app.openSettings()),
    );
    this.topBtns.timer.append(el('span', { class: 'btn-sub' }));
    this.topBtns.light.hidden = true;

    this.zoomRow = el('div', { class: 'zoom-row' });

    const mode = (key: string, ic: IconName, label: string, fn: () => void) => {
      const b = el('button', { type: 'button', class: 'mode-btn', onclick: fn, 'aria-pressed': 'false' }, icon(ic), el('span', {}, label));
      this.modeBtns[key] = b;
      return b;
    };
    const modes = el('div', { class: 'mode-row' },
      mode('explore', 'explore', 'Entdecken', () => void this.toggleExplore()),
      mode('scan', 'scan', 'Scan', () => this.toggleScan()),
      mode('draw', 'draw', 'Rahmen', () => this.toggleDraw()),
      mode('pose', 'pose', 'Posen', () => this.app.openPosePicker((p) => this.setPose(p), this.pose)),
      mode('file', 'photo', 'Volle Aufl.', () => this.fileInput.click()),
    );

    this.fileInput = el('input', { type: 'file', accept: 'image/*', hidden: true }) as HTMLInputElement;
    this.fileInput.addEventListener('change', () => {
      const f = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (f) void this.app.importFile(f);
    });

    this.galleryBtn = el('button', { type: 'button', class: 'gallery-btn', 'aria-label': 'Galerie', onclick: () => this.app.show('gallery') });
    const shutter = el('button', { type: 'button', class: 'shutter', 'aria-label': 'Auslösen', onclick: () => void this.shoot() }, el('span'));
    const flip = iconButton('flip', 'Kamera wechseln', () => void this.flip(), { class: 'flip-btn' });
    const bottom = el('footer', { class: 'cam-bottom' }, this.galleryBtn, shutter, flip);

    const wrap = el('div', { class: 'finder-wrap' }, this.finder);
    const root = el('section', { class: 'view camera-view' }, top, wrap, this.hintsEl, this.zoomRow, modes, bottom, this.fileInput);
    this.updateTop();
    return root;
  }

  // ── Lebenszyklus ──

  async enter() {
    this.active = true;
    this.layout();
    void this.refreshGalleryThumb();
    await this.startCamera();
    this.raf = requestAnimationFrame(this.draw);
    this.scheduleLoop(0);
    // Wie ein Suchmodus, der gleich mitdenkt: beim Öffnen direkt nach Motiven suchen
    if (settings.autoExplore) {
      setTimeout(() => {
        if (this.active && !this.explore && !this.scanning && !this.pose && !this.drawing && !this.cam.mirrored && this.cam.ready) {
          void this.toggleExplore();
        }
      }, 700);
    }
  }

  leave() {
    this.active = false;
    if (this.explore) this.endExplore(false);
    this.cam.stop();
    cancelAnimationFrame(this.raf);
    clearTimeout(this.loopTimer);
  }

  private async startCamera(opts: { facing?: 'user' | 'environment'; deviceId?: string } = {}) {
    if (this.starting) return;
    if (!Camera.supported()) {
      this.showState('Dieser Browser erlaubt keinen Kamerazugriff. Öffne die App in Safari über HTTPS – oder nutze „Volle Aufl.“, um ein Foto zu wählen.');
      return;
    }
    this.starting = true;
    this.showState('Kamera wird gestartet …');
    try {
      await this.cam.start(opts);
      this.hideState();
      this.zoom = 1;
      this.customTarget = null;
      this.tracker.reset();
      this.resetStability();
      if (this.explore) this.endExplore(false);
      this.buildZoomRow();
      this.updateTop();
      this.layout();
    } catch (err) {
      const name = (err as DOMException)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        this.showState('Kein Zugriff auf die Kamera. Erlaube ihn unter Einstellungen → Apps → Safari → Kamera (bzw. für diese Web-App) und lade die Seite neu.', true);
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        this.showState('Keine Kamera gefunden. Du kannst trotzdem über „Volle Aufl.“ Fotos aus der Mediathek bearbeiten.');
      } else {
        this.showState('Die Kamera konnte nicht gestartet werden: ' + String((err as Error)?.message ?? err), true);
      }
    } finally {
      this.starting = false;
    }
  }

  private showState(text: string, retry = false) {
    this.stateEl.hidden = false;
    this.stateEl.replaceChildren(el('p', {}, text), retry ? el('button', { type: 'button', class: 'btn', onclick: () => void this.startCamera() }, 'Erneut versuchen') : '');
  }
  private hideState() { this.stateEl.hidden = true; }

  // ── Geometrie ──

  private get aspect() { return ASPECTS[settings.aspect]; }
  private get hwZoom() { return this.cam.hwZoom ? this.cam.hwZoomValue : 1; }
  private get digitalZoom() { return this.zoom / this.hwZoom; }

  /** Sichtbarer Ausschnitt des Kamerabildes (normalisiert). */
  private source(): Rect {
    return cropAt({ x: 0.5, y: 0.5 }, this.aspect, this.cam.aspect, Math.max(1, this.digitalZoom));
  }

  private layout() {
    const wrap = this.finder.parentElement;
    if (!wrap) return;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (!W || !H) return;
    let w = W, h = W / this.aspect;
    if (h > H) { h = H; w = H * this.aspect; }
    this.finder.style.width = `${Math.round(w)}px`;
    this.finder.style.height = `${Math.round(h)}px`;
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.overlay.width = Math.round(w * dpr);
    this.overlay.height = Math.round(h * dpr);
    this.positionVideo();
  }

  private positionVideo() {
    const W = this.finder.clientWidth, H = this.finder.clientHeight;
    if (!this.cam.ready || !W) return;
    const s = this.source();
    const vw = W / s.w, vh = H / s.h;
    const v = this.cam.video.style;
    v.width = `${vw}px`; v.height = `${vh}px`;
    v.left = `${-s.x * vw}px`; v.top = `${-s.y * vh}px`;
    this.layer.classList.toggle('mirrored', this.cam.mirrored);
  }

  /** Kamerabild-Koordinaten → Sucher-Pixel (CSS). */
  private toView(p: Point, s = this.source()): Point {
    const W = this.finder.clientWidth, H = this.finder.clientHeight;
    let x = ((p.x - s.x) / s.w) * W;
    if (this.cam.mirrored) x = W - x;
    return { x, y: ((p.y - s.y) / s.h) * H };
  }

  private fromView(p: Point, s = this.source()): Point {
    const W = this.finder.clientWidth, H = this.finder.clientHeight;
    const x = this.cam.mirrored ? W - p.x : p.x;
    return { x: s.x + (x / W) * s.w, y: s.y + (p.y / H) * s.h };
  }

  private rectToView(r: Rect, s = this.source()): Rect {
    const a = this.toView({ x: r.x, y: r.y }, s), b = this.toView({ x: r.x + r.w, y: r.y + r.h }, s);
    return rectFromPoints(a, b);
  }

  // ── Bedienelemente ──

  private updateTop() {
    this.topBtns.aspect.textContent = settings.aspect;
    const tsub = this.topBtns.timer.querySelector('.btn-sub')!;
    tsub.textContent = this.timer ? `${this.timer}s` : '';
    this.topBtns.timer.classList.toggle('on', this.timer > 0);
    this.topBtns.grid.classList.toggle('on', settings.grid !== 'aus');
    this.topBtns.film.classList.toggle('on', !!settings.liveLook);
    this.topBtns.light.hidden = !this.cam.mirrored;
    this.topBtns.light.classList.toggle('on', this.light);
    this.modeBtns.scan?.setAttribute('aria-pressed', String(this.scanning));
    this.modeBtns.scan?.classList.toggle('on', this.scanning);
    this.modeBtns.explore?.classList.toggle('on', !!this.explore);
    this.modeBtns.explore?.setAttribute('aria-pressed', String(!!this.explore));
    this.finder.classList.toggle('exploring', !!this.explore);
    this.modeBtns.draw?.classList.toggle('on', this.drawing || !!this.customTarget);
    this.modeBtns.pose?.classList.toggle('on', !!this.pose);
    this.scoreEl.hidden = !this.scanning || !!this.explore;
    this.poseBadge.hidden = !this.pose;
    this.updateInfo();
  }

  private updateInfo() {
    const parts: string[] = [];
    if (this.cam.ready) parts.push(`${this.cam.width}×${this.cam.height}`);
    if (settings.debug && vision.lastMs) parts.push(`${Math.round(vision.lastMs)} ms · ${vision.mode}`);
    this.infoEl.textContent = parts.join(' · ');
  }

  private cycleAspect() {
    const i = ASPECT_ORDER.indexOf(settings.aspect);
    save({ aspect: ASPECT_ORDER[(i + 1) % ASPECT_ORDER.length] });
    this.customTarget = null;
    this.updateTop();
    this.layout();
  }

  private cycleGrid() {
    const order: GridId[] = ['aus', 'drittel', 'gold', 'kreuz', 'diagonal'];
    const g = order[(order.indexOf(settings.grid) + 1) % order.length];
    save({ grid: g, guideMode: g === 'gold' ? 'golden' : g === 'drittel' ? 'thirds' : settings.guideMode });
    toast(GRID_NAMES[g], 1200);
    this.updateTop();
  }

  private cycleTimer() {
    this.timer = this.timer === 0 ? 3 : this.timer === 3 ? 10 : 0;
    toast(this.timer ? `Selbstauslöser ${this.timer} s` : 'Selbstauslöser aus', 1200);
    this.updateTop();
  }

  private toggleLight() {
    this.light = !this.light;
    toast(this.light ? 'Bildschirmblitz an' : 'Bildschirmblitz aus', 1200);
    this.updateTop();
  }

  private pickLiveLook() {
    const looks = allLooks();
    this.app.openSheet('Film-Look im Sucher', (close) => el('div', { class: 'look-list' },
      ...[{ id: '', name: 'Aus' }, ...looks.filter((l) => l.id !== 'original')].map((l) =>
        el('button', {
          type: 'button', class: `chip ${(settings.liveLook ?? '') === l.id ? 'on' : ''}`,
          onclick: () => { save({ liveLook: l.id || null }); this.updateTop(); close(); },
        }, l.name)),
      el('p', { class: 'muted small' }, 'Die Vorschau zeigt den Look schon beim Fotografieren. Gespeichert wird immer das unveränderte Foto – den Look wählst du danach.'),
    ));
  }

  private async flip() {
    unlockAudio();
    const next = this.cam.facing === 'user' ? 'environment' : 'user';
    this.light = false;
    await this.startCamera({ facing: next });
  }

  private buildZoomRow() {
    const items: { label: string; on: boolean; act: () => void }[] = [];
    const back = this.cam.backLenses();
    const cur = this.cam.lens;
    const curKind = cur?.kind ?? (this.cam.mirrored ? 'front' : 'wide');
    if (!this.cam.mirrored) {
      const ultra = back.find((l) => l.kind === 'ultra');
      const wide = back.find((l) => l.kind === 'wide');
      const tele = back.find((l) => l.kind === 'tele');
      if (ultra) items.push({ label: '0,5', on: curKind === 'ultra', act: () => void this.switchLens(ultra) });
      items.push({ label: '1×', on: curKind !== 'ultra' && curKind !== 'tele' && Math.abs(this.zoom - 1) < 0.05, act: () => wide && curKind !== 'wide' && curKind !== 'other' ? void this.switchLens(wide) : this.setZoom(1) });
      items.push({ label: '2', on: curKind !== 'ultra' && curKind !== 'tele' && Math.abs(this.zoom - 2) < 0.05, act: () => this.setZoom(2) });
      if (tele) items.push({ label: 'Tele', on: curKind === 'tele', act: () => void this.switchLens(tele) });
      else items.push({ label: '3', on: Math.abs(this.zoom - 3) < 0.05, act: () => this.setZoom(3) });
    } else {
      items.push({ label: '1×', on: Math.abs(this.zoom - 1) < 0.05, act: () => this.setZoom(1) });
      items.push({ label: '2', on: Math.abs(this.zoom - 2) < 0.05, act: () => this.setZoom(2) });
    }
    const custom = !items.some((i) => i.on);
    this.zoomRow.replaceChildren(...items.map((i) =>
      el('button', { type: 'button', class: `zoom-btn ${i.on ? 'on' : ''}`, onclick: i.act }, i.label)),
    custom ? el('span', { class: 'zoom-now' }, `${String(Math.round(this.zoom * 10) / 10).replace('.', ',')}×`) : '');
  }

  private async switchLens(l: Lens) {
    toast(l.kind === 'ultra' ? 'Ultraweitwinkel' : l.kind === 'tele' ? 'Teleobjektiv' : 'Weitwinkel', 1000);
    await this.startCamera({ deviceId: l.deviceId });
  }

  /** Höchster Zoom: digital bis 5×, mit Hardware-Zoom bis 10×. */
  private get maxZoom() { return this.cam.hwZoom ? clamp(this.cam.hwZoom.max, 5, 10) : 5; }

  /** Zoom durch den Nutzer – setzt den Auto-Zoom beim Entdecken kurz aus. */
  private setZoom(z: number) {
    this.manualZoomUntil = performance.now() + 3000;
    this.zoom = clamp(z, 1, this.maxZoom);
    if (this.cam.hwZoom) void this.cam.setHardwareZoom(Math.min(this.zoom, this.cam.hwZoom.max)).then(() => this.positionVideo());
    this.positionVideo();
    this.buildZoomRow();
  }

  // ── Modi ──

  private levelAsked = false;
  private async ensureLevel() {
    if (this.levelState !== 'off' || !settings.showLevel || this.levelAsked) return;
    this.levelAsked = true;
    const r = await this.level.start();
    this.levelState = r;
    if (r === 'denied') toast('Wasserwaage aus – Horizont wird aus dem Bild geschätzt', 2600);
  }

  private toggleScan() {
    unlockAudio();
    void this.ensureLevel();
    if (!this.scanning && this.explore) this.endExplore(false);
    this.scanning = !this.scanning;
    if (this.scanning) {
      this.shownTarget = null;
      this.firstScan = true;
      this.resetStability();
      if (vision.state !== 'ready') toast('Bilderkennung wird geladen …', 2000);
      this.scheduleLoop(0);
    } else {
      this.tracker.reset();
      this.customTarget = null;
      this.guidance = null;
      this.hintsEl.replaceChildren();
      this.hintKey = '';
    }
    this.updateTop();
  }

  private resetStability() {
    this.subjectSmooth.reset();
    this.horizonFilter.reset();
    this.hintStab.reset();
    this.scoreEma.reset();
    this.stableHorizon = null;
    this.rawTarget = null;
    this.shownTarget = null;
    this.wasLocked = false;
    this.lockedSince = 0;
  }

  private toggleDraw() {
    if (this.customTarget && !this.drawing) {
      this.customTarget = null;
      toast('Eigener Rahmen entfernt', 1200);
      this.updateTop();
      return;
    }
    this.drawing = !this.drawing;
    if (this.drawing) toast('Ziehe mit dem Finger deinen Wunsch-Ausschnitt auf', 2600);
    this.updateTop();
  }

  private setPose(p: PoseTemplate | null) {
    this.pose = p;
    this.poseScore = 0;
    if (p) toast(`Pose: ${p.name}`, 1400);
    this.updateTop();
    this.scheduleLoop(0);
  }

  // ── Zeigerbedienung: Tippen, Ziehen, Pinch-Zoom ──

  private bindPointer() {
    const pts = new Map<number, Point>();
    let start: Point | null = null, startTime = 0, moved = false;
    let pinchDist = 0, pinchZoom = 1;
    let lastTap = 0;
    const pos = (e: PointerEvent): Point => {
      const r = this.finder.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    this.finder.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      this.finder.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, pos(e));
      if (pts.size === 1) { start = pos(e); startTime = performance.now(); moved = false; this.exploreEditStart(start); }
      if (pts.size === 2) this.exploreEdit = null;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        pinchZoom = this.zoom;
        this.dragRect = null;
      }
    });
    this.finder.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, pos(e));
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 10) this.setZoom(pinchZoom * (d / pinchDist));
        moved = true;
        return;
      }
      if (!start) return;
      const p = pos(e);
      if (Math.hypot(p.x - start.x, p.y - start.y) > 8) moved = true;
      if (this.exploreEdit) { if (moved) this.exploreEditMove(p); return; }
      if (this.drawing && moved) {
        // Rahmen im aktuellen Seitenverhältnis aufziehen
        const W = this.finder.clientWidth, H = this.finder.clientHeight;
        const dx = p.x - start.x;
        let w = Math.max(Math.abs(dx), Math.abs(p.y - start.y) * this.aspect);
        w = Math.min(w, W);
        const h = w / this.aspect;
        const x = dx < 0 ? start.x - w : start.x;
        const y = p.y < start.y ? start.y - h : start.y;
        this.dragRect = { x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w, h };
      }
    });
    const end = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size > 0) return;
      const p = pos(e);
      if (this.exploreEdit) {
        const changed = moved;
        this.exploreEdit = null;
        if (changed) {
          vibrate(8);
          this.renderExploreBar();
          if (this.explore) { this.explore.holdUntil = performance.now() + 1600; this.explore.stageSince = performance.now(); }
        } else if (this.explore?.stage === 'hold') {
          this.explore.holdUntil = 0;
        }
        return;
      }
      if (this.drawing && this.dragRect) {
        const r = this.dragRect;
        this.dragRect = null;
        if (r.w > 40) {
          const a = this.fromView({ x: r.x, y: r.y }), b = this.fromView({ x: r.x + r.w, y: r.y + r.h });
          this.customTarget = rectFromPoints(a, b);
          this.drawing = false;
          if (!this.scanning) this.toggleScan();
          toast('Eigener Rahmen gesetzt – folge den Hinweisen', 2200);
          this.updateTop();
        }
        return;
      }
      if (!moved && performance.now() - startTime < 350) {
        const now = performance.now();
        if (now - lastTap < 320) {
          // Doppeltipp: Verfolgung und eigenen Rahmen zurücksetzen
          this.tracker.reset();
          this.customTarget = null;
          toast('Zurückgesetzt', 1000);
          this.updateTop();
          lastTap = 0;
          return;
        }
        lastTap = now;
        this.onTap(p);
      }
    };
    this.finder.addEventListener('pointerup', end);
    this.finder.addEventListener('pointercancel', end);
  }

  private onTap(p: Point) {
    if (this.explore && this.explore.phase === 'aim') { this.exploreTap(p); return; }
    if (!this.scanning || !this.scene) return;
    const q = this.fromView(p);
    const subs = [this.scene.primary, ...this.scene.others].filter(Boolean) as NonNullable<Scene['primary']>[];
    const s = this.tracker.select(subs, q, performance.now());
    if (s) toast(`${s.label} wird verfolgt`, 1400);
  }

  // ── Analyse-Schleife ──

  private needsAnalysis() {
    return this.active && (this.scanning || !!this.pose || !!this.explore);
  }

  private scheduleLoop(ms: number) {
    clearTimeout(this.loopTimer);
    if (!this.active) return;
    this.loopTimer = window.setTimeout(() => void this.loop(), ms);
  }

  private async loop() {
    if (!this.needsAnalysis()) { this.scheduleLoop(400); return; }
    if (!this.cam.ready || this.capturing) { this.scheduleLoop(200); return; }
    if (this.explore && !this.scanning) {
      // Beim Entdecken reicht die schnelle Bewegungsverfolgung – keine KI pro Bild
      const t1 = performance.now();
      this.trackExplore();
      this.maybeUpdateScene();
      if (this.pose) {
        try {
          const a = await vision.analyze(grabPixels(this.cam.video, this.cam.width, this.cam.height, 320), { objects: false, faces: false, poses: true });
          if (this.active) this.onAnalysis(a);
        } catch { /* ignorieren */ }
      }
      this.scheduleLoop(Math.max(30, 110 - (performance.now() - t1)));
      return;
    }
    const t0 = performance.now();
    try {
      if (vision.state === 'idle' || vision.state === 'loading') {
        await vision.init();
      }
      const img = grabPixels(this.cam.video, this.cam.width, this.cam.height, 320);
      // Graustufen-Miniatur für die Bewegungsschätzung (vor dem Übertragen!)
      const tiny = downsample(img, 64);
      const gray = toGray(tiny);
      if (this.customTarget && this.prevGray && this.prevGrayW === tiny.width && this.prevGray.length === gray.length) {
        const sh = estimateShift(this.prevGray, gray, tiny.width, tiny.height, 6);
        this.customTarget = { ...this.customTarget, x: this.customTarget.x + sh.x, y: this.customTarget.y + sh.y };
      }
      this.prevGray = gray; this.prevGrayW = tiny.width;
      this.maybeUpdateScene();
      const seg = this.scanning && this.firstScan;
      const a = await vision.analyze(img, { segment: seg, objects: this.scanning, faces: this.scanning, poses: true });
      this.firstScan = false;
      if (this.active) this.onAnalysis(a);
    } catch (err) {
      console.warn(err);
      if (vision.state === 'error') {
        toast('Bilderkennung nicht verfügbar: ' + vision.error, 4000);
        this.scanning = false;
        this.pose = null;
        this.updateTop();
      }
    }
    const dt = performance.now() - t0;
    this.scheduleLoop(Math.max(30, 220 - dt));
  }

  private currentTilt(): number | null {
    if (this.level.roll !== null) return this.level.roll;
    // Horizont aus dem Bild nur, wenn er über mehrere Analysen stabil und fast waagerecht ist
    if (this.stableHorizon) return -this.stableHorizon.angle;
    return null;
  }

  private onAnalysis(a: Analysis) {

    const src = this.source();
    this.stableHorizon = this.horizonFilter.update(a.horizon);
    const tilt = this.currentTilt();
    const now = performance.now();

    if (this.pose) {
      const lms = a.poses.map((lm) => this.landmarksToFinder(lm, src));
      this.poseScore = matchPose(this.pose, lms, this.aspect, false);
      this.poseBadge.textContent = `${this.poseScore} % Pose`;
      this.poseBadge.classList.toggle('good', this.poseScore >= 80);
    }
    if (!this.scanning) return;

    // Praktisch schwarzes Bild (z. B. während das Objektiv umschaltet): nichts bewerten.
    if (a.luma < TOO_DARK && !this.customTarget) {
      this.resetStability();
      this.scene = null;
      const g = guide({ current: src, target: src, tilt, zoom: this.zoom, mirrored: this.cam.mirrored, luma: a.luma, clipped: a.clipped, score: 0 });
      this.guidance = g;
      this.renderHints(g);
      this.scoreEl.textContent = '–';
      this.scoreEl.classList.remove('good');
      this.updateInfo();
      return;
    }

    let scene = buildScene(a, { imgAspect: this.cam.aspect, tilt, focus: this.tracker.active ? this.tracker.box : null });
    if (this.tracker.active) {
      const subs = [scene.primary, ...scene.others].filter(Boolean) as NonNullable<Scene['primary']>[];
      this.tracker.update(subs, now);
      if (!this.tracker.active) {
        toast('Motiv verloren', 1200);
        scene = buildScene(a, { imgAspect: this.cam.aspect, tilt });
      }
    }
    // Hauptmotiv über mehrere Analysen glätten, damit Rahmen und Hinweise nicht springen
    const smoothed = this.tracker.active ? scene.primary : this.subjectSmooth.update(scene.primary);
    if (smoothed !== scene.primary) {
      const pose = smoothed && smoothed.kind === 'person' ? scene.pose : null;
      scene = { ...scene, primary: smoothed, pose, anchor: smoothed ? anchorFor(smoothed, pose) : null,
        others: scene.others.filter((o) => o !== smoothed) };
    }
    scene.horizon = this.stableHorizon;
    this.scene = scene;
    const hasSubject = !!scene.primary || !!this.customTarget;
    const rawScore = scoreCrop(src, scene, settings.weights, settings.guideMode).score;
    this.currentScore = Math.round(this.scoreEma.update(rawScore));

    let target: Rect | null;
    if (this.customTarget) {
      target = this.customTarget;
    } else if (scene.primary) {
      const best = findBestCrop(scene, {
        aspect: this.aspect, current: src, minScale: 0.3, weights: settings.weights, mode: settings.guideMode,
      });
      target = best.crop;
    } else {
      target = null; // ohne Motiv kein gelber Rahmen
    }
    this.rawTarget = target;

    const p = scene.primary;
    // „Angeschnitten“ nur für echte Motive, nicht für Auffälligkeiten oder bildfüllende Dinge
    const isBody = p && (p.kind === 'person' || p.kind === 'face');
    const touching = p && p.kind !== 'saliency' && (isBody ? p.box.w * p.box.h < 0.6 : !fillsFrame(p)) ? {
      left: p.box.x < 0.01, right: p.box.x + p.box.w > 0.99, top: p.box.y < 0.01, bottom: p.box.y + p.box.h > 0.99,
    } : undefined;
    const raw = guide({
      current: src, target: target ?? src, tilt, zoom: this.zoom, mirrored: this.cam.mirrored,
      luma: a.luma, clipped: a.clipped, touching, score: this.customTarget ? 100 : this.currentScore,
      hasSubject, wasLocked: this.wasLocked,
    });
    const g: Guidance = { ...raw, hints: raw.locked ? [] : this.hintStab.update(raw.hints, now) };
    if (raw.locked) this.hintStab.reset();
    this.guidance = g;

    if (g.locked && !this.wasLocked) { lockSound(); vibrate(20); this.lockedSince = now; }
    if (!g.locked) this.lockedSince = 0;
    this.wasLocked = g.locked;
    if (g.locked && settings.autoShutter && this.lockedSince && now - this.lockedSince > 900 && !this.capturing) {
      this.lockedSince = 0;
      void this.shoot(true);
    }
    this.renderHints(g);
    this.scoreEl.textContent = hasSubject ? String(this.currentScore) : '–';
    this.scoreEl.classList.toggle('good', g.locked);
    this.updateInfo();
  }

  private landmarksToFinder(lm: Landmark[], s: Rect): Landmark[] {
    return lm.map((p) => {
      let x = (p.x - s.x) / s.w;
      if (this.cam.mirrored) x = 1 - x;
      return { x, y: (p.y - s.y) / s.h, v: p.v };
    });
  }

  private renderHints(g: Guidance) {
    // Nur neu zeichnen, wenn sich der Text ändert – sonst startet die Einblend-Animation
    // bei jeder Analyse neu und die Hinweise flackern.
    const tip = this.sceneNow?.tip ?? '';
    const key = g.locked ? `ok:${settings.autoShutter}:${tip}` : g.hints.length ? g.hints.map((h) => h.text).join('|') : `tip:${tip}`;
    if (key === this.hintKey) return;
    this.hintKey = key;
    const tipEl = tip ? el('div', { class: 'hint tip' }, el('span', {}, tip)) : '';
    if (g.locked) {
      this.hintsEl.replaceChildren(el('div', { class: 'hint ok' }, icon('check'), el('span', {}, settings.autoShutter ? 'Passt – löst gleich aus' : 'Passt – jetzt auslösen')), tipEl);
      return;
    }
    if (!g.hints.length) { this.hintsEl.replaceChildren(tipEl); return; }
    this.hintsEl.replaceChildren(...g.hints.map((h, i) =>
      el('div', { class: `hint ${i ? 'secondary' : ''}` }, h.arrow ? icon(ARROW_ICON[h.arrow]) : '', el('span', {}, h.text))));
  }

  // ── Zeichnen (jedes Bild) ──

  private draw = () => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.draw);
    const c = this.overlay;
    const ctx = c.getContext('2d')!;
    const dpr = c.width / Math.max(1, this.finder.clientWidth);
    const W = this.finder.clientWidth, H = this.finder.clientHeight;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.positionVideo();
    this.drawLive(W, H);
    this.drawGrid(ctx, W, H);
    this.drawLevel(ctx, W, H);
    const s = this.source();

    if (this.scanning && this.stableHorizon && this.level.roll === null) {
      // erkannte (stabile) Horizontlinie
      const hz = this.stableHorizon;
      const t = Math.tan((hz.angle * Math.PI) / 180) * (this.cam.width / this.cam.height);
      const a = this.toView({ x: 0, y: hz.y - 0.5 * t }, s), b = this.toView({ x: 1, y: hz.y + 0.5 * t }, s);
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
    }

    if (this.pose) {
      const col = this.poseScore >= 80 ? '#5fd38d' : '#ffffff';
      drawPose(ctx, this.pose, this.aspect, (p) => ({ x: p.x * W, y: p.y * H }), col, this.poseScore >= 80 ? 0.5 : 0.38);
    }

    if (this.scanning && this.rawTarget) {
      this.shownTarget = this.shownTarget ? lerpRect(this.shownTarget, this.rawTarget, 0.18) : this.rawTarget;
      const r = this.rectToView(this.shownTarget, s);
      const locked = !!this.guidance?.locked;
      this.drawTarget(ctx, r, locked);
    }

    // Fadenkreuz für das verfolgte Motiv
    const tb = this.tracker.predict(performance.now());
    if (this.scanning && tb) {
      const r = this.rectToView(tb, s);
      this.drawReticle(ctx, r, this.tracker.lost);
    } else if (this.scanning && this.scene?.primary) {
      const r = this.rectToView(this.scene.primary.box, s);
      this.drawBrackets(ctx, r, 'rgba(255,255,255,0.7)');
    }

    if (this.explore) this.drawExplore(ctx, W, H);

    if (this.dragRect) {
      ctx.save();
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = '#f5c518';
      ctx.lineWidth = 2;
      ctx.strokeRect(this.dragRect.x, this.dragRect.y, this.dragRect.w, this.dragRect.h);
      ctx.restore();
    }
  };

  private drawLive(W: number, H: number) {
    const id = settings.liveLook;
    if (!id || !this.cam.ready) {
      if (this.liveCanvas) this.liveCanvas.hidden = true;
      return;
    }
    try {
      const r = getRenderer('live');
      if (!this.liveCanvas) {
        this.liveCanvas = r.canvas as HTMLCanvasElement;
        this.liveCanvas.className = 'finder-live';
        this.layer.append(this.liveCanvas);
      }
      this.liveCanvas.hidden = false;
      const scale = Math.min(1.5, devicePixelRatio || 1);
      const look = findLook(id);
      r.setSource(this.cam.video, this.cam.width, this.cam.height);
      r.render({ look, intensity: 1, adjust: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, warmth: 0, tint: 0, saturation: 0, grain: 0, vignette: 0, sharpness: 0 }, lut: lutFor(look) },
        Math.round(W * scale), Math.round(H * scale), { crop: this.source(), angle: 0 });
    } catch (err) {
      console.warn('Live-Look nicht möglich', err);
      save({ liveLook: null });
      this.updateTop();
    }
  }

  private drawGrid(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const g = settings.grid;
    if (g === 'aus') return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 0.8;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 2;
    ctx.beginPath();
    const vline = (x: number) => { ctx.moveTo(x, 0); ctx.lineTo(x, H); };
    const hline = (y: number) => { ctx.moveTo(0, y); ctx.lineTo(W, y); };
    if (g === 'drittel' || g === 'gold') {
      const a = g === 'gold' ? 0.382 : 1 / 3, b = g === 'gold' ? 0.618 : 2 / 3;
      vline(W * a); vline(W * b); hline(H * a); hline(H * b);
    } else if (g === 'kreuz') {
      const cx = W / 2, cy = H / 2, l = Math.min(W, H) * 0.06;
      ctx.moveTo(cx - l, cy); ctx.lineTo(cx + l, cy); ctx.moveTo(cx, cy - l); ctx.lineTo(cx, cy + l);
      vline(W / 3); vline((2 * W) / 3); hline(H / 3); hline((2 * H) / 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    } else if (g === 'diagonal') {
      ctx.moveTo(0, 0); ctx.lineTo(W, H); ctx.moveTo(W, 0); ctx.lineTo(0, H);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawLevel(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const roll = this.level.roll;
    if (!settings.showLevel || roll === null || Math.abs(roll) > 30) return;
    // Beim Entdecken nur zeigen, wenn das Handy deutlich schief ist – sonst stört es das Zielkreuz
    if (this.explore && Math.abs(roll) < 3) return;
    const cx = W / 2, cy = H / 2;
    const ok = Math.abs(roll) < 1;
    const len = Math.min(W, H) * 0.32;
    ctx.save();
    ctx.lineCap = 'round';
    // feste Referenz-Striche
    ctx.strokeStyle = ok ? '#f5c518' : 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - len - 18, cy); ctx.lineTo(cx - len - 4, cy);
    ctx.moveTo(cx + len + 4, cy); ctx.lineTo(cx + len + 18, cy);
    ctx.stroke();
    // bewegliche Linie = echter Horizont
    ctx.translate(cx, cy);
    ctx.rotate((-roll * Math.PI) / 180);
    ctx.strokeStyle = ok ? '#f5c518' : 'rgba(255,255,255,0.75)';
    ctx.lineWidth = ok ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(-len, 0); ctx.lineTo(len, 0);
    ctx.stroke();
    ctx.restore();
  }

  private drawTarget(ctx: CanvasRenderingContext2D, r: Rect, locked: boolean) {
    const t = performance.now() / 1000;
    ctx.save();
    const col = '#f5c518';
    if (locked) {
      ctx.fillStyle = `rgba(245, 197, 24, ${0.12 + 0.05 * Math.sin(t * 6)})`;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    ctx.strokeStyle = col;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 3;
    ctx.lineWidth = locked ? 3.2 : 2;
    const rad = 6;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, rad);
    ctx.stroke();
    // Ecken betonen
    const l = Math.min(r.w, r.h) * 0.12;
    ctx.lineWidth = locked ? 4.5 : 3.5;
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[r.x, r.y, 1, 1], [r.x + r.w, r.y, -1, 1], [r.x, r.y + r.h, 1, -1], [r.x + r.w, r.y + r.h, -1, -1]]) {
      ctx.moveTo(x, y + dy * l); ctx.lineTo(x, y); ctx.lineTo(x + dx * l, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawReticle(ctx: CanvasRenderingContext2D, r: Rect, lost: boolean) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const rad = Math.max(14, Math.min(r.w, r.h) * 0.18);
    ctx.save();
    ctx.strokeStyle = lost ? 'rgba(255,255,255,0.5)' : '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.moveTo(cx - rad - 8, cy); ctx.lineTo(cx - rad + 5, cy);
    ctx.moveTo(cx + rad - 5, cy); ctx.lineTo(cx + rad + 8, cy);
    ctx.moveTo(cx, cy - rad - 8); ctx.lineTo(cx, cy - rad + 5);
    ctx.moveTo(cx, cy + rad - 5); ctx.lineTo(cx, cy + rad + 8);
    ctx.stroke();
    ctx.restore();
    this.drawBrackets(ctx, r, lost ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.9)');
  }

  private drawBrackets(ctx: CanvasRenderingContext2D, r: Rect, color: string) {
    const l = Math.min(r.w, r.h) * 0.15;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[r.x, r.y, 1, 1], [r.x + r.w, r.y, -1, 1], [r.x, r.y + r.h, 1, -1], [r.x + r.w, r.y + r.h, -1, -1]]) {
      ctx.moveTo(x, y + dy * l); ctx.lineTo(x, y); ctx.lineTo(x + dx * l, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // ── Aufnahme ──

  // ── Entdecken: Motive in der Szene finden, anpeilen, automatisch zoomen ──

  private async toggleExplore() {
    unlockAudio();
    void this.ensureLevel();
    if (this.explore) { this.endExplore(true); return; }
    if (this.cam.mirrored) { toast('Entdecken funktioniert mit der Rückkamera', 2200); return; }
    if (!this.cam.ready) return;
    if (this.scanning) this.toggleScan();
    this.drawing = false;
    this.customTarget = null;
    this.tracker.reset();
    this.setZoom(1);
    this.manualZoomUntil = 0;
    this.explore = {
      phase: 'searching', proposals: [], index: 0, target: { x: 0, y: 0, w: 1, h: 1 },
      shift: { x: 0, y: 0 }, label: '', refHw: this.hwZoom, subject: null, match: null,
      stage: 'approach', stageSince: 0, holdUntil: 0, misses: 0,
    };
    this.updateTop();
    await this.runDiscovery();
  }

  private async runDiscovery() {
    const ex = this.explore;
    if (!ex) return;
    ex.phase = 'searching';
    this.exploreShown = null;
    this.exploreLocked = false;
    if (this.zoom > 1.01) { this.setZoom(1); this.manualZoomUntil = 0; }
    this.renderExploreBar();
    this.setStatus('Suche dein Motiv …', null);
    try {
      if (vision.state !== 'ready') await vision.init();
      await new Promise((r) => setTimeout(r, 300)); // Zoom zurücksetzen lassen
      if (this.explore !== ex || !this.cam.ready) return;
      ex.refHw = this.hwZoom;
      ex.shift = { x: 0, y: 0 };
      if (settings.sceneNames) {
        void scenes.init();
        // Beim ersten Mal kurz auf das Szenen-Modell warten, damit die Namen gleich stimmen
        await Promise.race([scenes.init(), new Promise((r) => setTimeout(r, 2500))]);
      }
      const img = grabPixels(this.cam.video, this.cam.width, this.cam.height, 1280);
      const simg = settings.sceneNames && scenes.state === 'ready' ? grabPixels(this.cam.video, this.cam.width, this.cam.height, 640) : null;
      const a = await vision.analyze(img, { objects: true, faces: true, poses: false, tiles: true });
      if (this.explore !== ex) return;
      if (a.luma < 0.1) {
        ex.phase = 'empty';
        this.exploreEmpty = 'Zu dunkel zum Suchen – mehr Licht, dann ↻';
      } else {
        const dopts = {
          aspect: this.aspect, imgAspect: this.cam.aspect, maxZoom: this.maxZoom,
          weights: settings.weights, mode: settings.guideMode,
        };
        ex.proposals = discover(a, dopts);
        if (simg) await this.nameProposals(ex.proposals, simg, a, dopts);
        if (this.explore !== ex) return;
        // Bei Hardware-Zoom ≠ 1 sind die Koordinaten schon „Basis“ für refHw
        if (ex.proposals.length) this.selectProposal(0);
        else { ex.phase = 'empty'; this.exploreEmpty = 'Kein besonderes Motiv – schwenk weiter und tippe auf ↻'; }
      }
    } catch (err) {
      console.warn(err);
      toast('Suche nicht möglich: ' + String((err as Error)?.message ?? err), 3000);
      this.endExplore(false);
      return;
    }
    this.renderExploreBar();
  }

  /**
   * Szenen-Modell benennt, was die Motiv-Erkennung nicht kennt: aus „Rotes Detail“
   * wird z. B. „Tür“, und ohne Motiv gibt es einen Vorschlag für die ganze Szene.
   */
  private async nameProposals(list: Proposal[], img: ImageData, a: Analysis, opts: DiscoverOptions) {
    const unnamed = list.filter((p) => p.categories.length === 0 && p.label.endsWith('Detail') && !p.label.includes('-'));
    const rects = [{ x: 0, y: 0, w: 1, h: 1 }, ...unnamed.map((p) => p.crop)];
    let probs: Float32Array[] | null = null;
    try { probs = await scenes.probs(img, rects); } catch (err) { console.warn(err); }
    if (!probs) return;
    const whole = this.sceneSmooth.update(probs[0]);
    this.showScene(whole);
    unnamed.forEach((p, i) => {
      const g = pickScene(probs![i + 1], 0.35);
      if (g && DETAIL_SCENES.has(g.id)) p.label = g.name;
    });
    // Die Szene selbst (Fassade, Treppe, Strand …) ist immer auch ein Vorschlag
    if (whole && !list.some((p) => p.label === whole.name)) {
      if (list.length >= 4) list.pop();
      list.push(sceneProposal(a, opts, whole.name));
    }
  }

  private selectProposal(i: number) {
    const ex = this.explore;
    if (!ex || !ex.proposals.length) return;
    const n = ex.proposals.length;
    ex.index = ((i % n) + n) % n;
    const p = ex.proposals[ex.index];
    // Vorschlag liegt dort, wo er bei der Suche war – plus die Bewegung seitdem
    ex.target = { ...p.crop, x: p.crop.x + ex.shift.x, y: p.crop.y + ex.shift.y };
    ex.label = p.label;
    ex.subject = { ...p.subject, x: p.subject.x + ex.shift.x, y: p.subject.y + ex.shift.y };
    ex.match = { label: p.label, categories: p.categories, single: p.members === 1 };
    ex.phase = 'aim';
    ex.stage = 'approach';
    ex.stageSince = performance.now();
    ex.misses = 0;
    if (this.zoom > 1.01) this.applyAutoZoom(1);
    this.exploreShown = null;
    this.exploreLocked = false;
    this.manualZoomUntil = 0;
    this.hintKey = '';
    this.renderExploreBar();
  }

  private endExplore(resetZoom: boolean) {
    this.explore = null;
    this.exploreEdit = null;
    this.exploreShown = null;
    this.explorePrev = null;
    this.exploreRegion = null;
    this.exploreLocked = false;
    this.exploreBar.hidden = true;
    this.hintsEl.replaceChildren();
    this.hintKey = '';
    if (resetZoom) this.setZoom(1);
    this.updateTop();
  }

  private renderExploreBar() {
    const ex = this.explore;
    this.exploreBar.hidden = !ex;
    if (!ex) return;
    const stop = (e: Event) => e.stopPropagation();
    const btn = (ic: IconName, label: string, fn: () => void, cls = '') =>
      el('button', { type: 'button', class: `ex-btn ${cls}`, 'aria-label': label, onclick: fn, onpointerdown: stop }, icon(ic));
    const p = ex.phase === 'aim' ? ex.proposals[ex.index] : null;
    const need = p ? Math.min(fitZoom(ex.target, this.aspect, this.cam.aspect), this.maxZoom) : 0;
    const zoomTxt = p ? `${String(Math.round(need * 10) / 10).replace('.', ',')}×` : '';
    this.exploreBar.replaceChildren(
      btn('refresh', 'Neu suchen', () => void this.runDiscovery()),
      el('div', { class: 'ex-label' },
        ex.phase === 'searching' ? 'Suche …' : p ? el('span', {}, el('b', {}, zoomTxt)) : 'Nichts gefunden',
        p && ex.proposals.length > 1 ? el('small', {}, `Vorschlag ${ex.index + 1}/${ex.proposals.length}`) : ''),
      ex.proposals.length > 1 && ex.phase === 'aim' ? btn('arrowR', 'Nächstes Motiv', () => this.selectProposal(ex.index + 1)) : '',
      btn('close', 'Entdecken beenden', () => this.endExplore(true), 'ghost'),
    );
  }

  /** Ruhige Statuszeile unter dem Sucher (Entdecken). */
  private setStatus(text: string, arrow: Arrow, ok = false, tip?: string | null) {
    const key = `ex:${ok}:${text}:${tip ?? ''}`;
    if (key === this.hintKey) return;
    this.hintKey = key;
    this.hintsEl.replaceChildren(el('div', { class: `hint ${ok ? 'ok' : ''}` },
      ok ? icon('check') : arrow ? icon(ARROW_ICON[arrow]) : icon('explore'), el('span', {}, text)),
      tip ? el('div', { class: 'hint tip' }, el('span', {}, tip)) : '');
  }

  // ── Szenen-Namen ──

  /** Alle ~2,5 s: Was für eine Szene ist im Sucher? (eigenes Modell, eigener Worker) */
  private maybeUpdateScene() {
    if (!settings.sceneNames || (!this.scanning && !this.explore)) { this.showScene(null); return; }
    if (scenes.state === 'idle' && vision.state === 'ready') void scenes.init();
    const now = performance.now();
    if (scenes.state !== 'ready' || scenes.busy || this.capturing || now - this.sceneLast < 2500) return;
    if (this.explore && this.explore.phase === 'searching') return;
    this.sceneLast = now;
    const img = grabPixels(this.cam.video, this.cam.width, this.cam.height, 320, this.source());
    void scenes.probs(img).then((p) => {
      if (!p || !this.active) return;
      this.showScene(this.sceneSmooth.update(p[0]));
    }).catch((err) => console.warn(err));
  }

  private showScene(s: SceneGuess | null) {
    if (!s) { if (this.sceneNow || !this.sceneChip.hidden) { this.sceneNow = null; this.sceneChip.hidden = true; this.hintKey = ''; } return; }
    if (this.sceneNow?.id === s.id) return;
    this.sceneNow = s;
    this.sceneChip.replaceChildren(el('i'), el('span', {}, s.name));
    this.sceneChip.hidden = false;
    this.hintKey = '';
  }


  private get exploreScale() { return this.explore ? this.hwZoom / this.explore.refHw : 1; }
  private baseToCam(r: Rect): Rect {
    const k = this.exploreScale;
    return { x: (r.x - 0.5) * k + 0.5, y: (r.y - 0.5) * k + 0.5, w: r.w * k, h: r.h * k };
  }
  private camToBase(r: Rect): Rect {
    const k = this.exploreScale;
    return { x: (r.x - 0.5) / k + 0.5, y: (r.y - 0.5) / k + 0.5, w: r.w / k, h: r.h / k };
  }

  /** Verfolgt die Szenenbewegung im sichtbaren Ausschnitt und verschiebt das Ziel mit. */
  private trackExplore() {
    const ex = this.explore;
    if (!ex || ex.phase === 'searching') { this.explorePrev = null; return; }
    const src = this.source();
    const hw = this.hwZoom;
    const region = this.exploreRegion && this.exploreRegionHw === hw ? this.exploreRegion : null;
    if (region && this.explorePrev) {
      const img = grabPixels(this.cam.video, this.cam.width, this.cam.height, 112, region);
      const g = toGray(img);
      if (g.length === this.explorePrev.length) {
        const sh = estimateShiftFine(this.explorePrev, g, img.width, img.height, 7);
        const k = this.exploreScale;
        const dx = (sh.x * region.w) / k, dy = (sh.y * region.h) / k;
        if (!this.exploreEdit) { ex.target.x += dx; ex.target.y += dy; }
        if (ex.subject) { ex.subject.x += dx; ex.subject.y += dy; }
        ex.shift.x += dx; ex.shift.y += dy;
      }
    }
    // Regelmäßig mit der KI nachprüfen, wo das Motiv wirklich ist
    if (ex.phase === 'aim' && !this.exploreEdit && !this.exploreDetecting && performance.now() - this.exploreLastDetect > 900) {
      void this.reanchorExplore();
    }
    // Referenz für die nächste Runde: aktueller Ausschnitt
    const img = grabPixels(this.cam.video, this.cam.width, this.cam.height, 112, src);
    this.explorePrev = toGray(img);
    this.exploreRegion = { ...src };
    this.exploreRegionHw = hw;
  }

  /**
   * Sucht das Motiv im sichtbaren Ausschnitt erneut und korrigiert Rahmen und
   * Motivposition, falls die Bewegungsverfolgung etwas abgedriftet ist.
   */
  private async reanchorExplore() {
    const ex = this.explore;
    // Gruppen (mehrere Tiere) nicht an einem einzelnen Tier ausrichten
    if (!ex || !ex.subject || !ex.match || !ex.match.single) return;
    this.exploreDetecting = true;
    this.exploreLastDetect = performance.now();
    try {
      const src = this.source();
      const shiftBefore = { ...ex.shift };
      const img = grabPixels(this.cam.video, this.cam.width, this.cam.height, 640, src);
      const a = await vision.analyze(img, { objects: true, faces: true, poses: false });
      if (this.explore !== ex || ex.phase !== 'aim' || !ex.subject || this.exploreEdit) return;
      this.exploreLight = lightComment(a);
      const pred = ex.subject;
      const pc = { x: pred.x + pred.w / 2, y: pred.y + pred.h / 2 };
      let best: { r: Rect; d: number } | null = null;
      let far: { r: Rect; d: number } | null = null;
      for (const d of a.subjects) {
        const sameKind = ex.match.categories.includes(d.category ?? d.kind) || d.label === ex.match.label;
        if (!sameKind) continue;
        // Box vom Ausschnitt ins Kamerabild und weiter in Basis-Koordinaten
        const cam = { x: src.x + d.box.x * src.w, y: src.y + d.box.y * src.h, w: d.box.w * src.w, h: d.box.h * src.h };
        const r = this.camToBase(cam);
        // Bewegung während der Erkennung berücksichtigen
        r.x += ex.shift.x - shiftBefore.x; r.y += ex.shift.y - shiftBefore.y;
        const dist = Math.hypot(r.x + r.w / 2 - pc.x, r.y + r.h / 2 - pc.y);
        const size = Math.max(pred.w, pred.h);
        const ratio = Math.max(r.w, r.h) / size;
        if (ratio < 0.4 || ratio > 2.5) continue;
        if (dist > size * 1.2) { if (!far || dist < far.d) far = { r, d: dist }; continue; }
        if (!best || dist < best.d) best = { r, d: dist };
      }
      if (!best) {
        // Nicht in der Nähe gefunden: nach zwei Fehlversuchen zum gleichen Motiv woanders im Bild springen
        if (far && ++ex.misses >= 2) {
          const dx = far.r.x + far.r.w / 2 - pc.x, dy = far.r.y + far.r.h / 2 - pc.y;
          ex.target.x += dx; ex.target.y += dy;
          ex.subject = { x: pred.x + dx, y: pred.y + dy, w: pred.w, h: pred.h };
          ex.misses = 0;
          this.exploreShown = null;
        }
        return;
      }
      ex.misses = 0;
      const dx = (best.r.x + best.r.w / 2 - pc.x) * 0.7, dy = (best.r.y + best.r.h / 2 - pc.y) * 0.7;
      ex.target.x += dx; ex.target.y += dy;
      ex.subject = { x: pred.x + dx, y: pred.y + dy, w: pred.w, h: pred.h };
    } catch { /* nächster Versuch */ } finally {
      this.exploreDetecting = false;
    }
  }

  /**
   * Zoom beim Entdecken. Beim Zielen nur digital – so bleibt das Kamerabild
   * gleich und die Verfolgung zuverlässig. Erst nach dem Einrasten wird auf
   * Hardware-Zoom umgestellt (schärfer), siehe upgradeHwZoom().
   */
  private applyAutoZoom(z: number) {
    this.zoom = clamp(z, 1, this.maxZoom);
    const now = performance.now();
    // Hardware-Zoom darf nie größer als der Gesamtzoom sein
    if (this.cam.hwZoom && this.cam.hwZoomValue > this.zoom * 1.02 && now - this.lastHwApply > 150) {
      this.lastHwApply = now;
      void this.cam.setHardwareZoom(Math.max(this.cam.hwZoom.min, Math.min(this.zoom, 1))).then(() => this.positionVideo());
    }
    this.positionVideo();
    if (now - this.lastZoomRow > 250) { this.lastZoomRow = now; this.buildZoomRow(); }
  }

  /** Nach dem Einrasten: Zoom auf die Kamera-Hardware verlagern (mehr Details). */
  private upgradeHwZoom() {
    if (!this.cam.hwZoom) return;
    const want = clamp(this.zoom, this.cam.hwZoom.min, this.cam.hwZoom.max);
    if (Math.abs(want - this.cam.hwZoomValue) / this.cam.hwZoomValue < 0.05) return;
    this.lastHwApply = performance.now();
    void this.cam.setHardwareZoom(want).then(() => { this.positionVideo(); this.explorePrev = null; });
  }

  private drawExplore(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const ex = this.explore!;
    const now = performance.now();
    if (ex.phase === 'searching') {
      // Suchlinie fährt über das Bild
      const t = (now / 1400) % 2;
      const y = (t < 1 ? t : 2 - t) * H;
      const g = ctx.createLinearGradient(0, y - 40, 0, y + 2);
      g.addColorStop(0, 'rgba(245,197,24,0)');
      g.addColorStop(1, 'rgba(245,197,24,0.35)');
      ctx.fillStyle = g;
      ctx.fillRect(0, y - 40, W, 42);
      ctx.fillStyle = '#f5c518';
      ctx.fillRect(0, y, W, 2);
      this.setStatus('Suche dein Motiv …', null);
      return;
    }
    if (ex.phase !== 'aim') { this.setStatus(this.exploreEmpty, null); return; }

    const fit = Math.min(fitZoom(ex.target, this.aspect, this.cam.aspect), this.maxZoom);
    const s = this.source();
    const target = this.rectToView(this.baseToCam(ex.target), s);
    this.exploreShown = this.exploreShown && !this.exploreEdit ? lerpRect(this.exploreShown, target, 0.45) : target;
    const r = this.exploreShown;
    const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    const mid = { x: W / 2, y: H / 2 };
    const dist = Math.hypot(c.x - mid.x, c.y - mid.y) / Math.min(W, H);
    const inView = c.x > 0 && c.x < W && c.y > 0 && c.y < H;
    const setStage = (st: ExploreState['stage']) => { if (ex.stage !== st) { ex.stage = st; ex.stageSince = now; } };

    // ── Ablauf: anpeilen → zügig heranzoomen → eingerastet ──
    if (this.exploreEdit) {
      setStage('hold');
      ex.holdUntil = Infinity;
    } else if (ex.stage === 'hold') {
      const left = ex.holdUntil - now;
      if (left > 0) {
        this.countdownEl.hidden = false;
        this.countdownEl.classList.add('mini');
        const n = String(Math.ceil(left / 800));
        if (this.countdownEl.textContent !== n) {
          this.countdownEl.textContent = n;
          this.countdownEl.classList.remove('pop'); void this.countdownEl.offsetWidth; this.countdownEl.classList.add('pop');
        }
      } else {
        this.countdownEl.hidden = true;
        setStage(dist < 0.14 ? 'framing' : 'approach');
      }
    } else if (ex.stage === 'approach') {
      // Noch nicht zoomen – erst die Kamera ausrichten. Zu weit drin? Langsam raus.
      if (this.zoom > 1.01 && now > this.manualZoomUntil) this.applyAutoZoom(this.zoom + (1 - this.zoom) * 0.1);
      if (dist < 0.12 && inView) { if (now - ex.stageSince > 250) setStage('framing'); }
      else ex.stageSince = now;
    } else if (ex.stage === 'framing') {
      if (dist > 0.3 || !inView) setStage('approach');
      else {
        if (now > this.manualZoomUntil) {
          const z = this.zoom + (fit - this.zoom) * 0.16;
          if (Math.abs(z - this.zoom) > 0.002) this.applyAutoZoom(z);
        }
        if (this.zoom >= fit * 0.96 && dist < 0.07) {
          setStage('locked');
          this.exploreLockedSince = now;
          lockSound(); vibrate(20);
        }
      }
    } else if (ex.stage === 'locked') {
      if (dist > 0.3 || !inView) setStage('approach');
      else if (dist > 0.11) setStage('framing');
      else if (now - ex.stageSince > 700 && now - ex.stageSince < 760) this.upgradeHwZoom();
    }
    if (ex.stage !== 'hold') this.countdownEl.hidden = true;
    const locked = ex.stage === 'locked';
    this.exploreLocked = locked;

    // ── Zeichnen ──
    this.drawTarget(ctx, r, locked);
    const col = locked ? '#5fd38d' : '#f5c518';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 3;
    if (ex.stage === 'approach') {
      // Linie von der Suchermitte zum Ziel, Pfeil am Rand, wenn es außerhalb liegt
      const end = inView ? c : edgePoint(mid, c, W, H, 18);
      ctx.setLineDash([5, 6]);
      ctx.strokeStyle = 'rgba(245,197,24,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(mid.x, mid.y); ctx.lineTo(end.x, end.y); ctx.stroke();
      ctx.setLineDash([]);
      if (!inView) {
        const ang = Math.atan2(c.y - mid.y, c.x - mid.x);
        ctx.fillStyle = '#f5c518';
        ctx.beginPath();
        ctx.moveTo(end.x + Math.cos(ang) * 12, end.y + Math.sin(ang) * 12);
        ctx.lineTo(end.x + Math.cos(ang + 2.5) * 10, end.y + Math.sin(ang + 2.5) * 10);
        ctx.lineTo(end.x + Math.cos(ang - 2.5) * 10, end.y + Math.sin(ang - 2.5) * 10);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(mid.x, mid.y, 7, 0, Math.PI * 2); ctx.stroke();
    }
    if (inView) {
      const k = 9;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(c.x - k, c.y); ctx.lineTo(c.x + k, c.y);
      ctx.moveTo(c.x, c.y - k); ctx.lineTo(c.x, c.y + k);
      ctx.stroke();
    }
    // Griff zum Größe ändern
    const hx = r.x + r.w, hy = r.y + r.h;
    if (hx > 0 && hx < W && hy > 0 && hy < H && !locked) {
      ctx.fillStyle = '#f5c518';
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    // Name des Motivs direkt am Rahmen
    this.drawFrameLabel(ctx, r, ex.label, locked, W, H);

    // ── Statuszeile ──
    if (this.exploreEdit) this.setStatus('Rahmen anpassen – loslassen zum Setzen', null);
    else if (ex.stage === 'hold') this.setStatus('Rahmen gesetzt – gleich geht’s los', null);
    else if (locked) {
      this.setStatus(settings.autoShutter ? 'Passt – löst gleich aus' : 'Passt – jetzt auslösen', null, true, this.exploreLight ?? this.sceneNow?.tip);
      if (settings.autoShutter && now - this.exploreLockedSince > 900 && !this.capturing) {
        this.exploreLockedSince = Infinity;
        void this.shoot(true);
      }
    } else if (ex.stage === 'framing') this.setStatus('Mittig – Ausschnitt wird gesetzt …', 'in');
    else this.setStatus(`Handy ${moveWords(c.x - mid.x, c.y - mid.y, W, H)} bewegen`, dirArrow(c.x - mid.x, c.y - mid.y, this.cam.mirrored));
  }

  /** Kleines Namensschild unter (oder über) dem Rahmen, Punkt grün = passt. */
  private drawFrameLabel(ctx: CanvasRenderingContext2D, r: Rect, label: string, ok: boolean, W: number, H: number) {
    if (!label) return;
    ctx.save();
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    const tw = ctx.measureText(label).width;
    const w = tw + 26, h = 22;
    let x = clamp(r.x + r.w / 2 - w / 2, 6, W - w - 6);
    let y = r.y + r.h + 8;
    if (y + h > H - 56) y = r.y - h - 8; // unten ist die Leiste
    if (y < 6) { y = clamp(r.y + 8, 6, H - h - 60); x = clamp(r.x + 8, 6, W - w - 6); }
    // Nicht unter den Szenen-Namen oben links legen
    if (!this.sceneChip.hidden) {
      const cw = this.sceneChip.offsetWidth + 16, ch = this.sceneChip.offsetHeight + 16;
      if (x < cw && y < ch) {
        if (r.x + r.w - w - 8 > cw) x = clamp(r.x + r.w - w - 8, 6, W - w - 6);
        else y = ch;
      }
    }
    ctx.fillStyle = 'rgba(26,24,20,0.72)';
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 11); ctx.fill();
    ctx.fillStyle = ok ? '#5fd38d' : '#f5c518';
    ctx.beginPath(); ctx.arc(x + 11, y + h / 2, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 19, y + h / 2 + 0.5);
    ctx.restore();
  }

  // Rahmen verschieben/vergrößern
  private exploreEditStart(p: Point) {
    const ex = this.explore;
    if (!ex || ex.phase !== 'aim' || !this.exploreShown) return;
    const r = this.exploreShown;
    const onHandle = Math.hypot(p.x - (r.x + r.w), p.y - (r.y + r.h)) < 30;
    const inside = p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
    if (onHandle || inside) this.exploreEdit = { mode: onHandle ? 'resize' : 'move', start: p, orig: { ...r } };
  }

  private exploreEditMove(p: Point) {
    const ex = this.explore, ed = this.exploreEdit;
    if (!ex || !ed) return;
    const o = ed.orig;
    let v: Rect;
    if (ed.mode === 'move') {
      v = { ...o, x: o.x + p.x - ed.start.x, y: o.y + p.y - ed.start.y };
    } else {
      // Größe um die Mitte ändern, Seitenverhältnis bleibt
      const c = { x: o.x + o.w / 2, y: o.y + o.h / 2 };
      const ar = o.w / o.h;
      const hw = clamp(Math.max(p.x - c.x, (p.y - c.y) * ar), 24, this.finder.clientWidth * 1.2);
      v = { x: c.x - hw, y: c.y - hw / ar, w: hw * 2, h: (hw * 2) / ar };
    }
    this.exploreShown = v;
    const a = this.fromView({ x: v.x, y: v.y }), b = this.fromView({ x: v.x + v.w, y: v.y + v.h });
    const cam = rectFromPoints(a, b);
    // nicht kleiner als der maximale Zoom erlaubt
    const base = this.camToBase(cam);
    const fitMax = fitZoom(base, this.aspect, this.cam.aspect);
    if (fitMax > this.maxZoom * 1.02 && ed.mode === 'resize') return;
    ex.target = base;
  }

  private exploreTap(p: Point) {
    const ex = this.explore!;
    // Tipp auf einen anderen Vorschlag → diesen wählen
    const q = this.camToBase(rectFromPoints(this.fromView(p), this.fromView(p)));
    const hit = ex.proposals.findIndex((pr, i) => i !== ex.index
      && q.x >= pr.subject.x + ex.shift.x && q.x <= pr.subject.x + pr.subject.w + ex.shift.x
      && q.y >= pr.subject.y + ex.shift.y && q.y <= pr.subject.y + pr.subject.h + ex.shift.y);
    if (hit >= 0) this.selectProposal(hit);
  }

  private async shoot(auto = false) {
    unlockAudio();
    if (this.capturing || !this.cam.ready) return;
    this.capturing = true;
    try {
      if (this.timer && !auto) {
        this.countdownEl.classList.remove('mini');
        for (let i = this.timer; i > 0; i--) {
          this.countdownEl.hidden = false;
          this.countdownEl.textContent = String(i);
          this.countdownEl.classList.remove('pop'); void this.countdownEl.offsetWidth; this.countdownEl.classList.add('pop');
          tickSound();
          await new Promise((r) => setTimeout(r, 1000));
          if (!this.active) return;
        }
        this.countdownEl.hidden = true;
      }
      let flash: HTMLElement | null = null;
      if (this.light && this.cam.mirrored) {
        flash = el('div', { class: 'screen-flash' });
        document.body.append(flash);
        await new Promise((r) => setTimeout(r, 450));
      }
      const src = this.source();
      const canvas = this.cam.capture(src, this.cam.mirrored && settings.mirrorFront);
      flash?.remove();
      shutterSound();
      vibrate(10);
      this.finder.classList.remove('shot'); void this.finder.offsetWidth; this.finder.classList.add('shot');
      const lens = this.cam.mirrored ? 'Front' : this.cam.lens?.kind === 'ultra' ? 'Ultraweit' : this.cam.lens?.kind === 'tele' ? 'Tele' : '';
      await this.app.openNewPhoto(canvas, { aspect: settings.aspect, zoom: this.zoom, lens, source: 'kamera' });
    } finally {
      this.countdownEl.hidden = true;
      this.capturing = false;
    }
  }

  async refreshGalleryThumb() {
    const url = await this.app.latestThumbUrl();
    this.galleryBtn.style.backgroundImage = url ? `url("${url}")` : '';
    this.galleryBtn.classList.toggle('empty', !url);
  }

  /** Für Tests: aktuelle Zustände. */
  debugState() {
    return {
      scanning: this.scanning, score: this.currentScore, locked: !!this.guidance?.locked,
      hints: this.guidance?.hints.map((h) => h.text) ?? [], target: this.rawTarget, source: this.source(),
      primary: this.scene?.primary?.kind ?? null, vision: vision.state, visionMode: vision.mode,
      camera: { w: this.cam.width, h: this.cam.height }, poseScore: this.poseScore,
      iou: this.rawTarget ? iou(this.rawTarget, this.source()) : 0,
      zoom: this.zoom,
      scene: this.sceneNow?.name ?? null, sceneState: scenes.state, sceneMs: Math.round(scenes.lastMs),
      status: this.hintsEl.textContent,
      explore: this.explore ? {
        phase: this.explore.phase, label: this.explore.label, index: this.explore.index,
        proposals: this.explore.proposals.map((p) => ({ label: p.label, zoom: Math.round(p.zoom * 100) / 100, score: p.score })),
        target: this.explore.target, locked: this.exploreLocked,
        hint: this.hintsEl.textContent,
      } : null,
    };
  }
}

/** Punkt auf dem Weg von a nach b, der `pad` Pixel innerhalb des Rands liegt. */
function edgePoint(a: Point, b: Point, W: number, H: number, pad: number): Point {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t = 1;
  if (dx > 0) t = Math.min(t, (W - pad - a.x) / dx);
  if (dx < 0) t = Math.min(t, (pad - a.x) / dx);
  if (dy > 0) t = Math.min(t, (H - pad - a.y) / dy);
  if (dy < 0) t = Math.min(t, (pad - a.y) / dy);
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Richtung, in die man die Kamera schwenken muss (Bildschirm-Richtung). */
function dirArrow(dx: number, dy: number, _mirrored: boolean): Arrow {
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}

/** „nach rechts“, „nach links oben“ … – Richtung zum Ziel in Worten. */
function moveWords(dx: number, dy: number, W: number, H: number): string {
  const nx = dx / W, ny = dy / H;
  const h = Math.abs(nx) > 0.06 ? (nx < 0 ? 'links' : 'rechts') : '';
  const v = Math.abs(ny) > 0.06 ? (ny < 0 ? 'oben' : 'unten') : '';
  if (h && v) return Math.abs(nx) > 2 * Math.abs(ny) ? `nach ${h}` : Math.abs(ny) > 2 * Math.abs(nx) ? `nach ${v}` : `nach ${h} ${v}`;
  return h || v ? `nach ${h || v}` : 'etwas';
}
