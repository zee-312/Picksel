"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getPhotoDetail, mediaUrl, patchPhotoDecision } from "@/lib/api";
import {
  CATEGORY_BADGE_STYLES,
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  type DecisionStatus,
  type GroupKey,
  type PhotoDetail,
} from "@/lib/types";
import { HistogramChart } from "./HistogramChart";

interface PhotoDetailModalProps {
  photoId: string | null;
  hasPrev: boolean;
  hasNext: boolean;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onDecisionChanged: (updated: PhotoDetail) => void;
}

const MOVABLE_GROUPS: Array<Exclude<GroupKey, "all">> = [
  "bagus",
  "blur",
  "off_center",
  "poor_quality",
  "overexposed",
  "underexposed",
];

export function PhotoDetailModal({
  photoId,
  hasPrev,
  hasNext,
  onClose,
  onPrev,
  onNext,
  onDecisionChanged,
}: PhotoDetailModalProps) {
  const [detail, setDetail] = useState<PhotoDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!photoId) {
      setDetail(null);
      return;
    }
    let active = true;
    setLoading(true);
    setZoomed(false);
    getPhotoDetail(photoId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [photoId]);

  async function applyDecision(
    status?: DecisionStatus,
    overriddenCategory?: Exclude<GroupKey, "all"> | null,
    clearOverride = false
  ) {
    if (!detail || saving) return;
    setSaving(true);
    try {
      const updated = await patchPhotoDecision(detail.id, {
        status,
        overriddenCategory,
        clearOverride,
      });
      setDetail(updated);
      onDecisionChanged(updated);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!photoId) return;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        onNext();
      } else if (e.key === " ") {
        e.preventDefault();
        setZoomed((z) => !z);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        applyDecision("keep");
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        applyDecision("reject");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!photoId) return null;

  const status = detail?.decision.status ?? "undecided";
  const effGroup = (detail?.effectiveCategory ?? "pending") as GroupKey;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm">
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-zinc-800 bg-surface-900 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="truncate text-sm font-semibold text-white">
            {detail?.filename ?? "Memuat detail foto..."}
          </span>
          {detail && (
            <span className="hidden text-xs text-zinc-400 sm:inline">
              {detail.width} &times; {detail.height}px
            </span>
          )}
          {detail && (
            <span
              className={`rounded border px-2 py-0.5 text-xs font-medium ${
                CATEGORY_BADGE_STYLES[effGroup] ?? CATEGORY_BADGE_STYLES.pending
              }`}
            >
              {GROUP_LABELS[effGroup] ?? effGroup}
              {detail.decision.overriddenCategory ? " (Manual)" : ""}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-surface-800 px-3 py-1.5 text-xs text-zinc-200 hover:bg-surface-700"
          >
            {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            {zoomed ? "Perkecil (Space)" : "Perbesar (Space)"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-surface-800 hover:text-white"
            aria-label="Tutup detail"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_360px]">
        {/* Photo Stage */}
        <div className="relative flex items-center justify-center overflow-auto bg-black p-4">
          {hasPrev && (
            <button
              type="button"
              onClick={onPrev}
              className="absolute left-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-zinc-700 bg-black/70 p-2.5 text-white hover:bg-zinc-800"
              aria-label="Foto sebelumnya"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {loading || !detail ? (
            <div className="text-sm text-zinc-400">Memuat foto resolusi penuh...</div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={mediaUrl(detail.originalUrl)}
              alt={detail.filename}
              onClick={() => setZoomed((z) => !z)}
              className={`cursor-zoom-in rounded transition-transform duration-200 ${
                zoomed
                  ? "max-h-none max-w-none scale-150 cursor-zoom-out"
                  : "max-h-[calc(100vh-140px)] max-w-full object-contain"
              }`}
            />
          )}

          {hasNext && (
            <button
              type="button"
              onClick={onNext}
              className="absolute right-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-zinc-700 bg-black/70 p-2.5 text-white hover:bg-zinc-800"
              aria-label="Foto berikutnya"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Side Inspector */}
        <aside className="flex flex-col gap-5 overflow-y-auto border-t border-zinc-800 bg-surface-900 p-5 lg:border-l lg:border-t-0">
          {/* Decision Buttons */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Keputusan Fotografer (Override AI)
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => applyDecision("keep")}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-semibold transition ${
                  status === "keep"
                    ? "border-emerald-400 bg-emerald-600 text-white"
                    : "border-zinc-700 bg-surface-800 text-zinc-200 hover:border-emerald-500/60"
                }`}
              >
                <Check className="h-4 w-4" /> Simpan (K)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => applyDecision("reject")}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-semibold transition ${
                  status === "reject"
                    ? "border-rose-400 bg-rose-600 text-white"
                    : "border-zinc-700 bg-surface-800 text-zinc-200 hover:border-rose-500/60"
                }`}
              >
                <X className="h-4 w-4" /> Tolak (R)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label className="flex-1 text-xs text-zinc-400">
                Pindah Grup (Manual Override)
                <select
                  value={detail?.decision.overriddenCategory ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      applyDecision(undefined, null, true);
                    } else {
                      applyDecision(undefined, val as Exclude<GroupKey, "all">, false);
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-zinc-700 bg-surface-950 px-2.5 py-2 text-xs text-zinc-100"
                >
                  <option value="">
                    Ikuti AI ({detail?.primaryCategory ? GROUP_LABELS[detail.primaryCategory] : "-"})
                  </option>
                  {MOVABLE_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      Pindah ke: {GROUP_LABELS[g]}
                    </option>
                  ))}
                </select>
              </label>
              {status !== "undecided" && (
                <button
                  type="button"
                  onClick={() => applyDecision("undecided")}
                  title="Reset status menjadi belum diputuskan"
                  className="mt-5 rounded-lg border border-zinc-700 p-2 text-zinc-400 hover:bg-surface-800 hover:text-white"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Histogram */}
          {detail && <HistogramChart bins={detail.histogram} />}

          {/* Probabilities */}
          {detail && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Probabilitas AI per Kategori
                </p>
                {detail.modelVersion && (
                  <span className="text-[10px] font-mono text-zinc-500">{detail.modelVersion}</span>
                )}
              </div>
              <div className="space-y-2">
                {DEFECT_CATEGORIES.map((cat) => {
                  const prob = detail.probabilities[cat] ?? 0;
                  const active = Boolean(detail.flags[cat]);
                  return (
                    <div key={cat} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className={active ? "font-semibold text-white" : "text-zinc-400"}>
                          {GROUP_LABELS[cat]} {active ? "(Aktif)" : ""}
                        </span>
                        <span className="font-mono text-zinc-300">{(prob * 100).toFixed(0)}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-800">
                        <div
                          className={`h-full rounded-full ${active ? "bg-amber-400" : "bg-zinc-600"}`}
                          style={{ width: `${Math.min(100, Math.round(prob * 100))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Explanations */}
          {detail && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Penjelasan AI
              </p>
              <div className="space-y-2">
                {Object.entries(detail.reasons).map(([key, text]) => (
                  <div
                    key={key}
                    className="rounded-lg border border-zinc-800 bg-surface-950 p-3 text-xs leading-relaxed text-zinc-300"
                  >
                    <span className="mb-1 block font-semibold text-zinc-100">
                      {GROUP_LABELS[key as GroupKey] ?? key}
                    </span>
                    {text}
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
