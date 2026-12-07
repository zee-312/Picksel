"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckSquare,
  Columns2,
  EyeOff,
  Keyboard,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  bulkUpdateDecisions,
  getGroups,
  listSessionPhotos,
  mediaUrl,
  patchPhotoDecision,
} from "@/lib/api";
import {
  CATEGORY_BADGE_STYLES,
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  GROUP_ORDER,
  type DecisionStatus,
  type GroupCountsResponse,
  type GroupKey,
  type PhotoCardItem,
} from "@/lib/types";
import { CompareModal } from "./CompareModal";
import { PhotoDetailModal } from "./PhotoDetailModal";

interface ReviewWorkspaceProps {
  sessionId: string;
  refreshToken: number;
  onOpenSettings: () => void;
}

export function ReviewWorkspace({
  sessionId,
  refreshToken,
  onOpenSettings,
}: ReviewWorkspaceProps) {
  const [groupCounts, setGroupCounts] = useState<GroupCountsResponse | null>(null);
  const [activeGroup, setActiveGroup] = useState<GroupKey>("all");
  const [decisionFilter, setDecisionFilter] = useState<DecisionStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [items, setItems] = useState<PhotoCardItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [focusedIndex, setFocusedIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [detailPhotoId, setDetailPhotoId] = useState<string | null>(null);
  const [comparePair, setComparePair] = useState<[string, string] | null>(null);
  const [busyBulk, setBusyBulk] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [countsRes, listRes] = await Promise.all([
        getGroups(sessionId),
        listSessionPhotos(sessionId, {
          group: activeGroup,
          decision: decisionFilter,
          page,
          pageSize: 60,
        }),
      ]);
      setGroupCounts(countsRes);
      setItems(listRes.items);
      setTotalPages(listRes.totalPages);
      setFocusedIndex((prev) => Math.min(prev, Math.max(0, listRes.items.length - 1)));
    } finally {
      setLoading(false);
    }
  }, [sessionId, activeGroup, decisionFilter, page]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll, refreshToken]);

  async function quickDecide(photoId: string, status: DecisionStatus) {
    await patchPhotoDecision(photoId, { status });
    await fetchAll();
  }

  function toggleSelect(photoId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  }

  function selectAllOnPage() {
    setSelectedIds(new Set(items.map((i) => i.id)));
  }

  async function runBulkAction(action: {
    status?: DecisionStatus;
    ignoreFlags?: boolean;
    applyToEntireGroup?: boolean;
  }) {
    if (busyBulk) return;
    setBusyBulk(true);
    try {
      const payload = action.applyToEntireGroup
        ? { group: activeGroup, status: action.status, ignoreFlags: action.ignoreFlags }
        : {
            photoIds: Array.from(selectedIds),
            status: action.status,
            ignoreFlags: action.ignoreFlags,
          };
      await bulkUpdateDecisions(sessionId, payload);
      setSelectedIds(new Set());
      await fetchAll();
    } finally {
      setBusyBulk(false);
    }
  }

  // Grid keyboard shortcuts when modals are closed: K=Keep, R=Reject, Arrows=Navigate, Space=Zoom/Detail
  useEffect(() => {
    if (detailPhotoId || comparePair) return;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (items.length === 0) return;

      if (e.key === "ArrowRight") {
        e.preventDefault();
        setFocusedIndex((i) => Math.min(items.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setFocusedIndex((i) => Math.max(0, i - 1));
      } else if (e.key === " ") {
        e.preventDefault();
        const target = items[focusedIndex];
        if (target) setDetailPhotoId(target.id);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        const target = items[focusedIndex];
        if (target) quickDecide(target.id, "keep");
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        const target = items[focusedIndex];
        if (target) quickDecide(target.id, "reject");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const detailIndex = detailPhotoId ? items.findIndex((i) => i.id === detailPhotoId) : -1;
  const selectedArray = Array.from(selectedIds);
  const canCompare = selectedArray.length === 2;

  return (
    <div className="space-y-4">
      {/* Group Tabs + Settings Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {GROUP_ORDER.map((groupKey) => {
            const count = groupCounts?.groups[groupKey] ?? 0;
            const active = activeGroup === groupKey;
            return (
              <button
                key={groupKey}
                type="button"
                onClick={() => {
                  setActiveGroup(groupKey);
                  setPage(1);
                  setSelectedIds(new Set());
                }}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-blue-500 bg-blue-600 text-white"
                    : "border-zinc-800 bg-surface-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
                }`}
              >
                <span>{GROUP_LABELS[groupKey]}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono ${
                    active ? "bg-blue-700 text-blue-100" : "bg-surface-800 text-zinc-400"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-surface-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-800"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
          Sensitivitas &amp; Mode Komposisi
        </button>
      </div>

      {/* Decision Filter & Bulk Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-surface-900 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-zinc-500">Status:</span>
          {(
            [
              ["all", "Semua"],
              ["keep", `Simpan (${groupCounts?.decisions.keep ?? 0})`],
              ["reject", `Tolak (${groupCounts?.decisions.reject ?? 0})`],
              ["undecided", `Belum (${groupCounts?.decisions.undecided ?? 0})`],
            ] as Array<[DecisionStatus | "all", string]>
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => {
                setDecisionFilter(val);
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 text-xs transition ${
                decisionFilter === val
                  ? "bg-surface-700 font-medium text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Bulk Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={selectAllOnPage}
            disabled={items.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-surface-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Pilih Semua ({items.length})
          </button>

          {selectedIds.size > 0 ? (
            <>
              <span className="text-xs font-medium text-blue-300">{selectedIds.size} dipilih:</span>
              <button
                type="button"
                disabled={busyBulk}
                onClick={() => runBulkAction({ status: "keep" })}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
              >
                <Check className="h-3.5 w-3.5" /> Simpan
              </button>
              <button
                type="button"
                disabled={busyBulk}
                onClick={() => runBulkAction({ status: "reject" })}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-500"
              >
                <X className="h-3.5 w-3.5" /> Tolak
              </button>
              <button
                type="button"
                disabled={busyBulk}
                onClick={() => runBulkAction({ ignoreFlags: true })}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-surface-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-surface-700"
              >
                <EyeOff className="h-3.5 w-3.5" /> Abaikan Flag
              </button>
              <button
                type="button"
                disabled={!canCompare}
                onClick={() => canCompare && setComparePair([selectedArray[0], selectedArray[1]])}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-xs font-medium text-blue-200 hover:bg-blue-500/25 disabled:opacity-40"
                title="Pilih tepat 2 foto untuk membandingkan berdampingan"
              >
                <Columns2 className="h-3.5 w-3.5" /> Bandingkan (2)
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-xs text-zinc-400 hover:text-white"
              >
                Batal
              </button>
            </>
          ) : (
            activeGroup !== "all" &&
            items.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={() => runBulkAction({ status: "keep", applyToEntireGroup: true })}
                  className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20"
                >
                  Simpan Semua di Grup Ini
                </button>
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={() => runBulkAction({ status: "reject", applyToEntireGroup: true })}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                >
                  Tolak Semua di Grup Ini
                </button>
              </div>
            )
          )}
        </div>
      </div>

      {/* Shortcut Hint */}
      <div className="flex items-center gap-2 text-[11px] text-zinc-500">
        <Keyboard className="h-3.5 w-3.5" />
        <span>
          Pintasan keyboard: <kbd className="rounded bg-surface-800 px-1.5 py-0.5 text-zinc-300">K</kbd> Simpan,{" "}
          <kbd className="rounded bg-surface-800 px-1.5 py-0.5 text-zinc-300">R</kbd> Tolak,{" "}
          <kbd className="rounded bg-surface-800 px-1.5 py-0.5 text-zinc-300">&larr; &rarr;</kbd> Navigasi,{" "}
          <kbd className="rounded bg-surface-800 px-1.5 py-0.5 text-zinc-300">Space</kbd> Detail &amp; Zoom.
        </span>
      </div>

      {/* Thumbnail Grid */}
      {loading && items.length === 0 ? (
        <div className="py-16 text-center text-sm text-zinc-400">Memuat thumbnail foto...</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-surface-900 py-16 text-center text-sm text-zinc-400">
          Tidak ada foto dalam grup atau filter ini.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {items.map((item, idx) => {
            const isSelected = selectedIds.has(item.id);
            const isFocused = idx === focusedIndex;
            const activeFlags = DEFECT_CATEGORIES.filter((c) => Boolean(item.flags[c]));
            const statusRing =
              item.decision.status === "keep"
                ? "ring-2 ring-emerald-500/80"
                : item.decision.status === "reject"
                  ? "ring-2 ring-rose-500/80 opacity-65"
                  : isFocused
                    ? "ring-2 ring-blue-500/80"
                    : "border-zinc-800";

            return (
              <div
                key={item.id}
                onClick={() => setFocusedIndex(idx)}
                className={`group relative flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-surface-900 transition ${statusRing}`}
              >
                {/* Checkbox */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelect(item.id);
                  }}
                  aria-label={`Pilih ${item.filename}`}
                  className={`absolute left-2 top-2 z-10 flex h-5 w-5 items-center justify-center rounded border text-xs transition ${
                    isSelected
                      ? "border-blue-400 bg-blue-600 text-white"
                      : "border-zinc-500/70 bg-black/50 text-transparent group-hover:border-white"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                </button>

                {/* Status pill */}
                {item.decision.status !== "undecided" && (
                  <span
                    className={`absolute right-2 top-2 z-10 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      item.decision.status === "keep"
                        ? "bg-emerald-600 text-white"
                        : "bg-rose-600 text-white"
                    }`}
                  >
                    {item.decision.status === "keep" ? "Simpan" : "Tolak"}
                  </span>
                )}

                {/* Thumbnail */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFocusedIndex(idx);
                    setDetailPhotoId(item.id);
                  }}
                  className="aspect-[4/3] w-full overflow-hidden bg-surface-950"
                >
                  {item.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={mediaUrl(item.thumbUrl)}
                      alt={item.filename}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-600">
                      Menunggu...
                    </div>
                  )}
                </button>

                {/* Info & quick actions */}
                <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                  <div className="space-y-1.5">
                    <p className="truncate text-xs font-medium text-zinc-200" title={item.filename}>
                      {item.filename}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {item.decision.overriddenCategory ? (
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                            CATEGORY_BADGE_STYLES[item.decision.overriddenCategory] ??
                            CATEGORY_BADGE_STYLES.pending
                          }`}
                        >
                          {GROUP_LABELS[item.decision.overriddenCategory]} (Manual)
                        </span>
                      ) : activeFlags.length === 0 ? (
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${CATEGORY_BADGE_STYLES.bagus}`}
                        >
                          Bagus
                        </span>
                      ) : (
                        activeFlags.map((f) => (
                          <span
                            key={f}
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${CATEGORY_BADGE_STYLES[f]}`}
                          >
                            {GROUP_LABELS[f]}
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1 pt-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        quickDecide(item.id, "keep");
                      }}
                      className={`flex-1 rounded-md py-1 text-[11px] font-medium transition ${
                        item.decision.status === "keep"
                          ? "bg-emerald-600 text-white"
                          : "bg-surface-800 text-zinc-300 hover:bg-emerald-600/30 hover:text-emerald-200"
                      }`}
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        quickDecide(item.id, "reject");
                      }}
                      className={`flex-1 rounded-md py-1 text-[11px] font-medium transition ${
                        item.decision.status === "reject"
                          ? "bg-rose-600 text-white"
                          : "bg-surface-800 text-zinc-300 hover:bg-rose-600/30 hover:text-rose-200"
                      }`}
                    >
                      Tolak
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2 text-xs text-zinc-400">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 hover:bg-surface-800 disabled:opacity-40"
          >
            Sebelumnya
          </button>
          <span>
            Halaman {page} dari {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border border-zinc-700 px-3 py-1.5 hover:bg-surface-800 disabled:opacity-40"
          >
            Berikutnya
          </button>
        </div>
      )}

      {/* Detail Modal */}
      <PhotoDetailModal
        photoId={detailPhotoId}
        hasPrev={detailIndex > 0}
        hasNext={detailIndex >= 0 && detailIndex < items.length - 1}
        onClose={() => setDetailPhotoId(null)}
        onPrev={() => detailIndex > 0 && setDetailPhotoId(items[detailIndex - 1].id)}
        onNext={() =>
          detailIndex >= 0 &&
          detailIndex < items.length - 1 &&
          setDetailPhotoId(items[detailIndex + 1].id)
        }
        onDecisionChanged={() => {
          fetchAll();
        }}
      />

      {/* Compare Modal */}
      <CompareModal
        photoIds={comparePair}
        onClose={() => setComparePair(null)}
        onDecisionChanged={() => {
          fetchAll();
        }}
      />
    </div>
  );
}
