import * as remoteApi from "../api";
import {
  DEFAULT_SESSION_SETTINGS,
  type DecisionStatus,
  type EngineMode,
  type GroupCountsResponse,
  type GroupKey,
  type PaginatedPhotosResponse,
  type PhotoCardItem,
  type PhotoDetail,
  type ProgressResponse,
  type SessionRecord,
  type SessionSettings,
  type UploadBatchResult,
} from "../types";
import { analyzeImageInBrowser } from "./cvAnalyzer";
import { fetchDemoShootFiles } from "./demoShoot";
import { exportKeptPhotosLocally } from "./exporter";
import {
  idbCreateSession,
  idbGetPhoto,
  idbGetSession,
  idbListSessionPhotos,
  idbListSessions,
  idbPutPhoto,
  idbPutPhotosBatch,
  idbPutSession,
  idbUpdatePhotoDecision,
  idbUpdateSessionSettings,
  type StoredLocalPhoto,
} from "./idbStore";
import { evaluateFeatures } from "./scoring";

const ENGINE_STORAGE_KEY = "picksel_engine_mode";
const SUPPORTED_BROWSER_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

// Cache Object URLs in memory so grid re-renders never flicker or leak blobs
const thumbUrlCache = new Map<string, string>();
const origUrlCache = new Map<string, string>();

// In-memory tracker for live browser analysis progress
const activeJobs = new Map<
  string,
  {
    status: "idle" | "running" | "completed" | "failed";
    total: number;
    processed: number;
    errorMessage: string | null;
  }
>();

function getThumbObjectUrl(photo: StoredLocalPhoto): string | null {
  if (!photo.thumbBlob) return null;
  const existing = thumbUrlCache.get(photo.id);
  if (existing) return existing;
  const url = URL.createObjectURL(photo.thumbBlob);
  thumbUrlCache.set(photo.id, url);
  return url;
}

function getOriginalObjectUrl(photo: StoredLocalPhoto): string {
  const existing = origUrlCache.get(photo.id);
  if (existing) return existing;
  const url = URL.createObjectURL(photo.originalBlob);
  origUrlCache.set(photo.id, url);
  return url;
}

export function getSavedEngineMode(): EngineMode {
  if (typeof window === "undefined") return "browser";
  const saved = window.localStorage.getItem(ENGINE_STORAGE_KEY);
  return saved === "fastapi" ? "fastapi" : "browser";
}

export function setSavedEngineMode(mode: EngineMode): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ENGINE_STORAGE_KEY, mode);
}

function toCardItem(p: StoredLocalPhoto): PhotoCardItem {
  const effectiveCategory = p.decision.overriddenCategory || p.primaryCategory || "pending";
  return {
    id: p.id,
    sessionId: p.sessionId,
    filename: p.filename,
    width: p.width,
    height: p.height,
    fileSize: p.fileSize,
    exifSummary: p.exifSummary,
    hasThumb: Boolean(p.thumbBlob),
    thumbUrl: getThumbObjectUrl(p),
    probabilities: p.probabilities,
    flags: p.flags,
    primaryCategory: p.primaryCategory,
    effectiveCategory,
    modelVersion: p.modelVersion,
    decision: p.decision,
  };
}

function toDetailItem(p: StoredLocalPhoto): PhotoDetail {
  const card = toCardItem(p);
  return {
    ...card,
    originalPath: p.filename,
    thumbPath: null,
    fileSize: p.fileSize,
    originalUrl: getOriginalObjectUrl(p),
    features: p.features,
    reasons: p.reasons,
    histogram: p.histogram,
    analyzedAt: p.analyzedAt,
  };
}

function computeGroupCounts(sessionId: string, photos: StoredLocalPhoto[]): GroupCountsResponse {
  const groups: Record<GroupKey, number> = {
    all: photos.length,
    bagus: 0,
    blur: 0,
    off_center: 0,
    poor_quality: 0,
    overexposed: 0,
    underexposed: 0,
  };
  const decisions: Record<DecisionStatus, number> = {
    keep: 0,
    reject: 0,
    undecided: 0,
  };
  let analyzed = 0;

  for (const p of photos) {
    decisions[p.decision.status] = (decisions[p.decision.status] ?? 0) + 1;
    if (p.primaryCategory) analyzed++;
    const eff = (p.decision.overriddenCategory || p.primaryCategory) as GroupKey | null;
    if (eff && eff in groups) groups[eff]++;
  }

  return {
    sessionId,
    total: photos.length,
    analyzed,
    groups,
    decisions,
  };
}

function fileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

export async function checkEngineHealth(
  mode: EngineMode
): Promise<{ online: boolean; modelVersion: string; localOnly: boolean }> {
  if (mode === "browser") {
    return {
      online: true,
      modelVersion: "browser_cv_v2_local",
      localOnly: true,
    };
  }
  try {
    const h = await remoteApi.getHealth();
    return { online: true, modelVersion: h.modelVersion, localOnly: h.localOnly };
  } catch {
    return { online: false, modelVersion: "offline", localOnly: true };
  }
}

export async function listSessions(mode: EngineMode): Promise<SessionRecord[]> {
  if (mode === "fastapi") {
    const res = await remoteApi.listSessions();
    return res.sessions.map((s) => ({ ...s, engine: "fastapi" }));
  }
  return idbListSessions();
}

export async function createSession(mode: EngineMode, name?: string): Promise<SessionRecord> {
  if (mode === "fastapi") {
    const s = await remoteApi.createSession();
    return { ...s, engine: "fastapi" };
  }
  return idbCreateSession(name);
}

export async function getSession(mode: EngineMode, sessionId: string): Promise<SessionRecord | null> {
  if (mode === "fastapi") {
    try {
      const s = await remoteApi.getSession(sessionId);
      return { ...s, engine: "fastapi" };
    } catch {
      return null;
    }
  }
  return idbGetSession(sessionId);
}

export async function ingestFiles(
  mode: EngineMode,
  sessionId: string,
  files: File[],
  exifHints?: Map<string, string>
): Promise<UploadBatchResult> {
  if (mode === "fastapi") {
    return remoteApi.uploadPhotosChunk(sessionId, files);
  }

  const session = await idbGetSession(sessionId);
  if (!session) throw new Error("Sesi tidak ditemukan.");

  const accepted: UploadBatchResult["accepted"] = [];
  const rejected: UploadBatchResult["rejected"] = [];
  const toInsert: StoredLocalPhoto[] = [];

  for (const file of files) {
    const ext = fileExtension(file.name);
    if (ext === ".heic") {
      rejected.push({
        filename: file.name,
        reason:
          "Format HEIC membutuhkan Mode Python FastAPI (pillow-heif) atau konversi ke JPG/PNG di browser.",
      });
      continue;
    }
    if (!SUPPORTED_BROWSER_EXTS.has(ext)) {
      rejected.push({
        filename: file.name,
        reason: `Format '${ext || "tanpa ekstensi"}' tidak didukung. Gunakan JPG, PNG, atau WebP.`,
      });
      continue;
    }
    if (file.size === 0) {
      rejected.push({ filename: file.name, reason: "File kosong (0 byte)." });
      continue;
    }

    // Validate decodability cleanly before inserting
    try {
      const probe = await createImageBitmap(file);
      const width = probe.width;
      const height = probe.height;
      probe.close();

      const photoId = `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-3)}`;
      toInsert.push({
        id: photoId,
        sessionId,
        filename: file.name,
        width,
        height,
        fileSize: file.size,
        exifSummary: exifHints?.get(file.name) ?? "",
        originalBlob: file,
        thumbBlob: null,
        probabilities: {},
        flags: {},
        primaryCategory: null,
        modelVersion: null,
        features: {},
        reasons: {},
        histogram: [],
        analyzedAt: null,
        createdAt: new Date().toISOString(),
        decision: { status: "undecided", overriddenCategory: null, updatedAt: null },
      });
      accepted.push({ id: photoId, filename: file.name, width, height, fileSize: file.size });
    } catch {
      rejected.push({
        filename: file.name,
        reason: "File rusak atau tidak dapat didekode sebagai gambar.",
      });
    }
  }

  await idbPutPhotosBatch(toInsert);
  const all = await idbListSessionPhotos(sessionId);
  await idbPutSession({ ...session, totalPhotos: all.length });

  return {
    sessionId,
    acceptedCount: accepted.length,
    rejectedCount: rejected.length,
    accepted,
    rejected,
  };
}

export async function startAnalysis(mode: EngineMode, sessionId: string): Promise<void> {
  if (mode === "fastapi") {
    await remoteApi.triggerAnalysis(sessionId, false);
    return;
  }

  const session = await idbGetSession(sessionId);
  if (!session) throw new Error("Sesi tidak ditemukan.");

  const photos = await idbListSessionPhotos(sessionId);
  const pending = photos.filter((p) => !p.primaryCategory || !p.thumbBlob);
  const alreadyDone = photos.length - pending.length;

  activeJobs.set(sessionId, {
    status: "running",
    total: photos.length,
    processed: alreadyDone,
    errorMessage: null,
  });
  await idbPutSession({
    ...session,
    status: "running",
    totalPhotos: photos.length,
    processedPhotos: alreadyDone,
    errorMessage: null,
  });

  // Run incrementally yielding to browser event loop so thumbnails stream smoothly
  void (async () => {
    let processed = alreadyDone;
    try {
      for (const photo of pending) {
        try {
          const res = await analyzeImageInBrowser(photo.originalBlob, session.settings);
          const updated: StoredLocalPhoto = {
            ...photo,
            width: res.width,
            height: res.height,
            exifSummary: res.exifSummary || photo.exifSummary,
            thumbBlob: res.thumbBlob,
            probabilities: res.evaluation.probabilities,
            flags: res.evaluation.flags,
            primaryCategory: res.evaluation.primaryCategory,
            modelVersion: res.modelVersion,
            features: res.features,
            reasons: res.evaluation.reasons,
            histogram: res.histogram,
            analyzedAt: new Date().toISOString(),
          };
          await idbPutPhoto(updated);
        } catch {
          // Graceful per-photo isolation; continue remaining photos
        }
        processed++;
        activeJobs.set(sessionId, {
          status: "running",
          total: photos.length,
          processed,
          errorMessage: null,
        });
        // Yield every frame so progress UI stays buttery smooth even on 500+ photos
        await new Promise((r) => setTimeout(r, 0));
      }

      const latest = await idbGetSession(sessionId);
      if (latest) {
        await idbPutSession({
          ...latest,
          status: "completed",
          totalPhotos: photos.length,
          processedPhotos: photos.length,
        });
      }
      activeJobs.set(sessionId, {
        status: "completed",
        total: photos.length,
        processed: photos.length,
        errorMessage: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Analisis lokal gagal.";
      activeJobs.set(sessionId, {
        status: "failed",
        total: photos.length,
        processed,
        errorMessage: msg,
      });
    }
  })();
}

export async function createAndRunDemoShoot(mode: EngineMode): Promise<SessionRecord> {
  const demoItems = await fetchDemoShootFiles();
  const session = await createSession(mode, "Demo Shoot — Editorial Studio (12 Foto)");
  const files = demoItems.map((d) => d.file);
  const hints = new Map(demoItems.map((d) => [d.file.name, d.exifHint]));
  await ingestFiles(mode, session.id, files, hints);
  await startAnalysis(mode, session.id);
  const refreshed = await getSession(mode, session.id);
  return refreshed ?? session;
}

export async function getProgress(mode: EngineMode, sessionId: string): Promise<ProgressResponse> {
  if (mode === "fastapi") {
    const res = await remoteApi.getProgress(sessionId);
    return {
      ...res,
      recentThumbs: res.recentThumbs.map((t) => ({
        ...t,
        thumbUrl: t.thumbUrl ? remoteApi.mediaUrl(t.thumbUrl) : null,
      })),
    };
  }

  const session = await idbGetSession(sessionId);
  const photos = await idbListSessionPhotos(sessionId);
  const mem = activeJobs.get(sessionId);

  const total = mem?.total ?? session?.totalPhotos ?? photos.length;
  const analyzedPhotos = photos.filter((p) => Boolean(p.primaryCategory));
  const processed = mem?.processed ?? analyzedPhotos.length;
  const status = mem?.status ?? session?.status ?? "completed";
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 1000) / 10) : 100;

  const recentThumbs = analyzedPhotos
    .sort((a, b) => ((b.analyzedAt ?? "") > (a.analyzedAt ?? "") ? 1 : -1))
    .slice(0, 24)
    .map((p) => ({
      id: p.id,
      filename: p.filename,
      thumbUrl: getThumbObjectUrl(p),
      primaryCategory: p.decision.overriddenCategory || p.primaryCategory || "bagus",
      flags: p.flags,
      decisionStatus: p.decision.status,
    }));

  return {
    sessionId,
    status,
    total,
    processed,
    percent,
    errorMessage: mem?.errorMessage ?? session?.errorMessage ?? null,
    modelVersion: "browser_cv_v2_local",
    recentThumbs,
  };
}

export async function getGroups(mode: EngineMode, sessionId: string): Promise<GroupCountsResponse> {
  if (mode === "fastapi") {
    return remoteApi.getGroups(sessionId);
  }
  const photos = await idbListSessionPhotos(sessionId);
  return computeGroupCounts(sessionId, photos);
}

export async function listPhotos(
  mode: EngineMode,
  sessionId: string,
  params: {
    group?: GroupKey;
    decision?: DecisionStatus | "all";
    page?: number;
    pageSize?: number;
  } = {}
): Promise<PaginatedPhotosResponse> {
  if (mode === "fastapi") {
    const res = await remoteApi.listSessionPhotos(sessionId, params);
    return {
      ...res,
      items: res.items.map((item) => ({
        ...item,
        thumbUrl: item.thumbUrl ? remoteApi.mediaUrl(item.thumbUrl) : null,
      })),
    };
  }

  const all = await idbListSessionPhotos(sessionId);
  const group = params.group ?? "all";
  const decision = params.decision ?? "all";
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 60;

  const filtered = all.filter((p) => {
    const eff = p.decision.overriddenCategory || p.primaryCategory || "pending";
    if (group !== "all" && eff !== group) return false;
    if (decision !== "all" && p.decision.status !== decision) return false;
    return true;
  });

  const start = Math.max(0, (page - 1) * pageSize);
  const slice = filtered.slice(start, start + pageSize).map(toCardItem);
  return {
    items: slice,
    total: filtered.length,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
  };
}

export async function getPhotoDetail(mode: EngineMode, photoId: string): Promise<PhotoDetail> {
  if (mode === "fastapi") {
    const d = await remoteApi.getPhotoDetail(photoId);
    return {
      ...d,
      thumbUrl: d.thumbUrl ? remoteApi.mediaUrl(d.thumbUrl) : null,
      originalUrl: remoteApi.mediaUrl(d.originalUrl),
    };
  }
  const found = await idbGetPhoto(photoId);
  if (!found) throw new Error("Foto tidak ditemukan di penyimpanan lokal.");
  return toDetailItem(found);
}

export async function patchDecision(
  mode: EngineMode,
  photoId: string,
  payload: {
    status?: DecisionStatus;
    overriddenCategory?: Exclude<GroupKey, "all"> | null;
    clearOverride?: boolean;
  }
): Promise<PhotoDetail> {
  if (mode === "fastapi") {
    const d = await remoteApi.patchPhotoDecision(photoId, payload);
    return {
      ...d,
      thumbUrl: d.thumbUrl ? remoteApi.mediaUrl(d.thumbUrl) : null,
      originalUrl: remoteApi.mediaUrl(d.originalUrl),
    };
  }
  const updated = await idbUpdatePhotoDecision(photoId, payload);
  if (!updated) throw new Error("Foto tidak ditemukan.");
  return toDetailItem(updated);
}

export async function bulkDecisions(
  mode: EngineMode,
  sessionId: string,
  payload: {
    photoIds?: string[];
    group?: GroupKey;
    status?: DecisionStatus;
    overriddenCategory?: Exclude<GroupKey, "all">;
    ignoreFlags?: boolean;
  }
): Promise<{ updatedCount: number; groups: GroupCountsResponse }> {
  if (mode === "fastapi") {
    const res = await remoteApi.bulkUpdateDecisions(sessionId, payload);
    return { updatedCount: res.updatedCount, groups: res.groups };
  }

  const photos = await idbListSessionPhotos(sessionId);
  const idSet = payload.photoIds ? new Set(payload.photoIds) : null;
  const now = new Date().toISOString();
  const changed: StoredLocalPhoto[] = [];

  for (const p of photos) {
    const eff = p.decision.overriddenCategory || p.primaryCategory || "pending";
    const match = idSet
      ? idSet.has(p.id)
      : payload.group
        ? payload.group === "all" || eff === payload.group
        : false;
    if (!match) continue;

    changed.push({
      ...p,
      decision: {
        status: payload.status ?? p.decision.status,
        overriddenCategory: payload.ignoreFlags
          ? "bagus"
          : payload.overriddenCategory !== undefined
            ? payload.overriddenCategory
            : p.decision.overriddenCategory,
        updatedAt: now,
      },
    });
  }

  await idbPutPhotosBatch(changed);
  const refreshed = await idbListSessionPhotos(sessionId);
  return { updatedCount: changed.length, groups: computeGroupCounts(sessionId, refreshed) };
}

export async function applySettingsAndReanalyze(
  mode: EngineMode,
  sessionId: string,
  settings: SessionSettings
): Promise<{ session: SessionRecord; reanalyzedCount: number; groups: GroupCountsResponse }> {
  if (mode === "fastapi") {
    return remoteApi.updateSessionSettings(sessionId, settings);
  }

  const updatedSession = await idbUpdateSessionSettings(sessionId, settings);
  if (!updatedSession) throw new Error("Sesi tidak ditemukan.");

  const photos = await idbListSessionPhotos(sessionId);
  const updatedPhotos: StoredLocalPhoto[] = [];

  for (const p of photos) {
    if (!p.features || Object.keys(p.features).length === 0) continue;
    const ev = evaluateFeatures(p.features, settings.thresholds, settings.compositionMode);
    updatedPhotos.push({
      ...p,
      probabilities: ev.probabilities,
      flags: ev.flags,
      primaryCategory: ev.primaryCategory,
      reasons: ev.reasons,
      analyzedAt: new Date().toISOString(),
    });
  }

  await idbPutPhotosBatch(updatedPhotos);
  const refreshed = await idbListSessionPhotos(sessionId);
  return {
    session: updatedSession,
    reanalyzedCount: updatedPhotos.length,
    groups: computeGroupCounts(sessionId, refreshed),
  };
}

export async function exportSessionZip(mode: EngineMode, sessionId: string): Promise<void> {
  if (mode === "fastapi") {
    window.location.href = remoteApi.getExportUrl(sessionId);
    return;
  }
  const photos = await idbListSessionPhotos(sessionId);
  await exportKeptPhotosLocally(sessionId, photos);
}

export function getDefaultSettings(): SessionSettings {
  return {
    thresholds: { ...DEFAULT_SESSION_SETTINGS.thresholds },
    compositionMode: DEFAULT_SESSION_SETTINGS.compositionMode,
  };
}
