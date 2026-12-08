import {
  DEFECT_CATEGORIES,
  DEFAULT_THRESHOLDS,
  type CompositionMode,
  type DefectCategory,
  type GroupKey,
  type ThresholdSettings,
} from "../types";

function sigmoid(x: number): number {
  const clamped = Math.max(-30, Math.min(30, x));
  return 1 / (1 + Math.exp(-clamped));
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export interface EvaluatedResult {
  probabilities: Record<DefectCategory, number>;
  flags: Record<DefectCategory, boolean>;
  primaryCategory: Exclude<GroupKey, "all">;
  reasons: Record<string, string>;
}

/**
 * Pure TypeScript mirror of ml/baseline.py + ml/features.py explanations.
 * Runs in < 0.05ms per photo so slider/composition changes re-analyze 500+
 * photos instantaneously without re-decoding images.
 */
export function evaluateFeatures(
  features: Record<string, number>,
  thresholds: ThresholdSettings = DEFAULT_THRESHOLDS,
  compositionMode: CompositionMode = "center"
): EvaluatedResult {
  const lapSub = features.laplacian_var_subject ?? 0;
  const tenSub = features.tenengrad_subject ?? 0;
  const hfRatio = features.high_freq_ratio ?? 0.2;

  const pLap = sigmoid((110 - lapSub) / 35);
  const pTen = sigmoid((650 - tenSub) / 250);
  const pHf = sigmoid((0.18 - hfRatio) / 0.05);
  const pBlur = clamp01(0.5 * pLap + 0.35 * pTen + 0.15 * pHf);

  let pOff = 0;
  if (compositionMode === "free") {
    pOff = 0;
  } else if (compositionMode === "thirds") {
    const offsetThirds = features.subject_offset_thirds ?? 0;
    pOff = sigmoid((offsetThirds - 0.18) / 0.045);
  } else {
    const offsetCenter = features.subject_offset_center ?? 0;
    pOff = sigmoid((offsetCenter - 0.24) / 0.055);
  }

  const noise = features.noise_estimate ?? 0;
  const block = features.jpeg_blockiness ?? 1;
  const minDim = features.min_dimension ?? 1000;
  const pNoise = sigmoid((noise - 8.5) / 2.5);
  const pBlock = sigmoid((block - 1.28) / 0.12);
  const pLowRes = sigmoid((420 - minDim) / 80);
  const pPoor = clamp01(Math.max(pNoise, pBlock, 0.85 * pLowRes));

  const clipped = features.pct_clipped_highlights ?? 0;
  const meanLuma = features.mean_luminance ?? 128;
  const p95 = features.p95_luminance ?? 220;
  const pClip = sigmoid((clipped - 0.06) / 0.025);
  const pBright = sigmoid((meanLuma - 185) / 18);
  const pP95 = sigmoid((p95 - 246) / 5);
  const pOver = clamp01(0.55 * pClip + 0.35 * pBright + 0.1 * pP95);

  const dark = features.pct_dark_pixels ?? 0;
  const p50 = features.p50_luminance ?? 128;
  const pDark = sigmoid((dark - 0.42) / 0.1);
  const pLowLuma = sigmoid((72 - meanLuma) / 16);
  const pP50 = sigmoid((60 - p50) / 15);
  const pUnder = clamp01(0.5 * pDark + 0.35 * pLowLuma + 0.15 * pP50);

  const probabilities: Record<DefectCategory, number> = {
    blur: Number(pBlur.toFixed(4)),
    off_center: Number(pOff.toFixed(4)),
    poor_quality: Number(pPoor.toFixed(4)),
    overexposed: Number(pOver.toFixed(4)),
    underexposed: Number(pUnder.toFixed(4)),
  };

  const flags: Record<DefectCategory, boolean> = {
    blur: probabilities.blur >= thresholds.blur,
    off_center:
      compositionMode === "free" ? false : probabilities.off_center >= thresholds.off_center,
    poor_quality: probabilities.poor_quality >= thresholds.poor_quality,
    overexposed: probabilities.overexposed >= thresholds.overexposed,
    underexposed: probabilities.underexposed >= thresholds.underexposed,
  };

  const active = DEFECT_CATEGORIES.filter((cat) => flags[cat]);
  const primaryCategory: Exclude<GroupKey, "all"> =
    active.length === 0
      ? "bagus"
      : active.reduce((best, cur) => (probabilities[cur] > probabilities[best] ? cur : best), active[0]);

  const reasons = buildIndonesianReasons(features, probabilities, flags, compositionMode);
  return { probabilities, flags, primaryCategory, reasons };
}

export function buildIndonesianReasons(
  features: Record<string, number>,
  probabilities: Record<DefectCategory, number>,
  flags: Record<DefectCategory, boolean>,
  compositionMode: CompositionMode
): Record<string, string> {
  const reasons: Record<string, string> = {};

  if (flags.blur) {
    reasons.blur = `Ketajaman area subjek rendah (Laplacian ${(features.laplacian_var_subject ?? 0).toFixed(
      1
    )}, Tenengrad ${(features.tenengrad_subject ?? 0).toFixed(0)}; skor ${(probabilities.blur * 100).toFixed(0)}%).`;
  }

  if (flags.off_center && compositionMode !== "free") {
    const dist =
      compositionMode === "thirds"
        ? (features.subject_offset_thirds ?? 0)
        : (features.subject_offset_center ?? 0);
    const refLabel = compositionMode === "thirds" ? "titik Rule of Thirds" : "pusat bingkai";
    reasons.off_center = `Posisi subjek menjauh dari ${refLabel} (offset ${dist.toFixed(2)}, koordinat ${(
      features.subject_cx ?? 0.5
    ).toFixed(2)}, ${(features.subject_cy ?? 0.5).toFixed(2)}).`;
  }

  if (flags.poor_quality) {
    reasons.poor_quality = `Noise sensor atau kompresi berat terdeteksi (noise ${(
      features.noise_estimate ?? 0
    ).toFixed(1)}, blok JPEG ${(features.jpeg_blockiness ?? 1).toFixed(2)}, resolusi ${(
      features.resolution_mp ?? 0
    ).toFixed(2)} MP).`;
  }

  if (flags.overexposed) {
    reasons.overexposed = `${((features.pct_clipped_highlights ?? 0) * 100).toFixed(
      1
    )}% piksel highlight terpotong (>250) dengan rata-rata luminansi ${(
      features.mean_luminance ?? 0
    ).toFixed(1)}/255.`;
  }

  if (flags.underexposed) {
    reasons.underexposed = `${((features.pct_dark_pixels ?? 0) * 100).toFixed(
      1
    )}% piksel berada di area gelap (<40) dengan rata-rata luminansi ${(
      features.mean_luminance ?? 0
    ).toFixed(1)}/255.`;
  }

  if (Object.keys(reasons).length === 0) {
    reasons.bagus = `Ketajaman terjaga (Laplacian subjek ${(
      features.laplacian_var_subject ?? 0
    ).toFixed(1)}) dan eksposur seimbang (luminansi ${(features.mean_luminance ?? 0).toFixed(1)}/255).`;
  }

  return reasons;
}
