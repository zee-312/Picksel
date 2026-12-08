"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import {
  createAndRunDemoShoot,
  createSession,
  ingestFiles,
  startAnalysis,
} from "@/lib/engine/unifiedClient";
import type { EngineMode, SessionRecord } from "@/lib/types";

interface UploadViewProps {
  engineMode: EngineMode;
  activeSession: SessionRecord | null;
  recentSessions: SessionRecord[];
  onSessionReady: (session: SessionRecord) => void;
  onSelectSession: (sessionId: string) => void;
  onAnalysisStarted: (sessionId: string) => void;
}

interface FileStatus {
  name: string;
  status: "queued" | "uploading" | "accepted" | "rejected";
  reason?: string;
}

const CHUNK_SIZE = 20;

export function UploadView({
  engineMode,
  activeSession,
  recentSessions,
  onSessionReady,
  onSelectSession,
  onAnalysisStarted,
}: UploadViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [fileStatuses, setFileStatuses] = useState<FileStatus[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isRunningDemo, setIsRunningDemo] = useState(false);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [acceptedTotal, setAcceptedTotal] = useState(0);
  const [rejectedItems, setRejectedItems] = useState<Array<{ filename: string; reason: string }>>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function addFiles(incoming: FileList | File[]) {
    const arr = Array.from(incoming).filter((f) => f.size >= 0);
    if (arr.length === 0) return;
    setSelectedFiles((prev) => [...prev, ...arr]);
    setFileStatuses((prev) => [
      ...prev,
      ...arr.map((f) => ({ name: f.name, status: "queued" as const })),
    ]);
    setErrorMsg(null);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFiles(e.dataTransfer.files);
    }
  }

  function clearQueue() {
    if (isUploading) return;
    setSelectedFiles([]);
    setFileStatuses([]);
    setUploadedCount(0);
    setAcceptedTotal(0);
    setRejectedItems([]);
    setErrorMsg(null);
  }

  async function handleDemoShoot() {
    if (isRunningDemo || isUploading) return;
    setIsRunningDemo(true);
    setErrorMsg(null);
    try {
      const demoSession = await createAndRunDemoShoot(engineMode);
      onSessionReady(demoSession);
      onAnalysisStarted(demoSession.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal memuat Demo Shoot.");
    } finally {
      setIsRunningDemo(false);
    }
  }

  async function startUploadAndAnalyze() {
    if (selectedFiles.length === 0 || isUploading) return;
    setIsUploading(true);
    setErrorMsg(null);
    setUploadedCount(0);
    setAcceptedTotal(0);
    setRejectedItems([]);

    try {
      let session = activeSession;
      if (!session || session.totalPhotos > 0) {
        const folderHint =
          (selectedFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0] ||
          undefined;
        session = await createSession(engineMode, folderHint);
        onSessionReady(session);
      }

      let totalAccepted = 0;
      const allRejected: Array<{ filename: string; reason: string }> = [];

      for (let start = 0; start < selectedFiles.length; start += CHUNK_SIZE) {
        const chunk = selectedFiles.slice(start, start + CHUNK_SIZE);

        setFileStatuses((prev) =>
          prev.map((item, idx) =>
            idx >= start && idx < start + chunk.length ? { ...item, status: "uploading" } : item
          )
        );

        const result = await ingestFiles(engineMode, session.id, chunk);
        totalAccepted += result.acceptedCount;
        allRejected.push(...result.rejected);

        const rejectedMap = new Map(result.rejected.map((r) => [r.filename, r.reason]));

        setFileStatuses((prev) =>
          prev.map((item, idx) => {
            if (idx < start || idx >= start + chunk.length) return item;
            const rejReason = rejectedMap.get(item.name);
            if (rejReason) return { ...item, status: "rejected", reason: rejReason };
            return { ...item, status: "accepted" };
          })
        );

        setUploadedCount(Math.min(selectedFiles.length, start + chunk.length));
        setAcceptedTotal(totalAccepted);
        setRejectedItems([...allRejected]);
      }

      if (totalAccepted === 0) {
        setErrorMsg("Tidak ada file gambar valid yang berhasil diproses. Periksa format file Anda.");
        setIsUploading(false);
        return;
      }

      await startAnalysis(engineMode, session.id);
      onAnalysisStarted(session.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal memproses foto.");
    } finally {
      setIsUploading(false);
    }
  }

  const uploadPct =
    selectedFiles.length > 0 ? Math.round((uploadedCount / selectedFiles.length) * 100) : 0;

  return (
    <div className="mx-auto max-w-[1320px] px-6 py-10 lg:px-12 lg:py-12 space-y-12 text-[#161513]">
      {/* Editorial 2-Column Ingest Hero */}
      <section className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr]">
        {/* Left Editorial Column */}
        <div className="space-y-6">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-vermilion-700">
            + ALAT SELEKSI TAHAP AWAL UNTUK FOTOGRAFER
          </p>

          <h1 className="font-serif text-4xl leading-[1.14] tracking-tight text-[#161513] sm:text-5xl">
            Kurasi ratusan foto klien tanpa mengunggah ke cloud.
          </h1>

          <p className="max-w-xl text-[15px] leading-[1.7] text-[#524E47]">
            Picksel menilai ketajaman area subjek, eksposur, kebisingan ISO, dan komposisi langsung
            di perangkat Anda. Foto asli tetap aman di folder lokal dan setiap keputusan AI dapat
            Anda timpa.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={isRunningDemo || isUploading}
              onClick={handleDemoShoot}
              className="inline-flex h-11 items-center gap-2 rounded-md bg-[#161513] px-6 text-[13px] font-semibold text-paper-100 transition hover:bg-[#2B2926] disabled:opacity-50"
            >
              {isRunningDemo && <Loader2 className="h-4 w-4 animate-spin" />}
              {isRunningDemo ? "Menyiapkan 12 Foto Studio..." : "Buka Demo Shoot (12 Foto)"}
            </button>

            <Link
              href="/ethics"
              className="inline-flex h-11 items-center rounded-md border border-[#C8C2B6] bg-paper-100 px-5 text-[13px] font-medium text-[#161513] transition hover:border-[#8A8479] hover:bg-paper-200"
            >
              Baca Batasan &amp; Etika AI
            </Link>
          </div>

          {/* Optical Exposure Scale Rule */}
          <div className="border-t border-paper-300 pt-4 font-mono text-[11px] tracking-wide text-[#6E6960]">
            <span>-2 · · -1 · · 0 · · +1 · · +2 EV</span>
            <span className="mx-3 text-[#C8C2B6]">|</span>
            <span>{engineMode === "fastapi" ? "JPG · PNG · HEIC" : "JPG · PNG · WEBP"}</span>
            <span className="mx-3 text-[#C8C2B6]">|</span>
            <span>NON-DESTRUKTIF</span>
          </div>
        </div>

        {/* Right Viewfinder Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`relative flex min-h-[390px] flex-col items-center justify-center rounded-lg border bg-white p-8 text-center transition ${
            isDragging
              ? "border-vermilion-600 bg-[#FFF9F6] shadow-sm"
              : "border-paper-300 hover:border-[#B5AFA2]"
          }`}
        >
          {/* 4 Symmetrical Optical Viewfinder Registration Brackets */}
          <span className="pointer-events-none absolute left-5 top-5 h-5 w-5 border-l-2 border-t-2 border-vermilion-600" />
          <span className="pointer-events-none absolute right-5 top-5 h-5 w-5 border-r-2 border-t-2 border-vermilion-600" />
          <span className="pointer-events-none absolute bottom-5 left-5 h-5 w-5 border-b-2 border-l-2 border-[#161513]" />
          <span className="pointer-events-none absolute bottom-5 right-5 h-5 w-5 border-b-2 border-r-2 border-[#161513]" />

          <p className="font-mono text-[11px] tracking-[0.08em] text-[#6E6960]">
            [ INGEST SESI BARU · HINGGA 500+ FOTO ]
          </p>

          <h2 className="mt-4 font-serif text-2xl text-[#161513]">
            Tarik folder foto atau kartu SD ke sini
          </h2>

          <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-[#635E56]">
            {engineMode === "browser"
              ? "Analisis berjalan langsung di browser Anda tanpa batas ukuran upload server. File rusak dilewati otomatis."
              : "Terhubung ke Python FastAPI lokal (mendukung model RF/SVM terlatih dan file HEIC)."}
          </p>

          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              disabled={isUploading || isRunningDemo}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex h-10 items-center rounded-md bg-vermilion-700 px-5 text-[13px] font-semibold text-white transition hover:bg-vermilion-600 disabled:opacity-50"
            >
              Pilih Folder Sesi
            </button>
            <button
              type="button"
              disabled={isUploading || isRunningDemo}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-10 items-center rounded-md border border-[#C8C2B6] bg-paper-100 px-5 text-[13px] font-medium text-[#161513] transition hover:bg-paper-200 disabled:opacity-50"
            >
              Pilih File Foto
            </button>
          </div>

          <p className="mt-6 font-mono text-[10px] text-[#6E6960]">
            Mode default: Center · Dapat diganti ke Rule of Thirds atau Bebas kapan saja
          </p>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={
              engineMode === "fastapi"
                ? ".jpg,.jpeg,.png,.heic,image/jpeg,image/png,image/heic"
                : ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            }
            className="hidden"
            onChange={(e) => e.target.files && addFiles(e.target.files)}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => e.target.files && addFiles(e.target.files)}
          />
        </div>
      </section>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-md border border-vermilion-600/40 bg-[#FDF2EE] p-4 text-sm text-vermilion-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Selected Batch Queue */}
      {selectedFiles.length > 0 && (
        <section className="rounded-lg border border-paper-300 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-serif text-lg text-[#161513]">
                Antrean Ingest ({selectedFiles.length} file)
              </h3>
              <p className="font-mono text-[11px] text-[#6E6960]">
                DIPROSES: {uploadedCount}/{selectedFiles.length} · VALID: {acceptedTotal} · DITOLAK:{" "}
                {rejectedItems.length}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isUploading}
                onClick={clearQueue}
                className="rounded-md border border-[#C8C2B6] px-3.5 py-2 text-xs font-medium text-[#524E47] hover:bg-paper-100 disabled:opacity-50"
              >
                Bersihkan
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={startUploadAndAnalyze}
                className="rounded-md bg-[#161513] px-5 py-2 text-xs font-semibold text-paper-100 hover:bg-[#2B2926] disabled:opacity-50"
              >
                {isUploading ? `Memuat (${uploadPct}%)...` : "Mulai Analisis AI"}
              </button>
            </div>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-200">
            <div
              className="h-full bg-vermilion-600 transition-all duration-200"
              style={{ width: `${uploadPct}%` }}
            />
          </div>

          <div className="max-h-52 divide-y divide-paper-200 overflow-y-auto rounded border border-paper-300 bg-paper-100/50">
            {fileStatuses.slice(0, 100).map((f, idx) => (
              <div
                key={`${f.name}-${idx}`}
                className="flex items-center justify-between px-3.5 py-2 font-mono text-[11px]"
              >
                <span className="truncate pr-3 text-[#2E2C28]">{f.name}</span>
                <span className="shrink-0">
                  {f.status === "queued" && <span className="text-[#8A8479]">MENUNGGU</span>}
                  {f.status === "uploading" && <span className="text-vermilion-700">MEMBACA...</span>}
                  {f.status === "accepted" && (
                    <span className="inline-flex items-center gap-1 text-sage-600">
                      <CheckCircle2 className="h-3.5 w-3.5" /> VALID
                    </span>
                  )}
                  {f.status === "rejected" && (
                    <span className="text-vermilion-700" title={f.reason}>
                      DITOLAK: {f.reason}
                    </span>
                  )}
                </span>
              </div>
            ))}
            {fileStatuses.length > 100 && (
              <div className="px-3 py-2 text-center font-mono text-[11px] text-[#78736A]">
                ...dan {fileStatuses.length - 100} file lainnya dalam antrean.
              </div>
            )}
          </div>
        </section>
      )}

      {/* Recent Resumable Local Sessions */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#161513]">
            SESI TERAKHIR ({engineMode === "browser" ? "TERSIMPAN LOKAL DI INDEXEDDB" : "SQLITE FASTAPI"})
          </h2>
          <p className="text-xs text-[#6E6960]">
            Keputusan Simpan dan Tolak tetap tersimpan meski browser ditutup.
          </p>
        </div>

        {recentSessions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#C8C2B6] bg-white/60 px-6 py-8 text-center text-sm text-[#6E6960]">
            Belum ada sesi tersimpan. Klik <strong>Buka Demo Shoot (12 Foto)</strong> atau tarik
            folder foto Anda untuk memulai.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {recentSessions.slice(0, 6).map((s) => {
              const pct =
                s.totalPhotos > 0 ? Math.min(100, Math.round((s.processedPhotos / s.totalPhotos) * 100)) : 0;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  className="group flex flex-col gap-3 rounded-lg border border-paper-300 bg-white p-5 text-left transition hover:border-[#161513]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-serif text-base text-[#161513] group-hover:text-vermilion-700">
                      {s.name || `Sesi ${s.id}`}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-sage-600 tabular-nums">
                      {s.totalPhotos} FOTO
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[#6E6960] tabular-nums">
                    ID: {s.id} · {s.status.toUpperCase()} · {pct}% TERANALISIS
                  </p>
                  <div className="h-[3px] w-full bg-paper-200">
                    <div
                      className="h-full bg-[#161513] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
