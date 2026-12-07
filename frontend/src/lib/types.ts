export type DefectCategory =
  | "blur"
  | "off_center"
  | "poor_quality"
  | "overexposed"
  | "underexposed";

export type GroupKey = "all" | "bagus" | DefectCategory;
export type DecisionStatus = "keep" | "reject" | "undecided";
export type CompositionMode = "center" | "thirds" | "free";

export interface ThresholdSettings {
  blur: number;
  off_center: number;
  poor_quality: number;
  overexposed: number;
  underexposed: number;
}

export interface SessionSettings {
  thresholds: ThresholdSettings;
  compositionMode: CompositionMode;
}

export interface SessionRecord {
  id: string;
  createdAt: string;
  settings: SessionSettings;
  status: "idle" | "running" | "completed" | "failed";
  totalPhotos: number;
  processedPhotos: number;
  errorMessage: string | null;
}

export interface PhotoDecision {
  status: DecisionStatus;
  overriddenCategory: Exclude<GroupKey, "all"> | null;
  updatedAt?: string | null;
}

export interface PhotoCardItem {
  id: string;
  sessionId: string;
  filename: string;
  width: number;
  height: number;
  hasThumb: boolean;
  thumbUrl: string | null;
  probabilities: Partial<Record<DefectCategory, number>>;
  flags: Partial<Record<DefectCategory, boolean>>;
  primaryCategory: Exclude<GroupKey, "all"> | null;
  effectiveCategory: string;
  modelVersion: string | null;
  decision: PhotoDecision;
}

export interface PhotoDetail extends PhotoCardItem {
  originalPath: string;
  thumbPath: string | null;
  fileSize: number;
  originalUrl: string;
  features: Record<string, number>;
  reasons: Record<string, string>;
  histogram: number[];
  analyzedAt: string | null;
}

export interface GroupCountsResponse {
  sessionId: string;
  total: number;
  analyzed: number;
  groups: Record<GroupKey, number>;
  decisions: Record<DecisionStatus, number>;
}

export interface PaginatedPhotosResponse {
  items: PhotoCardItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ProgressResponse {
  sessionId: string;
  status: "idle" | "running" | "completed" | "failed";
  total: number;
  processed: number;
  percent: number;
  errorMessage: string | null;
  modelVersion: string;
  recentThumbs: Array<{
    id: string;
    filename: string;
    thumbUrl: string | null;
    primaryCategory: string;
    flags: Partial<Record<DefectCategory, boolean>>;
    decisionStatus: DecisionStatus;
  }>;
}

export interface UploadBatchResult {
  sessionId: string;
  acceptedCount: number;
  rejectedCount: number;
  accepted: Array<{
    id: string;
    filename: string;
    width: number;
    height: number;
    fileSize: number;
  }>;
  rejected: Array<{
    filename: string;
    reason: string;
  }>;
}

export const DEFECT_CATEGORIES: DefectCategory[] = [
  "blur",
  "off_center",
  "poor_quality",
  "overexposed",
  "underexposed",
];

export const GROUP_ORDER: GroupKey[] = [
  "all",
  "bagus",
  "blur",
  "off_center",
  "poor_quality",
  "overexposed",
  "underexposed",
];

export const GROUP_LABELS: Record<GroupKey, string> = {
  all: "Semua",
  bagus: "Bagus",
  blur: "Blur",
  off_center: "Tidak Center",
  poor_quality: "Kualitas Buruk",
  overexposed: "Overexposed",
  underexposed: "Underexposed",
};

export const CATEGORY_BADGE_STYLES: Record<string, string> = {
  bagus: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  blur: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  off_center: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  poor_quality: "bg-purple-500/15 text-purple-300 border-purple-500/30",
  overexposed: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  underexposed: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  pending: "bg-zinc-700/40 text-zinc-300 border-zinc-600/40",
};
