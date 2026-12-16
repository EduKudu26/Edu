// WebGL2-Renderer für Film-Looks und Bildbearbeitung.
//
// Ablauf pro Bild:
//  1. Quellbild als Textur hochladen.
//  2. Verkleinerte, weichgezeichnete Kopie berechnen (für Halation/„Glühen“
//     um Lichter und den weichen Diffusions-Effekt).
//  3. Ein Fragment-Shader setzt Zuschnitt + Drehung, Belichtung, Weißabgleich,
//     Lichter/Schatten, Kontrast, Sättigung, Farbkurven, Tönung, 3D-LUT,
//     Vignette und Filmkorn in einem Durchgang um.

import type { Rect } from '../core/geometry';
import { curvesTexture } from './curves';
import type { Lut3D } from './cube';
import { NEUTRAL, type Adjustments, type Look } from './looks';

export interface RenderParams {
  look: Look;
  intensity: number; // 0..1
  adjust: Adjustments;
  lut?: Lut3D | null;
}

export interface RenderGeometry {
  /** Ausschnitt der Quelle (normalisiert, vor der Drehung) */
  crop: Rect;
  /** Drehung in Grad (Begradigen) */
  angle: number;
}

const VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
uniform bool u_flipOut;
void main() {
  vec2 uv = a_pos * 0.5 + 0.5;
  v_uv = u_flipOut ? vec2(uv.x, 1.0 - uv.y) : uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_src;
uniform vec2 u_dir; // Schrittweite in UV
void main() {
  vec3 c = texture(u_src, v_uv).rgb * 0.2270270270;
  c += texture(u_src, v_uv + u_dir * 1.3846153846).rgb * 0.3162162162;
  c += texture(u_src, v_uv - u_dir * 1.3846153846).rgb * 0.3162162162;
  c += texture(u_src, v_uv + u_dir * 3.2307692308).rgb * 0.0702702703;
  c += texture(u_src, v_uv - u_dir * 3.2307692308).rgb * 0.0702702703;
  o = vec4(c, 1.0);
}`;

const COPY_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_src;
void main() { o = vec4(texture(u_src, v_uv).rgb, 1.0); }`;

const MAIN_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_img;
uniform sampler2D u_blur;
uniform sampler2D u_curve;
uniform sampler3D u_lut;
uniform bool u_useLut;
uniform float u_lutSize;
uniform vec2 u_imgSize;
uniform vec2 u_cropCenter;
uniform vec2 u_cropSize;
uniform float u_angle;
uniform vec2 u_outSize;
uniform float u_exposure, u_contrast, u_highlights, u_shadows, u_warmth, u_tint, u_saturation, u_sharp;
uniform float u_intensity, u_fade, u_lookSat, u_lookWarmth, u_shadowAmt, u_highAmt, u_grain, u_grainSize, u_halation, u_vignette, u_soften;
uniform vec3 u_shadowTint, u_highTint, u_mono;
uniform bool u_isMono;
uniform float u_seed;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 curve(vec3 c) {
  c = clamp(c, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0;
  return vec3(texture(u_curve, vec2(c.r, 0.5)).r, texture(u_curve, vec2(c.g, 0.5)).g, texture(u_curve, vec2(c.b, 0.5)).b);
}

void main() {
  vec2 p = (v_uv - 0.5) * u_cropSize;
  float cs = cos(u_angle), sn = sin(u_angle);
  p = vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
  vec2 uv = clamp((u_cropCenter + p) / u_imgSize, vec2(0.0), vec2(1.0));

  vec3 c = texture(u_img, uv).rgb;
  vec3 b = texture(u_blur, uv).rgb;

  // Schärfe (Unscharf maskieren mit kleinem Radius)
  float scale = max(1.0, u_cropSize.x / u_outSize.x);
  vec2 px = scale * 1.2 / u_imgSize;
  vec3 nb = (texture(u_img, uv + vec2(px.x, 0.0)).rgb + texture(u_img, uv - vec2(px.x, 0.0)).rgb +
             texture(u_img, uv + vec2(0.0, px.y)).rgb + texture(u_img, uv - vec2(0.0, px.y)).rgb) * 0.25;
  c = c + (c - nb) * u_sharp * 1.8;

  // Diffusion (weiches Leuchten) als Teil des Looks
  c = mix(c, max(c, b), u_soften * u_intensity * 0.6);

  // Belichtung und Weißabgleich im linearen Raum
  vec3 l = pow(clamp(c, 0.0, 1.0), vec3(2.2));
  l *= exp2(u_exposure);
  l *= vec3(1.0 + 0.2 * u_warmth, 1.0 - 0.12 * u_tint, 1.0 - 0.2 * u_warmth);
  c = pow(max(l, 0.0), vec3(1.0 / 2.2));

  // Lichter / Schatten
  float y = luma(c);
  c += u_shadows * 0.28 * (1.0 - smoothstep(0.0, 0.6, y));
  c += u_highlights * 0.28 * smoothstep(0.4, 1.0, y);
  // Kontrast und Sättigung
  c = (c - 0.5) * (1.0 + u_contrast * 0.6) + 0.5;
  y = luma(c);
  c = clamp(mix(vec3(y), c, 1.0 + u_saturation), 0.0, 1.0);
  vec3 base = c;

  // ── Look ──
  vec3 k = c;
  if (u_isMono) k = vec3(dot(k, u_mono));
  k = curve(k);
  float ky = luma(k);
  k = mix(vec3(ky), k, u_lookSat);
  k *= vec3(1.0 + 0.08 * u_lookWarmth, 1.0, 1.0 - 0.1 * u_lookWarmth);
  ky = luma(k);
  k = mix(k, u_shadowTint, u_shadowAmt * (1.0 - ky) * (1.0 - ky));
  k = mix(k, k * u_highTint * 1.08, u_highAmt * ky * ky);
  k = k * (1.0 - u_fade) + u_fade;
  if (u_useLut) {
    vec3 q = clamp(k, 0.0, 1.0) * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize;
    k = texture(u_lut, q).rgb;
  }
  c = mix(base, clamp(k, 0.0, 1.0), u_intensity);

  // Halation: rötliches Glühen um sehr helle Stellen
  float hl = luma(max(b - 0.72, 0.0) / 0.28);
  c += vec3(1.0, 0.38, 0.18) * hl * u_halation * u_intensity * 0.55;

  // Vignette
  vec2 d = v_uv - 0.5;
  d.x *= u_outSize.x / u_outSize.y;
  float r = length(d) / length(vec2(0.5 * u_outSize.x / u_outSize.y, 0.5));
  c *= 1.0 - smoothstep(0.45, 1.05, r) * u_vignette * 0.65;

  // Filmkorn (zwei Oktaven Wertrauschen, stärker in den Mitteltönen)
  float gs = u_grainSize * max(1.0, u_outSize.x / 1400.0);
  vec2 gp = gl_FragCoord.xy / gs + u_seed;
  float g = (vnoise(gp) - 0.5) * 0.7 + (vnoise(gp * 2.13 + 17.0) - 0.5) * 0.3;
  float yy = luma(c);
  c += g * u_grain * 0.22 * (1.0 - abs(yy - 0.5) * 1.2);

  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

type Canvas = HTMLCanvasElement | OffscreenCanvas;

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader-Fehler: ' + gl.getShaderInfoLog(s));
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Programm-Fehler: ' + gl.getProgramInfoLog(p));
  const loc = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    u(name: string) {
      if (!loc.has(name)) loc.set(name, gl.getUniformLocation(p, name));
      return loc.get(name)!;
    },
  };
}

export class FilmRenderer {
  readonly canvas: Canvas;
  readonly gl: WebGL2RenderingContext;
  readonly maxSize: number;
  private main; private blur; private copy;
  private srcTex: WebGLTexture;
  private curveTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private blurA: { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number } | null = null;
  private blurB: { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number } | null = null;
  private srcW = 1; private srcH = 1;
  private curveKey = '';
  private lutKey: Lut3D | null = null;
  private seed = Math.random() * 100;

  constructor(canvas?: Canvas) {
    this.canvas = canvas ?? document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', {
      preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false, alpha: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 wird nicht unterstützt.');
    this.gl = gl;
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.main = program(gl, MAIN_FS);
    this.blur = program(gl, BLUR_FS);
    this.copy = program(gl, COPY_FS);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.srcTex = this.tex2d();
    this.curveTex = this.tex2d();
    this.lutTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(32));
  }

  static supported(): boolean {
    try {
      return !!document.createElement('canvas').getContext('webgl2');
    } catch {
      return false;
    }
  }

  private tex2d() {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(w: number, h: number) {
    const gl = this.gl;
    const tex = this.tex2d();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h };
  }

  /** Neues Quellbild setzen (Foto, Canvas oder Videobild). */
  setSource(src: TexImageSource, w: number, h: number) {
    const gl = this.gl;
    this.srcW = w; this.srcH = h;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.updateBlur();
  }

  private updateBlur() {
    const gl = this.gl;
    const long = Math.max(this.srcW, this.srcH);
    const s = Math.min(1, 384 / long);
    const bw = Math.max(8, Math.round(this.srcW * s)), bh = Math.max(8, Math.round(this.srcH * s));
    if (!this.blurA || this.blurA.w !== bw || this.blurA.h !== bh) {
      this.blurA = this.target(bw, bh);
      this.blurB = this.target(bw, bh);
    }
    const A = this.blurA!, B = this.blurB!;
    gl.viewport(0, 0, bw, bh);
    // Verkleinern
    gl.useProgram(this.copy.p);
    gl.uniform1i(this.copy.u('u_src'), 0);
    gl.uniform1i(this.copy.u('u_flipOut'), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Zweimal trennbar weichzeichnen
    gl.useProgram(this.blur.p);
    gl.uniform1i(this.blur.u('u_src'), 0);
    gl.uniform1i(this.blur.u('u_flipOut'), 0);
    for (let i = 0; i < 2; i++) {
      const r = 1.6 + i * 1.2;
      gl.bindFramebuffer(gl.FRAMEBUFFER, B.fb);
      gl.bindTexture(gl.TEXTURE_2D, A.tex);
      gl.uniform2f(this.blur.u('u_dir'), r / bw, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb);
      gl.bindTexture(gl.TEXTURE_2D, B.tex);
      gl.uniform2f(this.blur.u('u_dir'), 0, r / bh);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private setCurves(look: Look) {
    const key = look.id + JSON.stringify(look.curves ?? null);
    if (key === this.curveKey) return;
    this.curveKey = key;
    const gl = this.gl;
    const c = look.curves ?? {};
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curvesTexture(c.rgb, c.r, c.g, c.b));
  }

  private setLut(lut: Lut3D | null | undefined) {
    if (!lut || lut === this.lutKey) return;
    this.lutKey = lut;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.data);
  }

  /** Zeichnet das Ergebnis in die eigene Leinwand (Größe outW × outH). */
  render(params: RenderParams, outW: number, outH: number, geom?: RenderGeometry) {
    const gl = this.gl;
    if (this.canvas.width !== outW) this.canvas.width = outW;
    if (this.canvas.height !== outH) this.canvas.height = outH;
    const crop = geom?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const angle = ((geom?.angle ?? 0) * Math.PI) / 180;
    const look = params.look;
    const a = params.adjust ?? NEUTRAL;
    this.setCurves(look);
    const useLut = !!params.lut && !!look.lutId;
    if (useLut) this.setLut(params.lut);

    const m = this.main;
    gl.useProgram(m.p);
    gl.viewport(0, 0, outW, outH);
    gl.uniform1i(m.u('u_flipOut'), 1);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.srcTex); gl.uniform1i(m.u('u_img'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.blurA!.tex); gl.uniform1i(m.u('u_blur'), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.curveTex); gl.uniform1i(m.u('u_curve'), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_3D, this.lutTex); gl.uniform1i(m.u('u_lut'), 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(m.u('u_useLut'), useLut ? 1 : 0);
    gl.uniform1f(m.u('u_lutSize'), params.lut?.size ?? 2);
    gl.uniform2f(m.u('u_imgSize'), this.srcW, this.srcH);
    gl.uniform2f(m.u('u_cropCenter'), (crop.x + crop.w / 2) * this.srcW, (crop.y + crop.h / 2) * this.srcH);
    gl.uniform2f(m.u('u_cropSize'), crop.w * this.srcW, crop.h * this.srcH);
    gl.uniform1f(m.u('u_angle'), angle);
    gl.uniform2f(m.u('u_outSize'), outW, outH);

    gl.uniform1f(m.u('u_exposure'), a.exposure);
    gl.uniform1f(m.u('u_contrast'), a.contrast);
    gl.uniform1f(m.u('u_highlights'), a.highlights);
    gl.uniform1f(m.u('u_shadows'), a.shadows);
    gl.uniform1f(m.u('u_warmth'), a.warmth);
    gl.uniform1f(m.u('u_tint'), a.tint);
    gl.uniform1f(m.u('u_saturation'), a.saturation);
    gl.uniform1f(m.u('u_sharp'), a.sharpness);

    const it = Math.max(0, Math.min(1, params.intensity));
    gl.uniform1f(m.u('u_intensity'), it);
    gl.uniform1f(m.u('u_fade'), look.fade ?? 0);
    gl.uniform1f(m.u('u_lookSat'), look.saturation ?? 1);
    gl.uniform1f(m.u('u_lookWarmth'), look.warmth ?? 0);
    gl.uniform3fv(m.u('u_shadowTint'), look.shadowTint ?? [0, 0, 0]);
    gl.uniform1f(m.u('u_shadowAmt'), look.shadowAmount ?? 0);
    gl.uniform3fv(m.u('u_highTint'), look.highlightTint ?? [1, 1, 1]);
    gl.uniform1f(m.u('u_highAmt'), look.highlightAmount ?? 0);
    gl.uniform1i(m.u('u_isMono'), look.mono ? 1 : 0);
    gl.uniform3fv(m.u('u_mono'), look.mono ?? [0.2126, 0.7152, 0.0722]);
    gl.uniform1f(m.u('u_grain'), (look.grain ?? 0) * it + a.grain);
    gl.uniform1f(m.u('u_grainSize'), look.grainSize ?? 1.2);
    gl.uniform1f(m.u('u_halation'), look.halation ?? 0);
    gl.uniform1f(m.u('u_vignette'), (look.vignette ?? 0) * it + a.vignette);
    gl.uniform1f(m.u('u_soften'), look.soften ?? 0);
    gl.uniform1f(m.u('u_seed'), this.seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  get sourceSize() { return { w: this.srcW, h: this.srcH }; }
}
