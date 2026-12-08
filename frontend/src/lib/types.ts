export type DefectCategory =
  | "blur"
  | "off_center"
  | "poor_quality"
  | "overexposed"
  | "underexposed";

export type GroupKey = "all" | "bagus" | DefectCategory;
export type DecisionStatus = "keep" | "reject" | "undecided";
export type CompositionMode = "center" | "thirds" | "free";
export type EngineMode = "browser" | "fastapi";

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
  name?: string;
  createdAt: string;
  settings: SessionSettings;
  status: "idle" | "running" | "completed" | "failed";
  totalPhotos: number;
  processedPhotos: number;
  errorMessage: string | null;
  engine?: EngineMode;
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
  fileSize?: number;
  exifSummary?: string;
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

export const DEFAULT_THRESHOLDS: ThresholdSettings = {
  blur: 0.5,
  off_center: 0.5,
  poor_quality: 0.5,
  overexposed: 0.5,
  underexposed: 0.5,
};

export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  thresholds: { ...DEFAULT_THRESHOLDS },
  compositionMode: "center",
};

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
  all: "Semua Foto",
  bagus: "Bagus",
  blur: "Blur",
  off_center: "Tidak Center",
  poor_quality: "Kualitas Buruk",
  overexposed: "Overexposed",
  underexposed: "Underexposed",
};

export const CATEGORY_TEXT_COLORS: Record<string, string> = {
  bagus: "text-[#6CC39B]",
  blur: "text-[#D9A14A]",
  off_center: "text-[#8EB8C9]",
  poor_quality: "text-[#C594B8]",
  overexposed: "text-[#E05A34]",
  underexposed: "text-[#9A95B8]",
  pending: "text-[#8E8880]",
};

export const CATEGORY_BADGE_STYLES: Record<string, string> = {
  bagus: "bg-[#1D7A56]/15 text-[#6CC39B] border-[#1D7A56]/40",
  blur: "bg-[#C4821E]/15 text-[#D9A14A] border-[#C4821E]/40",
  off_center: "bg-[#4A7C91]/15 text-[#8EB8C9] border-[#4A7C91]/40",
  poor_quality: "bg-[#8A5A7E]/15 text-[#C594B8] border-[#8A5A7E]/40",
  overexposed: "bg-[#D94B26]/15 text-[#E05A34] border-[#D94B26]/40",
  underexposed: "bg-[#5B567A]/20 text-[#A7A2C8] border-[#5B567A]/40",
  pending: "bg-[#262421] text-[#8E8880] border-[#383530]",
};
