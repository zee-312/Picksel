"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Loader2, AlertCircle } from "lucide-react";
import { getProgress } from "@/lib/engine/unifiedClient";
import {
  CATEGORY_TEXT_COLORS,
  GROUP_LABELS,
  type EngineMode,
  type GroupKey,
  type ProgressResponse,
} from "@/lib/types";

interface AnalysisProgressProps {
  engineMode: EngineMode;
  sessionId: string;
  onComplete: () => void;
}

export function AnalysisProgress({ engineMode, sessionId, onComplete }: AnalysisProgressProps) {
  const [progress, setProgress] = useState<ProgressResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      try {
        const data = await getProgress(engineMode, sessionId);
        if (!active) return;
        setProgress(data);
        if (data.status === "running" || data.status === "idle") {
          timer = setTimeout(poll, 350);
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Gagal memeriksa progres analisis.");
      }
    }

    poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [engineMode, sessionId]);

  const isDone = progress?.status === "completed";
  const isFailed = progress?.status === "failed";

  return (
    <div className="mx-auto max-w-6xl px-6 py-8 space-y-6">
      <div className="rounded-md border border-darkroom-700 bg-darkroom-850 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {isDone ? (
              <CheckCircle2 className="h-6 w-6 text-sage-400" />
            ) : isFailed ? (
              <AlertCircle className="h-6 w-6 text-vermilion-500" />
            ) : (
              <Loader2 className="h-6 w-6 animate-spin text-vermilion-500" />
            )}
            <div>
              <h1 className="font-serif text-xl text-[#F4F1EA]">
                {isDone
                  ? "Analisis selesai — siap ditinjau"
                  : isFailed
                    ? "Analisis mengalami kendala"
                    : "Menganalisis ketajaman, eksposur, & komposisi..."}
              </h1>
              <p className="mt-0.5 font-mono text-xs text-[#8E8880] tabular-nums">
                {progress
                  ? `${progress.processed} / ${progress.total} FOTO (${progress.percent.toFixed(1)}%) · MODEL: ${progress.modelVersion}`
                  : "Memulai mesin analisis lokal..."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onComplete}
            className="inline-flex items-center gap-2 rounded-md bg-vermilion-600 px-4 py-2 text-xs font-semibold text-[#F4F1EA] transition hover:bg-vermilion-500"
          >
            {isDone ? "Buka Contact Sheet" : "Tinjau Sementara"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-darkroom-700">
          <div
            className={`h-full transition-all duration-200 ${
              isDone ? "bg-sage-600" : isFailed ? "bg-vermilion-600" : "bg-vermilion-500"
            }`}
            style={{ width: `${progress?.percent ?? 4}%` }}
          />
        </div>

        {(error || progress?.errorMessage) && (
          <p className="text-xs text-vermilion-500">{error || progress?.errorMessage}</p>
        )}
      </div>

      {/* Live Streaming Contact Sheet Preview */}
      <div className="space-y-3">
        <div className="flex items-center justify-between font-mono text-[11px] text-[#8E8880]">
          <span>PRATINJAU HASIL TERBARU ({progress?.recentThumbs.length ?? 0})</span>
          <span>THUMBNAIL MUNCUL BERTAHAP</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {(progress?.recentThumbs ?? []).map((item) => {
            const cat = item.primaryCategory as GroupKey;
            const txtColor = CATEGORY_TEXT_COLORS[cat] ?? "text-[#8E8880]";
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded border border-darkroom-700 bg-darkroom-800"
              >
                <div className="aspect-[4/3] w-full bg-darkroom-900">
                  {item.thumbUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.thumbUrl}
                      alt={item.filename}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
                <div className="space-y-0.5 px-2.5 py-2 font-mono">
                  <p className="truncate text-[11px] text-[#F4F1EA]">{item.filename}</p>
                  <p className={`text-[10px] uppercase ${txtColor}`}>
                    {GROUP_LABELS[cat] ?? cat}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
