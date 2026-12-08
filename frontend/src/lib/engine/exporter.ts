import { strToU8, zipSync } from "fflate";
import type { StoredLocalPhoto } from "./idbStore";

function escapeCsv(val: string): string {
  if (val.includes(",") || val.includes('"') || val.includes("\n")) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

/**
 * Generates a ZIP containing kept original photos + kept_photos.csv entirely
 * inside the user's browser (zero server upload, zero 4.5MB Vercel limit).
 */
export async function exportKeptPhotosLocally(
  sessionId: string,
  photos: StoredLocalPhoto[]
): Promise<{ count: number; filename: string }> {
  const kept = photos.filter((p) => p.decision.status === "keep");
  if (kept.length === 0) {
    throw new Error("Belum ada foto berstatus 'Simpan' untuk diekspor.");
  }

  const archiveEntries: Record<string, Uint8Array> = {};
  const csvLines: string[] = [
    [
      "exported_filename",
      "original_filename",
      "decision_status",
      "ai_primary_category",
      "overridden_category",
      "effective_category",
      "active_flags",
      "exif",
      "model_version",
    ].join(","),
  ];

  const usedNames = new Map<string, number>();

  for (const photo of kept) {
    const base = photo.filename || `${photo.id}.jpg`;
    const prevCount = usedNames.get(base) ?? 0;
    usedNames.set(base, prevCount + 1);

    let arcName = base;
    if (prevCount > 0) {
      const dotIdx = base.lastIndexOf(".");
      arcName =
        dotIdx > 0
          ? `${base.slice(0, dotIdx)}_${prevCount + 1}${base.slice(dotIdx)}`
          : `${base}_${prevCount + 1}`;
    }

    const bytes = new Uint8Array(await photo.originalBlob.arrayBuffer());
    archiveEntries[`photos/${arcName}`] = bytes;

    const activeFlags = Object.entries(photo.flags)
      .filter(([, active]) => Boolean(active))
      .map(([k]) => k)
      .join(";");

    const aiCat = photo.primaryCategory ?? "";
    const overrideCat = photo.decision.overriddenCategory ?? "";
    const effCat = overrideCat || aiCat;

    csvLines.push(
      [
        arcName,
        photo.filename,
        "keep",
        aiCat,
        overrideCat,
        effCat,
        activeFlags,
        photo.exifSummary || "",
        photo.modelVersion || "browser_cv_v2_local",
      ]
        .map(escapeCsv)
        .join(",")
    );
  }

  archiveEntries["kept_photos.csv"] = strToU8(csvLines.join("\n"));

  // Use level 0 (store) because JPEGs are already compressed — instant ZIP creation.
  const zipped = zipSync(archiveEntries, { level: 0 });
  const zipCopy = new Uint8Array(zipped.byteLength);
  zipCopy.set(zipped);
  const blob = new Blob([zipCopy.buffer], { type: "application/zip" });
  const filename = `picksel_export_${sessionId}.zip`;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);

  return { count: kept.length, filename };
}
