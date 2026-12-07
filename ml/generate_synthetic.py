"""Deterministic synthetic degradation generator for Picksel.

Takes clean ("Bagus") real photographs and generates realistic technical
degradations across all 5 defect categories plus optional multi-label
combinations:
  1. blur         -> Gaussian defocus blur + linear motion blur
  2. overexposed  -> Exposure gain + bright gamma lift (highlight clipping)
  3. underexposed -> Exposure attenuation + shadow crushing
  4. off_center   -> Subject-aware asymmetric crop pushing subject near border
  5. poor_quality -> Sensor noise + aggressive low-quality JPEG compression

Safety & Anti-Leakage Rules:
  - Never modifies or deletes original photos in ``ml/data/raw/``.
  - Every synthetic photo inherits its parent's ``session_id`` and records
    ``parent_image`` so ``ml/split_dataset.py`` can guarantee zero leakage.
  - Idempotent CSV updates: re-running updates/skips matching synthetic rows
    instead of duplicating them.

Usage:
  python -m ml.generate_synthetic --seed 42
  python -m ml.generate_synthetic --input-dir ml/data/raw/good_shoot --seed 42
"""

from __future__ import annotations

import argparse
import hashlib
import io
import logging
from pathlib import Path
from typing import Callable

import cv2
import numpy as np
from PIL import Image

from ml import config
from ml.image_io import (
    CorruptImageError,
    find_subject_center_normalized,
    infer_session_id,
    iter_images,
    load_image_rgb,
    read_labels_csv,
    to_relative_posix,
    write_labels_csv_atomic,
)

LOGGER = logging.getLogger(__name__)


def apply_gaussian_blur(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Apply resolution-scaled Gaussian defocus blur."""
    h, w = rgb.shape[:2]
    min_dim = min(h, w)
    # Scale kernel proportionally so blur is noticeable on both 512px and 12MP photos.
    base_radius = max(3, int(round(min_dim * float(rng.uniform(0.015, 0.032)))))
    ksize = base_radius * 2 + 1
    ksize = min(ksize, 91)
    sigma = float(rng.uniform(0.28, 0.45)) * ksize
    return cv2.GaussianBlur(rgb, (ksize, ksize), sigmaX=sigma, sigmaY=sigma)


def apply_motion_blur(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Apply linear camera/subject motion blur at a random angle."""
    h, w = rgb.shape[:2]
    min_dim = min(h, w)
    ksize = max(9, int(round(min_dim * float(rng.uniform(0.025, 0.055)))))
    if ksize % 2 == 0:
        ksize += 1
    ksize = min(ksize, 81)

    kernel = np.zeros((ksize, ksize), dtype=np.float32)
    kernel[ksize // 2, :] = 1.0
    angle = float(rng.uniform(0.0, 180.0))
    center = (ksize / 2.0, ksize / 2.0)
    rot_matrix = cv2.getRotationMatrix2D(center, angle, 1.0)
    kernel = cv2.warpAffine(kernel, rot_matrix, (ksize, ksize))
    kernel_sum = float(kernel.sum())
    if kernel_sum > 0:
        kernel /= kernel_sum
    else:
        kernel[ksize // 2, ksize // 2] = 1.0

    return cv2.filter2D(rgb, -1, kernel)


def apply_overexposure(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Simulate overexposure with gain lift, bright gamma, and clipped highlights."""
    img = rgb.astype(np.float32) / 255.0
    gamma = float(rng.uniform(0.35, 0.55))
    gain = float(rng.uniform(1.25, 1.55))
    lift = float(rng.uniform(0.08, 0.18))
    bright = np.clip((np.power(np.clip(img, 0.0, 1.0), gamma) * gain) + lift, 0.0, 1.0)
    return (bright * 255.0).round().astype(np.uint8)


def apply_underexposure(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Simulate underexposure with dark gamma and attenuated luminance."""
    img = rgb.astype(np.float32) / 255.0
    gamma = float(rng.uniform(1.85, 2.55))
    scale = float(rng.uniform(0.28, 0.45))
    dark = np.clip(np.power(np.clip(img, 0.0, 1.0), gamma) * scale, 0.0, 1.0)
    return (dark * 255.0).round().astype(np.uint8)


def apply_off_center_crop(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Shift the main subject toward an extreme corner/edge via asymmetric cropping.

    Detects the subject centroid first (face or saliency) and chooses a crop
    window (60%–72% of original dimensions) that pushes the subject near one of
    the four edges/corners rather than center or rule-of-thirds intersections.
    """
    h, w = rgb.shape[:2]
    if h < 64 or w < 64:
        return rgb.copy()

    cx_norm, cy_norm, _ = find_subject_center_normalized(rgb)
    subj_x = cx_norm * w
    subj_y = cy_norm * h

    crop_ratio = float(rng.uniform(0.58, 0.70))
    cw = max(32, int(round(w * crop_ratio)))
    ch = max(32, int(round(h * crop_ratio)))

    # Place the subject near ~8-14% from one edge of the cropped window.
    place_left = bool(rng.integers(0, 2))
    place_top = bool(rng.integers(0, 2))
    edge_frac_x = float(rng.uniform(0.06, 0.14)) if place_left else float(rng.uniform(0.86, 0.94))
    edge_frac_y = float(rng.uniform(0.06, 0.14)) if place_top else float(rng.uniform(0.86, 0.94))

    x0 = int(round(subj_x - edge_frac_x * cw))
    y0 = int(round(subj_y - edge_frac_y * ch))

    # Clamp crop window inside the original frame; if clamping puts the subject
    # back near center, flip to the opposite extreme of the frame.
    x0 = int(np.clip(x0, 0, w - cw))
    y0 = int(np.clip(y0, 0, h - ch))

    new_cx = (subj_x - x0) / cw
    new_cy = (subj_y - y0) / ch
    if abs(new_cx - 0.5) < 0.25:
        x0 = 0 if subj_x < w / 2.0 else (w - cw)
    if abs(new_cy - 0.5) < 0.25:
        y0 = 0 if subj_y < h / 2.0 else (h - ch)

    cropped = rgb[y0 : y0 + ch, x0 : x0 + cw]
    # Keep original aspect scale by resizing back to source resolution.
    return cv2.resize(cropped, (w, h), interpolation=cv2.INTER_LINEAR)


def apply_poor_quality(rgb: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Simulate high-ISO sensor noise, resolution loss, and heavy JPEG compression."""
    h, w = rgb.shape[:2]
    # 1. Mild downscale-upscale to soften micro-detail like low-res exports.
    down_scale = float(rng.uniform(0.40, 0.60))
    small_w = max(32, int(round(w * down_scale)))
    small_h = max(32, int(round(h * down_scale)))
    degraded = cv2.resize(rgb, (small_w, small_h), interpolation=cv2.INTER_AREA)
    degraded = cv2.resize(degraded, (w, h), interpolation=cv2.INTER_LINEAR)

    # 2. Additive luminance & chroma Gaussian noise.
    noise_std = float(rng.uniform(22.0, 38.0))
    noise = rng.normal(0.0, noise_std, size=degraded.shape).astype(np.float32)
    noisy = np.clip(degraded.astype(np.float32) + noise, 0.0, 255.0).astype(np.uint8)

    # 3. Heavy JPEG compression artifacts (quality 8–18).
    jpeg_quality = int(rng.integers(8, 19))
    buf = io.BytesIO()
    Image.fromarray(noisy, mode="RGB").save(buf, format="JPEG", quality=jpeg_quality)
    buf.seek(0)
    with Image.open(buf) as compressed:
        return np.asarray(compressed.convert("RGB"), dtype=np.uint8)


# Single-defect degradation registry: variant_name -> (transform_fn, label_dict)
SINGLE_VARIANTS: dict[str, tuple[Callable[[np.ndarray, np.random.Generator], np.ndarray], dict[str, int]]] = {
    "blur_gaussian": (apply_gaussian_blur, {"blur": 1}),
    "blur_motion": (apply_motion_blur, {"blur": 1}),
    "overexposed": (apply_overexposure, {"overexposed": 1}),
    "underexposed": (apply_underexposure, {"underexposed": 1}),
    "off_center": (apply_off_center_crop, {"off_center": 1}),
    "poor_quality": (apply_poor_quality, {"poor_quality": 1}),
}

# Realistic multi-label combinations (co-occurring real-world camera failures).
COMBO_VARIANTS: list[
    tuple[str, list[Callable[[np.ndarray, np.random.Generator], np.ndarray]], dict[str, int]]
] = [
    (
        "combo_blur_underexposed",
        [apply_motion_blur, apply_underexposure],
        {"blur": 1, "underexposed": 1},
    ),
    (
        "combo_poor_overexposed",
        [apply_overexposure, apply_poor_quality],
        {"poor_quality": 1, "overexposed": 1},
    ),
    (
        "combo_blur_poor",
        [apply_gaussian_blur, apply_poor_quality],
        {"blur": 1, "poor_quality": 1},
    ),
]


def _make_source_slug(rel_path: str) -> str:
    """Create a collision-free filename stem prefix from a relative path."""
    stem = Path(rel_path).stem
    short_hash = hashlib.sha1(rel_path.encode("utf-8")).hexdigest()[:8]
    safe_stem = "".join(ch if (ch.isalnum() or ch in "-_") else "_" for ch in stem)
    return f"{safe_stem}_{short_hash}"


def _build_label_row(
    rel_filepath: str,
    session_id: str,
    parent_image: str,
    positive_labels: dict[str, int],
    scene_lighting: str = "",
    has_face: str = "",
    notes: str = "",
) -> dict[str, str]:
    row: dict[str, str] = {
        "filepath": rel_filepath,
        "source": "synthetic",
        "session_id": session_id,
        "parent_image": parent_image,
        "scene_lighting": scene_lighting,
        "has_face": has_face,
        "notes": notes,
    }
    for col in config.LABEL_COLUMNS:
        row[col] = str(int(positive_labels.get(col, 0)))
    return row


def _collect_clean_sources(
    labels_csv: Path,
    data_dir: Path,
    raw_dir: Path,
    input_dir: Path | None,
) -> list[dict[str, str]]:
    """Collect clean ('Bagus') real photos from either ``input_dir`` or ``labels.csv``."""
    sources: list[dict[str, str]] = []
    if input_dir is not None:
        for img_path in iter_images(input_dir):
            rel = to_relative_posix(img_path, data_dir)
            session_id = infer_session_id(img_path, raw_dir) if raw_dir.exists() else input_dir.name
            sources.append(
                {
                    "abs_path": str(img_path),
                    "rel_path": rel,
                    "session_id": session_id,
                    "scene_lighting": "",
                    "has_face": "",
                }
            )
        return sources

    existing_rows = read_labels_csv(labels_csv)
    for row in existing_rows:
        if row["source"] != "real":
            continue
        is_clean = all(int(row[col]) == 0 for col in config.LABEL_COLUMNS)
        if not is_clean:
            continue
        abs_path = data_dir / row["filepath"]
        if not abs_path.is_file():
            LOGGER.warning("Skipping missing source photo listed in labels.csv: %s", abs_path)
            continue
        sources.append(
            {
                "abs_path": str(abs_path),
                "rel_path": row["filepath"],
                "session_id": row["session_id"] or "default_session",
                "scene_lighting": row.get("scene_lighting", ""),
                "has_face": row.get("has_face", ""),
            }
        )
    return sources


def generate_synthetic_dataset(
    labels_csv: Path = config.LABELS_CSV_PATH,
    data_dir: Path = config.DATA_DIR,
    raw_dir: Path = config.RAW_DATA_DIR,
    output_dir: Path = config.SYNTHETIC_DATA_DIR,
    input_dir: Path | None = None,
    seed: int = config.RANDOM_SEED,
    variants: list[str] | None = None,
    combo_ratio: float = 0.35,
    overwrite: bool = False,
) -> dict[str, int]:
    """Generate synthetic degradations and update ``labels.csv`` idempotently.

    Returns a summary dictionary of generated, skipped, and failed counts.
    """
    selected_variants = variants or list(SINGLE_VARIANTS.keys())
    unknown = [v for v in selected_variants if v not in SINGLE_VARIANTS]
    if unknown:
        raise ValueError(f"Unknown synthetic variant(s): {unknown}. Valid: {list(SINGLE_VARIANTS.keys())}")

    output_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)

    sources = _collect_clean_sources(labels_csv, data_dir, raw_dir, input_dir)
    existing_rows = read_labels_csv(labels_csv)
    rows_by_path: dict[str, dict[str, str]] = {row["filepath"]: row for row in existing_rows}

    generated = 0
    skipped = 0
    failed = 0

    for src in sources:
        abs_path = Path(src["abs_path"])
        try:
            rgb = load_image_rgb(abs_path)
        except CorruptImageError as exc:
            LOGGER.warning("Skipping corrupt source photo: %s", exc)
            failed += 1
            continue

        slug = _make_source_slug(src["rel_path"])

        # 1. Generate single-category degradations.
        for variant_name in selected_variants:
            transform_fn, label_map = SINGLE_VARIANTS[variant_name]
            out_path = output_dir / f"{slug}__{variant_name}.jpg"
            rel_out = to_relative_posix(out_path, data_dir)

            if out_path.is_file() and not overwrite:
                # Ensure CSV stays synced even when file already exists.
                if rel_out not in rows_by_path:
                    rows_by_path[rel_out] = _build_label_row(
                        rel_filepath=rel_out,
                        session_id=src["session_id"],
                        parent_image=src["rel_path"],
                        positive_labels=label_map,
                        scene_lighting=src["scene_lighting"],
                        has_face=src["has_face"],
                        notes=f"synthetic:{variant_name}",
                    )
                skipped += 1
                continue

            degraded = transform_fn(rgb, rng)
            # Poor quality already encodes heavy JPEG; save crisp JPEG for all others.
            save_quality = 88 if variant_name != "poor_quality" else 75
            Image.fromarray(degraded, mode="RGB").save(out_path, format="JPEG", quality=save_quality)
            rows_by_path[rel_out] = _build_label_row(
                rel_filepath=rel_out,
                session_id=src["session_id"],
                parent_image=src["rel_path"],
                positive_labels=label_map,
                scene_lighting=src["scene_lighting"],
                has_face=src["has_face"],
                notes=f"synthetic:{variant_name}",
            )
            generated += 1

        # 2. Generate optional multi-label combination degradation.
        if combo_ratio > 0.0 and float(rng.random()) < combo_ratio:
            combo_idx = int(rng.integers(0, len(COMBO_VARIANTS)))
            combo_name, transforms, combo_labels = COMBO_VARIANTS[combo_idx]
            out_path = output_dir / f"{slug}__{combo_name}.jpg"
            rel_out = to_relative_posix(out_path, data_dir)

            if out_path.is_file() and not overwrite:
                if rel_out not in rows_by_path:
                    rows_by_path[rel_out] = _build_label_row(
                        rel_filepath=rel_out,
                        session_id=src["session_id"],
                        parent_image=src["rel_path"],
                        positive_labels=combo_labels,
                        scene_lighting=src["scene_lighting"],
                        has_face=src["has_face"],
                        notes=f"synthetic:{combo_name}",
                    )
                skipped += 1
            else:
                degraded = rgb.copy()
                for fn in transforms:
                    degraded = fn(degraded, rng)
                Image.fromarray(degraded, mode="RGB").save(out_path, format="JPEG", quality=85)
                rows_by_path[rel_out] = _build_label_row(
                    rel_filepath=rel_out,
                    session_id=src["session_id"],
                    parent_image=src["rel_path"],
                    positive_labels=combo_labels,
                    scene_lighting=src["scene_lighting"],
                    has_face=src["has_face"],
                    notes=f"synthetic:{combo_name}",
                )
                generated += 1

    ordered_rows = sorted(rows_by_path.values(), key=lambda r: (r["source"], r["filepath"]))
    write_labels_csv_atomic(labels_csv, ordered_rows)

    return {
        "source_photos": len(sources),
        "generated": generated,
        "skipped": skipped,
        "failed": failed,
        "total_csv_rows": len(ordered_rows),
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate synthetic degraded photos for Picksel.")
    parser.add_argument("--labels-csv", type=Path, default=config.LABELS_CSV_PATH)
    parser.add_argument("--data-dir", type=Path, default=config.DATA_DIR)
    parser.add_argument("--raw-dir", type=Path, default=config.RAW_DATA_DIR)
    parser.add_argument("--output-dir", type=Path, default=config.SYNTHETIC_DATA_DIR)
    parser.add_argument(
        "--input-dir",
        type=Path,
        default=None,
        help="Optional directory of clean photos (if omitted, reads clean real rows from labels.csv).",
    )
    parser.add_argument("--seed", type=int, default=config.RANDOM_SEED)
    parser.add_argument(
        "--variants",
        nargs="+",
        default=None,
        choices=list(SINGLE_VARIANTS.keys()),
        help="Subset of single degradations to generate (default: all 6).",
    )
    parser.add_argument(
        "--combo-ratio",
        type=float,
        default=0.35,
        help="Probability per clean photo of also generating a 2-label combination (0.0 disables).",
    )
    parser.add_argument("--overwrite", action="store_true", help="Regenerate existing synthetic files.")
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    args = parse_args()
    summary = generate_synthetic_dataset(
        labels_csv=args.labels_csv,
        data_dir=args.data_dir,
        raw_dir=args.raw_dir,
        output_dir=args.output_dir,
        input_dir=args.input_dir,
        seed=args.seed,
        variants=args.variants,
        combo_ratio=args.combo_ratio,
        overwrite=args.overwrite,
    )
    print(
        f"Synthetic generation complete | sources={summary['source_photos']} "
        f"generated={summary['generated']} skipped={summary['skipped']} "
        f"failed={summary['failed']} total_csv_rows={summary['total_csv_rows']}"
    )


if __name__ == "__main__":
    main()
