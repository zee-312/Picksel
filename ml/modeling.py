"""Shared multi-label model wrapper & inference helpers for Picksel.

Keeping the serializable wrapper in its own importable module (``ml.modeling``)
ensures ``joblib.load()`` always resolves cleanly from ``ml/evaluate.py``,
Jupyter notebooks, and the FastAPI backend.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin, clone
from sklearn.dummy import DummyClassifier

from ml import config
from ml.baseline import RuleBasedDetector
from ml.features import FEATURE_NAMES


class SafeMultiLabelClassifier(BaseEstimator, ClassifierMixin):
    """Fits one binary classifier per defect label, gracefully handling single-class labels.

    In small real-world datasets or CV folds, a rare defect label may occasionally
    have only 0s or only 1s in a fold; ``SafeMultiLabelClassifier`` falls back to
    a ``DummyClassifier`` for that specific label instead of crashing training.
    """

    def __init__(self, base_estimator: BaseEstimator) -> None:
        self.base_estimator = base_estimator
        self.estimators_: list[BaseEstimator] = []
        self.classes_per_label_: list[np.ndarray] = []

    def fit(self, X: np.ndarray, y: np.ndarray) -> "SafeMultiLabelClassifier":
        X_arr = np.asarray(X, dtype=np.float64)
        y_arr = np.asarray(y, dtype=int)
        self.estimators_ = []
        self.classes_per_label_ = []

        for col_idx in range(y_arr.shape[1]):
            y_col = y_arr[:, col_idx]
            unique_vals = np.unique(y_col)
            if len(unique_vals) < 2:
                est = DummyClassifier(strategy="constant", constant=int(unique_vals[0]))
            else:
                est = clone(self.base_estimator)
            est.fit(X_arr, y_col)
            self.estimators_.append(est)
            self.classes_per_label_.append(np.asarray(getattr(est, "classes_", unique_vals)))
        return self

    def predict_proba_matrix(self, X: np.ndarray, composition_mode: str = "center") -> np.ndarray:
        """Return an ``(N, 5)`` matrix of positive-class probabilities."""
        X_arr = np.asarray(X, dtype=np.float64)
        if X_arr.ndim == 1:
            X_arr = X_arr[None, :]
        n_samples = X_arr.shape[0]
        probs = np.zeros((n_samples, len(self.estimators_)), dtype=np.float64)

        for col_idx, (est, classes) in enumerate(zip(self.estimators_, self.classes_per_label_)):
            if hasattr(est, "predict_proba"):
                p = est.predict_proba(X_arr)
                if p.shape[1] == 1:
                    probs[:, col_idx] = 1.0 if int(classes[0]) == 1 else 0.0
                else:
                    pos_index = int(np.where(classes == 1)[0][0])
                    probs[:, col_idx] = p[:, pos_index]
            else:
                probs[:, col_idx] = est.predict(X_arr).astype(np.float64)

        # Composition mode "free" explicitly disables off_center flagging.
        if composition_mode == "free" and "off_center" in config.LABEL_COLUMNS:
            off_idx = config.LABEL_COLUMNS.index("off_center")
            probs[:, off_idx] = 0.0

        return np.clip(probs, 0.0, 1.0)


def predict_bundle_probabilities(
    bundle: dict[str, Any],
    X: np.ndarray,
    composition_mode: str = "center",
) -> np.ndarray:
    """Run inference on any saved Picksel model bundle (RuleBased, RF, SVM)."""
    model = bundle["model"]
    if isinstance(model, RuleBasedDetector):
        return model.predict_proba_matrix(X, composition_mode=composition_mode)

    probs = model.predict_proba_matrix(X, composition_mode=composition_mode)

    # For trained ML models, honor composition_mode="thirds" by recalibrating the
    # off_center probability with the interpretable thirds geometry when requested.
    if composition_mode == "thirds" and "off_center" in config.LABEL_COLUMNS:
        off_idx = config.LABEL_COLUMNS.index("off_center")
        rule = RuleBasedDetector(feature_names=bundle.get("feature_names", FEATURE_NAMES))
        rule_thirds = rule.predict_proba_matrix(X, composition_mode="thirds")[:, off_idx]
        # Blend learned model score with rule-of-thirds distance so switching modes responds smoothly.
        probs[:, off_idx] = np.clip(0.35 * probs[:, off_idx] + 0.65 * rule_thirds, 0.0, 1.0)
    elif composition_mode == "free" and "off_center" in config.LABEL_COLUMNS:
        off_idx = config.LABEL_COLUMNS.index("off_center")
        probs[:, off_idx] = 0.0

    return probs


def make_fallback_baseline_bundle() -> dict[str, Any]:
    """Return an in-memory baseline bundle used when no trained model artifact exists yet."""
    return {
        "model_name": "baseline_rule",
        "model_version": "baseline_rule_v1_fallback",
        "feature_names": list(FEATURE_NAMES),
        "label_columns": list(config.LABEL_COLUMNS),
        "seed": config.RANDOM_SEED,
        "model": RuleBasedDetector(feature_names=FEATURE_NAMES),
    }
