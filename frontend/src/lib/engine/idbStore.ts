import {
  DEFAULT_SESSION_SETTINGS,
  type DecisionStatus,
  type DefectCategory,
  type GroupKey,
  type PhotoDecision,
  type SessionRecord,
  type SessionSettings,
} from "../types";

const DB_NAME = "picksel_studio_local_v2";
const DB_VERSION = 1;
const SESSIONS_STORE = "sessions";
const PHOTOS_STORE = "photos";

export interface StoredLocalPhoto {
  id: string;
  sessionId: string;
  filename: string;
  width: number;
  height: number;
  fileSize: number;
  exifSummary: string;
  originalBlob: Blob;
  thumbBlob: Blob | null;
  probabilities: Partial<Record<DefectCategory, number>>;
  flags: Partial<Record<DefectCategory, boolean>>;
  primaryCategory: Exclude<GroupKey, "all"> | null;
  modelVersion: string | null;
  features: Record<string, number>;
  reasons: Record<string, string>;
  histogram: number[];
  analyzedAt: string | null;
  createdAt: string;
  decision: PhotoDecision;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        db.createObjectStore(SESSIONS_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(PHOTOS_STORE)) {
        const store = db.createObjectStore(PHOTOS_STORE, { keyPath: "id" });
        store.createIndex("by_session", "sessionId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB lokal."));
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Transaksi IndexedDB dibatalkan."));
  });
}

export async function idbCreateSession(name?: string): Promise<SessionRecord> {
  const db = await openDb();
  const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const record: SessionRecord = {
    id,
    name: name || `Sesi ${new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short" })}`,
    createdAt: new Date().toISOString(),
    settings: {
      thresholds: { ...DEFAULT_SESSION_SETTINGS.thresholds },
      compositionMode: DEFAULT_SESSION_SETTINGS.compositionMode,
    },
    status: "idle",
    totalPhotos: 0,
    processedPhotos: 0,
    errorMessage: null,
    engine: "browser",
  };
  const tx = db.transaction(SESSIONS_STORE, "readwrite");
  tx.objectStore(SESSIONS_STORE).put(record);
  await txComplete(tx);
  return record;
}

export async function idbListSessions(): Promise<SessionRecord[]> {
  const db = await openDb();
  const tx = db.transaction(SESSIONS_STORE, "readonly");
  const rows = await reqToPromise(tx.objectStore(SESSIONS_STORE).getAll() as IDBRequest<SessionRecord[]>);
  return rows.sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
}

export async function idbGetSession(sessionId: string): Promise<SessionRecord | null> {
  const db = await openDb();
  const tx = db.transaction(SESSIONS_STORE, "readonly");
  const found = await reqToPromise(
    tx.objectStore(SESSIONS_STORE).get(sessionId) as IDBRequest<SessionRecord | undefined>
  );
  return found ?? null;
}

export async function idbPutSession(session: SessionRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(SESSIONS_STORE, "readwrite");
  tx.objectStore(SESSIONS_STORE).put(session);
  await txComplete(tx);
}

export async function idbPutPhoto(photo: StoredLocalPhoto): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(PHOTOS_STORE, "readwrite");
  tx.objectStore(PHOTOS_STORE).put(photo);
  await txComplete(tx);
}

export async function idbPutPhotosBatch(photos: StoredLocalPhoto[]): Promise<void> {
  if (photos.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(PHOTOS_STORE, "readwrite");
  const store = tx.objectStore(PHOTOS_STORE);
  for (const p of photos) {
    store.put(p);
  }
  await txComplete(tx);
}

export async function idbGetPhoto(photoId: string): Promise<StoredLocalPhoto | null> {
  const db = await openDb();
  const tx = db.transaction(PHOTOS_STORE, "readonly");
  const found = await reqToPromise(
    tx.objectStore(PHOTOS_STORE).get(photoId) as IDBRequest<StoredLocalPhoto | undefined>
  );
  return found ?? null;
}

export async function idbListSessionPhotos(sessionId: string): Promise<StoredLocalPhoto[]> {
  const db = await openDb();
  const tx = db.transaction(PHOTOS_STORE, "readonly");
  const idx = tx.objectStore(PHOTOS_STORE).index("by_session");
  const rows = await reqToPromise(idx.getAll(sessionId) as IDBRequest<StoredLocalPhoto[]>);
  return rows.sort((a, b) => a.filename.localeCompare(b.filename));
}

export async function idbUpdatePhotoDecision(
  photoId: string,
  patch: {
    status?: DecisionStatus;
    overriddenCategory?: Exclude<GroupKey, "all"> | null;
    clearOverride?: boolean;
  }
): Promise<StoredLocalPhoto | null> {
  const photo = await idbGetPhoto(photoId);
  if (!photo) return null;
  const nextDecision: PhotoDecision = {
    status: patch.status ?? photo.decision.status,
    overriddenCategory: patch.clearOverride
      ? null
      : patch.overriddenCategory !== undefined
        ? patch.overriddenCategory
        : photo.decision.overriddenCategory,
    updatedAt: new Date().toISOString(),
  };
  const updated: StoredLocalPhoto = { ...photo, decision: nextDecision };
  await idbPutPhoto(updated);
  return updated;
}

export async function idbUpdateSessionSettings(
  sessionId: string,
  settings: SessionSettings
): Promise<SessionRecord | null> {
  const session = await idbGetSession(sessionId);
  if (!session) return null;
  const updated: SessionRecord = { ...session, settings };
  await idbPutSession(updated);
  return updated;
}
