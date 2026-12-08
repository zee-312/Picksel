"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw, SlidersHorizontal, ZoomIn } from "lucide-react";
import {
  applySettingsAndReanalyze,
  bulkDecisions,
  getGroups,
  getPhotoDetail,
  listPhotos,
  patchDecision,
} from "@/lib/engine/unifiedClient";
import {
  CATEGORY_TEXT_COLORS,
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  GROUP_ORDER,
  type CompositionMode,
  type DecisionStatus,
  type EngineMode,
  type GroupCountsResponse,
  type GroupKey,
  type PhotoCardItem,
  type PhotoDetail,
  type SessionRecord,
  type SessionSettings,
} from "@/lib/types";
import { CompareModal } from "./CompareModal";
import { HistogramChart } from "./HistogramChart";
import { PhotoDetailModal } from "./PhotoDetailModal";

interface ReviewWorkspaceProps {
  engineMode: EngineMode;
  session: SessionRecord;
  refreshToken: number;
  onSessionUpdated: (updated: SessionRecord) => void;
  onGroupsUpdated?: (counts: GroupCountsResponse) => void;
  onOpenSettings: () => void;
}

const MOVABLE_GROUPS: Array<Exclude<GroupKey, "all">> = [
  "bagus",
  "blur",
  "off_center",
  "poor_quality",
  "overexposed",
  "underexposed",
];

export function ReviewWorkspace({
  engineMode,
  session,
  refreshToken,
  onSessionUpdated,
  onGroupsUpdated,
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
  const [focusedDetail, setFocusedDetail] = useState<PhotoDetail | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loupePhotoId, setLoupePhotoId] = useState<string | null>(null);
  const [comparePair, setComparePair] = useState<[string, string] | null>(null);
  const [busyBulk, setBusyBulk] = useState(false);
  const [density, setDensity] = useState<"S" | "M" | "L">("M");

  // Quick inline composition & threshold tuning in Left Rail
  const [quickSettings, setQuickSettings] = useState<SessionSettings>(session.settings);
  const [reanalyzing, setReanalyzing] = useState(false);

  useEffect(() => {
    setQuickSettings(session.settings);
  }, [session]);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [countsRes, listRes] = await Promise.all([
        getGroups(engineMode, session.id),
        listPhotos(engineMode, session.id, {
          group: activeGroup,
          decision: decisionFilter,
          page,
          pageSize: 60,
        }),
      ]);
      setGroupCounts(countsRes);
      onGroupsUpdated?.(countsRes);
      setItems(listRes.items);
      setTotalPages(listRes.totalPages);
      setFocusedIndex((prev) => Math.min(prev, Math.max(0, listRes.items.length - 1)));
    } finally {
      setLoading(false);
    }
  }, [engineMode, session.id, activeGroup, decisionFilter, page, onGroupsUpdated]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll, refreshToken]);

  const focusedItem = items[focusedIndex] ?? null;

  useEffect(() => {
    if (!focusedItem) {
      setFocusedDetail(null);
      return;
    }
    let active = true;
    getPhotoDetail(engineMode, focusedItem.id)
      .then((res) => {
        if (active) setFocusedDetail(res);
      })
      .catch(() => {
        if (active) setFocusedDetail(null);
      });
    return () => {
      active = false;
    };
  }, [engineMode, focusedItem?.id, refreshToken, items]);

  async function applyQuickDecision(
    photoId: string,
    payload: {
      status?: DecisionStatus;
      overriddenCategory?: Exclude<GroupKey, "all"> | null;
      clearOverride?: boolean;
    }
  ) {
    const updated = await patchDecision(engineMode, photoId, payload);
    if (focusedDetail?.id === updated.id) setFocusedDetail(updated);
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
      await bulkDecisions(engineMode, session.id, payload);
      setSelectedIds(new Set());
      await fetchAll();
    } finally {
      setBusyBulk(false);
    }
  }

  async function handleQuickReanalyze(nextSettings?: SessionSettings) {
    const target = nextSettings ?? quickSettings;
    setReanalyzing(true);
    try {
      const res = await applySettingsAndReanalyze(engineMode, session.id, target);
      onSessionUpdated(res.session);
      setGroupCounts(res.groups);
      onGroupsUpdated?.(res.groups);
      await fetchAll();
    } finally {
      setReanalyzing(false);
    }
  }

  function openCompare() {
    const sel = Array.from(selectedIds);
    if (sel.length === 2) {
      setComparePair([sel[0], sel[1]]);
      return;
    }
    // Convenience: if 0 or 1 selected, compare focused photo with its next neighbor
    if (items.length >= 2) {
      const first = items[focusedIndex] ?? items[0];
      const second = items[focusedIndex + 1] ?? items[focusedIndex - 1];
      if (first && second) setComparePair([first.id, second.id]);
    }
  }

  // Keyboard-first workflow: K=Keep, R=Reject, U=Reset, Arrows=Navigate, Space=Loupe 1:1, C=Compare
  useEffect(() => {
    if (loupePhotoId || comparePair) return;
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
        if (target) setLoupePhotoId(target.id);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        const target = items[focusedIndex];
        if (target) applyQuickDecision(target.id, { status: "keep" });
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        const target = items[focusedIndex];
        if (target) applyQuickDecision(target.id, { status: "reject" });
      } else if (e.key.toLowerCase() === "u") {
        e.preventDefault();
        const target = items[focusedIndex];
        if (target) applyQuickDecision(target.id, { status: "undecided" });
      } else if (e.key.toLowerCase() === "c") {
        e.preventDefault();
        openCompare();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const gridColsClass =
    density === "S"
      ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
      : density === "L"
        ? "grid-cols-1 sm:grid-cols-2"
        : "grid-cols-2 lg:grid-cols-3";

  const loupeIndex = loupePhotoId ? items.findIndex((i) => i.id === loupePhotoId) : -1;
  const selectedArr = Array.from(selectedIds);
  const canCompareExact = selectedArr.length === 2;

  return (
    <div className="flex min-h-[calc(100vh-53px)] flex-col bg-darkroom-900 text-[#F4F1EA]">
      {/* 3-Pane Studio Body */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[236px_1fr] xl:grid-cols-[236px_1fr_340px]">
        {/* LEFT RAIL: AI Groups + Decisions + Inline Composition/Sensitivity */}
        <aside className="flex flex-col gap-5 border-b border-darkroom-700 bg-darkroom-850 p-4 lg:border-b-0 lg:border-r">
          {/* AI Detection Groups */}
          <div className="space-y-1">
            <p className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
              GRUP DETEKSI AI
            </p>
            {GROUP_ORDER.map((key) => {
              const active = activeGroup === key;
              const count = groupCounts?.groups[key] ?? 0;
              const countColor =
                key === "all"
                  ? "text-[#F4F1EA]"
                  : CATEGORY_TEXT_COLORS[key] ?? "text-[#8E8880]";
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveGroup(key);
                    setPage(1);
                    setSelectedIds(new Set());
                  }}
                  className={`flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-left text-xs transition ${
                    active
                      ? "border-l-2 border-vermilion-500 bg-darkroom-750 font-semibold text-[#F4F1EA]"
                      : "border-l-2 border-transparent text-[#C8C3BA] hover:bg-darkroom-800 hover:text-white"
                  }`}
                >
                  <span>{GROUP_LABELS[key]}</span>
                  <span className={`font-mono text-[11px] tabular-nums ${countColor}`}>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="h-px bg-darkroom-700" />

          {/* Decision Status Filters */}
          <div className="space-y-1">
            <p className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
              KEPUTUSAN FOTOGRAFER
            </p>
            {(
              [
                ["all", "Semua Status", groupCounts?.total ?? 0, "text-[#C8C3BA]"],
                ["keep", "Simpan (Pick)", groupCounts?.decisions.keep ?? 0, "text-sage-400"],
                ["reject", "Tolak (Reject)", groupCounts?.decisions.reject ?? 0, "text-vermilion-500"],
                ["undecided", "Belum Diputuskan", groupCounts?.decisions.undecided ?? 0, "text-[#8E8880]"],
              ] as Array<[DecisionStatus | "all", string, number, string]>
            ).map(([statusKey, label, count, numColor]) => (
              <button
                key={statusKey}
                type="button"
                onClick={() => {
                  setDecisionFilter(statusKey);
                  setPage(1);
                }}
                className={`flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-left text-xs transition ${
                  decisionFilter === statusKey
                    ? "bg-darkroom-750 font-semibold text-[#F4F1EA]"
                    : "text-[#ABA59B] hover:bg-darkroom-800 hover:text-white"
                }`}
              >
                <span>{label}</span>
                <span className={`font-mono text-[11px] tabular-nums ${numColor}`}>{count}</span>
              </button>
            ))}
          </div>

          <div className="h-px bg-darkroom-700" />

          {/* Quick Composition & Sensitivity */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
                KOMPOSISI &amp; BATAS
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-mono text-[10px] text-[#ABA59B] underline decoration-darkroom-600 underline-offset-2 hover:text-white"
              >
                Semua
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ["center", "CENTER"],
                  ["thirds", "1/3"],
                  ["free", "BEBAS"],
                ] as Array<[CompositionMode, string]>
              ).map(([modeVal, label]) => {
                const active = quickSettings.compositionMode === modeVal;
                return (
                  <button
                    key={modeVal}
                    type="button"
                    onClick={() => {
                      const next = { ...quickSettings, compositionMode: modeVal };
                      setQuickSettings(next);
                      handleQuickReanalyze(next);
                    }}
                    className={`rounded py-1.5 font-mono text-[10px] font-semibold transition ${
                      active
                        ? "bg-[#F4F1EA] text-[#141312]"
                        : "bg-darkroom-750 text-[#8E8880] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#ABA59B]">Blur</span>
                <span className="font-mono text-[10px] tabular-nums text-[#F4F1EA]">
                  {quickSettings.thresholds.blur.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.9}
                step={0.05}
                value={quickSettings.thresholds.blur}
                onChange={(e) =>
                  setQuickSettings((p) => ({
                    ...p,
                    thresholds: { ...p.thresholds, blur: parseFloat(e.target.value) },
                  }))
                }
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#ABA59B]">Overexposed</span>
                <span className="font-mono text-[10px] tabular-nums text-vermilion-500">
                  {quickSettings.thresholds.overexposed.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.9}
                step={0.05}
                value={quickSettings.thresholds.overexposed}
                onChange={(e) =>
                  setQuickSettings((p) => ({
                    ...p,
                    thresholds: { ...p.thresholds, overexposed: parseFloat(e.target.value) },
                  }))
                }
                className="studio-slider w-full"
              />
            </div>

            <button
              type="button"
              disabled={reanalyzing}
              onClick={() => handleQuickReanalyze()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-darkroom-600 bg-darkroom-750 py-2 text-[11px] font-semibold text-[#F4F1EA] transition hover:bg-darkroom-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${reanalyzing ? "animate-spin" : ""}`} />
              {reanalyzing ? "Menganalisis..." : "Analisis Ulang (Instan)"}
            </button>
          </div>
        </aside>

        {/* CENTER STAGE: Contact Sheet */}
        <section className="flex min-w-0 flex-col bg-darkroom-900">
          {/* Sub-Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-darkroom-700 px-4 py-2.5">
            <div className="flex items-baseline gap-3">
              <h1 className="font-serif text-[15px] text-[#F4F1EA]">
                {GROUP_LABELS[activeGroup]}
              </h1>
              <span className="font-mono text-[11px] text-[#8E8880] tabular-nums">
                {items.length} DITAMPILKAN
                {selectedIds.size > 0 ? ` · ${selectedIds.size} DIPILIH` : ""}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Grid Density S/M/L */}
              <div className="mr-1 hidden items-center rounded border border-darkroom-700 bg-darkroom-850 p-0.5 sm:flex">
                {(["S", "M", "L"] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setDensity(sz)}
                    className={`rounded-sm px-2 py-0.5 font-mono text-[10px] ${
                      density === sz
                        ? "bg-darkroom-700 font-semibold text-[#F4F1EA]"
                        : "text-[#8E8880] hover:text-white"
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  selectedIds.size === items.length
                    ? setSelectedIds(new Set())
                    : setSelectedIds(new Set(items.map((i) => i.id)))
                }
                className="rounded border border-darkroom-700 bg-darkroom-850 px-2.5 py-1 text-[11px] text-[#C8C3BA] hover:border-darkroom-600 hover:text-white"
              >
                {selectedIds.size === items.length && items.length > 0 ? "Batal Pilih" : "Pilih Semua"}
              </button>

              {selectedIds.size > 0 ? (
                <>
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => runBulkAction({ status: "keep" })}
                    className="rounded bg-sage-600 px-2.5 py-1 text-[11px] font-semibold text-[#F4F1EA] hover:bg-[#196B4C]"
                  >
                    Simpan ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => runBulkAction({ status: "reject" })}
                    className="rounded border border-[#6E2D1E] bg-[#2A1A17] px-2.5 py-1 text-[11px] font-medium text-[#E8B4A8] hover:bg-[#3A211C]"
                  >
                    Tolak
                  </button>
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => runBulkAction({ ignoreFlags: true })}
                    className="rounded border border-darkroom-700 bg-darkroom-850 px-2.5 py-1 text-[11px] text-[#ABA59B] hover:text-white"
                  >
                    Abaikan Flag
                  </button>
                </>
              ) : (
                activeGroup !== "all" &&
                items.length > 0 && (
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => runBulkAction({ status: "reject", applyToEntireGroup: true })}
                    className="rounded border border-[#6E2D1E] bg-[#2A1A17] px-2.5 py-1 text-[11px] text-[#E8B4A8] hover:bg-[#3A211C]"
                  >
                    Tolak Semua di Grup
                  </button>
                )
              )}

              <button
                type="button"
                disabled={items.length < 2}
                onClick={openCompare}
                className={`rounded border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                  canCompareExact
                    ? "border-[#F4F1EA] bg-darkroom-750 text-[#F4F1EA]"
                    : "border-darkroom-600 bg-darkroom-800 text-[#C8C3BA] hover:text-white"
                }`}
              >
                Bandingkan A/B {canCompareExact ? "(2)" : ""}
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded border border-darkroom-700 bg-darkroom-850 p-1.5 text-[#ABA59B] hover:text-white xl:hidden"
                title="Pengaturan & Mesin"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Contact Sheet Grid */}
          <div className="flex-1 overflow-y-auto p-4">
            {loading && items.length === 0 ? (
              <div className="py-20 text-center font-mono text-xs text-[#757068]">
                MEMUAT CONTACT SHEET...
              </div>
            ) : items.length === 0 ? (
              <div className="rounded border border-darkroom-700 bg-darkroom-850 py-20 text-center text-sm text-[#8E8880]">
                Tidak ada foto pada grup atau filter ini.
              </div>
            ) : (
              <div className={`grid gap-3.5 ${gridColsClass}`}>
                {items.map((item, idx) => {
                  const isFocused = idx === focusedIndex;
                  const isSelected = selectedIds.has(item.id);
                  const activeFlags = DEFECT_CATEGORIES.filter((c) => Boolean(item.flags[c]));

                  const borderTone =
                    isFocused
                      ? "border-[#F4F1EA] ring-1 ring-[#F4F1EA]/40"
                      : item.decision.status === "keep"
                        ? "border-sage-600"
                        : item.decision.status === "reject"
                          ? "border-[#7A2D1C] opacity-75"
                          : "border-darkroom-700 hover:border-darkroom-600";

                  const primaryTag = item.decision.overriddenCategory
                    ? `${GROUP_LABELS[item.decision.overriddenCategory]} (Manual)`
                    : activeFlags.length === 0
                      ? "BAGUS"
                      : activeFlags
                          .slice(0, 2)
                          .map((f) => {
                            const p = item.probabilities[f] ?? 0;
                            return `${GROUP_LABELS[f].toUpperCase()} ${Math.round(p * 100)}%`;
                          })
                          .join(" · ");

                  const primaryColorKey =
                    item.decision.overriddenCategory || activeFlags[0] || "bagus";

                  return (
                    <div
                      key={item.id}
                      onClick={() => setFocusedIndex(idx)}
                      onDoubleClick={() => setLoupePhotoId(item.id)}
                      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded border-2 bg-darkroom-800 transition ${borderTone}`}
                    >
                      {/* Checkbox */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(item.id);
                        }}
                        aria-label={`Pilih ${item.filename}`}
                        className={`absolute left-2 top-2 z-10 flex h-5 w-5 items-center justify-center rounded-sm border transition ${
                          isSelected
                            ? "border-vermilion-500 bg-vermilion-600 text-white"
                            : "border-[#F4F1EA]/40 bg-darkroom-950/60 text-transparent opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>

                      {/* Thumbnail */}
                      <div className="aspect-[4/3] w-full overflow-hidden bg-darkroom-900">
                        {item.thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.thumbUrl}
                            alt={item.filename}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center font-mono text-[10px] text-[#757068]">
                            MENUNGGU...
                          </div>
                        )}
                      </div>

                      {/* Monospace Contact-Sheet Footer */}
                      <div className="space-y-1 px-2.5 py-2 font-mono">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] text-[#F4F1EA]" title={item.filename}>
                            {item.filename}
                          </span>
                          <span className="shrink-0 text-[10px] font-semibold">
                            {item.decision.status === "keep" ? (
                              <span className="text-sage-400">● SIMPAN</span>
                            ) : item.decision.status === "reject" ? (
                              <span className="text-vermilion-500">✕ TOLAK</span>
                            ) : isFocused ? (
                              <span className="text-[#F4F1EA]">[AKTIF]</span>
                            ) : (
                              <span className="text-[#757068]">BELUM</span>
                            )}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span
                            className={`truncate font-semibold ${
                              CATEGORY_TEXT_COLORS[primaryColorKey] ?? "text-[#8E8880]"
                            }`}
                          >
                            {primaryTag}
                          </span>
                          <span className="shrink-0 text-[#8E8880]">
                            {item.exifSummary
                              ? item.exifSummary.split(" · ").slice(0, 2).join(" · ")
                              : `${item.width}×${item.height}`}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {totalPages > 1 && (
              <div className="mt-5 flex items-center justify-center gap-3 font-mono text-[11px] text-[#8E8880]">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-darkroom-700 px-3 py-1.5 hover:bg-darkroom-800 disabled:opacity-40"
                >
                  SEBELUMNYA
                </button>
                <span className="tabular-nums">
                  HAL {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded border border-darkroom-700 px-3 py-1.5 hover:bg-darkroom-800 disabled:opacity-40"
                >
                  BERIKUTNYA
                </button>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PERSISTENT INSPECTOR (Zero Context-Switching!) */}
        <aside className="hidden flex-col gap-3.5 overflow-y-auto border-l border-darkroom-700 bg-darkroom-850 p-4 xl:flex">
          {!focusedDetail ? (
            <div className="flex flex-1 items-center justify-center text-center font-mono text-xs text-[#757068]">
              Pilih foto di Contact Sheet untuk melihat histogram &amp; diagnostik AI.
            </div>
          ) : (
            <>
              <div>
                <p className="truncate font-mono text-xs font-semibold text-[#F4F1EA]">
                  {focusedDetail.filename}
                </p>
                <p className="mt-0.5 font-mono text-[10px] text-[#8E8880] tabular-nums">
                  {focusedDetail.width} × {focusedDetail.height} px ·{" "}
                  {(focusedDetail.features.resolution_mp ?? 0).toFixed(1)} MP
                  {focusedDetail.exifSummary ? ` · ${focusedDetail.exifSummary}` : ""}
                </p>
              </div>

              {/* Live Preview + Loupe Trigger */}
              <button
                type="button"
                onClick={() => setLoupePhotoId(focusedDetail.id)}
                className="group relative aspect-[4/3] w-full overflow-hidden rounded border border-darkroom-600 bg-darkroom-900"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={focusedDetail.originalUrl}
                  alt={focusedDetail.filename}
                  className="h-full w-full object-cover"
                />
                <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded bg-darkroom-950/85 px-2 py-1 font-mono text-[10px] text-[#F4F1EA]">
                  <ZoomIn className="h-3 w-3" /> Space · Zoom 1:1
                </span>
              </button>

              {/* Keep / Reject */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => applyQuickDecision(focusedDetail.id, { status: "keep" })}
                  className={`rounded py-2 text-xs font-semibold transition ${
                    focusedDetail.decision.status === "keep"
                      ? "bg-sage-600 text-[#F4F1EA]"
                      : "border border-darkroom-600 bg-darkroom-750 text-[#C8C3BA] hover:border-sage-600 hover:text-white"
                  }`}
                >
                  Simpan (K)
                </button>
                <button
                  type="button"
                  onClick={() => applyQuickDecision(focusedDetail.id, { status: "reject" })}
                  className={`rounded py-2 text-xs font-semibold transition ${
                    focusedDetail.decision.status === "reject"
                      ? "bg-[#B9381C] text-[#F4F1EA]"
                      : "border border-[#6E2D1E] bg-[#2A1A17] text-[#E8B4A8] hover:bg-[#3A211C]"
                  }`}
                >
                  Tolak (R)
                </button>
              </div>

              {/* Manual Group Override */}
              <select
                value={focusedDetail.decision.overriddenCategory ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) applyQuickDecision(focusedDetail.id, { clearOverride: true });
                  else
                    applyQuickDecision(focusedDetail.id, {
                      overriddenCategory: val as Exclude<GroupKey, "all">,
                    });
                }}
                aria-label="Manual Override Grup"
                className="w-full rounded border border-darkroom-700 bg-darkroom-900 px-2.5 py-2 text-xs text-[#C8C3BA]"
              >
                <option value="">
                  Override Grup:{" "}
                  {focusedDetail.primaryCategory
                    ? GROUP_LABELS[focusedDetail.primaryCategory]
                    : "-"}{" "}
                  (AI)
                </option>
                {MOVABLE_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    Pindah ke: {GROUP_LABELS[g]}
                  </option>
                ))}
              </select>

              {/* Histogram */}
              <HistogramChart
                bins={focusedDetail.histogram}
                clippedHighlightsPct={focusedDetail.features.pct_clipped_highlights}
                darkPixelsPct={focusedDetail.features.pct_dark_pixels}
              />

              {/* AI Probabilities */}
              <div className="space-y-2">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
                  PROBABILITAS DETEKSI AI
                </p>
                {DEFECT_CATEGORIES.map((cat) => {
                  const prob = focusedDetail.probabilities[cat] ?? 0;
                  const active = Boolean(focusedDetail.flags[cat]);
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

              {/* Diagnostic Notes */}
              <div className="space-y-2">
                {Object.entries(focusedDetail.reasons).map(([key, text]) => (
                  <div
                    key={key}
                    className="rounded border border-[#4A251B] bg-darkroom-900 p-3 text-[11px] leading-relaxed text-[#C8C3BA]"
                  >
                    <p
                      className={`mb-1 font-mono text-[10px] font-semibold uppercase ${
                        CATEGORY_TEXT_COLORS[key] ?? "text-[#F4F1EA]"
                      }`}
                    >
                      CATATAN DIAGNOSTIK · {GROUP_LABELS[key as GroupKey] ?? key}
                    </p>
                    <p>{text}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Bottom Keyboard Shortcut & Non-Destructive Footer Strip */}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-darkroom-700 bg-darkroom-950 px-5 py-2 font-mono text-[10px] text-[#8E8880]">
        <span>
          [K] SIMPAN · [R] TOLAK · [U] RESET · [←/→] NAVIGASI · [SPACE] ZOOM 1:1 · [C] BANDINGKAN A/B
        </span>
        <span>
          FILE ASLI AMAN (NON-DESTRUKTIF) ·{" "}
          {engineMode === "browser" ? "INDEXEDDB LOKAL" : "FASTAPI SQLITE"}
        </span>
      </footer>

      {/* 1:1 Loupe Modal */}
      <PhotoDetailModal
        engineMode={engineMode}
        photoId={loupePhotoId}
        hasPrev={loupeIndex > 0}
        hasNext={loupeIndex >= 0 && loupeIndex < items.length - 1}
        onClose={() => setLoupePhotoId(null)}
        onPrev={() => loupeIndex > 0 && setLoupePhotoId(items[loupeIndex - 1].id)}
        onNext={() =>
          loupeIndex >= 0 &&
          loupeIndex < items.length - 1 &&
          setLoupePhotoId(items[loupeIndex + 1].id)
        }
        onDecisionChanged={() => {
          fetchAll();
        }}
      />

      {/* A/B Focus Compare Modal */}
      <CompareModal
        engineMode={engineMode}
        photoIds={comparePair}
        onClose={() => setComparePair(null)}
        onDecisionChanged={() => {
          fetchAll();
        }}
      />
    </div>
  );
}
