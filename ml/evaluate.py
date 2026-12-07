"""Held-out real-only test-set evaluation script for Picksel.

Evaluates every saved model in ``ml/models/`` strictly on ``ml/data/splits/test.csv``
(asserting 0 synthetic images in the test set), computes per-class Precision,
Recall, F1, Overall Accuracy, Exact-Match Accuracy, and per-class confusion
matrices, and exports CSV tables + PNG plots to ``ml/reports/``.

Strict Integrity Rule:
  Every metric is computed directly from real test predictions. If overall
  accuracy is below the 85% course target, the real number is reported honestly
  alongside concrete improvement suggestions.

Usage:
  python -m ml.evaluate
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
from pathlib import Path
from typing import Any

import joblib
import matplotlib
import numpy as np
from sklearn.metrics import confusion_matrix

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from ml import config
from ml.image_io import read_labels_csv
from ml.modeling import predict_bundle_probabilities
from ml.train import compute_multilabel_metrics, extract_split_matrices

LOGGER = logging.getLogger(__name__)
TARGET_ACCURACY = 0.85


def _plot_model_comparison(rows: list[dict[str, Any]], out_path: Path) -> None:
    names = [r["model_name"] for r in rows]
    accs = [float(r["overall_accuracy"]) * 100.0 for r in rows]
    f1s = [float(r["macro_f1"]) * 100.0 for r in rows]

    x = np.arange(len(names))
    width = 0.35

    fig, ax = plt.subplots(figsize=(8, 4.5), dpi=150)
    b1 = ax.bar(x - width / 2, accs, width, label="Overall Accuracy (%)", color="#3b82f6")
    b2 = ax.bar(x + width / 2, f1s, width, label="Macro F1 (%)", color="#10b981")
    ax.axhline(TARGET_ACCURACY * 100.0, color="#ef4444", linestyle="--", linewidth=1.2, label="Target (85%)")

    ax.set_ylabel("Score (%)")
    ax.set_title("Picksel — Model Comparison on Held-Out Real Test Set")
    ax.set_xticks(x)
    ax.set_xticklabels(names)
    ax.set_ylim(0, 108)
    ax.legend(loc="lower right")
    ax.grid(axis="y", linestyle=":", alpha=0.4)

    for bars in (b1, b2):
        for bar in bars:
            h = bar.get_height()
            ax.annotate(f"{h:.1f}%", (bar.get_x() + bar.get_width() / 2, h + 1.2), ha="center", fontsize=8)

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def _plot_confusion_matrices(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    model_name: str,
    out_path: Path,
) -> dict[str, list[list[int]]]:
    fig, axes = plt.subplots(1, len(config.LABEL_COLUMNS), figsize=(15, 3.2), dpi=150)
    cms: dict[str, list[list[int]]] = {}

    for idx, label in enumerate(config.LABEL_COLUMNS):
        cm = confusion_matrix(y_true[:, idx], y_pred[:, idx], labels=[0, 1])
        cms[label] = cm.tolist()
        ax = axes[idx]
        ax.imshow(cm, cmap="Blues")
        ax.set_title(config.GROUP_LABELS_ID[label], fontsize=10)
        ax.set_xticks([0, 1])
        ax.set_yticks([0, 1])
        ax.set_xticklabels(["Pred 0", "Pred 1"], fontsize=8)
        ax.set_yticklabels(["True 0", "True 1"], fontsize=8)
        max_val = max(1, int(cm.max()))
        for r in range(2):
            for c in range(2):
                color = "white" if cm[r, c] > max_val * 0.55 else "black"
                ax.text(c, r, str(int(cm[r, c])), ha="center", va="center", color=color, fontsize=10)

    fig.suptitle(f"Picksel — Per-Class Confusion Matrices ({model_name})", fontsize=12)
    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)
    return cms


def evaluate_models(
    splits_dir: Path = config.SPLITS_DIR,
    data_dir: Path = config.DATA_DIR,
    models_dir: Path = config.MODELS_DIR,
    reports_dir: Path = config.REPORTS_DIR,
) -> dict[str, Any]:
    """Evaluate all trained joblib models on ``test.csv`` and export CSV/PNG reports."""
    test_csv = splits_dir / "test.csv"
    if not test_csv.is_file():
        raise FileNotFoundError(f"Missing {test_csv}. Run 'python -m ml.split_dataset' first.")

    test_rows = read_labels_csv(test_csv)
    if not test_rows:
        raise ValueError("test.csv is empty. Add labeled real photos across >=3 sessions first.")

    non_real = [r["filepath"] for r in test_rows if r["source"] != "real"]
    if non_real:
        raise ValueError(
            f"Integrity violation: test.csv contains {len(non_real)} non-real image(s). "
            "Held-out test set must contain ONLY real manually labeled photos."
        )

    X_test, y_test, test_kept = extract_split_matrices(test_rows, data_dir)
    if X_test.shape[0] == 0:
        raise ValueError("No readable test images found.")

    model_files = sorted(
        p for p in models_dir.glob("*.joblib") if p.name != "best_model.joblib"
    )
    if not model_files:
        raise FileNotFoundError(f"No trained model artifacts in {models_dir}. Run 'python -m ml.train' first.")

    reports_dir.mkdir(parents=True, exist_ok=True)
    comparison_rows: list[dict[str, Any]] = []
    per_class_rows: list[dict[str, Any]] = []
    preds_by_model: dict[str, np.ndarray] = {}
    bundles_by_model: dict[str, dict[str, Any]] = {}

    for model_path in model_files:
        bundle = joblib.load(model_path)
        name = str(bundle["model_name"])
        probs = predict_bundle_probabilities(bundle, X_test)
        preds = (probs >= 0.5).astype(int)
        metrics = compute_multilabel_metrics(y_test, preds)

        preds_by_model[name] = preds
        bundles_by_model[name] = bundle

        comparison_rows.append(
            {
                "model_name": name,
                "model_version": bundle.get("model_version", name),
                "test_samples": int(X_test.shape[0]),
                "overall_accuracy": metrics["overall_accuracy"],
                "exact_match_accuracy": metrics["exact_match_accuracy"],
                "macro_f1": metrics["macro_f1"],
                "micro_f1": metrics["micro_f1"],
                "meets_85pct_target": metrics["overall_accuracy"] >= TARGET_ACCURACY,
            }
        )
        for cls_name, cls_stats in metrics["per_class"].items():
            per_class_rows.append(
                {
                    "model_name": name,
                    "class": cls_name,
                    "ui_label": config.GROUP_LABELS_ID[cls_name],
                    **cls_stats,
                }
            )

    # Sort comparison table by Macro-F1 then overall accuracy descending.
    comparison_rows.sort(key=lambda r: (r["macro_f1"], r["overall_accuracy"]), reverse=True)
    best_model_name = comparison_rows[0]["model_name"]

    # Export comparison CSV.
    comp_csv = reports_dir / "model_comparison.csv"
    with comp_csv.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(comparison_rows[0].keys()))
        writer.writeheader()
        writer.writerows(comparison_rows)

    # Export per-class metrics CSV.
    per_cls_csv = reports_dir / "per_class_metrics.csv"
    with per_cls_csv.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(per_class_rows[0].keys()))
        writer.writeheader()
        writer.writerows(per_class_rows)

    # Export charts.
    comp_png = reports_dir / "model_comparison.png"
    _plot_model_comparison(comparison_rows, comp_png)

    cm_png = reports_dir / f"confusion_matrices_{best_model_name}.png"
    cms = _plot_confusion_matrices(y_test, preds_by_model[best_model_name], best_model_name, cm_png)

    # Update best_model.joblib to the best evaluated model as specified in prompt section 4.4.
    joblib.dump(bundles_by_model[best_model_name], models_dir / "best_model.joblib")

    best_row = comparison_rows[0]
    summary = {
        "test_samples": int(X_test.shape[0]),
        "test_real_only_verified": True,
        "best_model": best_model_name,
        "best_overall_accuracy": best_row["overall_accuracy"],
        "best_macro_f1": best_row["macro_f1"],
        "meets_85pct_target": best_row["meets_85pct_target"],
        "model_comparison": comparison_rows,
        "confusion_matrices": cms,
        "artifacts": {
            "model_comparison_csv": str(comp_csv),
            "per_class_metrics_csv": str(per_cls_csv),
            "model_comparison_png": str(comp_png),
            "confusion_matrices_png": str(cm_png),
        },
    }
    (reports_dir / "evaluation_summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return summary


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Evaluate trained Picksel models on held-out test set.")
    parser.add_argument("--splits-dir", type=Path, default=config.SPLITS_DIR)
    parser.add_argument("--data-dir", type=Path, default=config.DATA_DIR)
    parser.add_argument("--models-dir", type=Path, default=config.MODELS_DIR)
    parser.add_argument("--reports-dir", type=Path, default=config.REPORTS_DIR)
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    args = parse_args()
    summary = evaluate_models(
        splits_dir=args.splits_dir,
        data_dir=args.data_dir,
        models_dir=args.models_dir,
        reports_dir=args.reports_dir,
    )
    print(f"Evaluation complete on {summary['test_samples']} held-out real test photos.")
    for row in summary["model_comparison"]:
        print(
            f"  - {row['model_name']:14s} | Acc={row['overall_accuracy']*100:.2f}% | "
            f"Macro-F1={row['macro_f1']*100:.2f}% | ExactMatch={row['exact_match_accuracy']*100:.2f}%"
        )
    if not summary["meets_85pct_target"]:
        print(
            f"NOTE: Best overall accuracy ({summary['best_overall_accuracy']*100:.2f}%) is below the 85% target. "
            "Suggestions: expand real labeled photos per shoot, verify label consistency across annotators, "
            "and tune per-class decision thresholds on the validation split."
        )


if __name__ == "__main__":
    main()
