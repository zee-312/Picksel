"""Phase 3 pytest suite covering feature extraction, baseline, training, evaluation, and ethics."""

from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
from PIL import Image

from ml import config
from ml.baseline import RuleBasedDetector
from ml.dataset_report import generate_dataset_report
from ml.ethics_eval import run_ethics_evaluation
from ml.evaluate import evaluate_models
from ml.features import (
    FEATURE_NAMES,
    build_explanations_id,
    choose_primary_category,
    extract_features_with_context,
)
from ml.generate_synthetic import (
    apply_gaussian_blur,
    apply_off_center_crop,
    apply_overexposure,
    apply_poor_quality,
    apply_underexposure,
)
from ml.image_io import write_labels_csv_atomic
from ml.split_dataset import split_dataset
from ml.train import train_models


def _make_clean_scene(seed: int, width: int = 320, height: int = 240) -> np.ndarray:
    rng = np.random.default_rng(seed)
    base_val = int(rng.integers(105, 140))
    img = np.full((height, width, 3), base_val, dtype=np.uint8)
    # Soft natural gradient background.
    xs = np.linspace(base_val - 20, base_val + 20, width, dtype=np.float32)
    img[:, :, 0] = np.clip(xs[None, :], 0, 255).astype(np.uint8)
    img[:, :, 1] = np.clip(xs[None, :] * 0.96, 0, 255).astype(np.uint8)
    img[:, :, 2] = np.clip(xs[None, :] * 0.92, 0, 255).astype(np.uint8)

    # Crisp centered textured subject.
    cx, cy = width // 2 + int(rng.integers(-6, 7)), height // 2 + int(rng.integers(-6, 7))
    half = 42
    y0, y1 = max(0, cy - half), min(height, cy + half)
    x0, x1 = max(0, cx - half), min(width, cx + half)
    img[y0:y1, x0:x1] = (210, 80, 60)
    for y in range(y0 + 3, y1 - 3, 5):
        for x in range(x0 + 3, x1 - 3, 5):
            color = (18, 18, 18) if ((x + y) // 5) % 2 == 0 else (242, 242, 242)
            img[y : y + 3, x : x + 3] = color
    return img


def _save_jpeg(path: Path, rgb: np.ndarray, quality: int = 95) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb, mode="RGB").save(path, format="JPEG", quality=quality)


def test_feature_extraction_baseline_and_explanations() -> None:
    rng = np.random.default_rng(42)
    clean = _make_clean_scene(seed=10)
    blurry = apply_gaussian_blur(clean, rng)
    over = apply_overexposure(clean, rng)
    under = apply_underexposure(clean, rng)
    off = apply_off_center_crop(clean, rng)
    poor = apply_poor_quality(clean, rng)

    detector = RuleBasedDetector()

    c_ctx = extract_features_with_context(clean)
    assert len(c_ctx["vector"]) == len(FEATURE_NAMES)
    assert len(c_ctx["histogram"]) == 64

    c_probs = detector.predict_proba_row(c_ctx["vector"], composition_mode="center")
    b_probs = detector.predict_proba_row(extract_features_with_context(blurry)["vector"])
    o_probs = detector.predict_proba_row(extract_features_with_context(over)["vector"])
    u_probs = detector.predict_proba_row(extract_features_with_context(under)["vector"])
    f_probs = detector.predict_proba_row(extract_features_with_context(off)["vector"])
    p_probs = detector.predict_proba_row(extract_features_with_context(poor)["vector"])

    assert b_probs[config.LABEL_COLUMNS.index("blur")] > c_probs[config.LABEL_COLUMNS.index("blur")] + 0.25
    assert o_probs[config.LABEL_COLUMNS.index("overexposed")] > 0.65
    assert u_probs[config.LABEL_COLUMNS.index("underexposed")] > 0.65
    assert f_probs[config.LABEL_COLUMNS.index("off_center")] > c_probs[config.LABEL_COLUMNS.index("off_center")] + 0.25
    assert p_probs[config.LABEL_COLUMNS.index("poor_quality")] > c_probs[config.LABEL_COLUMNS.index("poor_quality")] + 0.15

    # Free mode forces off_center probability to 0.
    free_probs = detector.predict_proba_row(extract_features_with_context(off)["vector"], composition_mode="free")
    assert free_probs[config.LABEL_COLUMNS.index("off_center")] == 0.0

    # Explanations cite real measured numbers in Indonesian.
    probs_dict = {col: float(b_probs[i]) for i, col in enumerate(config.LABEL_COLUMNS)}
    flags_dict = {col: probs_dict[col] >= 0.5 for col in config.LABEL_COLUMNS}
    reasons = build_explanations_id(extract_features_with_context(blurry)["features"], probs_dict, flags_dict)
    assert "blur" in reasons
    assert "Laplacian" in reasons["blur"]
    assert choose_primary_category(probs_dict, flags_dict) == "blur"


def test_12mp_feature_extraction_under_one_second() -> None:
    # 4000 x 3000 = 12MP photo latency check.
    big = _make_clean_scene(seed=7, width=4000, height=3000)
    t0 = time.perf_counter()
    ctx = extract_features_with_context(big, orig_width=4000, orig_height=3000)
    elapsed = time.perf_counter() - t0
    assert ctx["features"]["resolution_mp"] == 12.0
    assert elapsed < 1.0, f"12MP feature extraction took {elapsed:.3f}s (target <= 1.0s)"


def test_end_to_end_train_evaluate_and_ethics_pipeline(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    splits_dir = data_dir / "splits"
    models_dir = tmp_path / "models"
    reports_dir = tmp_path / "reports"
    labels_csv = data_dir / "labels.csv"
    report_doc = tmp_path / "evaluation_for_report.md"

    rng = np.random.default_rng(42)
    rows: list[dict[str, object]] = []

    # Create 6 distinct sessions x 6 examples each (clean + 5 defects) = 36 images.
    for s_idx in range(1, 7):
        sid = f"shoot_{s_idx:02d}"
        clean = _make_clean_scene(seed=100 + s_idx)
        variants = [
            ("clean", clean, {}, "normal", "0"),
            ("blur", apply_gaussian_blur(clean, rng), {"blur": 1}, "normal", "0"),
            ("off", apply_off_center_crop(clean, rng), {"off_center": 1}, "normal", "1"),
            ("poor", apply_poor_quality(clean, rng), {"poor_quality": 1}, "normal", "0"),
            ("over", apply_overexposure(clean, rng), {"overexposed": 1}, "bright", "0"),
            ("under", apply_underexposure(clean, rng), {"underexposed": 1}, "dark", "1"),
        ]
        for v_name, img_arr, pos, lighting, has_face in variants:
            rel = f"raw/{sid}/{v_name}.jpg"
            _save_jpeg(data_dir / rel, img_arr)
            row: dict[str, object] = {
                "filepath": rel,
                "source": "real",
                "session_id": sid,
                "parent_image": "",
                "scene_lighting": lighting,
                "has_face": has_face,
                "notes": "",
            }
            for col in config.LABEL_COLUMNS:
                row[col] = pos.get(col, 0)
            rows.append(row)

    write_labels_csv_atomic(labels_csv, rows)
    split_dataset(labels_csv=labels_csv, data_dir=data_dir, splits_dir=splits_dir, seed=42)
    generate_dataset_report(
        labels_csv=labels_csv, splits_dir=splits_dir, output_path=reports_dir / "dataset_summary.md"
    )

    train_summary = train_models(
        splits_dir=splits_dir,
        data_dir=data_dir,
        models_dir=models_dir,
        seed=42,
        cv_folds=3,
    )
    assert (models_dir / "best_model.joblib").is_file()
    assert (models_dir / "baseline_rule.joblib").is_file()
    assert (models_dir / "random_forest.joblib").is_file()
    assert (models_dir / "svm_rbf.joblib").is_file()
    assert train_summary["selected_best_model"] in ("baseline_rule", "random_forest", "svm_rbf")

    eval_summary = evaluate_models(
        splits_dir=splits_dir,
        data_dir=data_dir,
        models_dir=models_dir,
        reports_dir=reports_dir,
    )
    assert eval_summary["test_real_only_verified"] is True
    assert (reports_dir / "model_comparison.csv").is_file()
    assert (reports_dir / "per_class_metrics.csv").is_file()
    assert (reports_dir / "model_comparison.png").is_file()
    assert Path(eval_summary["artifacts"]["confusion_matrices_png"]).is_file()
    assert eval_summary["best_overall_accuracy"] > 0.70

    ethics_res = run_ethics_evaluation(
        splits_dir=splits_dir,
        data_dir=data_dir,
        models_dir=models_dir,
        reports_dir=reports_dir,
        report_doc_path=report_doc,
    )
    assert (reports_dir / "subgroup_metrics.csv").is_file()
    assert (reports_dir / "subgroup_comparison.png").is_file()
    assert (reports_dir / "ethics_report.md").is_file()
    assert report_doc.is_file()
    doc_text = report_doc.read_text(encoding="utf-8")
    assert "Model Comparison (Held-Out Real Test Set)" in doc_text
    assert ethics_res["model_version"] in doc_text


def test_reproduce_notebook_is_valid_json() -> None:
    nb_path = config.NOTEBOOKS_DIR / "reproduce_evaluation.ipynb"
    assert nb_path.is_file()
    nb = json.loads(nb_path.read_text(encoding="utf-8"))
    assert nb["nbformat"] == 4
    assert len(nb["cells"]) >= 6
