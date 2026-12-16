// Bildanalyse mit MediaPipe Tasks Vision – läuft im Web Worker
// (oder als Rückfallebene im Hauptthread). Alle Modelle werden lokal geladen.

import {
  FaceDetector, FilesetResolver, ImageSegmenter, ObjectDetector, PoseLandmarker,
} from '@mediapipe/tasks-vision';
import type { Analysis, Landmark, Subject } from '../core/types';
import { detectHorizon } from './horizon';
import { computeSaliency, exposureStats } from './saliency';
import { downsample } from './pixels';
import { cutByTile, fromTile, mergeDetections, tileRects } from './tiles';
import type { Rect } from '../core/geometry';

export interface AnalyzeOptions {
  /** Personensegmentierung (nur beim Scan bzw. bei Fotos – kostet Zeit) */
  segment?: boolean;
  objects?: boolean;
  faces?: boolean;
  poses?: boolean;
  /** Zusätzlich auf Bildkacheln suchen – findet kleine, weit entfernte Motive (langsamer) */
  tiles?: boolean;
}

/** Deutsche Bezeichnungen für häufige Objektklassen */
const LABELS: Record<string, string> = {
  person: 'Person', bicycle: 'Fahrrad', car: 'Auto', motorcycle: 'Motorrad', airplane: 'Flugzeug', bus: 'Bus',
  train: 'Zug', truck: 'Lkw', boat: 'Boot', 'traffic light': 'Ampel', 'fire hydrant': 'Hydrant', 'stop sign': 'Stoppschild',
  'parking meter': 'Parkuhr', bench: 'Bank', bird: 'Vogel', cat: 'Katze', dog: 'Hund', horse: 'Pferd', sheep: 'Schaf',
  cow: 'Kuh', elephant: 'Elefant', bear: 'Bär', zebra: 'Zebra', giraffe: 'Giraffe', backpack: 'Rucksack', umbrella: 'Schirm',
  handbag: 'Tasche', tie: 'Krawatte', suitcase: 'Koffer', frisbee: 'Frisbee', skis: 'Ski', snowboard: 'Snowboard',
  'sports ball': 'Ball', kite: 'Drachen', 'baseball bat': 'Schläger', 'baseball glove': 'Handschuh', skateboard: 'Skateboard',
  surfboard: 'Surfbrett', 'tennis racket': 'Tennisschläger', bottle: 'Flasche', 'wine glass': 'Weinglas', cup: 'Tasse',
  fork: 'Gabel', knife: 'Messer', spoon: 'Löffel', bowl: 'Schüssel', banana: 'Banane', apple: 'Apfel', sandwich: 'Sandwich',
  orange: 'Orange', broccoli: 'Brokkoli', carrot: 'Karotte', 'hot dog': 'Hotdog', pizza: 'Pizza', donut: 'Donut', cake: 'Kuchen',
  chair: 'Stuhl', couch: 'Sofa', 'potted plant': 'Pflanze', bed: 'Bett', 'dining table': 'Tisch', toilet: 'Toilette', tv: 'Fernseher',
  laptop: 'Laptop', mouse: 'Maus', remote: 'Fernbedienung', keyboard: 'Tastatur', 'cell phone': 'Handy', microwave: 'Mikrowelle',
  oven: 'Ofen', toaster: 'Toaster', sink: 'Spüle', refrigerator: 'Kühlschrank', book: 'Buch', clock: 'Uhr', vase: 'Vase',
  scissors: 'Schere', 'teddy bear': 'Teddy', 'hair drier': 'Föhn', toothbrush: 'Zahnbürste',
};
/** Klassen, die als Hauptmotiv nicht taugen (zu groß/Hintergrund) */
const IGNORE = new Set(['dining table', 'bed', 'couch', 'bench', 'tv', 'refrigerator', 'oven', 'sink', 'toilet']);

export class VisionCore {
  private objects?: ObjectDetector;
  private faces?: FaceDetector;
  private pose?: PoseLandmarker;
  private segmenter?: ImageSegmenter;
  private fileset?: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
  private base = '';

  private factory: unknown = null;

  /**
   * MediaPipe lädt seinen WASM-Lader normalerweise per importScripts bzw.
   * <script>. Wir nutzen die ES-Modul-Variante, laden sie EINMAL selbst und
   * setzen `ModuleFactory` vor jeder Task-Erstellung neu – denn MediaPipe
   * löscht die Variable nach jeder Nutzung, und ein erneuter import() führt
   * das (zwischengespeicherte) Modul nicht noch einmal aus.
   */
  private async loadFactory(loaderPath: string) {
    const mod = await import(/* @vite-ignore */ loaderPath);
    this.factory = mod.default ?? (globalThis as any).ModuleFactory;
    if (!this.factory) throw new Error('MediaPipe-Lader konnte nicht geladen werden.');
  }

  private prime() {
    (globalThis as any).ModuleFactory = this.factory;
  }

  async init(base: string) {
    this.base = base;
    const fs = await FilesetResolver.forVisionTasks(base + 'mediapipe', true);
    await this.loadFactory(fs.wasmLoaderPath);
    // Leerer Lader-Pfad: MediaPipe überspringt dann das eigene Nachladen
    this.fileset = { ...fs, wasmLoaderPath: '' };
    const opt = (file: string) => ({ modelAssetPath: base + 'models/' + file, delegate: 'CPU' as const });
    // Nacheinander erstellen (siehe loadFactory)
    this.prime();
    this.objects = await ObjectDetector.createFromOptions(this.fileset, {
      baseOptions: opt('efficientdet_lite0.tflite'), runningMode: 'IMAGE', scoreThreshold: 0.35, maxResults: 8,
    });
    this.prime();
    this.faces = await FaceDetector.createFromOptions(this.fileset, {
      baseOptions: opt('blaze_face_short_range.tflite'), runningMode: 'IMAGE', minDetectionConfidence: 0.55,
    });
    this.prime();
    this.pose = await PoseLandmarker.createFromOptions(this.fileset, {
      baseOptions: opt('pose_landmarker_lite.task'), runningMode: 'IMAGE', numPoses: 3,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5,
    });
  }

  private async ensureSegmenter() {
    if (this.segmenter || !this.fileset) return;
    this.prime();
    this.segmenter = await ImageSegmenter.createFromOptions(this.fileset, {
      baseOptions: { modelAssetPath: this.base + 'models/selfie_segmenter.tflite', delegate: 'CPU' },
      runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
    });
  }

  /** Objekterkennung auf einem Bild, Boxen normalisiert 0..1. */
  private detectObjects(img: ImageData): Subject[] {
    const out: Subject[] = [];
    const W = img.width, H = img.height;
    const r = this.objects!.detect(img);
    for (const d of r.detections) {
      const c = d.categories[0];
      const bb = d.boundingBox;
      if (!c || !bb || IGNORE.has(c.categoryName)) continue;
      out.push({
        box: { x: bb.originX / W, y: bb.originY / H, w: bb.width / W, h: bb.height / H },
        kind: c.categoryName === 'person' ? 'person' : 'object',
        label: LABELS[c.categoryName] ?? 'Motiv',
        category: c.categoryName,
        score: c.score,
      });
    }
    return out;
  }

  async analyze(img: ImageData, o: AnalyzeOptions = {}): Promise<Analysis> {
    const W = img.width, H = img.height;
    const subjects: Subject[] = [];
    const poses: Landmark[][] = [];

    if (o.objects !== false && this.objects) {
      subjects.push(...this.detectObjects(img));
      if (o.tiles) {
        const found = [...subjects];
        for (const t of tileRects()) {
          for (const d of this.detectObjects(cropImage(img, t))) {
            if (cutByTile(fromTile(d.box, t), t)) continue;
            found.push({ ...d, box: fromTile(d.box, t) });
          }
        }
        subjects.length = 0;
        subjects.push(...mergeDetections(found));
      }
    }
    if (o.faces !== false && this.faces) {
      const r = this.faces.detect(img);
      for (const d of r.detections) {
        const bb = d.boundingBox;
        if (!bb) continue;
        const k = d.keypoints;
        let facing = 0;
        if (k && k.length >= 3) {
          const eyesMid = (k[0].x + k[1].x) / 2;
          const eyeDist = Math.max(0.01, Math.abs(k[0].x - k[1].x));
          facing = Math.max(-1, Math.min(1, ((k[2].x - eyesMid) / eyeDist) * 2.2));
        }
        subjects.push({
          box: { x: bb.originX / W, y: bb.originY / H, w: bb.width / W, h: bb.height / H },
          kind: 'face', label: 'Gesicht', score: d.categories[0]?.score ?? 0.8, facing,
        });
      }
    }
    if (o.poses !== false && this.pose) {
      const r = this.pose.detect(img);
      for (const lm of r.landmarks) poses.push(lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })));
    }

    const small = downsample(img, 96);
    const mid = downsample(img, 128);
    const saliency = computeSaliency(small);
    const horizon = detectHorizon(mid);
    const ex = exposureStats(small);
    const thumbPx = downsample(img, 32);
    const thumb = { w: thumbPx.width, h: thumbPx.height, data: new Uint8ClampedArray(thumbPx.data) };

    let personMask: Analysis['personMask'] = null;
    if (o.segment) {
      await this.ensureSegmenter();
      if (this.segmenter) {
        const r = this.segmenter.segment(img);
        const m = r.confidenceMasks?.[0];
        if (m) {
          personMask = { w: m.width, h: m.height, data: m.getAsFloat32Array().slice() };
          m.close();
        }
        r.close?.();
      }
    }

    return {
      width: W, height: H, subjects, poses, horizon, saliency,
      luma: ex.luma, clipped: ex.clipped, time: performance.now(), personMask,
      color: ex.color, topLuma: ex.topLuma, centerLuma: ex.centerLuma, thumb,
    };
  }
}

/** Schneidet einen normalisierten Bereich aus einem ImageData aus. */
function cropImage(img: ImageData, r: Rect): ImageData {
  const x0 = Math.round(r.x * img.width), y0 = Math.round(r.y * img.height);
  const w = Math.max(1, Math.round(r.w * img.width)), h = Math.max(1, Math.round(r.h * img.height));
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    const src = ((y0 + y) * img.width + x0) * 4;
    out.data.set(img.data.subarray(src, src + w * 4), y * w * 4);
  }
  return out;
}
