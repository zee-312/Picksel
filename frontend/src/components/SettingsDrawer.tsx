"use client";

import { useEffect, useState } from "react";
import { RefreshCw, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { updateSessionSettings } from "@/lib/api";
import {
  DEFECT_CATEGORIES,
  GROUP_LABELS,
  type CompositionMode,
  type DefectCategory,
  type SessionRecord,
  type SessionSettings,
} from "@/lib/types";

interface SettingsDrawerProps {
  open: boolean;
  session: SessionRecord | null;
  onClose: () => void;
  onApplied: (updatedSession: SessionRecord) => void;
}

const DEFAULT_SETTINGS: SessionSettings = {
  thresholds: {
    blur: 0.5,
    off_center: 0.5,
    poor_quality: 0.5,
    overexposed: 0.5,
    underexposed: 0.5,
  },
  compositionMode: "center",
};

const COMP_MODE_OPTIONS: Array<{ value: CompositionMode; label: string; desc: string }> = [
  {
    value: "center",
    label: "Center",
    desc: "Menandai subjek yang jauh dari titik tengah bingkai.",
  },
  {
    value: "thirds",
    label: "Rule of Thirds",
    desc: "Mengukur jarak subjek terhadap 4 titik perpotongan sepertiga.",
  },
  {
    value: "free",
    label: "Bebas",
    desc: "Menonaktifkan flag 'Tidak Center' (cocok untuk komposisi artistik bebas).",
  },
];

export function SettingsDrawer({ open, session, onClose, onApplied }: SettingsDrawerProps) {
  const [draft, setDraft] = useState<SessionSettings>(session?.settings ?? DEFAULT_SETTINGS);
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
      const res = await updateSessionSettings(session.id, draft);
      onApplied(res.session);
      setFeedback(`Berhasil menganalisis ulang ${res.reanalyzedCount} foto tanpa unggah ulang.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal memperbarui pengaturan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col border-l border-zinc-800 bg-surface-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2 text-white">
            <SlidersHorizontal className="h-5 w-5 text-blue-400" />
            <h2 className="text-base font-semibold">Pengaturan Sensitivitas AI</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-surface-800 hover:text-white"
            aria-label="Tutup pengaturan"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          <div className="space-y-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Mode Komposisi
              </h3>
              <p className="mt-1 text-xs text-zinc-500">
                Sesuaikan aturan komposisi untuk kategori Tidak Center.
              </p>
            </div>
            <div className="grid gap-2">
              {COMP_MODE_OPTIONS.map((opt) => {
                const selected = draft.compositionMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, compositionMode: opt.value }))}
                    className={`rounded-xl border p-3 text-left transition ${
                      selected
                        ? "border-blue-500 bg-blue-500/15"
                        : "border-zinc-800 bg-surface-950 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-white">{opt.label}</span>
                      <span
                        className={`h-3 w-3 rounded-full border ${
                          selected ? "border-blue-400 bg-blue-500" : "border-zinc-600"
                        }`}
                      />
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Ambang Batas Probabilitas (Threshold)
              </h3>
              <p className="mt-1 text-xs text-zinc-500">
                Nilai lebih rendah = AI lebih ketat menandai masalah. Nilai lebih tinggi = AI lebih
                longgar.
              </p>
            </div>

            {DEFECT_CATEGORIES.map((cat) => {
              const disabled = cat === "off_center" && draft.compositionMode === "free";
              const val = draft.thresholds[cat];
              return (
                <div key={cat} className={`space-y-1.5 ${disabled ? "opacity-40" : ""}`}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-200">{GROUP_LABELS[cat]}</span>
                    <span className="font-mono text-blue-300">{Math.round(val * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    disabled={disabled}
                    value={val}
                    onChange={(e) => setThreshold(cat, parseFloat(e.target.value))}
                    className="w-full accent-blue-500"
                  />
                </div>
              );
            })}
          </div>

          {feedback && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              {feedback}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-zinc-800 px-5 py-4">
          <button
            type="button"
            onClick={() => setDraft(DEFAULT_SETTINGS)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-surface-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="button"
            disabled={!session || saving}
            onClick={handleApply}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${saving ? "animate-spin" : ""}`} />
            {saving ? "Menganalisis ulang..." : "Analisis ulang"}
          </button>
        </div>
      </div>
    </div>
  );
}
