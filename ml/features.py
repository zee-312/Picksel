"""Interpretable computer-vision feature extraction for Picksel.

Extracts sharpness, exposure, luminance histogram, subject composition, noise,
JPEG blockiness, and resolution features from RGB images. Also provides
Indonesian human-readable explanations citing the exact measured values behind
every AI flag.
"""

from __future__ import annotations

import math
from typing import Any

import cv2
import numpy as np

from ml import config
from ml.image_io import _detect_face_haar, _detect_saliency_center

# Fixed, ordered feature vector used by all ML models (Baseline, RF, SVM).
FEATURE_NAMES: tuple[str, ...] = (
    "laplacian_var_global",
    "laplacian_var_subject",
    "tenengrad_global",
    "tenengrad_subject",
    "high_freq_ratio",
    "mean_luminance",
    "std_luminance",
    "p05_luminance",
    "p50_luminance",
    "p95_luminance",
    "pct_clipped_highlights",
    "pct_dark_pixels",
    "dynamic_range",
    "hist_entropy",
    "subject_cx",
    "subject_cy",
    "subject_offset_center",
    "subject_offset_thirds",
    "has_detected_face",
    "subject_area_ratio",
    "noise_estimate",
    "jpeg_blockiness",
    "resolution_mp",
    "min_dimension",
)

RULE_OF_THIRDS_POINTS: tuple[tuple[float, float], ...] = (
    (1.0 / 3.0, 1.0 / 3.0),
    (2.0 / 3.0, 1.0 / 3.0),
    (1.0 / 3.0, 2.0 / 3.0),
    (2.0 / 3.0, 2.0 / 3.0),
)

# Working max edge keeps extraction <= ~150 ms even for 12MP+ photos while
# preserving sharpness and exposure signal.
ANALYSIS_MAX_SIDE = 1024


def _resize_for_analysis(rgb: np.ndarray, max_side: int = ANALYSIS_MAX_SIDE) -> np.ndarray:
    h, w = rgb.shape[:2]
    longest = max(h, w)
    if longest <= max_side:
        return rgb
    scale = max_side / float(longest)
    new_w = max(32, int(round(w * scale)))
    new_h = max(32, int(round(h * scale)))
    return cv2.resize(rgb, (new_w, new_h), interpolation=cv2.INTER_AREA)


def _laplacian_variance(gray: np.ndarray) -> float:
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def _tenengrad_score(gray: np.ndarray) -> float:
    gx = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
    return float(np.mean(gx * gx + gy * gy))


def _high_frequency_energy_ratio(gray: np.ndarray) -> float:
    """Measure fraction of FFT magnitude energy residing in high spatial frequencies."""
    small = cv2.resize(gray, (256, 256), interpolation=cv2.INTER_AREA).astype(np.float32)
    small -= float(small.mean())
    fft_shift = np.fft.fftshift(np.fft.fft2(small))
    mag = np.abs(fft_shift)
    total = float(mag.sum()) + 1e-6

    ys, xs = np.ogrid[:256, :256]
    dist = np.hypot(xs - 128.0, ys - 128.0)
    high_energy = float(mag[dist >= 40.0].sum())
    return high_energy / total


def _immerkaer_noise_estimate(gray: np.ndarray) -> float:
    """Fast local noise standard deviation estimate (Immerkaer, 1996)."""
    h, w = gray.shape[:2]
    if h < 8 or w < 8:
        return 0.0
    kernel = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], dtype=np.float32)
    conv = cv2.filter2D(gray.astype(np.float32), cv2.CV_32F, kernel)
    sigma = float(np.sum(np.abs(conv))) * math.sqrt(math.pi / 2.0) / (6.0 * (w - 2) * (h - 2))
    return sigma


def _jpeg_blockiness_score(gray: np.ndarray) -> float:
    """Estimate 8x8 JPEG block boundary artifacts relative to interior differences."""
    h, w = gray.shape[:2]
    if h < 24 or w < 24:
        return 1.0
    g = gray.astype(np.float32)
    # Horizontal & vertical absolute differences across adjacent pixels.
    dh = np.abs(g[:, 1:] - g[:, :-1])
    dv = np.abs(g[1:, :] - g[:-1, :])

    h_cols = np.arange(dh.shape[1])
    v_rows = np.arange(dv.shape[0])
    h_boundary = dh[:, (h_cols % 8) == 7]
    h_interior = dh[:, (h_cols % 8) != 7]
    v_boundary = dv[(v_rows % 8) == 7, :]
    v_interior = dv[(v_rows % 8) != 7, :]

    b_mean = 0.5 * (float(h_boundary.mean()) + float(v_boundary.mean()))
    i_mean = 0.5 * (float(h_interior.mean()) + float(v_interior.mean()))
    return float(b_mean / (i_mean + 1e-3))


def _locate_subject_roi(rgb: np.ndarray) -> tuple[tuple[int, int, int, int], float, float, float, str]:
    """Locate the main subject bounding box ``(x0, y0, x1, y1)`` and normalized center.

    Uses offline face detection first, falling back to spectral/gradient saliency.
    Returns ``(bbox_px, cx_norm, cy_norm, has_face_float, method_name)``.
    """
    h, w = rgb.shape[:2]
    face_box = _detect_face_haar(rgb)
    if face_box is not None:
        fx, fy, fw, fh = face_box
        cx = float(np.clip(fx + fw / 2.0, 0.0, 1.0))
        cy = float(np.clip(fy + fh / 2.0, 0.0, 1.0))
        x0 = max(0, int(round(fx * w)))
        y0 = max(0, int(round(fy * h)))
        x1 = min(w, max(x0 + 16, int(round((fx + fw) * w))))
        y1 = min(h, max(y0 + 16, int(round((fy + fh) * h))))
        return (x0, y0, x1, y1), cx, cy, 1.0, "face_haar"

    cx, cy = _detect_saliency_center(rgb)
    # Build a 35% bounding window around the salient centroid for subject sharpness.
    half_w = max(16, int(round(w * 0.18)))
    half_h = max(16, int(round(h * 0.18)))
    px = int(round(cx * w))
    py = int(round(cy * h))
    x0 = max(0, px - half_w)
    y0 = max(0, py - half_h)
    x1 = min(w, px + half_w)
    y1 = min(h, py + half_h)
    if x1 - x0 < 16:
        x0, x1 = 0, w
    if y1 - y0 < 16:
        y0, y1 = 0, h
    return (x0, y0, x1, y1), cx, cy, 0.0, "saliency"


def compute_luminance_histogram(rgb: np.ndarray, bins: int = 64) -> list[int]:
    """Compute a 64-bin luminance histogram suitable for frontend rendering."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    hist = cv2.calcHist([gray], [0], None, [bins], [0, 256]).flatten()
    return [int(v) for v in hist]


def extract_features_with_context(
    rgb: np.ndarray,
    orig_width: int | None = None,
    orig_height: int | None = None,
    histogram_bins: int = 64,
) -> dict[str, Any]:
    """Extract the full feature dictionary, subject metadata, and luminance histogram.

    Args:
        rgb: ``(H, W, 3)`` uint8 RGB array.
        orig_width: Original photo width before resizing (defaults to ``rgb.shape[1]``).
        orig_height: Original photo height before resizing (defaults to ``rgb.shape[0]``).
        histogram_bins: Number of histogram bins returned for UI plotting.
    """
    raw_h, raw_w = rgb.shape[:2]
    full_w = int(orig_width or raw_w)
    full_h = int(orig_height or raw_h)

    work_rgb = _resize_for_analysis(rgb, max_side=ANALYSIS_MAX_SIDE)
    work_h, work_w = work_rgb.shape[:2]
    gray = cv2.cvtColor(work_rgb, cv2.COLOR_RGB2GRAY)

    # 1. Subject detection (face -> saliency fallback) and subject ROI sharpness.
    (x0, y0, x1, y1), cx, cy, has_face, subject_method = _locate_subject_roi(work_rgb)
    subject_gray = gray[y0:y1, x0:x1]
    if subject_gray.size == 0:
        subject_gray = gray
    subject_area_ratio = float((x1 - x0) * (y1 - y0)) / float(max(1, work_w * work_h))

    lap_global = _laplacian_variance(gray)
    lap_subject = _laplacian_variance(subject_gray)
    ten_global = _tenengrad_score(gray)
    ten_subject = _tenengrad_score(subject_gray)
    hf_ratio = _high_frequency_energy_ratio(gray)

    # 2. Luminance & exposure statistics.
    mean_luma = float(gray.mean())
    std_luma = float(gray.std())
    p05, p50, p95 = (float(v) for v in np.percentile(gray, [5, 50, 95]))
    pct_clipped = float((gray > 250).mean())
    pct_dark = float((gray < 40).mean())
    dyn_range = float(p95 - p05)

    hist256 = cv2.calcHist([gray], [0], None, [256], [0, 256]).flatten()
    probs = hist256 / (float(hist256.sum()) + 1e-9)
    nonzero = probs[probs > 0]
    hist_entropy = float(-np.sum(nonzero * np.log2(nonzero)))

    # 3. Composition offsets (center & nearest rule-of-thirds intersection).
    offset_center = float(math.hypot(cx - 0.5, cy - 0.5))
    offset_thirds = float(min(math.hypot(cx - tx, cy - ty) for tx, ty in RULE_OF_THIRDS_POINTS))

    # 4. Quality, noise, JPEG blockiness, and resolution.
    noise_est = _immerkaer_noise_estimate(gray)
    blockiness = _jpeg_blockiness_score(gray)
    resolution_mp = float(full_w * full_h) / 1_000_000.0
    min_dim = float(min(full_w, full_h))

    features: dict[str, float] = {
        "laplacian_var_global": lap_global,
        "laplacian_var_subject": lap_subject,
        "tenengrad_global": ten_global,
        "tenengrad_subject": ten_subject,
        "high_freq_ratio": hf_ratio,
        "mean_luminance": mean_luma,
        "std_luminance": std_luma,
        "p05_luminance": p05,
        "p50_luminance": p50,
        "p95_luminance": p95,
        "pct_clipped_highlights": pct_clipped,
        "pct_dark_pixels": pct_dark,
        "dynamic_range": dyn_range,
        "hist_entropy": hist_entropy,
        "subject_cx": cx,
        "subject_cy": cy,
        "subject_offset_center": offset_center,
        "subject_offset_thirds": offset_thirds,
        "has_detected_face": has_face,
        "subject_area_ratio": subject_area_ratio,
        "noise_estimate": noise_est,
        "jpeg_blockiness": blockiness,
        "resolution_mp": resolution_mp,
        "min_dimension": min_dim,
    }

    histogram = compute_luminance_histogram(work_rgb, bins=histogram_bins)
    return {
        "features": features,
        "vector": features_dict_to_vector(features),
        "subject_method": subject_method,
        "subject_bbox_norm": [x0 / work_w, y0 / work_h, (x1 - x0) / work_w, (y1 - y0) / work_h],
        "histogram": histogram,
        "width": full_w,
        "height": full_h,
    }


def features_dict_to_vector(features: dict[str, float]) -> np.ndarray:
    """Convert a feature dictionary into a 1D float64 vector matching ``FEATURE_NAMES``."""
    return np.array([float(features[name]) for name in FEATURE_NAMES], dtype=np.float64)


def build_explanations_id(
    features: dict[str, float],
    probabilities: dict[str, float],
    flags: dict[str, bool],
    composition_mode: str = "center",
) -> dict[str, str]:
    """Generate clear Indonesian explanations citing measured CV metrics per active flag."""
    reasons: dict[str, str] = {}

    if flags.get("blur", False):
        lap_s = features["laplacian_var_subject"]
        ten_s = features["tenengrad_subject"]
        reasons["blur"] = (
            f"Ketajaman area subjek rendah (Laplacian: {lap_s:.1f}, Tenengrad: {ten_s:.1f}; "
            f"probabilitas {probabilities['blur'] * 100:.0f}%)."
        )

    if flags.get("off_center", False) and composition_mode != "free":
        if composition_mode == "thirds":
            dist = features["subject_offset_thirds"]
            ref_name = "titik Rule of Thirds"
        else:
            dist = features["subject_offset_center"]
            ref_name = "pusat bingkai"
        src_text = "wajah" if features["has_detected_face"] >= 0.5 else "area subjek utama"
        reasons["off_center"] = (
            f"Posisi {src_text} menjauh dari {ref_name} "
            f"(offset {dist:.2f}, koordinat subjek {features['subject_cx']:.2f}, {features['subject_cy']:.2f})."
        )

    if flags.get("poor_quality", False):
        noise = features["noise_estimate"]
        block = features["jpeg_blockiness"]
        mp = features["resolution_mp"]
        reasons["poor_quality"] = (
            f"Terdeteksi degradasi kualitas (estimasi noise: {noise:.1f}, "
            f"artefak kompresi JPEG: {block:.2f}, resolusi: {mp:.2f} MP)."
        )

    if flags.get("overexposed", False):
        clipped_pct = features["pct_clipped_highlights"] * 100.0
        mean_luma = features["mean_luminance"]
        reasons["overexposed"] = (
            f"Foto terlalu terang: {clipped_pct:.1f}% piksel highlight terpotong (>250) "
            f"dengan rata-rata luminansi {mean_luma:.1f}/255."
        )

    if flags.get("underexposed", False):
        dark_pct = features["pct_dark_pixels"] * 100.0
        mean_luma = features["mean_luminance"]
        reasons["underexposed"] = (
            f"Foto terlalu gelap: {dark_pct:.1f}% piksel berada di area gelap (<40) "
            f"dengan rata-rata luminansi {mean_luma:.1f}/255."
        )

    if not reasons:
        reasons["bagus"] = (
            f"Ketajaman baik (Laplacian subjek: {features['laplacian_var_subject']:.1f}), "
            f"eksposur seimbang (luminansi rata-rata: {features['mean_luminance']:.1f}/255), "
            f"dan komposisi terjaga."
        )

    return reasons


def choose_primary_category(
    probabilities: dict[str, float],
    flags: dict[str, bool],
) -> str:
    """Choose the primary display group: highest-probability active flag, or ``bagus``."""
    active = [label for label in config.LABEL_COLUMNS if flags.get(label, False)]
    if not active:
        return "bagus"
    return max(active, key=lambda label: float(probabilities.get(label, 0.0)))
