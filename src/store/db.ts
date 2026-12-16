// Lokale Datenbank (IndexedDB): Fotos, eigene LUTs, eigene Posen.
// Nichts davon verlässt das Gerät.

import type { Rect } from '../core/geometry';
import type { Adjustments } from '../film/looks';
import type { PrintSettings } from '../print/layout';
import type { PoseTemplate } from '../poses/library';

export interface EditState {
  look: string;
  intensity: number;
  adjust: Adjustments;
  /** Zuschnitt relativ zum Original (vor Drehung) */
  crop: Rect;
  /** Begradigen in Grad */
  angle: number;
  /** gewähltes Seitenverhältnis für den Zuschnitt ('frei' oder z. B. '3:4') */
  cropAspect: string;
  print: PrintSettings;
}

export interface PhotoRecord {
  id: string;
  created: number;
  updated: number;
  original: Blob;
  width: number;
  height: number;
  thumb?: Blob;
  edit: EditState;
  favorite: boolean;
  meta: { aspect: string; zoom: number; lens: string; source: 'kamera' | 'datei' };
  /** Vorschlag „besserer Zuschnitt“ (normalisiert) */
  suggestion?: Rect | null;
  suggestionScore?: { before: number; after: number } | null;
}

export interface LutRecord { id: string; name: string; text: string; created: number }

const DB_NAME = 'motiv';
const VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' }).createIndex('created', 'created');
      if (!db.objectStoreNames.contains('luts')) db.createObjectStore('luts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('poses')) db.createObjectStore('poses', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r ? (r as IDBRequest<T>).result : (undefined as T));
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  putPhoto: (p: PhotoRecord) => tx('photos', 'readwrite', (s) => s.put(p)).then(() => p),
  getPhoto: (id: string) => tx<PhotoRecord | undefined>('photos', 'readonly', (s) => s.get(id)),
  deletePhoto: (id: string) => tx('photos', 'readwrite', (s) => s.delete(id)),
  async listPhotos(): Promise<PhotoRecord[]> {
    const all = await tx<PhotoRecord[]>('photos', 'readonly', (s) => s.getAll());
    return all.sort((a, b) => b.created - a.created);
  },
  putLut: (l: LutRecord) => tx('luts', 'readwrite', (s) => s.put(l)),
  listLuts: () => tx<LutRecord[]>('luts', 'readonly', (s) => s.getAll()),
  deleteLut: (id: string) => tx('luts', 'readwrite', (s) => s.delete(id)),
  putPose: (p: PoseTemplate) => tx('poses', 'readwrite', (s) => s.put(p)),
  listPoses: () => tx<PoseTemplate[]>('poses', 'readonly', (s) => s.getAll()),
  deletePose: (id: string) => tx('poses', 'readwrite', (s) => s.delete(id)),
};

/** Bittet den Browser, die Daten nicht automatisch zu löschen. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
