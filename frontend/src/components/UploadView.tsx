"use client";

import { useRef, useState } from "react";
import { FolderOpen, ImagePlus, UploadCloud, AlertTriangle, CheckCircle2 } from "lucide-react";
import { createSession, triggerAnalysis, uploadPhotosChunk } from "@/lib/api";
import type { SessionRecord } from "@/lib/types";

interface UploadViewProps {
  activeSession: SessionRecord | null;
  onSessionReady: (session: SessionRecord) => void;
  onAnalysisStarted: (sessionId: string) => void;
}

interface FileStatus {
  name: string;
  status: "queued" | "uploading" | "accepted" | "rejected";
  reason?: string;
}

const CHUNK_SIZE = 20;

export function UploadView({
  activeSession,
  onSessionReady,
  onAnalysisStarted,
}: UploadViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [fileStatuses, setFileStatuses] = useState<FileStatus[]>([]);
  const [isUploading, setIsUploading] = useState(false);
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

  async function startUploadAndAnalyze() {
    if (selectedFiles.length === 0 || isUploading) return;
    setIsUploading(true);
    setErrorMsg(null);
    setUploadedCount(0);
    setAcceptedTotal(0);
    setRejectedItems([]);

    try {
      let session = activeSession;
      if (!session) {
        session = await createSession();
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

        const result = await uploadPhotosChunk(session.id, chunk);
        totalAccepted += result.acceptedCount;
        allRejected.push(...result.rejected);

        const rejectedMap = new Map(result.rejected.map((r) => [r.filename, r.reason]));

        setFileStatuses((prev) =>
          prev.map((item, idx) => {
            if (idx < start || idx >= start + chunk.length) return item;
            const rejReason = rejectedMap.get(item.name);
            if (rejReason) {
              return { ...item, status: "rejected", reason: rejReason };
            }
            return { ...item, status: "accepted" };
          })
        );

        setUploadedCount(Math.min(selectedFiles.length, start + chunk.length));
        setAcceptedTotal(totalAccepted);
        setRejectedItems([...allRejected]);
      }

      if (totalAccepted === 0) {
        setErrorMsg("Tidak ada file gambar valid yang berhasil diunggah. Periksa format file Anda.");
        setIsUploading(false);
        return;
      }

      await triggerAnalysis(session.id, false);
      onAnalysisStarted(session.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal mengunggah foto ke server lokal.");
    } finally {
      setIsUploading(false);
    }
  }

  const uploadPct =
    selectedFiles.length > 0 ? Math.round((uploadedCount / selectedFiles.length) * 100) : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Unggah Foto Sesi</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Seret &amp; lepas foto atau seluruh folder (mendukung JPG, PNG, HEIC hingga 500+ foto per
            batch). Semua pemrosesan berjalan 100% lokal di perangkat Anda.
          </p>
        </div>
        {activeSession && (
          <div className="rounded-lg border border-zinc-800 bg-surface-900 px-3 py-1.5 text-xs text-zinc-300">
            Sesi aktif: <span className="font-mono text-white">{activeSession.id}</span> (
            {activeSession.totalPhotos} foto tersimpan)
          </div>
        )}
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition ${
          isDragging
            ? "border-blue-500 bg-blue-500/10"
            : "border-zinc-700 bg-surface-900/70 hover:border-zinc-500"
        }`}
      >
        <UploadCloud className="h-12 w-12 text-zinc-400" />
        <p className="mt-4 text-base font-medium text-zinc-100">
          Tarik &amp; lepas file atau folder foto ke sini
        </p>
        <p className="mt-1 text-xs text-zinc-400">
          Format didukung: .JPG, .JPEG, .PNG, .HEIC &bull; File rusak akan ditolak otomatis tanpa
          menghentikan proses
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-surface-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-surface-700 disabled:opacity-50"
          >
            <ImagePlus className="h-4 w-4" />
            Pilih File Foto
          </button>
          <button
            type="button"
            disabled={isUploading}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-surface-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-surface-700 disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4" />
            Pilih Folder
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".jpg,.jpeg,.png,.heic,image/jpeg,image/png,image/heic"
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

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Selected queue & upload progress */}
      {selectedFiles.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-surface-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Antrean Unggah ({selectedFiles.length} file)
              </h2>
              <p className="text-xs text-zinc-400">
                Diunggah: {uploadedCount}/{selectedFiles.length} &bull; Diterima: {acceptedTotal} &bull;
                Ditolak: {rejectedItems.length}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isUploading}
                onClick={clearQueue}
                className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-surface-800 disabled:opacity-50"
              >
                Bersihkan
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={startUploadAndAnalyze}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {isUploading ? `Mengunggah (${uploadPct}%)...` : "Unggah & Mulai Analisis AI"}
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-800">
            <div
              className="h-full bg-blue-500 transition-all duration-200"
              style={{ width: `${uploadPct}%` }}
            />
          </div>

          {/* Per-file list (capped preview for 500+ responsiveness) */}
          <div className="max-h-56 overflow-y-auto divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-surface-950">
            {fileStatuses.slice(0, 120).map((f, idx) => (
              <div key={`${f.name}-${idx}`} className="flex items-center justify-between px-3 py-2 text-xs">
                <span className="truncate pr-3 text-zinc-300">{f.name}</span>
                <span className="shrink-0">
                  {f.status === "queued" && <span className="text-zinc-500">Menunggu</span>}
                  {f.status === "uploading" && <span className="text-blue-400">Mengunggah...</span>}
                  {f.status === "accepted" && (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Valid
                    </span>
                  )}
                  {f.status === "rejected" && (
                    <span className="text-rose-400" title={f.reason}>
                      Ditolak: {f.reason}
                    </span>
                  )}
                </span>
              </div>
            ))}
            {fileStatuses.length > 120 && (
              <div className="px-3 py-2 text-center text-xs text-zinc-500">
                ...dan {fileStatuses.length - 120} file lainnya dalam antrean.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
