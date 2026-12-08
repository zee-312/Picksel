"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { getPhotoDetail, patchDecision } from "@/lib/engine/unifiedClient";
import {
  CATEGORY_TEXT_COLORS,
  GROUP_LABELS,
  type DecisionStatus,
  type EngineMode,
  type GroupKey,
  type PhotoDetail,
} from "@/lib/types";

interface CompareModalProps {
  engineMode: EngineMode;
  photoIds: [string, string] | null;
  onClose: () => void;
  onDecisionChanged: (updated: PhotoDetail) => void;
}

export function CompareModal({
  engineMode,
  photoIds,
  onClose,
  onDecisionChanged,
}: CompareModalProps) {
  const [pair, setPair] = useState<[PhotoDetail | null, PhotoDetail | null]>([null, null]);
  const [swapped, setSwapped] = useState(false);
  const [syncZoom, setSyncZoom] = useState(false);

  useEffect(() => {
    if (!photoIds) return;
    let active = true;
    setSyncZoom(false);
    Promise.all([
      getPhotoDetail(engineMode, photoIds[0]),
      getPhotoDetail(engineMode, photoIds[1]),
    ]).then(([a, b]) => {
      if (active) setPair([a, b]);
    });
    return () => {
      active = false;
    };
  }, [engineMode, photoIds]);

  const ordered: Array<PhotoDetail | null> = swapped ? [pair[1], pair[0]] : [pair[0], pair[1]];

  async function decide(photo: PhotoDetail, status: DecisionStatus) {
    const updated = await patchDecision(engineMode, photo.id, { status });
    setPair(([a, b]) => [a?.id === updated.id ? updated : a, b?.id === updated.id ? updated : b]);
    onDecisionChanged(updated);
  }

  useEffect(() => {
    if (!photoIds) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === " ") {
        e.preventDefault();
        setSyncZoom((z) => !z);
      } else if (e.key === "1" && ordered[0]) {
        decide(ordered[0], "keep");
      } else if (e.key === "2" && ordered[1]) {
        decide(ordered[1], "keep");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!photoIds) return null;

  const lapA = ordered[0]?.features.laplacian_var_subject ?? 0;
  const lapB = ordered[1]?.features.laplacian_var_subject ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-darkroom-950/98 backdrop-blur-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-darkroom-700 bg-darkroom-850 px-6 py-3.5">
        <div>
          <h2 className="font-serif text-lg text-[#F4F1EA]">
            Bandingkan A / B — Cek Fokus Burst
          </h2>
          <p className="font-mono text-[11px] text-[#8E8880]">
            {ordered[0]?.filename ?? "..."} vs {ordered[1]?.filename ?? "..."} · [1] SIMPAN KIRI · [2] SIMPAN KANAN · [SPACE] SYNC ZOOM
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSyncZoom((z) => !z)}
            className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-[11px] transition ${
              syncZoom
                ? "border-vermilion-500 bg-vermilion-600/20 text-[#F4F1EA]"
                : "border-darkroom-600 bg-darkroom-750 text-[#C8C3BA] hover:text-white"
            }`}
          >
            {syncZoom ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
            {syncZoom ? "ZOOM 1:1 AKTIF" : "SYNC ZOOM 1:1"}
          </button>

          <button
            type="button"
            onClick={() => setSwapped((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded border border-darkroom-600 bg-darkroom-750 px-3 py-1.5 font-mono text-[11px] text-[#F4F1EA] hover:bg-darkroom-700"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> TUKAR POSISI
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded border border-darkroom-700 bg-darkroom-850 px-3 py-1.5 font-mono text-[11px] text-[#ABA59B] hover:text-white"
          >
            <X className="h-3.5 w-3.5" /> TUTUP [ESC]
          </button>
        </div>
      </div>

      {/* Side-by-Side Stage */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-2">
        {ordered.map((photo, idx) => {
          const otherLap = idx === 0 ? lapB : lapA;
          const myLap = idx === 0 ? lapA : lapB;
          const sharpnessDeltaPct =
            otherLap > 1 && myLap > otherLap * 1.15
              ? Math.round(((myLap - otherLap) / otherLap) * 100)
              : null;

          const borderClass =
            photo?.decision.status === "keep"
              ? "border-sage-600"
              : photo?.decision.status === "reject"
                ? "border-[#8A301B]"
                : sharpnessDeltaPct !== null
                  ? "border-sage-600/70"
                  : "border-darkroom-700";

          const effCat = (photo?.effectiveCategory ?? "pending") as GroupKey;

          return (
            <div
              key={photo?.id ?? idx}
              className={`flex flex-col overflow-hidden rounded-md border-2 bg-darkroom-800 ${borderClass}`}
            >
              {!photo ? (
                <div className="flex flex-1 items-center justify-center p-10 font-mono text-xs text-[#757068]">
                  MEMUAT FOTO...
                </div>
              ) : (
                <>
                  {/* Card Header */}
                  <div className="flex items-center justify-between border-b border-darkroom-700 px-4 py-3 font-mono">
                    <span className="truncate text-xs font-semibold text-[#F4F1EA]">
                      {idx === 0 ? "A" : "B"} · {photo.filename}
                    </span>
                    <span
                      className={`text-[11px] font-semibold uppercase ${
                        sharpnessDeltaPct !== null
                          ? "text-sage-400"
                          : CATEGORY_TEXT_COLORS[effCat] ?? "text-[#8E8880]"
                      }`}
                    >
                      {sharpnessDeltaPct !== null
                        ? `+${sharpnessDeltaPct}% LEBIH TAJAM · ${GROUP_LABELS[effCat]}`
                        : GROUP_LABELS[effCat]}
                    </span>
                  </div>

                  {/* Image Canvas */}
                  <div className="flex flex-1 items-center justify-center overflow-auto bg-darkroom-900 p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.originalUrl}
                      alt={photo.filename}
                      onClick={() => setSyncZoom((z) => !z)}
                      className={`cursor-zoom-in transition-transform duration-200 ${
                        syncZoom
                          ? "max-h-none max-w-none scale-150 cursor-zoom-out"
                          : "max-h-[58vh] w-auto object-contain"
                      }`}
                    />
                  </div>

                  {/* Metrics + Pick Controls */}
                  <div className="space-y-3 border-t border-darkroom-700 bg-darkroom-800 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          sharpnessDeltaPct !== null
                            ? "font-semibold text-sage-400"
                            : photo.flags.blur
                              ? "font-semibold text-[#D9A14A]"
                              : "text-[#C8C3BA]"
                        }
                      >
                        LAPLACIAN {(photo.features.laplacian_var_subject ?? 0).toFixed(1)}
                      </span>
                      <span className="text-[#C8C3BA]">
                        TENENGRAD {(photo.features.tenengrad_subject ?? 0).toFixed(0)}
                      </span>
                      <span className="text-[#8E8880]">
                        {photo.exifSummary || `${photo.width}×${photo.height}px`}
                      </span>
                    </div>

                    <div className="flex gap-2.5">
                      <button
                        type="button"
                        onClick={() => decide(photo, "keep")}
                        className={`flex-1 rounded py-2.5 text-xs font-semibold transition ${
                          photo.decision.status === "keep"
                            ? "bg-sage-600 text-[#F4F1EA]"
                            : "border border-darkroom-600 bg-darkroom-750 text-[#C8C3BA] hover:border-sage-600 hover:text-white"
                        }`}
                      >
                        Simpan Foto {idx === 0 ? "Kiri (1)" : "Kanan (2)"}
                      </button>
                      <button
                        type="button"
                        onClick={() => decide(photo, "reject")}
                        className={`rounded px-5 py-2.5 text-xs font-semibold transition ${
                          photo.decision.status === "reject"
                            ? "bg-[#B9381C] text-[#F4F1EA]"
                            : "border border-darkroom-600 bg-darkroom-750 text-[#ABA59B] hover:border-[#8A301B] hover:text-[#E8B4A8]"
                        }`}
                      >
                        Tolak
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
