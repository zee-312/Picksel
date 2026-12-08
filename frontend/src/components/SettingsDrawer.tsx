"use client";

import { useEffect, useState } from "react";
import { RefreshCw, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { applySettingsAndReanalyze, getDefaultSettings } from "@/lib/engine/unifiedClient";
import {
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  type CompositionMode,
  type DefectCategory,
  type EngineMode,
  type SessionRecord,
  type SessionSettings,
} from "@/lib/types";

interface SettingsDrawerProps {
  open: boolean;
  engineMode: EngineMode;
  onEngineModeChange: (mode: EngineMode) => void;
  session: SessionRecord | null;
  onClose: () => void;
  onApplied: (updatedSession: SessionRecord) => void;
}

const COMP_MODE_OPTIONS: Array<{ value: CompositionMode; label: string; desc: string }> = [
  {
    value: "center",
    label: "Center",
    desc: "Menandai subjek yang terlalu jauh dari pusat bingkai.",
  },
  {
    value: "thirds",
    label: "Rule of Thirds",
    desc: "Mengukur jarak subjek terhadap 4 titik perpotongan sepertiga.",
  },
  {
    value: "free",
    label: "Bebas",
    desc: "Menonaktifkan deteksi Tidak Center untuk komposisi artistik bebas.",
  },
];

export function SettingsDrawer({
  open,
  engineMode,
  onEngineModeChange,
  session,
  onClose,
  onApplied,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<SessionSettings>(session?.settings ?? getDefaultSettings());
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (open && session?.settings) {
      setDraft(session.settings);
      setFeedback(null);
    }
  }, [open, session]);

  if (!open) return null;

  function setThreshold(cat: DefectCategory, value: number) {
    setDraft((prev) => ({
      ...prev,
      thresholds: { ...prev.thresholds, [cat]: value },
    }));
  }

  async function handleApply() {
    if (!session) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await applySettingsAndReanalyze(engineMode, session.id, draft);
      onApplied(res.session);
      setFeedback(`Menganalisis ulang ${res.reanalyzedCount} foto tanpa unggah ulang.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal memperbarui pengaturan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col border-l border-darkroom-700 bg-darkroom-850 text-[#F4F1EA] shadow-2xl">
        <div className="flex items-center justify-between border-b border-darkroom-700 px-5 py-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-vermilion-500" />
            <h2 className="font-serif text-base text-[#F4F1EA]">Pengaturan &amp; Mesin AI</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-[#8E8880] hover:bg-darkroom-750 hover:text-white"
            aria-label="Tutup pengaturan"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {/* Dual-Engine Switcher */}
          <div className="space-y-2.5">
            <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
              MESIN ANALISIS
            </h3>
            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => onEngineModeChange("browser")}
                className={`rounded border p-3 text-left transition ${
                  engineMode === "browser"
                    ? "border-vermilion-500 bg-darkroom-750"
                    : "border-darkroom-700 bg-darkroom-900 hover:border-darkroom-600"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#F4F1EA]">
                    Browser Local Engine (Default)
                  </span>
                  <span className="font-mono text-[10px] text-sage-400">VERCEL READY</span>
                </div>
                <p className="mt-1 text-[11px] text-[#8E8880]">
                  Analisis CV, IndexedDB, dan ekspor ZIP berjalan 100% di browser tanpa batas upload.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onEngineModeChange("fastapi")}
                className={`rounded border p-3 text-left transition ${
                  engineMode === "fastapi"
                    ? "border-vermilion-500 bg-darkroom-750"
                    : "border-darkroom-700 bg-darkroom-900 hover:border-darkroom-600"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#F4F1EA]">
                    Python FastAPI ML Backend
                  </span>
                  <span className="font-mono text-[10px] text-[#ABA59B]">RF / SVM + HEIC</span>
                </div>
                <p className="mt-1 text-[11px] text-[#8E8880]">
                  Sambungkan ke server FastAPI lokal (<code>127.0.0.1:8000</code>) untuk model scikit-learn terlatih dan file HEIC.
                </p>
              </button>
            </div>
          </div>

          {/* Composition Mode */}
          <div className="space-y-2.5">
            <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
              MODE KOMPOSISI
            </h3>
            <div className="grid gap-2">
              {COMP_MODE_OPTIONS.map((opt) => {
                const selected = draft.compositionMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, compositionMode: opt.value }))}
                    className={`rounded border p-3 text-left transition ${
                      selected
                        ? "border-[#F4F1EA] bg-darkroom-750"
                        : "border-darkroom-700 bg-darkroom-900 hover:border-darkroom-600"
                    }`}
                  >
                    <span className="text-xs font-semibold text-[#F4F1EA]">{opt.label}</span>
                    <p className="mt-0.5 text-[11px] text-[#8E8880]">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5 Category Threshold Sliders */}
          <div className="space-y-3.5">
            <div>
              <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8E8880]">
                AMBANG BATAS PROBABILITAS (THRESHOLD)
              </h3>
              <p className="mt-1 text-[11px] text-[#757068]">
                Nilai rendah membuat AI lebih ketat menandai masalah. Nilai tinggi lebih longgar.
              </p>
            </div>

            {DEFECT_CATEGORIES.map((cat) => {
              const disabled = cat === "off_center" && draft.compositionMode === "free";
              const val = draft.thresholds[cat];
              return (
                <div key={cat} className={`space-y-1.5 ${disabled ? "opacity-35" : ""}`}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#C8C3BA]">{GROUP_LABELS[cat]}</span>
                    <span className="font-mono text-[11px] tabular-nums text-vermilion-500">
                      {Math.round(val * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    disabled={disabled}
                    value={val}
                    onChange={(e) => setThreshold(cat, parseFloat(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
          </div>

          {feedback && (
            <div className="rounded border border-sage-600/40 bg-sage-600/15 p-3 text-xs text-sage-400">
              {feedback}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-darkroom-700 px-5 py-4">
          <button
            type="button"
            onClick={() => setDraft(getDefaultSettings())}
            className="inline-flex items-center gap-1.5 rounded border border-darkroom-600 px-3 py-2 text-xs text-[#C8C3BA] hover:bg-darkroom-750"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
          <button
            type="button"
            disabled={!session || saving}
            onClick={handleApply}
            className="inline-flex items-center gap-2 rounded bg-vermilion-600 px-4 py-2 text-xs font-semibold text-[#F4F1EA] hover:bg-vermilion-500 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${saving ? "animate-spin" : ""}`} />
            {saving ? "Menganalisis ulang..." : "Analisis ulang"}
          </button>
        </div>
      </div>
    </div>
  );
}
