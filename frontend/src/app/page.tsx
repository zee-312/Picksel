"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  checkEngineHealth,
  createSession,
  getGroups,
  getSavedEngineMode,
  getSession,
  listSessions,
  setSavedEngineMode,
} from "@/lib/engine/unifiedClient";
import type { EngineMode, GroupCountsResponse, SessionRecord } from "@/lib/types";
import { AnalysisProgress } from "@/components/AnalysisProgress";
import { FinalSelectionView } from "@/components/FinalSelectionView";
import { PickselLogo } from "@/components/PickselLogo";
import { ReviewWorkspace } from "@/components/ReviewWorkspace";
import { SettingsDrawer } from "@/components/SettingsDrawer";
import { UploadView } from "@/components/UploadView";

type ActiveTab = "upload" | "progress" | "review" | "export";

const SESSION_STORAGE_KEY = "picksel_active_session_id";

export default function HomePage() {
  const [engineMode, setEngineMode] = useState<EngineMode>("browser");
  const [activeTab, setActiveTab] = useState<ActiveTab>("upload");
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSession, setActiveSession] = useState<SessionRecord | null>(null);
  const [keepCount, setKeepCount] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [engineStatus, setEngineStatus] = useState<{
    online: boolean;
    modelVersion: string;
  }>({ online: true, modelVersion: "browser_cv_v2_local" });

  useEffect(() => {
    setEngineMode(getSavedEngineMode());
  }, []);

  const refreshSessions = useCallback(
    async (mode: EngineMode, preferredId?: string, preserveTab = false) => {
      const health = await checkEngineHealth(mode);
      setEngineStatus({ online: health.online, modelVersion: health.modelVersion });
      if (!health.online) {
        setSessions([]);
        return;
      }

      const list = await listSessions(mode);
      setSessions(list);

      const targetId =
        preferredId ||
        (typeof window !== "undefined" ? window.localStorage.getItem(SESSION_STORAGE_KEY) : null);

      if (targetId) {
        const found = await getSession(mode, targetId);
        if (found) {
          setActiveSession(found);
          try {
            const g = await getGroups(mode, found.id);
            setKeepCount(g.decisions.keep ?? 0);
          } catch {
            // ignore
          }
          if (!preserveTab && found.totalPhotos > 0 && !preferredId) {
            setActiveTab(found.status === "running" ? "progress" : "review");
          }
          return;
        }
      }

      if (list.length > 0 && !preferredId) {
        setActiveSession(list[0]);
        if (typeof window !== "undefined") window.localStorage.setItem(SESSION_STORAGE_KEY, list[0].id);
      } else if (!preferredId) {
        setActiveSession(null);
      }
    },
    []
  );

  useEffect(() => {
    refreshSessions(engineMode);
  }, [engineMode, refreshSessions]);

  async function handleSwitchEngine(nextMode: EngineMode) {
    setEngineMode(nextMode);
    setSavedEngineMode(nextMode);
    setActiveSession(null);
    setActiveTab("upload");
    if (typeof window !== "undefined") window.localStorage.removeItem(SESSION_STORAGE_KEY);
    await refreshSessions(nextMode);
  }

  async function handleSelectSession(sessionId: string) {
    const found = await getSession(engineMode, sessionId);
    if (!found) return;
    setActiveSession(found);
    if (typeof window !== "undefined") window.localStorage.setItem(SESSION_STORAGE_KEY, found.id);
    setActiveTab(found.totalPhotos > 0 ? "review" : "upload");
    setRefreshToken((t) => t + 1);
  }

  async function handleNewSession() {
    const created = await createSession(engineMode);
    setActiveSession(created);
    if (typeof window !== "undefined") window.localStorage.setItem(SESSION_STORAGE_KEY, created.id);
    await refreshSessions(engineMode, created.id, true);
    setActiveTab("upload");
  }

  const isDaylight = activeTab === "upload";

  return (
    <div
      className={`flex min-h-screen flex-col transition-colors duration-200 ${
        isDaylight ? "bg-paper-100 text-[#161513]" : "bg-darkroom-900 text-[#F4F1EA]"
      }`}
    >
      {/* Top Studio Header */}
      {isDaylight ? (
        <header className="sticky top-0 z-30 border-b border-paper-300 bg-paper-100/95 backdrop-blur-sm">
          <div className="mx-auto flex h-16 max-w-[1320px] items-center justify-between px-6 lg:px-12">
            <button
              type="button"
              onClick={() => setActiveTab("upload")}
              className="focus:outline-none"
            >
              <PickselLogo theme="light" size={28} />
            </button>

            <div className="flex items-center gap-6">
              {activeSession && activeSession.totalPhotos > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab("review")}
                  className="text-xs font-medium text-[#161513] underline decoration-[#C8C2B6] underline-offset-4 hover:decoration-[#161513]"
                >
                  Lanjut ke Contact Sheet ({activeSession.totalPhotos})
                </button>
              )}

              <Link
                href="/ethics"
                className="hidden text-xs text-[#524E47] hover:text-[#161513] sm:inline"
              >
                Etika &amp; Privasi
              </Link>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-2 font-mono text-[11px] text-[#2E2C28] hover:text-vermilion-700"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    engineStatus.online ? "bg-sage-600" : "bg-vermilion-600"
                  }`}
                />
                <span>
                  {engineMode === "browser" ? "LOKAL · BROWSER ENGINE" : "FASTAPI · PYTHON ML"}
                </span>
              </button>
            </div>
          </div>
        </header>
      ) : (
        <header className="sticky top-0 z-30 border-b border-darkroom-700 bg-darkroom-850">
          <div className="flex h-[52px] items-center justify-between gap-3 px-4 lg:px-5">
            {/* Left: Bespoke Logo + Shoot Breadcrumb */}
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveTab("upload")}
                className="shrink-0 focus:outline-none"
              >
                <PickselLogo theme="dark" size={26} />
              </button>
              <span className="hidden font-mono text-xs text-[#524E49] sm:inline">/</span>
              {sessions.length > 0 ? (
                <select
                  value={activeSession?.id ?? ""}
                  onChange={(e) => handleSelectSession(e.target.value)}
                  aria-label="Pilih sesi"
                  className="hidden max-w-[240px] truncate rounded border border-transparent bg-transparent py-1 text-xs text-[#C8C3BA] hover:border-darkroom-700 hover:bg-darkroom-800 sm:block"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id} className="bg-darkroom-850 text-[#F4F1EA]">
                      {s.name || `Sesi ${s.id}`} ({s.totalPhotos})
                    </option>
                  ))}
                </select>
              ) : (
                <span className="hidden truncate text-xs text-[#ABA59B] sm:inline">
                  {activeSession?.name || activeSession?.id}
                </span>
              )}
            </div>

            {/* Center: Hairline Tabs (matches FigCraft v2) */}
            <nav className="flex h-full items-center gap-1 sm:gap-2">
              {(
                [
                  ["upload", "Ingest"],
                  ["review", "Contact Sheet"],
                  ["export", "Seleksi Akhir"],
                ] as Array<[ActiveTab, string]>
              ).map(([tabKey, label]) => {
                const active = activeTab === tabKey || (tabKey === "review" && activeTab === "progress");
                const disabled = tabKey !== "upload" && !activeSession;
                return (
                  <button
                    key={tabKey}
                    type="button"
                    disabled={disabled}
                    onClick={() => setActiveTab(tabKey)}
                    className={`flex h-full items-center border-b-2 px-3 text-xs transition disabled:opacity-35 ${
                      active
                        ? "border-vermilion-500 font-semibold text-[#F4F1EA]"
                        : "border-transparent text-[#8E8880] hover:text-[#F4F1EA]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </nav>

            {/* Right: Engine Status + Settings + Export CTA */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleNewSession}
                className="hidden rounded border border-darkroom-700 px-2.5 py-1 text-[11px] text-[#ABA59B] hover:border-darkroom-600 hover:text-white md:inline-flex"
              >
                + Sesi Baru
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded border border-darkroom-700 bg-darkroom-800 px-2.5 py-1 font-mono text-[10px] text-sage-400 hover:border-darkroom-600"
                title="Ubah mesin analisis atau sensitivitas"
              >
                <SlidersHorizontal className="h-3 w-3 text-[#ABA59B]" />
                <span className="hidden lg:inline">
                  {engineMode === "browser" ? "LOKAL · BROWSER" : "FASTAPI ML"}
                </span>
              </button>

              <button
                type="button"
                disabled={!activeSession}
                onClick={() => setActiveTab("export")}
                className="rounded bg-vermilion-600 px-3.5 py-1.5 text-xs font-semibold text-[#F4F1EA] transition hover:bg-vermilion-500 disabled:opacity-40"
              >
                Ekspor {keepCount > 0 ? keepCount : ""}
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Offline Notice only when user explicitly selects FastAPI mode and server is off */}
      {engineMode === "fastapi" && !engineStatus.online && (
        <div className="border-b border-vermilion-600/40 bg-[#2A1A17] px-4 py-2 text-center text-xs text-[#F4D3CA]">
          Backend FastAPI tidak terhubung di <code>http://127.0.0.1:8000</code>.{" "}
          <button
            type="button"
            onClick={() => handleSwitchEngine("browser")}
            className="ml-2 font-semibold underline"
          >
            Beralih ke Browser Local Engine
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === "upload" && (
          <UploadView
            engineMode={engineMode}
            activeSession={activeSession}
            recentSessions={sessions}
            onSessionReady={(s) => {
              setActiveSession(s);
              if (typeof window !== "undefined") window.localStorage.setItem(SESSION_STORAGE_KEY, s.id);
              refreshSessions(engineMode, s.id, true);
            }}
            onSelectSession={handleSelectSession}
            onAnalysisStarted={(sid) => {
              refreshSessions(engineMode, sid, true);
              setActiveTab("progress");
            }}
          />
        )}

        {activeTab === "progress" && activeSession && (
          <AnalysisProgress
            engineMode={engineMode}
            sessionId={activeSession.id}
            onComplete={() => {
              refreshSessions(engineMode, activeSession.id, true);
              setRefreshToken((t) => t + 1);
              setActiveTab("review");
            }}
          />
        )}

        {activeTab === "review" && activeSession && (
          <ReviewWorkspace
            engineMode={engineMode}
            session={activeSession}
            refreshToken={refreshToken}
            onSessionUpdated={(updated) => setActiveSession(updated)}
            onGroupsUpdated={(counts: GroupCountsResponse) =>
              setKeepCount(counts.decisions.keep ?? 0)
            }
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activeTab === "export" && activeSession && (
          <FinalSelectionView engineMode={engineMode} sessionId={activeSession.id} />
        )}
      </main>

      <SettingsDrawer
        open={settingsOpen}
        engineMode={engineMode}
        onEngineModeChange={handleSwitchEngine}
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
