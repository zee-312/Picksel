import type {
  DecisionStatus,
  GroupCountsResponse,
  GroupKey,
  PaginatedPhotosResponse,
  PhotoDetail,
  ProgressResponse,
  SessionRecord,
  SessionSettings,
  UploadBatchResult,
} from "./types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://127.0.0.1:8000";

export function mediaUrl(path: string | null | undefined): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    cache: "no-store",
  });
  if (!res.ok) {
    let message = `Permintaan gagal (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) message = String(errBody.detail);
    } catch {
      // Ignore JSON parse errors on non-JSON error responses.
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function getHealth(): Promise<{ status: string; modelVersion: string; localOnly: boolean }> {
  return apiFetch("/health");
}

export async function createSession(): Promise<SessionRecord> {
  return apiFetch("/sessions", { method: "POST" });
}

export async function listSessions(): Promise<{ sessions: SessionRecord[] }> {
  return apiFetch("/sessions");
}

export async function getSession(sessionId: string): Promise<SessionRecord> {
  return apiFetch(`/sessions/${sessionId}`);
}

export async function uploadPhotosChunk(sessionId: string, files: File[]): Promise<UploadBatchResult> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file, file.name);
  }
  const res = await fetch(`${API_BASE_URL}/sessions/${sessionId}/photos`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let message = `Gagal mengunggah (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) message = String(errBody.detail);
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return (await res.json()) as UploadBatchResult;
}

export async function triggerAnalysis(sessionId: string, force = false): Promise<{
  sessionId: string;
  started: boolean;
  status: string;
  modelVersion: string;
}> {
  return apiFetch(`/sessions/${sessionId}/analyze?force=${force ? "true" : "false"}`, {
    method: "POST",
  });
}

export async function getProgress(sessionId: string): Promise<ProgressResponse> {
  return apiFetch(`/sessions/${sessionId}/progress`);
}

export async function getGroups(sessionId: string): Promise<GroupCountsResponse> {
  return apiFetch(`/sessions/${sessionId}/groups`);
}

export async function listSessionPhotos(
  sessionId: string,
  params: {
    group?: GroupKey;
    decision?: DecisionStatus | "all";
    page?: number;
    pageSize?: number;
  } = {}
): Promise<PaginatedPhotosResponse> {
  const query = new URLSearchParams();
  if (params.group) query.set("group", params.group);
  if (params.decision && params.decision !== "all") query.set("decision", params.decision);
  query.set("page", String(params.page ?? 1));
  query.set("page_size", String(params.pageSize ?? 60));
  return apiFetch(`/sessions/${sessionId}/photos?${query.toString()}`);
}

export async function getPhotoDetail(photoId: string): Promise<PhotoDetail> {
  return apiFetch(`/photos/${photoId}`);
}

export async function patchPhotoDecision(
  photoId: string,
  payload: {
    status?: DecisionStatus;
    overriddenCategory?: Exclude<GroupKey, "all"> | null;
    clearOverride?: boolean;
  }
): Promise<PhotoDetail> {
  return apiFetch(`/photos/${photoId}/decision`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function bulkUpdateDecisions(
  sessionId: string,
  payload: {
    photoIds?: string[];
    group?: GroupKey;
    status?: DecisionStatus;
    overriddenCategory?: Exclude<GroupKey, "all">;
    ignoreFlags?: boolean;
  }
): Promise<{ sessionId: string; updatedCount: number; groups: GroupCountsResponse }> {
  return apiFetch(`/sessions/${sessionId}/decisions/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function updateSessionSettings(
  sessionId: string,
  settings: SessionSettings
): Promise<{ session: SessionRecord; reanalyzedCount: number; groups: GroupCountsResponse }> {
  return apiFetch(`/sessions/${sessionId}/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export function getExportUrl(sessionId: string): string {
  return `${API_BASE_URL}/sessions/${sessionId}/export`;
}
