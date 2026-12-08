import exifr from "exifr";
import type { SessionSettings } from "../types";
import { evaluateFeatures, type EvaluatedResult } from "./scoring";

const RULE_OF_THIRDS_POINTS: Array<[number, number]> = [
  [1 / 3, 1 / 3],
  [2 / 3, 1 / 3],
  [1 / 3, 2 / 3],
  [2 / 3, 2 / 3],
];

const WORKING_MAX_SIDE = 512;
const THUMB_MAX_SIDE = 480;

export interface BrowserAnalysisOutput {
  width: number;
  height: number;
  fileSize: number;
  exifSummary: string;
  thumbBlob: Blob;
  features: Record<string, number>;
  histogram: number[];
  evaluation: EvaluatedResult;
  modelVersion: string;
}

function formatExposureTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds >= 0.5) return `${seconds.toFixed(1)}s`;
  const denom = Math.round(1 / seconds);
  return denom > 0 ? `1/${denom}s` : "";
}

async function extractExifSummary(file: Blob): Promise<string> {
  try {
    const data = await exifr.parse(file, {
      pick: ["FocalLength", "FNumber", "ExposureTime", "ISO", "Model"],
    });
    if (!data) return "";
    const parts: string[] = [];
    if (typeof data.FocalLength === "number" && data.FocalLength > 0) {
      parts.push(`${Math.round(data.FocalLength)}mm`);
    }
    if (typeof data.FNumber === "number" && data.FNumber > 0) {
      parts.push(`f/${Number(data.FNumber.toFixed(1))}`);
    }
    if (typeof data.ExposureTime === "number" && data.ExposureTime > 0) {
      const shutter = formatExposureTime(data.ExposureTime);
      if (shutter) parts.push(shutter);
    }
    if (typeof data.ISO === "number" && data.ISO > 0) {
      parts.push(`ISO ${Math.round(data.ISO)}`);
    }
    return parts.join(" · ");
  } catch {
    return "";
  }
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.82): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Gagal membuat thumbnail JPEG."));
      },
      "image/jpeg",
      quality
    );
  });
}

function percentileFromHist(hist256: Uint32Array, total: number, pct: number): number {
  const target = (pct / 100) * total;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist256[i];
    if (acc >= target) return i;
  }
  return 255;
}

function computeSharpnessMetrics(
  gray: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { lapVar: number; tenengrad: number } {
  const sx = Math.max(1, x0);
  const sy = Math.max(1, y0);
  const ex = Math.min(w - 2, x1);
  const ey = Math.min(h - 2, y1);
  if (ex <= sx || ey <= sy) return { lapVar: 0, tenengrad: 0 };

  let lapSum = 0;
  let lapSqSum = 0;
  let tenSum = 0;
  let count = 0;

  for (let y = sy; y <= ey; y++) {
    const row = y * w;
    const prevRow = (y - 1) * w;
    const nextRow = (y + 1) * w;
    for (let x = sx; x <= ex; x++) {
      const c = gray[row + x];
      const up = gray[prevRow + x];
      const dn = gray[nextRow + x];
      const lt = gray[row + x - 1];
      const rt = gray[row + x + 1];

      // 4-neighbor Laplacian matching OpenCV cv2.Laplacian(ksize=1)
      const lap = up + dn + lt + rt - 4 * c;
      lapSum += lap;
      lapSqSum += lap * lap;

      // 3x3 Sobel gradients matching cv2.Sobel(ksize=3)
      const gx =
        -gray[prevRow + x - 1] +
        gray[prevRow + x + 1] -
        2 * lt +
        2 * rt -
        gray[nextRow + x - 1] +
        gray[nextRow + x + 1];
      const gy =
        -gray[prevRow + x - 1] -
        2 * up -
        gray[prevRow + x + 1] +
        gray[nextRow + x - 1] +
        2 * dn +
        gray[nextRow + x + 1];
      tenSum += gx * gx + gy * gy;
      count++;
    }
  }

  if (count === 0) return { lapVar: 0, tenengrad: 0 };
  const meanLap = lapSum / count;
  const lapVar = Math.max(0, lapSqSum / count - meanLap * meanLap);
  const tenengrad = tenSum / count;
  return { lapVar, tenengrad };
}

function computeImmerkaerNoise(gray: Float32Array, w: number, h: number): number {
  if (w < 8 || h < 8) return 0;
  let absSum = 0;
  for (let y = 1; y < h - 1; y++) {
    const prev = (y - 1) * w;
    const cur = y * w;
    const next = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const val =
        gray[prev + x - 1] -
        2 * gray[prev + x] +
        gray[prev + x + 1] -
        2 * gray[cur + x - 1] +
        4 * gray[cur + x] -
        2 * gray[cur + x + 1] +
        gray[next + x - 1] -
        2 * gray[next + x] +
        gray[next + x + 1];
      absSum += Math.abs(val);
    }
  }
  return (absSum * Math.sqrt(Math.PI / 2)) / (6 * (w - 2) * (h - 2));
}

function computeJpegBlockiness(gray: Float32Array, w: number, h: number): number {
  if (w < 24 || h < 24) return 1;
  let bSum = 0;
  let bCnt = 0;
  let iSum = 0;
  let iCnt = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w - 1; x++) {
      const diff = Math.abs(gray[row + x + 1] - gray[row + x]);
      if (x % 8 === 7) {
        bSum += diff;
        bCnt++;
      } else {
        iSum += diff;
        iCnt++;
      }
    }
  }
  for (let y = 0; y < h - 1; y++) {
    const row = y * w;
    const next = (y + 1) * w;
    const isBoundary = y % 8 === 7;
    for (let x = 0; x < w; x++) {
      const diff = Math.abs(gray[next + x] - gray[row + x]);
      if (isBoundary) {
        bSum += diff;
        bCnt++;
      } else {
        iSum += diff;
        iCnt++;
      }
    }
  }

  const bMean = bCnt > 0 ? bSum / bCnt : 0;
  const iMean = iCnt > 0 ? iSum / iCnt : 0;
  return bMean / (iMean + 1e-3);
}

function locateSubjectSaliency(
  gray: Float32Array,
  w: number,
  h: number
): { cx: number; cy: number; x0: number; y0: number; x1: number; y1: number; areaRatio: number } {
  // Coarse 32x24 energy grid combining local contrast & edge strength
  const gw = 32;
  const gh = 24;
  const cellW = w / gw;
  const cellH = h / gh;
  const grid = new Float32Array(gw * gh);

  let meanAll = 0;
  for (let i = 0; i < gray.length; i++) meanAll += gray[i];
  meanAll /= Math.max(1, gray.length);

  let maxEnergy = 0;
  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.floor(gy * cellH);
    const ey = Math.min(h - 2, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.floor(gx * cellW);
      const ex = Math.min(w - 2, Math.floor((gx + 1) * cellW));
      let edgeAcc = 0;
      let contrastAcc = 0;
      let cnt = 0;
      for (let y = Math.max(1, sy); y <= ey; y += 2) {
        const row = y * w;
        for (let x = Math.max(1, sx); x <= ex; x += 2) {
          const c = gray[row + x];
          const dx = Math.abs(gray[row + x + 1] - gray[row + x - 1]);
          const dy = Math.abs(gray[(y + 1) * w + x] - gray[(y - 1) * w + x]);
          edgeAcc += dx + dy;
          contrastAcc += Math.abs(c - meanAll);
          cnt++;
        }
      }
      const val = cnt > 0 ? (edgeAcc / cnt) * 1.4 + (contrastAcc / cnt) * 0.4 : 0;
      grid[gy * gw + gx] = val;
      if (val > maxEnergy) maxEnergy = val;
    }
  }

  if (maxEnergy <= 1e-4) {
    return {
      cx: 0.5,
      cy: 0.5,
      x0: Math.floor(w * 0.25),
      y0: Math.floor(h * 0.25),
      x1: Math.floor(w * 0.75),
      y1: Math.floor(h * 0.75),
      areaRatio: 0.25,
    };
  }

  // Keep top ~22% most salient cells to find subject centroid
  const sorted = Array.from(grid).sort((a, b) => a - b);
  const thresh = sorted[Math.floor(sorted.length * 0.78)];
  let wSum = 0;
  let xSum = 0;
  let ySum = 0;
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const v = grid[gy * gw + gx];
      if (v >= thresh) {
        wSum += v;
        xSum += ((gx + 0.5) / gw) * v;
        ySum += ((gy + 0.5) / gh) * v;
      }
    }
  }

  const cx = wSum > 0 ? Math.max(0, Math.min(1, xSum / wSum)) : 0.5;
  const cy = wSum > 0 ? Math.max(0, Math.min(1, ySum / wSum)) : 0.5;
  const halfW = Math.max(16, Math.round(w * 0.2));
  const halfH = Math.max(16, Math.round(h * 0.2));
  const px = Math.round(cx * w);
  const py = Math.round(cy * h);
  const x0 = Math.max(1, px - halfW);
  const y0 = Math.max(1, py - halfH);
  const x1 = Math.min(w - 2, px + halfW);
  const y1 = Math.min(h - 2, py + halfH);
  const areaRatio = ((x1 - x0) * (y1 - y0)) / Math.max(1, w * h);
  return { cx, cy, x0, y0, x1, y1, areaRatio };
}

export async function analyzeImageInBrowser(
  file: Blob,
  settings: SessionSettings
): Promise<BrowserAnalysisOutput> {
  const bitmap = await createImageBitmap(file);
  const origW = bitmap.width;
  const origH = bitmap.height;

  try {
    // 1. Generate <= 480px JPEG thumbnail
    const thumbScale = Math.min(1, THUMB_MAX_SIDE / Math.max(origW, origH));
    const tw = Math.max(16, Math.round(origW * thumbScale));
    const th = Math.max(16, Math.round(origH * thumbScale));
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tCtx = thumbCanvas.getContext("2d");
    if (!tCtx) throw new Error("Canvas 2D tidak tersedia di browser.");
    tCtx.drawImage(bitmap, 0, 0, tw, th);
    const thumbBlob = await canvasToJpegBlob(thumbCanvas, 0.82);

    // 2. Working luminance array (<= 512px) for fast deterministic CV extraction
    const workScale = Math.min(1, WORKING_MAX_SIDE / Math.max(origW, origH));
    const ww = Math.max(32, Math.round(origW * workScale));
    const wh = Math.max(32, Math.round(origH * workScale));
    const workCanvas = document.createElement("canvas");
    workCanvas.width = ww;
    workCanvas.height = wh;
    const wCtx = workCanvas.getContext("2d", { willReadFrequently: true });
    if (!wCtx) throw new Error("Canvas 2D tidak tersedia di browser.");
    wCtx.drawImage(bitmap, 0, 0, ww, wh);
    const pixels = wCtx.getImageData(0, 0, ww, wh).data;

    const n = ww * wh;
    const gray = new Float32Array(n);
    const hist256 = new Uint32Array(256);
    const hist64 = new Array<number>(64).fill(0);
    let lumaSum = 0;
    let lumaSqSum = 0;
    let clippedCount = 0;
    let darkCount = 0;

    for (let i = 0, p = 0; i < n; i++, p += 4) {
      // ITU-R BT.601 luma matching cv2.COLOR_RGB2GRAY
      const yVal = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
      gray[i] = yVal;
      const bin = Math.min(255, Math.max(0, Math.round(yVal)));
      hist256[bin]++;
      hist64[bin >> 2]++;
      lumaSum += yVal;
      lumaSqSum += yVal * yVal;
      if (yVal > 250) clippedCount++;
      if (yVal < 40) darkCount++;
    }

    const meanLuma = lumaSum / n;
    const stdLuma = Math.sqrt(Math.max(0, lumaSqSum / n - meanLuma * meanLuma));
    const p05 = percentileFromHist(hist256, n, 5);
    const p50 = percentileFromHist(hist256, n, 50);
    const p95 = percentileFromHist(hist256, n, 95);
    const pctClipped = clippedCount / n;
    const pctDark = darkCount / n;

    let entropy = 0;
    for (let i = 0; i < 256; i++) {
      if (hist256[i] > 0) {
        const pr = hist256[i] / n;
        entropy -= pr * Math.log2(pr);
      }
    }

    const subj = locateSubjectSaliency(gray, ww, wh);
    const globalSharp = computeSharpnessMetrics(gray, ww, wh, 1, 1, ww - 2, wh - 2);
    const subjSharp = computeSharpnessMetrics(gray, ww, wh, subj.x0, subj.y0, subj.x1, subj.y1);

    const offsetCenter = Math.hypot(subj.cx - 0.5, subj.cy - 0.5);
    const offsetThirds = Math.min(
      ...RULE_OF_THIRDS_POINTS.map(([tx, ty]) => Math.hypot(subj.cx - tx, subj.cy - ty))
    );

    const noiseEst = computeImmerkaerNoise(gray, ww, wh);
    const blockiness = computeJpegBlockiness(gray, ww, wh);

    // High-frequency proxy normalized from Tenengrad energy
    const hfRatio = Math.min(0.65, Math.sqrt(globalSharp.tenengrad) / 220);

    const features: Record<string, number> = {
      laplacian_var_global: Number(globalSharp.lapVar.toFixed(2)),
      laplacian_var_subject: Number(subjSharp.lapVar.toFixed(2)),
      tenengrad_global: Number(globalSharp.tenengrad.toFixed(2)),
      tenengrad_subject: Number(subjSharp.tenengrad.toFixed(2)),
      high_freq_ratio: Number(hfRatio.toFixed(4)),
      mean_luminance: Number(meanLuma.toFixed(2)),
      std_luminance: Number(stdLuma.toFixed(2)),
      p05_luminance: p05,
      p50_luminance: p50,
      p95_luminance: p95,
      pct_clipped_highlights: Number(pctClipped.toFixed(4)),
      pct_dark_pixels: Number(pctDark.toFixed(4)),
      dynamic_range: p95 - p05,
      hist_entropy: Number(entropy.toFixed(3)),
      subject_cx: Number(subj.cx.toFixed(4)),
      subject_cy: Number(subj.cy.toFixed(4)),
      subject_offset_center: Number(offsetCenter.toFixed(4)),
      subject_offset_thirds: Number(offsetThirds.toFixed(4)),
      has_detected_face: 0,
      subject_area_ratio: Number(subj.areaRatio.toFixed(4)),
      noise_estimate: Number(noiseEst.toFixed(2)),
      jpeg_blockiness: Number(blockiness.toFixed(3)),
      resolution_mp: Number(((origW * origH) / 1_000_000).toFixed(2)),
      min_dimension: Math.min(origW, origH),
    };

    const evaluation = evaluateFeatures(features, settings.thresholds, settings.compositionMode);
    const exifSummary = await extractExifSummary(file);

    return {
      width: origW,
      height: origH,
      fileSize: file.size,
      exifSummary,
      thumbBlob,
      features,
      histogram: hist64,
      evaluation,
      modelVersion: "browser_cv_v2_local",
    };
  } finally {
    bitmap.close();
  }
}
