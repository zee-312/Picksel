"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Cpu, Loader2, AlertCircle, ArrowRight } from "lucide-react";
import { getProgress, mediaUrl } from "@/lib/api";
import { CATEGORY_BADGE_STYLES, GROUP_LABELS, type GroupKey, type ProgressResponse } from "@/lib/types";

interface AnalysisProgressProps {
  sessionId: string;
  onComplete: () => void;
}

export function AnalysisProgress({ sessionId, onComplete }: AnalysisProgressProps) {
  const [progress, setProgress] = useState<ProgressResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      try {
        const data = await getProgress(sessionId);
        if (!active) return;
        setProgress(data);
        if (data.status === "running" || data.status === "idle") {
          timer = setTimeout(poll, 600);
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
  }, [sessionId]);

  const isDone = progress?.status === "completed";
  const isFailed = progress?.status === "failed";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="rounded-2xl border border-zinc-800 bg-surface-900 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {isDone ? (
              <CheckCircle2 className="h-7 w-7 text-emerald-400" />
            ) : isFailed ? (
              <AlertCircle className="h-7 w-7 text-rose-400" />
            ) : (
              <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
            )}
            <div>
              <h1 className="text-xl font-semibold text-white">
                {isDone
                  ? "Analisis AI Selesai"
                  : isFailed
                    ? "Analisis Mengalami Kendala"
                    : "Menganalisis Foto Secara Lokal..."}
              </h1>
              <p className="text-xs text-zinc-400">
                {progress
                  ? `${progress.processed} dari ${progress.total} foto selesai diproses (${progress.percent.toFixed(1)}%)`
                  : "Memulai worker pool lokal..."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {progress?.modelVersion && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-surface-800 px-3 py-1 text-xs text-zinc-300">
                <Cpu className="h-3.5 w-3.5 text-blue-400" />
                Model: {progress.modelVersion}
              </span>
            )}
            <button
              type="button"
              onClick={onComplete}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500"
            >
              {isDone ? "Buka Ruang Tinjauan" : "Tinjau Sementara"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="h-3 w-full overflow-hidden rounded-full bg-surface-800">
          <div
            className={`h-full transition-all duration-300 ${
              isDone ? "bg-emerald-500" : isFailed ? "bg-rose-500" : "bg-blue-500"
            }`}
            style={{ width: `${progress?.percent ?? 5}%` }}
          />
        </div>

        {(error || progress?.errorMessage) && (
          <p className="text-sm text-rose-400">{error || progress?.errorMessage}</p>
        )}
      </div>

      {/* Incremental Thumbnail Stream */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-zinc-300">
            Pratinjau Hasil Terbaru ({progress?.recentThumbs.length ?? 0})
          </h2>
          <span className="text-xs text-zinc-500">Thumbnail muncul bertahap saat worker selesai</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {(progress?.recentThumbs ?? []).map((item) => {
            const cat = item.primaryCategory as GroupKey;
            const badgeStyle = CATEGORY_BADGE_STYLES[cat] ?? CATEGORY_BADGE_STYLES.pending;
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-lg border border-zinc-800 bg-surface-900"
              >
                <div className="aspect-[4/3] w-full bg-surface-950">
                  {item.thumbUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={mediaUrl(item.thumbUrl)}
                      alt={item.filename}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
                <div className="space-y-1 p-2">
                  <p className="truncate text-[11px] text-zinc-300">{item.filename}</p>
                  <span
                    className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${badgeStyle}`}
                  >
                    {GROUP_LABELS[cat] ?? cat}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
