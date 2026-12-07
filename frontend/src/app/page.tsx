"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Camera,
  CheckCircle2,
  FolderPlus,
  Images,
  Info,
  Loader2,
  SlidersHorizontal,
  Upload,
  WifiOff,
} from "lucide-react";
import { createSession, getHealth, getSession, listSessions } from "@/lib/api";
import type { SessionRecord } from "@/lib/types";
import { AnalysisProgress } from "@/components/AnalysisProgress";
import { FinalSelectionView } from "@/components/FinalSelectionView";
import { ReviewWorkspace } from "@/components/ReviewWorkspace";
import { SettingsDrawer } from "@/components/SettingsDrawer";
import { UploadView } from "@/components/UploadView";

type ActiveTab = "upload" | "progress" | "review" | "export";

const STORAGE_KEY = "picksel_active_session_id";

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("upload");
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSession, setActiveSession] = useState<SessionRecord | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [modelVersion, setModelVersion] = useState<string>("");

  const refreshSessions = useCallback(async (preferredId?: string) => {
    try {
      const [health, list] = await Promise.all([getHealth(), listSessions()]);
      setBackendOnline(true);
      setModelVersion(health.modelVersion);
      setSessions(list.sessions);

      const targetId =
        preferredId ||
        (typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null);

      if (targetId) {
        try {
          const found = await getSession(targetId);
          setActiveSession(found);
          if (found.totalPhotos > 0 && !preferredId) {
            setActiveTab(found.status === "running" ? "progress" : "review");
          }
          return;
        } catch {
          // Saved session ID no longer exists in SQLite; fall back gracefully.
        }
      }

      if (list.sessions.length > 0 && !preferredId) {
        const latest = list.sessions[0];
        setActiveSession(latest);
        if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, latest.id);
        if (latest.totalPhotos > 0) {
          setActiveTab(latest.status === "running" ? "progress" : "review");
        }
      }
    } catch {
      setBackendOnline(false);
    }
  }, []);

  useEffect(() => {
    refreshSessions();
  }, [refreshSessions]);

  async function handleNewSession() {
    try {
      const created = await createSession();
      setActiveSession(created);
      if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, created.id);
      await refreshSessions(created.id);
      setActiveTab("upload");
    } catch {
      setBackendOnline(false);
    }
  }

  async function handleSelectSession(sessionId: string) {
    if (!sessionId) return;
    const found = await getSession(sessionId);
    setActiveSession(found);
    if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, found.id);
    setActiveTab(found.totalPhotos > 0 ? "review" : "upload");
    setRefreshToken((t) => t + 1);
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface-950 text-zinc-100">
      {/* Top Studio Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-surface-900/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-900/40">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight text-white">Picksel</span>
                <span className="rounded bg-surface-800 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  Lokal
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                {modelVersion ? `Model aktif: ${modelVersion}` : "Seleksi Foto Berbantuan AI"}
              </p>
            </div>
          </div>

          {/* Primary Navigation Tabs */}
          <nav className="flex flex-wrap items-center gap-1 rounded-xl border border-zinc-800 bg-surface-950 p-1">
            <button
              type="button"
              onClick={() => setActiveTab("upload")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === "upload"
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Upload className="h-3.5 w-3.5" /> Unggah
            </button>
            <button
              type="button"
              disabled={!activeSession}
              onClick={() => setActiveTab("progress")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                activeTab === "progress"
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Loader2 className="h-3.5 w-3.5" /> Progres
            </button>
            <button
              type="button"
              disabled={!activeSession}
              onClick={() => setActiveTab("review")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                activeTab === "review"
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Images className="h-3.5 w-3.5" /> Tinjau
            </button>
            <button
              type="button"
              disabled={!activeSession}
              onClick={() => setActiveTab("export")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                activeTab === "export"
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Seleksi Akhir
            </button>
          </nav>

          {/* Session Controls & Links */}
          <div className="flex flex-wrap items-center gap-2">
            {sessions.length > 0 && (
              <select
                value={activeSession?.id ?? ""}
                onChange={(e) => handleSelectSession(e.target.value)}
                aria-label="Pilih sesi"
                className="rounded-lg border border-zinc-800 bg-surface-950 px-2.5 py-1.5 text-xs text-zinc-200"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    Sesi {s.id} ({s.totalPhotos} foto)
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleNewSession}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-surface-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-surface-700"
            >
              <FolderPlus className="h-3.5 w-3.5" /> Sesi Baru
            </button>

            <button
              type="button"
              disabled={!activeSession}
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-surface-800 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-surface-700 disabled:opacity-40"
              title="Pengaturan sensitivitas AI"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>

            <Link
              href="/ethics"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-surface-950 px-2.5 py-1.5 text-xs text-zinc-300 hover:border-zinc-700 hover:text-white"
            >
              <Info className="h-3.5 w-3.5" /> Etika
            </Link>
          </div>
        </div>
      </header>

      {/* Offline Backend Warning */}
      {backendOnline === false && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-center text-xs text-amber-200">
          <span className="inline-flex items-center gap-2">
            <WifiOff className="h-4 w-4 text-amber-400" />
            Backend FastAPI lokal tidak terjangkau di <code>http://127.0.0.1:8000</code>. Jalankan:{" "}
            <code className="rounded bg-black/40 px-1.5 py-0.5">
              uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
            </code>
          </span>
        </div>
      )}

      {/* Main Workspace */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6">
        {activeTab === "upload" && (
          <UploadView
            activeSession={activeSession}
            onSessionReady={(s) => {
              setActiveSession(s);
              if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, s.id);
              refreshSessions(s.id);
            }}
            onAnalysisStarted={(sid) => {
              refreshSessions(sid);
              setActiveTab("progress");
            }}
          />
        )}

        {activeTab === "progress" && activeSession && (
          <AnalysisProgress
            sessionId={activeSession.id}
            onComplete={() => {
              refreshSessions(activeSession.id);
              setRefreshToken((t) => t + 1);
              setActiveTab("review");
            }}
          />
        )}

        {activeTab === "review" && activeSession && (
          <ReviewWorkspace
            sessionId={activeSession.id}
            refreshToken={refreshToken}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activeTab === "export" && activeSession && (
          <FinalSelectionView sessionId={activeSession.id} />
        )}
      </main>

      {/* Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        session={activeSession}
        onClose={() => setSettingsOpen(false)}
        onApplied={(updated) => {
          setActiveSession(updated);
          setRefreshToken((t) => t + 1);
        }}
      />
    </div>
  );
}
