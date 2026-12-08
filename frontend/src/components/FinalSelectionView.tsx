"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Download, Loader2, X } from "lucide-react";
import {
  exportSessionZip,
  getGroups,
  listPhotos,
  patchDecision,
} from "@/lib/engine/unifiedClient";
import {
  CATEGORY_TEXT_COLORS,
  GROUP_LABELS,
  type DecisionStatus,
  type EngineMode,
  type GroupCountsResponse,
  type GroupKey,
  type PhotoCardItem,
} from "@/lib/types";

interface FinalSelectionViewProps {
  engineMode: EngineMode;
  sessionId: string;
}

export function FinalSelectionView({ engineMode, sessionId }: FinalSelectionViewProps) {
  const [summary, setSummary] = useState<GroupCountsResponse | null>(null);
  const [filter, setFilter] = useState<DecisionStatus | "all">("keep");
  const [items, setItems] = useState<PhotoCardItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [g, list] = await Promise.all([
        getGroups(engineMode, sessionId),
        listPhotos(engineMode, sessionId, { group: "all", decision: filter, page, pageSize: 48 }),
      ]);
      setSummary(g);
      setItems(list.items);
      setTotalPages(list.totalPages);
    } finally {
      setLoading(false);
    }
  }, [engineMode, sessionId, filter, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function toggleStatus(photoId: string, status: DecisionStatus) {
    await patchDecision(engineMode, photoId, { status });
    await loadData();
  }

  async function handleExport() {
    setExporting(true);
    setExportMsg(null);
    try {
      await exportSessionZip(engineMode, sessionId);
      setExportMsg("Arsip ZIP foto asli + kept_photos.csv berhasil dibuat.");
    } catch (err) {
      setExportMsg(err instanceof Error ? err.message : "Gagal mengekspor arsip ZIP.");
    } finally {
      setExporting(false);
    }
  }

  const keepCount = summary?.decisions.keep ?? 0;
  const rejectCount = summary?.decisions.reject ?? 0;
  const undecidedCount = summary?.decisions.undecided ?? 0;

  return (
    <div className="mx-auto max-w-6xl px-6 py-8 space-y-6 text-[#F4F1EA]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-darkroom-700 pb-5">
        <div>
          <h1 className="font-serif text-2xl text-[#F4F1EA]">Seleksi Akhir &amp; Ekspor</h1>
          <p className="mt-1 text-xs text-[#8E8880]">
            File foto asli tidak pernah dihapus. Status Tolak hanya mengecualikan foto dari paket ZIP.
          </p>
        </div>

        <button
          type="button"
          disabled={keepCount === 0 || exporting}
          onClick={handleExport}
          className={`inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-xs font-semibold transition ${
            keepCount > 0
              ? "bg-vermilion-600 text-[#F4F1EA] hover:bg-vermilion-500"
              : "cursor-not-allowed bg-darkroom-800 text-[#757068]"
          }`}
        >
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {exporting
            ? "Menyusun ZIP Lokal..."
            : `Ekspor ${keepCount} Foto Simpan (ZIP + CSV)`}
        </button>
      </div>

      {exportMsg && (
        <div className="rounded border border-sage-600/40 bg-sage-600/10 px-4 py-3 text-xs text-sage-400">
          {exportMsg}
        </div>
      )}

      {/* Stat Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded border border-darkroom-700 bg-darkroom-850 p-4">
          <p className="font-mono text-[10px] text-[#8E8880]">TOTAL FOTO</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F4F1EA]">
            {summary?.total ?? 0}
          </p>
        </div>
        <div className="rounded border border-sage-600/40 bg-darkroom-850 p-4">
          <p className="font-mono text-[10px] text-sage-400">DISIMPAN (KEEP)</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-sage-400">
            {keepCount}
          </p>
        </div>
        <div className="rounded border border-[#6E2D1E] bg-darkroom-850 p-4">
          <p className="font-mono text-[10px] text-vermilion-500">DITOLAK (REJECT)</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-vermilion-500">
            {rejectCount}
          </p>
        </div>
        <div className="rounded border border-darkroom-700 bg-darkroom-850 p-4">
          <p className="font-mono text-[10px] text-[#8E8880]">BELUM DIPUTUSKAN</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#C8C3BA]">
            {undecidedCount}
          </p>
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
            className={`rounded border px-3.5 py-1.5 font-mono text-[11px] transition ${
              filter === key
                ? "border-[#F4F1EA] bg-[#F4F1EA] font-semibold text-[#141312]"
                : "border-darkroom-700 bg-darkroom-850 text-[#ABA59B] hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-12 text-center font-mono text-xs text-[#757068]">MEMUAT FOTO...</div>
      ) : items.length === 0 ? (
        <div className="rounded border border-darkroom-700 bg-darkroom-850 py-14 text-center text-sm text-[#8E8880]">
          Tidak ada foto pada status ini.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {items.map((item) => {
            const cat = item.effectiveCategory as GroupKey;
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded border border-darkroom-700 bg-darkroom-800"
              >
                <div className="aspect-[4/3] bg-darkroom-900">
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
                <div className="space-y-2 p-2.5 font-mono">
                  <p className="truncate text-[11px] text-[#F4F1EA]">{item.filename}</p>
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`text-[10px] uppercase ${
                        CATEGORY_TEXT_COLORS[cat] ?? "text-[#8E8880]"
                      }`}
                    >
                      {GROUP_LABELS[cat] ?? cat}
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => toggleStatus(item.id, "keep")}
                        title="Simpan"
                        className={`rounded p-1 ${
                          item.decision.status === "keep"
                            ? "bg-sage-600 text-white"
                            : "bg-darkroom-750 text-[#8E8880] hover:text-sage-400"
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleStatus(item.id, "reject")}
                        title="Tolak"
                        className={`rounded p-1 ${
                          item.decision.status === "reject"
                            ? "bg-[#B9381C] text-white"
                            : "bg-darkroom-750 text-[#8E8880] hover:text-vermilion-500"
                        }`}
                      >
                        <X className="h-3 w-3" />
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
        <div className="flex items-center justify-center gap-3 pt-2 font-mono text-[11px] text-[#8E8880]">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-darkroom-700 px-3 py-1.5 disabled:opacity-40"
          >
            SEBELUMNYA
          </button>
          <span>
            HAL {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded border border-darkroom-700 px-3 py-1.5 disabled:opacity-40"
          >
            BERIKUTNYA
          </button>
        </div>
      )}
    </div>
  );
}
