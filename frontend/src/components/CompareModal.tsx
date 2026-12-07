"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, Check, X } from "lucide-react";
import { getPhotoDetail, mediaUrl, patchPhotoDecision } from "@/lib/api";
import {
  CATEGORY_BADGE_STYLES,
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  type DecisionStatus,
  type GroupKey,
  type PhotoDetail,
} from "@/lib/types";

interface CompareModalProps {
  photoIds: [string, string] | null;
  onClose: () => void;
  onDecisionChanged: (updated: PhotoDetail) => void;
}

export function CompareModal({ photoIds, onClose, onDecisionChanged }: CompareModalProps) {
  const [pair, setPair] = useState<[PhotoDetail | null, PhotoDetail | null]>([null, null]);
  const [swapped, setSwapped] = useState(false);

  useEffect(() => {
    if (!photoIds) return;
    let active = true;
    Promise.all([getPhotoDetail(photoIds[0]), getPhotoDetail(photoIds[1])]).then(([a, b]) => {
      if (active) setPair([a, b]);
    });
    return () => {
      active = false;
    };
  }, [photoIds]);

  useEffect(() => {
    if (!photoIds) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [photoIds, onClose]);

  if (!photoIds) return null;

  const ordered: Array<PhotoDetail | null> = swapped ? [pair[1], pair[0]] : [pair[0], pair[1]];

  async function decide(photo: PhotoDetail, status: DecisionStatus) {
    const updated = await patchPhotoDecision(photo.id, { status });
    setPair(([a, b]) => [a?.id === updated.id ? updated : a, b?.id === updated.id ? updated : b]);
    onDecisionChanged(updated);
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/95 backdrop-blur-sm">
      <div className="flex items-center justify-between border-b border-zinc-800 bg-surface-900 px-5 py-3">
        <h2 className="text-sm font-semibold text-white">Mode Bandingkan (2 Foto Berdampingan)</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSwapped((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-surface-800 px-3 py-1.5 text-xs text-zinc-200 hover:bg-surface-700"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> Tukar Posisi
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-surface-800 hover:text-white"
            aria-label="Tutup mode bandingkan"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-2">
        {ordered.map((photo, idx) => (
          <div
            key={photo?.id ?? idx}
            className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-surface-900"
          >
            {!photo ? (
              <div className="flex flex-1 items-center justify-center p-8 text-sm text-zinc-500">
                Memuat foto...
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">{photo.filename}</p>
                    <p className="text-[11px] text-zinc-400">
                      {photo.width} &times; {photo.height}px &bull; Laplacian Subjek:{" "}
                      {(photo.features.laplacian_var_subject ?? 0).toFixed(1)} &bull; Luminansi:{" "}
                      {(photo.features.mean_luminance ?? 0).toFixed(0)}/255
                    </p>
                  </div>
                  <span
                    className={`rounded border px-2 py-0.5 text-xs font-medium ${
                      CATEGORY_BADGE_STYLES[photo.effectiveCategory] ?? CATEGORY_BADGE_STYLES.pending
                    }`}
                  >
                    {GROUP_LABELS[photo.effectiveCategory as GroupKey] ?? photo.effectiveCategory}
                  </span>
                </div>

                <div className="flex flex-1 items-center justify-center bg-black p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={mediaUrl(photo.originalUrl)}
                    alt={photo.filename}
                    className="max-h-[55vh] w-auto object-contain"
                  />
                </div>

                <div className="space-y-3 border-t border-zinc-800 p-4">
                  <div className="flex flex-wrap gap-1.5">
                    {DEFECT_CATEGORIES.map((cat) => {
                      const prob = photo.probabilities[cat] ?? 0;
                      const active = Boolean(photo.flags[cat]);
                      return (
                        <span
                          key={cat}
                          className={`rounded border px-2 py-0.5 text-[11px] ${
                            active
                              ? CATEGORY_BADGE_STYLES[cat]
                              : "border-zinc-800 bg-surface-950 text-zinc-500"
                          }`}
                        >
                          {GROUP_LABELS[cat]}: {(prob * 100).toFixed(0)}%
                        </span>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => decide(photo, "keep")}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold ${
                        photo.decision.status === "keep"
                          ? "border-emerald-400 bg-emerald-600 text-white"
                          : "border-zinc-700 bg-surface-800 text-zinc-200 hover:border-emerald-500"
                      }`}
                    >
                      <Check className="h-4 w-4" /> Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => decide(photo, "reject")}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold ${
                        photo.decision.status === "reject"
                          ? "border-rose-400 bg-rose-600 text-white"
                          : "border-zinc-700 bg-surface-800 text-zinc-200 hover:border-rose-500"
                      }`}
                    >
                      <X className="h-4 w-4" /> Tolak
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
