"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Download, ShieldCheck, X } from "lucide-react";
import {
  getExportUrl,
  getGroups,
  listSessionPhotos,
  mediaUrl,
  patchPhotoDecision,
} from "@/lib/api";
import {
  CATEGORY_BADGE_STYLES,
  GROUP_LABELS,
  type DecisionStatus,
  type GroupCountsResponse,
  type GroupKey,
  type PhotoCardItem,
} from "@/lib/types";

interface FinalSelectionViewProps {
  sessionId: string;
}

export function FinalSelectionView({ sessionId }: FinalSelectionViewProps) {
  const [summary, setSummary] = useState<GroupCountsResponse | null>(null);
  const [filter, setFilter] = useState<DecisionStatus | "all">("keep");
  const [items, setItems] = useState<PhotoCardItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [g, list] = await Promise.all([
        getGroups(sessionId),
        listSessionPhotos(sessionId, { group: "all", decision: filter, page, pageSize: 48 }),
      ]);
      setSummary(g);
      setItems(list.items);
      setTotalPages(list.totalPages);
    } finally {
      setLoading(false);
    }
  }, [sessionId, filter, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function toggleStatus(photoId: string, status: DecisionStatus) {
    await patchPhotoDecision(photoId, { status });
    await loadData();
  }

  const keepCount = summary?.decisions.keep ?? 0;
  const rejectCount = summary?.decisions.reject ?? 0;
  const undecidedCount = summary?.decisions.undecided ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Seleksi Akhir &amp; Ekspor</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Tinjau ringkasan foto yang disimpan vs ditolak, lalu ekspor foto pilihan Anda dalam
            format ZIP beserta daftar CSV.
          </p>
        </div>

        <a
          href={keepCount > 0 ? getExportUrl(sessionId) : undefined}
          onClick={(e) => {
            if (keepCount === 0) e.preventDefault();
          }}
          className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition ${
            keepCount > 0
              ? "bg-emerald-600 text-white hover:bg-emerald-500"
              : "cursor-not-allowed bg-surface-800 text-zinc-500"
          }`}
        >
          <Download className="h-4 w-4" />
          Ekspor {keepCount} Foto Simpan (ZIP + CSV)
        </a>
      </div>

      {/* Non-destructive guarantee */}
      <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        <span>
          <strong>Aman &amp; Non-Destruktif:</strong> File asli Anda tidak pernah dihapus atau
          diubah. Status &ldquo;Tolak&rdquo; hanya menandai foto agar tidak dimasukkan ke arsip ZIP
          ekspor.
        </span>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-surface-900 p-4">
          <p className="text-xs text-zinc-400">Total Foto</p>
          <p className="mt-1 text-2xl font-semibold text-white">{summary?.total ?? 0}</p>
        </div>
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
          <p className="text-xs text-emerald-300">Disimpan (Keep)</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-200">{keepCount}</p>
        </div>
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4">
          <p className="text-xs text-rose-300">Ditolak (Reject)</p>
          <p className="mt-1 text-2xl font-semibold text-rose-200">{rejectCount}</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-surface-900 p-4">
          <p className="text-xs text-zinc-400">Belum Diputuskan</p>
          <p className="mt-1 text-2xl font-semibold text-zinc-200">{undecidedCount}</p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["keep", `Disimpan (${keepCount})`],
            ["reject", `Ditolak (${rejectCount})`],
            ["undecided", `Belum Diputuskan (${undecidedCount})`],
            ["all", `Semua (${summary?.total ?? 0})`],
          ] as Array<[DecisionStatus | "all", string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setFilter(key);
              setPage(1);
            }}
            className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition ${
              filter === key
                ? "border-blue-500 bg-blue-600 text-white"
                : "border-zinc-800 bg-surface-900 text-zinc-300 hover:border-zinc-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-12 text-center text-sm text-zinc-400">Memuat daftar foto...</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-surface-900 py-12 text-center text-sm text-zinc-400">
          Tidak ada foto pada filter ini.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {items.map((item) => {
            const cat = item.effectiveCategory as GroupKey;
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-xl border border-zinc-800 bg-surface-900"
              >
                <div className="aspect-[4/3] bg-surface-950">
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
                <div className="space-y-2 p-2.5">
                  <p className="truncate text-xs text-zinc-200">{item.filename}</p>
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] ${
                        CATEGORY_BADGE_STYLES[cat] ?? CATEGORY_BADGE_STYLES.pending
                      }`}
                    >
                      {GROUP_LABELS[cat] ?? cat}
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => toggleStatus(item.id, "keep")}
                        title="Tandai Simpan"
                        className={`rounded p-1 ${
                          item.decision.status === "keep"
                            ? "bg-emerald-600 text-white"
                            : "bg-surface-800 text-zinc-400 hover:text-emerald-300"
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleStatus(item.id, "reject")}
                        title="Tandai Tolak"
                        className={`rounded p-1 ${
                          item.decision.status === "reject"
                            ? "bg-rose-600 text-white"
                            : "bg-surface-800 text-zinc-400 hover:text-rose-300"
                        }`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2 text-xs text-zinc-400">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 disabled:opacity-40"
          >
            Sebelumnya
          </button>
          <span>
            Halaman {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 disabled:opacity-40"
          >
            Berikutnya
          </button>
        </div>
      )}
    </div>
  );
}
