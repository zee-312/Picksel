"""Leakage-free train/val/test dataset splitter for Picksel.

Enforces three strict academic-integrity and anti-leakage rules:
  1. The held-out TEST set contains ONLY ``real``, manually labeled photos
     (never synthetic). The VAL set also contains only ``real`` photos so
     hyperparameter and threshold tuning reflect real-world performance.
  2. Splitting is grouped by ``session_id`` with a fixed random seed so burst
     shots from the same photo shoot never straddle train/val/test.
  3. Synthetic photos are assigned ONLY to ``train`` and ONLY when their
     ``session_id`` and ``parent_image`` belong to ``train``. Synthetic photos
     derived from ``val`` or ``test`` photos are automatically excluded.

Usage:
  python -m ml.split_dataset --seed 42
"""

from __future__ import annotations

import argparse
import json
import logging
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np

from ml import config
from ml.image_io import read_labels_csv, write_labels_csv_atomic

LOGGER = logging.getLogger(__name__)


def _validate_rows(
    rows: list[dict[str, str]],
    data_dir: Path,
    check_files: bool,
) -> tuple[list[dict[str, str]], int]:
    """Validate label schema and optionally drop rows whose image file is missing."""
    valid: list[dict[str, str]] = []
    missing_count = 0

    for idx, row in enumerate(rows, start=2):
        filepath = row["filepath"]
        if not filepath:
            raise ValueError(f"Row {idx}: empty 'filepath'.")
        source = row["source"]
        if source not in config.VALID_SOURCES:
            raise ValueError(f"Row {idx} ({filepath}): invalid source '{source}'. Expected {config.VALID_SOURCES}.")
        for col in config.LABEL_COLUMNS:
            if row[col] not in ("0", "1"):
                raise ValueError(f"Row {idx} ({filepath}): label '{col}' must be '0' or '1', got '{row[col]}'.")

        if check_files and not (data_dir / filepath).is_file():
            LOGGER.warning("Skipping missing image referenced in labels.csv: %s", data_dir / filepath)
            missing_count += 1
            continue

        valid.append(row)

    return valid, missing_count


def _row_label_vector(row: dict[str, str]) -> np.ndarray:
    """Return a 6-element vector: 5 defect labels + 1 'bagus' (all-zero) indicator."""
    defects = [int(row[col]) for col in config.LABEL_COLUMNS]
    is_good = 1 if sum(defects) == 0 else 0
    return np.array(defects + [is_good], dtype=np.float64)


def _assign_real_sessions(
    real_rows: list[dict[str, str]],
    test_size: float,
    val_size: float,
    seed: int,
) -> tuple[dict[str, list[dict[str, str]]], dict[str, set[str]], list[str]]:
    """Deterministically assign entire real ``session_id`` groups to train/val/test."""
    warnings_list: list[str] = []
    split_names = ("train", "val", "test")
    split_rows: dict[str, list[dict[str, str]]] = {s: [] for s in split_names}
    split_sessions: dict[str, set[str]] = {s: set() for s in split_names}

    if not real_rows:
        warnings_list.append("No real photos found in labels.csv; all splits are empty.")
        return split_rows, split_sessions, warnings_list

    # Group real rows by session_id.
    sessions_map: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in real_rows:
        sid = row["session_id"] or "default_session"
        sessions_map[sid].append(row)

    session_ids = sorted(sessions_map.keys())
    rng = np.random.default_rng(seed)
    # Generate deterministic tie-breaker ranks per session before sorting by size.
    tie_breaker = {sid: float(rng.random()) for sid in session_ids}
    ordered_sessions = sorted(
        session_ids,
        key=lambda sid: (-len(sessions_map[sid]), tie_breaker[sid]),
    )

    num_sessions = len(ordered_sessions)
    if num_sessions < 3:
        warnings_list.append(
            f"Only {num_sessions} distinct real session_id(s) found. At least 3 sessions are "
            "required to populate train, val, and test without session leakage."
        )

    train_ratio = 1.0 - test_size - val_size
    if train_ratio <= 0.0:
        raise ValueError(f"test_size ({test_size}) + val_size ({val_size}) must be < 1.0.")
    target_ratios = {"train": train_ratio, "val": val_size, "test": test_size}

    total_real = len(real_rows)
    total_label_vec = sum((_row_label_vector(r) for r in real_rows), np.zeros(len(config.LABEL_COLUMNS) + 1))

    target_counts = {s: total_real * target_ratios[s] for s in split_names}
    target_labels = {s: total_label_vec * target_ratios[s] for s in split_names}

    current_counts = {s: 0.0 for s in split_names}
    current_labels = {s: np.zeros_like(total_label_vec) for s in split_names}

    for idx, sid in enumerate(ordered_sessions):
        group_rows = sessions_map[sid]
        group_size = float(len(group_rows))
        group_vec = sum((_row_label_vector(r) for r in group_rows), np.zeros_like(total_label_vec))

        remaining_sessions = num_sessions - idx
        empty_splits = [s for s in split_names if len(split_sessions[s]) == 0]

        # If we have >= 3 sessions total, guarantee every split gets at least 1 session.
        if num_sessions >= 3 and len(empty_splits) == remaining_sessions:
            candidates = empty_splits
        else:
            candidates = list(split_names)

        # Pick the split that minimizes squared normalized error against target
        # photo counts and per-class label counts.
        best_split = candidates[0]
        best_score = float("inf")
        for cand in candidates:
            new_count = current_counts[cand] + group_size
            count_err = ((new_count - target_counts[cand]) / max(1.0, target_counts[cand])) ** 2

            new_labels = current_labels[cand] + group_vec
            denom = np.maximum(1.0, target_labels[cand])
            label_err = float(np.mean(((new_labels - target_labels[cand]) / denom) ** 2))

            score = count_err + label_err
            if score < best_score:
                best_score = score
                best_split = cand

        split_rows[best_split].extend(group_rows)
        split_sessions[best_split].add(sid)
        current_counts[best_split] += group_size
        current_labels[best_split] += group_vec

    # Warn honestly if any class has zero real examples in test.
    if split_rows["test"]:
        for col in config.LABEL_COLUMNS:
            test_pos = sum(int(r[col]) for r in split_rows["test"])
            if test_pos == 0:
                warnings_list.append(
                    f"Held-out test set has 0 real positive examples for '{col}'. "
                    "Add more labeled real photos across multiple sessions for reliable evaluation."
                )

    return split_rows, split_sessions, warnings_list


def verify_no_leakage(
    train_rows: list[dict[str, str]],
    val_rows: list[dict[str, str]],
    test_rows: list[dict[str, str]],
) -> dict[str, Any]:
    """Run hard anti-leakage checks across train, val, and test rows."""
    test_synthetic = sum(1 for r in test_rows if r["source"] != "real")
    val_synthetic = sum(1 for r in val_rows if r["source"] != "real")

    train_sessions = {r["session_id"] for r in train_rows if r["session_id"]}
    val_sessions = {r["session_id"] for r in val_rows if r["session_id"]}
    test_sessions = {r["session_id"] for r in test_rows if r["session_id"]}

    session_overlap = sorted(
        (train_sessions & val_sessions) | (train_sessions & test_sessions) | (val_sessions & test_sessions)
    )

    val_test_paths = {r["filepath"] for r in val_rows} | {r["filepath"] for r in test_rows}
    parent_overlap = sorted(
        {
            r["parent_image"]
            for r in train_rows
            if r["parent_image"] and r["parent_image"] in val_test_paths
        }
    )

    checks = {
        "test_real_only": test_synthetic == 0,
        "val_real_only": val_synthetic == 0,
        "zero_session_overlap": len(session_overlap) == 0,
        "zero_parent_image_overlap": len(parent_overlap) == 0,
        "test_synthetic_count": test_synthetic,
        "val_synthetic_count": val_synthetic,
        "overlapping_sessions": session_overlap,
        "overlapping_parent_images": parent_overlap,
    }
    return checks


def split_dataset(
    labels_csv: Path = config.LABELS_CSV_PATH,
    data_dir: Path = config.DATA_DIR,
    splits_dir: Path = config.SPLITS_DIR,
    seed: int = config.RANDOM_SEED,
    test_size: float = 0.20,
    val_size: float = 0.15,
    check_files: bool = True,
) -> dict[str, Any]:
    """Create leakage-free train/val/test CSV splits and metadata JSON."""
    if not (0.0 < test_size < 1.0) or not (0.0 < val_size < 1.0) or (test_size + val_size >= 1.0):
        raise ValueError("test_size and val_size must be in (0, 1) and sum to < 1.0.")

    raw_rows = read_labels_csv(labels_csv)
    valid_rows, missing_files = _validate_rows(raw_rows, data_dir=data_dir, check_files=check_files)

    real_rows = [r for r in valid_rows if r["source"] == "real"]
    synthetic_rows = [r for r in valid_rows if r["source"] == "synthetic"]

    split_rows, split_sessions, warnings_list = _assign_real_sessions(
        real_rows=real_rows,
        test_size=test_size,
        val_size=val_size,
        seed=seed,
    )

    train_real_paths = {r["filepath"] for r in split_rows["train"]}
    val_test_paths = {r["filepath"] for r in split_rows["val"]} | {r["filepath"] for r in split_rows["test"]}

    included_synthetic = 0
    excluded_synthetic = 0
    for srow in synthetic_rows:
        sid = srow["session_id"] or "default_session"
        parent = srow["parent_image"]
        parent_safe = (not parent) or (parent in train_real_paths and parent not in val_test_paths)
        session_safe = sid in split_sessions["train"] and sid not in split_sessions["val"] and sid not in split_sessions["test"]

        if session_safe and parent_safe:
            split_rows["train"].append(srow)
            included_synthetic += 1
        else:
            excluded_synthetic += 1

    if excluded_synthetic > 0:
        LOGGER.info(
            "Excluded %d synthetic photo(s) whose session_id or parent_image belongs to val/test (anti-leakage).",
            excluded_synthetic,
        )

    # Sort deterministically within each split before writing.
    for split_name in ("train", "val", "test"):
        split_rows[split_name].sort(key=lambda r: (r["source"], r["session_id"], r["filepath"]))

    leakage = verify_no_leakage(split_rows["train"], split_rows["val"], split_rows["test"])
    if not (
        leakage["test_real_only"]
        and leakage["val_real_only"]
        and leakage["zero_session_overlap"]
        and leakage["zero_parent_image_overlap"]
    ):
        raise RuntimeError(f"Anti-leakage verification failed: {leakage}")

    splits_dir.mkdir(parents=True, exist_ok=True)
    for split_name in ("train", "val", "test"):
        write_labels_csv_atomic(splits_dir / f"{split_name}.csv", split_rows[split_name])

    metadata: dict[str, Any] = {
        "seed": seed,
        "test_size_target": test_size,
        "val_size_target": val_size,
        "total_valid_rows": len(valid_rows),
        "skipped_missing_files": missing_files,
        "included_synthetic_in_train": included_synthetic,
        "excluded_synthetic_anti_leakage": excluded_synthetic,
        "counts": {
            name: {
                "total": len(split_rows[name]),
                "real": sum(1 for r in split_rows[name] if r["source"] == "real"),
                "synthetic": sum(1 for r in split_rows[name] if r["source"] == "synthetic"),
                "sessions": sorted(split_sessions[name]),
            }
            for name in ("train", "val", "test")
        },
        "leakage_checks": leakage,
        "warnings": warnings_list,
    }

    meta_path = splits_dir / "split_metadata.json"
    meta_path.write_text(json.dumps(metadata, indent=2, ensure_ascii=False), encoding="utf-8")
    return metadata


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Create leakage-free train/val/test splits for Picksel.")
    parser.add_argument("--labels-csv", type=Path, default=config.LABELS_CSV_PATH)
    parser.add_argument("--data-dir", type=Path, default=config.DATA_DIR)
    parser.add_argument("--splits-dir", type=Path, default=config.SPLITS_DIR)
    parser.add_argument("--seed", type=int, default=config.RANDOM_SEED)
    parser.add_argument("--test-size", type=float, default=0.20)
    parser.add_argument("--val-size", type=float, default=0.15)
    parser.add_argument(
        "--skip-file-check",
        action="store_true",
        help="Do not verify that image files exist on disk.",
    )
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    args = parse_args()
    meta = split_dataset(
        labels_csv=args.labels_csv,
        data_dir=args.data_dir,
        splits_dir=args.splits_dir,
        seed=args.seed,
        test_size=args.test_size,
        val_size=args.val_size,
        check_files=not args.skip_file_check,
    )
    c = meta["counts"]
    print(
        f"Split complete (seed={meta['seed']}) | "
        f"train={c['train']['total']} (real={c['train']['real']}, syn={c['train']['synthetic']}) | "
        f"val={c['val']['total']} (real={c['val']['real']}) | "
        f"test={c['test']['total']} (real={c['test']['real']}) | "
        f"excluded_syn={meta['excluded_synthetic_anti_leakage']}"
    )
    for warning in meta["warnings"]:
        print(f"WARNING: {warning}")


if __name__ == "__main__":
    main()
