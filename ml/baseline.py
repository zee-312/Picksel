"""Explainable rule-based multi-label baseline detector for Picksel.

Uses transparent photography heuristics on extracted features to compute smooth
probabilities in ``[0, 1]`` for each of the 5 defect categories:
  - blur
  - off_center
  - poor_quality
  - overexposed
  - underexposed

Serves two roles:
  1. Honest baseline model in Phase 3 model comparison (Baseline vs RF vs SVM).
  2. Built-in offline fallback in the backend if a trained ML artifact has not
     been generated yet on real photos.
"""

from __future__ import annotations

import math
from typing import Iterable

import numpy as np

from ml import config
from ml.features import FEATURE_NAMES


def _sigmoid(x: float) -> float:
    x_clamped = max(-30.0, min(30.0, float(x)))
    return 1.0 / (1.0 + math.exp(-x_clamped))


class RuleBasedDetector:
    """Scikit-learn-compatible rule-based multi-label baseline classifier."""

    def __init__(self, feature_names: Iterable[str] = FEATURE_NAMES) -> None:
        self.feature_names = tuple(feature_names)
        self._idx = {name: i for i, name in enumerate(self.feature_names)}
        self.label_columns = config.LABEL_COLUMNS

    def fit(self, X: np.ndarray, y: np.ndarray | None = None) -> "RuleBasedDetector":
        """No-op fit for sklearn API compatibility."""
        return self

    def predict_proba_row(self, row: np.ndarray, composition_mode: str = "center") -> np.ndarray:
        """Compute 5 calibrated defect probabilities for a single feature vector."""
        f = lambda name: float(row[self._idx[name]])  # noqa: E731

        # 1. Blur: low subject Laplacian variance and low Tenengrad gradient energy.
        lap_sub = f("laplacian_var_subject")
        ten_sub = f("tenengrad_subject")
        hf_ratio = f("high_freq_ratio")
        p_lap = _sigmoid((110.0 - lap_sub) / 35.0)
        p_ten = _sigmoid((650.0 - ten_sub) / 250.0)
        p_hf = _sigmoid((0.18 - hf_ratio) / 0.05)
        p_blur = float(np.clip(0.50 * p_lap + 0.35 * p_ten + 0.15 * p_hf, 0.0, 1.0))

        # 2. Off-Center: depends on user-selected composition mode.
        if composition_mode == "free":
            p_off = 0.0
        elif composition_mode == "thirds":
            offset = f("subject_offset_thirds")
            p_off = _sigmoid((offset - 0.18) / 0.045)
        else:
            offset = f("subject_offset_center")
            p_off = _sigmoid((offset - 0.24) / 0.055)

        # 3. Poor Quality: high sensor noise, high JPEG blockiness, or very low resolution.
        noise = f("noise_estimate")
        block = f("jpeg_blockiness")
        min_dim = f("min_dimension")
        p_noise = _sigmoid((noise - 8.5) / 2.5)
        p_block = _sigmoid((block - 1.28) / 0.12)
        p_lowres = _sigmoid((420.0 - min_dim) / 80.0)
        p_poor = float(np.clip(max(p_noise, p_block, 0.85 * p_lowres), 0.0, 1.0))

        # 4. Overexposed: high % clipped highlights (>250) and high mean luminance.
        clipped = f("pct_clipped_highlights")
        mean_luma = f("mean_luminance")
        p95 = f("p95_luminance")
        p_clip = _sigmoid((clipped - 0.06) / 0.025)
        p_bright = _sigmoid((mean_luma - 185.0) / 18.0)
        p_p95 = _sigmoid((p95 - 246.0) / 5.0)
        p_over = float(np.clip(0.55 * p_clip + 0.35 * p_bright + 0.10 * p_p95, 0.0, 1.0))

        # 5. Underexposed: high % dark pixels (<40) and low mean luminance.
        dark = f("pct_dark_pixels")
        p50 = f("p50_luminance")
        p_dark = _sigmoid((dark - 0.42) / 0.10)
        p_low_luma = _sigmoid((72.0 - mean_luma) / 16.0)
        p_p50 = _sigmoid((60.0 - p50) / 15.0)
        p_under = float(np.clip(0.50 * p_dark + 0.35 * p_low_luma + 0.15 * p_p50, 0.0, 1.0))

        return np.array([p_blur, p_off, p_poor, p_over, p_under], dtype=np.float64)

    def predict_proba_matrix(self, X: np.ndarray, composition_mode: str = "center") -> np.ndarray:
        """Return an ``(N, 5)`` array of positive-class probabilities."""
        arr = np.asarray(X, dtype=np.float64)
        if arr.ndim == 1:
            arr = arr[None, :]
        return np.vstack([self.predict_proba_row(row, composition_mode=composition_mode) for row in arr])

    def predict(
        self,
        X: np.ndarray,
        thresholds: dict[str, float] | None = None,
        composition_mode: str = "center",
    ) -> np.ndarray:
        probs = self.predict_proba_matrix(X, composition_mode=composition_mode)
        th = thresholds or config.DEFAULT_THRESHOLDS
        th_vec = np.array([float(th.get(c, 0.5)) for c in self.label_columns], dtype=np.float64)
        return (probs >= th_vec[None, :]).astype(int)
