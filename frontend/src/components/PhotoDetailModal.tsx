"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { getPhotoDetail, patchDecision } from "@/lib/engine/unifiedClient";
import {
  CATEGORY_TEXT_COLORS,
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  type DecisionStatus,
  type EngineMode,
  type GroupKey,
  type PhotoDetail,
} from "@/lib/types";
import { HistogramChart } from "./HistogramChart";

interface PhotoDetailModalProps {
  engineMode: EngineMode;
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
  engineMode,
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
    getPhotoDetail(engineMode, photoId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [engineMode, photoId]);

  async function applyDecision(
    status?: DecisionStatus,
    overriddenCategory?: Exclude<GroupKey, "all"> | null,
    clearOverride = false
  ) {
    if (!detail || saving) return;
    setSaving(true);
    try {
      const updated = await patchDecision(engineMode, detail.id, {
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
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && hasPrev) {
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
      } else if (e.key.toLowerCase() === "u") {
        e.preventDefault();
        applyDecision("undecided");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!photoId) return null;

  const status = detail?.decision.status ?? "undecided";
  const effGroup = (detail?.effectiveCategory ?? "pending") as GroupKey;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-darkroom-950/98 backdrop-blur-sm">
      <div className="flex items-center justify-between border-b border-darkroom-700 bg-darkroom-850 px-5 py-3">
        <div className="flex min-w-0 items-center gap-3 font-mono">
          <span className="truncate text-xs font-semibold text-[#F4F1EA]">
            {detail?.filename ?? "MEMUAT..."}
          </span>
          {detail && (
            <span className="hidden text-[11px] text-[#8E8880] sm:inline">
              {detail.width}×{detail.height}px{detail.exifSummary ? ` · ${detail.exifSummary}` : ""}
            </span>
          )}
          {detail && (
            <span
              className={`text-[11px] font-semibold uppercase ${
                CATEGORY_TEXT_COLORS[effGroup] ?? "text-[#8E8880]"
              }`}
            >
              {GROUP_LABELS[effGroup] ?? effGroup}
              {detail.decision.overriddenCategory ? " (MANUAL)" : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="inline-flex items-center gap-1.5 rounded border border-darkroom-600 bg-darkroom-750 px-3 py-1.5 font-mono text-[11px] text-[#F4F1EA] hover:bg-darkroom-700"
          >
            {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
            {zoomed ? "PERKECIL [SPACE]" : "ZOOM 1:1 [SPACE]"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-darkroom-700 p-1.5 text-[#ABA59B] hover:text-white"
            aria-label="Tutup Loupe"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_340px]">
        <div className="relative flex items-center justify-center overflow-auto bg-darkroom-950 p-4">
          {hasPrev && (
            <button
              type="button"
              onClick={onPrev}
              className="absolute left-4 top-1/2 z-10 -translate-y-1/2 rounded border border-darkroom-600 bg-darkroom-900/90 p-2.5 text-[#F4F1EA] hover:bg-darkroom-800"
              aria-label="Foto sebelumnya"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {loading || !detail ? (
            <div className="font-mono text-xs text-[#757068]">MEMUAT RESOLUSI PENUH...</div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={detail.originalUrl}
              alt={detail.filename}
              onClick={() => setZoomed((z) => !z)}
              className={`cursor-zoom-in transition-transform duration-200 ${
                zoomed
                  ? "max-h-none max-w-none scale-150 cursor-zoom-out"
                  : "max-h-[calc(100vh-120px)] max-w-full object-contain"
              }`}
            />
          )}

          {hasNext && (
            <button
              type="button"
              onClick={onNext}
              className="absolute right-4 top-1/2 z-10 -translate-y-1/2 rounded border border-darkroom-600 bg-darkroom-900/90 p-2.5 text-[#F4F1EA] hover:bg-darkroom-800"
              aria-label="Foto berikutnya"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        <aside className="flex flex-col gap-4 overflow-y-auto border-t border-darkroom-700 bg-darkroom-850 p-4 lg:border-l lg:border-t-0">
          <div className="space-y-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
              KEPUTUSAN FOTOGRAFER
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => applyDecision("keep")}
                className={`rounded py-2 text-xs font-semibold transition ${
                  status === "keep"
                    ? "bg-sage-600 text-[#F4F1EA]"
                    : "border border-darkroom-600 bg-darkroom-750 text-[#C8C3BA] hover:border-sage-600"
                }`}
              >
                Simpan (K)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => applyDecision("reject")}
                className={`rounded py-2 text-xs font-semibold transition ${
                  status === "reject"
                    ? "bg-[#B9381C] text-[#F4F1EA]"
                    : "border border-darkroom-600 bg-darkroom-750 text-[#C8C3BA] hover:border-[#8A301B]"
                }`}
              >
                Tolak (R)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={detail?.decision.overriddenCategory ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) applyDecision(undefined, null, true);
                  else applyDecision(undefined, val as Exclude<GroupKey, "all">, false);
                }}
                aria-label="Override grup"
                className="flex-1 rounded border border-darkroom-700 bg-darkroom-900 px-2.5 py-2 text-xs text-[#C8C3BA]"
              >
                <option value="">
                  Override Grup: {detail?.primaryCategory ? GROUP_LABELS[detail.primaryCategory] : "-"} (AI)
                </option>
                {MOVABLE_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    Pindah ke: {GROUP_LABELS[g]}
                  </option>
                ))}
              </select>
              {status !== "undecided" && (
                <button
                  type="button"
                  onClick={() => applyDecision("undecided")}
                  title="Reset keputusan (U)"
                  className="rounded border border-darkroom-700 p-2 text-[#8E8880] hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {detail && (
            <HistogramChart
              bins={detail.histogram}
              clippedHighlightsPct={detail.features.pct_clipped_highlights}
              darkPixelsPct={detail.features.pct_dark_pixels}
            />
          )}

          {detail && (
            <div className="space-y-2">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
                PROBABILITAS DETEKSI AI
              </p>
              <div className="space-y-2">
                {DEFECT_CATEGORIES.map((cat) => {
                  const prob = detail.probabilities[cat] ?? 0;
                  const active = Boolean(detail.flags[cat]);
                  return (
                    <div key={cat} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={active ? "font-semibold text-vermilion-500" : "text-[#9A958C]"}>
                          {GROUP_LABELS[cat]} {active ? "(Aktif)" : ""}
                        </span>
                        <span className="font-mono tabular-nums text-[#C8C3BA]">
                          {(prob * 100).toFixed(0)}%
                        </span>
                      </div>
                      <div className="h-1 w-full bg-darkroom-700">
                        <div
                          className={`h-full ${active ? "bg-vermilion-500" : "bg-[#6E6960]"}`}
                          style={{ width: `${Math.min(100, Math.round(prob * 100))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {detail && (
            <div className="space-y-2">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
                CATATAN DIAGNOSTIK
              </p>
              {Object.entries(detail.reasons).map(([key, text]) => (
                <div
                  key={key}
                  className="rounded border border-darkroom-700 bg-darkroom-900 p-3 text-xs leading-relaxed text-[#C8C3BA]"
                >
                  <span
                    className={`mb-1 block font-mono text-[10px] font-semibold uppercase ${
                      CATEGORY_TEXT_COLORS[key] ?? "text-[#F4F1EA]"
                    }`}
                  >
                    {GROUP_LABELS[key as GroupKey] ?? key}
                  </span>
                  {text}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
