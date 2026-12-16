// Kamerazugriff über getUserMedia: Start/Stopp, Objektive, Zoom, Aufnahme.

import { clamp, type Rect } from '../core/geometry';

export type Facing = 'environment' | 'user';

export interface Lens {
  deviceId: string;
  label: string;
  kind: 'ultra' | 'wide' | 'tele' | 'front' | 'other';
  /** Anzeige wie „0,5ד */
  short: string;
}

function classify(label: string): Lens['kind'] {
  const l = label.toLowerCase();
  if (/front|vorder|user|facetime/.test(l)) return 'front';
  if (/ultra/.test(l)) return 'ultra';
  if (/tele/.test(l)) return 'tele';
  if (/dual|triple|dreifach|doppel/.test(l)) return 'other';
  if (/back|rück|rear|environment|kamera|camera/.test(l)) return 'wide';
  return 'other';
}

export class Camera {
  readonly video: HTMLVideoElement;
  stream: MediaStream | null = null;
  track: MediaStreamTrack | null = null;
  facing: Facing = 'environment';
  lenses: Lens[] = [];
  lens: Lens | null = null;
  /** Hardware-Zoom über applyConstraints, falls verfügbar */
  hwZoom: { min: number; max: number } | null = null;
  hwZoomValue = 1;

  constructor() {
    this.video = document.createElement('video');
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('muted', '');
    this.video.muted = true;
    this.video.autoplay = true;
  }

  static supported() {
    return !!navigator.mediaDevices?.getUserMedia;
  }

  get width() { return this.video.videoWidth; }
  get height() { return this.video.videoHeight; }
  get ready() { return this.width > 0 && this.height > 0; }
  get aspect() { return this.ready ? this.width / this.height : 3 / 4; }
  get mirrored() { return this.facing === 'user'; }

  async start(opts: { facing?: Facing; deviceId?: string } = {}) {
    this.stop();
    if (opts.facing) this.facing = opts.facing;
    // Höchstmögliche Auflösung anfragen – der Browser liefert, was geht.
    const video: MediaTrackConstraints = {
      width: { ideal: 4032 },
      height: { ideal: 3024 },
      frameRate: { ideal: 30 },
    };
    if (opts.deviceId) video.deviceId = { exact: opts.deviceId };
    else video.facingMode = { ideal: this.facing };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (err) {
      // Manche Geräte lehnen hohe Auflösungen ab → einfacher versuchen
      if ((err as DOMException)?.name === 'OverconstrainedError') {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: opts.deviceId ? { deviceId: { exact: opts.deviceId } } : { facingMode: this.facing }, audio: false });
      } else throw err;
    }
    this.track = this.stream.getVideoTracks()[0] ?? null;
    const st = this.track?.getSettings?.() ?? {};
    if (st.facingMode === 'user' || st.facingMode === 'environment') this.facing = st.facingMode;
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => undefined);
    await new Promise<void>((res) => {
      if (this.ready) return res();
      const on = () => { if (this.ready) { this.video.removeEventListener('loadedmetadata', on); this.video.removeEventListener('resize', on); res(); } };
      this.video.addEventListener('loadedmetadata', on);
      this.video.addEventListener('resize', on);
      setTimeout(res, 4000);
    });
    await this.refreshLenses();
    const caps = (this.track as any)?.getCapabilities?.() ?? {};
    this.hwZoom = caps.zoom && caps.zoom.max > caps.zoom.min ? { min: caps.zoom.min, max: caps.zoom.max } : null;
    this.hwZoomValue = (this.track?.getSettings() as any)?.zoom ?? 1;
  }

  private async refreshLenses() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const lenses: Lens[] = devs.map((d) => {
        const kind = classify(d.label);
        const short = kind === 'ultra' ? '0,5×' : kind === 'tele' ? 'Tele' : kind === 'wide' ? '1×' : kind === 'front' ? 'Front' : d.label;
        return { deviceId: d.deviceId, label: d.label, kind, short };
      });
      this.lenses = lenses;
      const cur = this.track?.getSettings().deviceId;
      this.lens = lenses.find((l) => l.deviceId === cur) ?? null;
    } catch {
      this.lenses = [];
    }
  }

  /** Rückkamera-Objektive in sinnvoller Reihenfolge. */
  backLenses(): Lens[] {
    const order = { ultra: 0, wide: 1, tele: 2, other: 3, front: 4 } as const;
    return this.lenses.filter((l) => l.kind === 'ultra' || l.kind === 'wide' || l.kind === 'tele').sort((a, b) => order[a.kind] - order[b.kind]);
  }

  async setHardwareZoom(z: number): Promise<boolean> {
    if (!this.hwZoom || !this.track) return false;
    const v = clamp(z, this.hwZoom.min, this.hwZoom.max);
    try {
      await this.track.applyConstraints({ advanced: [{ zoom: v } as any] });
      this.hwZoomValue = v;
      return true;
    } catch {
      return false;
    }
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
  }

  /** Nimmt den sichtbaren Ausschnitt in voller Stream-Auflösung auf. */
  capture(src: Rect, mirror: boolean): HTMLCanvasElement {
    const W = this.width, H = this.height;
    const sw = Math.round(src.w * W), sh = Math.round(src.h * H);
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    const ctx = c.getContext('2d')!;
    if (mirror) { ctx.translate(sw, 0); ctx.scale(-1, 1); }
    ctx.drawImage(this.video, src.x * W, src.y * H, sw, sh, 0, 0, sw, sh);
    return c;
  }
}
