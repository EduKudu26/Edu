// Wasserwaage über den Bewegungssensor.
//
// Wir nutzen den Schwerkraftvektor (DeviceMotion „accelerationIncludingGravity“)
// in Bildschirmkoordinaten. Die Neigung um die Blickachse (Rollwinkel) ist
// atan2(x, y). iOS liefert die Werte mit umgekehrtem Vorzeichen gegenüber
// Android – deshalb wird beim Start automatisch erkannt, wie herum „unten“ ist
// (die App wird im Hochformat gehalten). Zusätzlich gibt es in den
// Einstellungen einen Schalter zum Umkehren.

import { settings } from '../store/settings';

export class Level {
  /** Neigung in Grad (positiv = im Uhrzeigersinn gekippt) oder null */
  roll: number | null = null;
  /** Telefon liegt zu flach, Rollwinkel unzuverlässig */
  flat = false;
  private sign = 0;
  private smooth: number | null = null;
  private onMotion = (e: DeviceMotionEvent) => {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null || g.y === null || g.z === null) return;
    let x = g.x!, y = g.y!;
    const z = g.z!;
    if (!this.sign && Math.abs(y) > 4) this.sign = y > 0 ? 1 : -1; // Hochformat: y dominiert
    const s = (this.sign || 1) * (settings.levelInvert ? -1 : 1);
    x *= s; y *= s;
    const mag = Math.hypot(x, y);
    this.flat = mag < 3 || Math.abs(z) > 8.5;
    if (this.flat) { this.roll = null; return; }
    // y zeigt nach „oben“ (Gegenrichtung der Schwerkraft) → Roll = atan2(x, y)
    const r = (Math.atan2(x, y) * 180) / Math.PI;
    this.smooth = this.smooth === null ? r : this.smooth * 0.75 + r * 0.25;
    this.roll = -this.smooth;
  };

  static needsPermission(): boolean {
    return typeof (DeviceMotionEvent as any)?.requestPermission === 'function';
  }

  /** Auf iOS muss die Erlaubnis aus einem Tipp heraus angefragt werden. */
  async start(): Promise<'ok' | 'denied' | 'unsupported'> {
    if (typeof DeviceMotionEvent === 'undefined') return 'unsupported';
    try {
      if (Level.needsPermission()) {
        const r = await (DeviceMotionEvent as any).requestPermission();
        if (r !== 'granted') return 'denied';
      }
    } catch {
      return 'denied';
    }
    window.addEventListener('devicemotion', this.onMotion);
    return 'ok';
  }

  stop() { window.removeEventListener('devicemotion', this.onMotion); this.roll = null; }
}
