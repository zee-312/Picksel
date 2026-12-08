"""Phase 2 pytest suite for Picksel dataset tooling.

All tests run strictly inside pytest's isolated ``tmp_path`` so ``ml/data/raw/``
and ``ml/data/labels.csv`` are never modified or polluted with fake data.
"""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

from ml import config
from ml.dataset_report import generate_dataset_report
from ml.generate_synthetic import generate_synthetic_dataset
from ml.image_io import (
    CorruptImageError,
    find_subject_center_normalized,
    load_image_rgb,
    read_labels_csv,
    write_labels_csv_atomic,
)
from ml.label_helper import create_server
from ml.split_dataset import split_dataset


def _make_sharp_centered_photo(width: int = 320, height: int = 240) -> np.ndarray:
    """Create a mid-tone textured test image with a crisp high-contrast centered subject."""
    img = np.full((height, width, 3), 128, dtype=np.uint8)
    # Soft background gradient.
    xs = np.linspace(95, 145, width, dtype=np.float32)
    img[:, :, 0] = xs[None, :]
    img[:, :, 1] = xs[None, :]
    img[:, :, 2] = xs[None, :]

    # Crisp high-contrast textured square subject right at the center.
    cx, cy = width // 2, height // 2
    half = 38
    y0, y1 = cy - half, cy + half
    x0, x1 = cx - half, cx + half
    img[y0:y1, x0:x1] = (230, 60, 40)
    # High-frequency checkerboard detail inside the subject so Laplacian variance is high.
    for y in range(y0 + 4, y1 - 4, 6):
        for x in range(x0 + 4, x1 - 4, 6):
            if ((x + y) // 6) % 2 == 0:
                img[y : y + 4, x : x + 4] = (20, 20, 20)
            else:
                img[y : y + 4, x : x + 4] = (245, 245, 245)
    return img


def _save_rgb_jpeg(path: Path, rgb: np.ndarray, quality: int = 95) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb, mode="RGB").save(path, format="JPEG", quality=quality)


def _laplacian_var(rgb: np.ndarray) -> float:
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


# ---------------------------------------------------------------------------
# 1. image_io tests
# ---------------------------------------------------------------------------
def test_image_io_valid_exif_and_corrupt_handling(tmp_path: Path) -> None:
    # Valid JPEG with EXIF Orientation=6 (rotate 90 deg CW: 120x80 becomes 80x120).
    rotated_path = tmp_path / "exif_rotated.jpg"
    pil_img = Image.fromarray(np.full((80, 120, 3), 120, dtype=np.uint8), mode="RGB")
    exif = pil_img.getexif()
    exif[274] = 6  # Orientation tag: Rotate 90 CW
    pil_img.save(rotated_path, format="JPEG", exif=exif.tobytes())

    loaded = load_image_rgb(rotated_path)
    assert loaded.shape == (120, 80, 3)

    # Corrupt file raises CorruptImageError cleanly.
    corrupt_path = tmp_path / "corrupt.jpg"
    corrupt_path.write_bytes(b"not-a-valid-jpeg-file")
    with pytest.raises(CorruptImageError):
        load_image_rgb(corrupt_path)

    # Unsupported extension raises CorruptImageError.
    txt_path = tmp_path / "notes.txt"
    txt_path.write_text("hello", encoding="utf-8")
    with pytest.raises(CorruptImageError):
        load_image_rgb(txt_path)


def test_atomic_labels_csv_roundtrip(tmp_path: Path) -> None:
    csv_path = tmp_path / "labels.csv"
    rows = [
        {
            "filepath": "raw/s1/a.jpg",
            "source": "real",
            "session_id": "s1",
            "parent_image": "",
            "blur": 1,
            "off_center": 0,
            "poor_quality": 0,
            "overexposed": 0,
            "underexposed": 0,
            "scene_lighting": "normal",
            "has_face": "0",
            "notes": "handheld",
        }
    ]
    write_labels_csv_atomic(csv_path, rows)
    loaded = read_labels_csv(csv_path)
    assert len(loaded) == 1
    assert loaded[0]["filepath"] == "raw/s1/a.jpg"
    assert loaded[0]["blur"] == "1"
    assert loaded[0]["notes"] == "handheld"


# ---------------------------------------------------------------------------
# 2. generate_synthetic tests
# ---------------------------------------------------------------------------
def test_synthetic_generator_physical_effects_idempotency_and_determinism(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    raw_dir = data_dir / "raw"
    syn_dir = data_dir / "synthetic"
    labels_csv = data_dir / "labels.csv"

    clean_rgb = _make_sharp_centered_photo()
    src_path = raw_dir / "session_alpha" / "good_01.jpg"
    _save_rgb_jpeg(src_path, clean_rgb)
    orig_bytes = src_path.read_bytes()

    write_labels_csv_atomic(
        labels_csv,
        [
            {
                "filepath": "raw/session_alpha/good_01.jpg",
                "source": "real",
                "session_id": "session_alpha",
                "parent_image": "",
                "blur": 0,
                "off_center": 0,
                "poor_quality": 0,
                "overexposed": 0,
                "underexposed": 0,
                "scene_lighting": "normal",
                "has_face": "0",
                "notes": "",
            }
        ],
    )

    summary = generate_synthetic_dataset(
        labels_csv=labels_csv,
        data_dir=data_dir,
        raw_dir=raw_dir,
        output_dir=syn_dir,
        seed=42,
        combo_ratio=1.0,
    )
    assert summary["source_photos"] == 1
    assert summary["generated"] == 7  # 6 single variants + 1 combo
    assert summary["failed"] == 0
    assert src_path.read_bytes() == orig_bytes  # Original never modified.

    rows = read_labels_csv(labels_csv)
    syn_rows = [r for r in rows if r["source"] == "synthetic"]
    assert len(syn_rows) == 7

    # Every synthetic row inherits session_id and parent_image.
    for row in syn_rows:
        assert row["session_id"] == "session_alpha"
        assert row["parent_image"] == "raw/session_alpha/good_01.jpg"

    # Verify measurable physical degradations against clean source.
    clean_loaded = load_image_rgb(src_path)
    clean_lap = _laplacian_var(clean_loaded)
    clean_luma = float(cv2.cvtColor(clean_loaded, cv2.COLOR_RGB2GRAY).mean())

    by_note = {r["notes"]: r for r in syn_rows}
    gauss_rgb = load_image_rgb(data_dir / by_note["synthetic:blur_gaussian"]["filepath"])
    motion_rgb = load_image_rgb(data_dir / by_note["synthetic:blur_motion"]["filepath"])
    over_rgb = load_image_rgb(data_dir / by_note["synthetic:overexposed"]["filepath"])
    under_rgb = load_image_rgb(data_dir / by_note["synthetic:underexposed"]["filepath"])
    off_rgb = load_image_rgb(data_dir / by_note["synthetic:off_center"]["filepath"])
    poor_rgb = load_image_rgb(data_dir / by_note["synthetic:poor_quality"]["filepath"])

    assert _laplacian_var(gauss_rgb) < clean_lap * 0.4
    assert _laplacian_var(motion_rgb) < clean_lap * 0.5

    over_gray = cv2.cvtColor(over_rgb, cv2.COLOR_RGB2GRAY)
    assert float(over_gray.mean()) > clean_luma + 40.0
    assert float((over_gray > 250).mean()) > 0.05

    under_gray = cv2.cvtColor(under_rgb, cv2.COLOR_RGB2GRAY)
    assert float(under_gray.mean()) < clean_luma - 50.0
    assert float((under_gray < 40).mean()) > 0.50

    orig_cx, orig_cy, _ = find_subject_center_normalized(clean_loaded)
    off_cx, off_cy, _ = find_subject_center_normalized(off_rgb)
    orig_dist = float(np.hypot(orig_cx - 0.5, orig_cy - 0.5))
    off_dist = float(np.hypot(off_cx - 0.5, off_cy - 0.5))
    assert off_dist > orig_dist + 0.12

    # Poor quality adds substantial pixel error from noise + heavy JPEG blocking.
    mae = float(np.abs(poor_rgb.astype(np.float32) - clean_loaded.astype(np.float32)).mean())
    assert mae > 8.0

    # At least one multi-label combo row exists.
    combo_rows = [r for r in syn_rows if sum(int(r[c]) for c in config.LABEL_COLUMNS) >= 2]
    assert len(combo_rows) == 1

    # Re-running without overwrite is idempotent (no duplicate CSV rows).
    summary_rerun = generate_synthetic_dataset(
        labels_csv=labels_csv,
        data_dir=data_dir,
        raw_dir=raw_dir,
        output_dir=syn_dir,
        seed=42,
        combo_ratio=1.0,
        overwrite=False,
    )
    assert summary_rerun["generated"] == 0
    assert len(read_labels_csv(labels_csv)) == len(rows)

    # Determinism check: second directory with same seed produces identical bytes.
    data_dir_2 = tmp_path / "data2"
    src_path_2 = data_dir_2 / "raw" / "session_alpha" / "good_01.jpg"
    src_path_2.parent.mkdir(parents=True, exist_ok=True)
    src_path_2.write_bytes(orig_bytes)
    labels_csv_2 = data_dir_2 / "labels.csv"
    write_labels_csv_atomic(labels_csv_2, [r for r in rows if r["source"] == "real"])
    generate_synthetic_dataset(
        labels_csv=labels_csv_2,
        data_dir=data_dir_2,
        raw_dir=data_dir_2 / "raw",
        output_dir=data_dir_2 / "synthetic",
        seed=42,
        combo_ratio=1.0,
    )
    for row in syn_rows:
        f1 = (data_dir / row["filepath"]).read_bytes()
        f2 = (data_dir_2 / row["filepath"]).read_bytes()
        assert f1 == f2


# ---------------------------------------------------------------------------
# 3. label_helper HTTP server tests
# ---------------------------------------------------------------------------
def test_label_helper_server_workflow(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    raw_dir = data_dir / "raw"
    labels_csv = data_dir / "labels.csv"

    _save_rgb_jpeg(raw_dir / "shoot_1" / "p1.jpg", _make_sharp_centered_photo())
    _save_rgb_jpeg(raw_dir / "shoot_2" / "p2.jpg", _make_sharp_centered_photo())
    corrupt_file = raw_dir / "shoot_2" / "broken.jpg"
    corrupt_file.write_bytes(b"corrupt")

    server = create_server(data_dir=data_dir, raw_dir=raw_dir, labels_csv=labels_csv, host="127.0.0.1", port=0)
    port = server.server_port
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    try:
        # 1. Root page renders HTML.
        with opener.open(f"{base}/") as resp:
            assert resp.status == 200
            html = resp.read().decode("utf-8")
            assert "Picksel" in html

        # 2. /api/photos discovers all 3 files with inferred sessions.
        with opener.open(f"{base}/api/photos") as resp:
            data = json.loads(resp.read().decode("utf-8"))
        assert data["counts"]["total"] == 3
        assert data["counts"]["labeled"] == 0
        sessions_found = {p["filepath"]: p["session_id"] for p in data["photos"]}
        assert sessions_found["raw/shoot_1/p1.jpg"] == "shoot_1"
        assert sessions_found["raw/shoot_2/p2.jpg"] == "shoot_2"

        # 3. /api/image streams JPEG preview for valid image.
        q_valid = urllib.parse.urlencode({"path": "raw/shoot_1/p1.jpg"})
        with opener.open(f"{base}/api/image?{q_valid}") as resp:
            assert resp.status == 200
            assert resp.headers["Content-Type"] == "image/jpeg"
            assert resp.read(2) == b"\xff\xd8"  # JPEG SOI marker

        # 4. /api/image returns 422 cleanly for corrupt file.
        q_corrupt = urllib.parse.urlencode({"path": "raw/shoot_2/broken.jpg"})
        with pytest.raises(urllib.error.HTTPError) as exc_corrupt:
            opener.open(f"{base}/api/image?{q_corrupt}")
        assert exc_corrupt.value.code == 422

        # 5. /api/image blocks path traversal with 403.
        q_escape = urllib.parse.urlencode({"path": "../../outside.jpg"})
        with pytest.raises(urllib.error.HTTPError) as exc_escape:
            opener.open(f"{base}/api/image?{q_escape}")
        assert exc_escape.value.code == 403

        # 6. POST /api/label saves atomically and updates without duplicating rows.
        for blur_val in (1, 0):
            body = json.dumps(
                {
                    "filepath": "raw/shoot_1/p1.jpg",
                    "session_id": "shoot_1",
                    "labels": {
                        "blur": blur_val,
                        "off_center": 0,
                        "poor_quality": 0,
                        "overexposed": 1,
                        "underexposed": 0,
                    },
                    "scene_lighting": "bright",
                    "has_face": "1",
                    "notes": "outdoor harsh sun",
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                f"{base}/api/label",
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with opener.open(req) as resp:
                assert resp.status == 200
                result = json.loads(resp.read().decode("utf-8"))
                assert result["status"] == "saved"

        saved_rows = read_labels_csv(labels_csv)
        assert len(saved_rows) == 1
        assert saved_rows[0]["blur"] == "0"
        assert saved_rows[0]["overexposed"] == "1"
        assert saved_rows[0]["scene_lighting"] == "bright"
        assert saved_rows[0]["has_face"] == "1"
    finally:
        server.shutdown()
        server.server_close()


# ---------------------------------------------------------------------------
# 4. split_dataset & dataset_report tests
# ---------------------------------------------------------------------------
def test_split_dataset_zero_leakage_and_report_accuracy(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    raw_dir = data_dir / "raw"
    syn_dir = data_dir / "synthetic"
    splits_dir = data_dir / "splits"
    labels_csv = data_dir / "labels.csv"
    report_path = tmp_path / "reports" / "dataset_summary.md"

    base_rgb = _make_sharp_centered_photo(width=160, height=120)
    real_rows: list[dict[str, object]] = []

    # Build 5 distinct real sessions, each with 1 clean photo + 5 defective real photos.
    for s_idx in range(1, 6):
        sid = f"session_{s_idx:02d}"
        # Clean real photo
        clean_rel = f"raw/{sid}/clean.jpg"
        _save_rgb_jpeg(data_dir / clean_rel, base_rgb)
        real_rows.append(
            {
                "filepath": clean_rel,
                "source": "real",
                "session_id": sid,
                "parent_image": "",
                "blur": 0,
                "off_center": 0,
                "poor_quality": 0,
                "overexposed": 0,
                "underexposed": 0,
                "scene_lighting": "normal",
                "has_face": "1" if s_idx % 2 == 0 else "0",
                "notes": "",
            }
        )
        # One real photo per defect class in each session
        for label in config.LABEL_COLUMNS:
            rel = f"raw/{sid}/{label}.jpg"
            _save_rgb_jpeg(data_dir / rel, base_rgb)
            row = {
                "filepath": rel,
                "source": "real",
                "session_id": sid,
                "parent_image": "",
                "scene_lighting": "dark" if label == "underexposed" else "bright",
                "has_face": "0",
                "notes": "",
            }
            for col in config.LABEL_COLUMNS:
                row[col] = 1 if col == label else 0
            real_rows.append(row)

    write_labels_csv_atomic(labels_csv, real_rows)

    # Generate synthetic variants for ALL 5 sessions (including those that will land in val/test).
    generate_synthetic_dataset(
        labels_csv=labels_csv,
        data_dir=data_dir,
        raw_dir=raw_dir,
        output_dir=syn_dir,
        seed=42,
        variants=["blur_gaussian", "overexposed"],
        combo_ratio=0.0,
    )

    meta = split_dataset(
        labels_csv=labels_csv,
        data_dir=data_dir,
        splits_dir=splits_dir,
        seed=42,
        test_size=0.20,
        val_size=0.20,
    )

    train_rows = read_labels_csv(splits_dir / "train.csv")
    val_rows = read_labels_csv(splits_dir / "val.csv")
    test_rows = read_labels_csv(splits_dir / "test.csv")

    assert len(train_rows) > 0
    assert len(val_rows) > 0
    assert len(test_rows) > 0

    # Hard anti-leakage assertions.
    assert all(r["source"] == "real" for r in test_rows)
    assert all(r["source"] == "real" for r in val_rows)
    assert any(r["source"] == "synthetic" for r in train_rows)
    assert meta["excluded_synthetic_anti_leakage"] > 0

    train_s = {r["session_id"] for r in train_rows}
    val_s = {r["session_id"] for r in val_rows}
    test_s = {r["session_id"] for r in test_rows}
    assert train_s.isdisjoint(val_s)
    assert train_s.isdisjoint(test_s)
    assert val_s.isdisjoint(test_s)

    val_test_paths = {r["filepath"] for r in val_rows} | {r["filepath"] for r in test_rows}
    for row in train_rows:
        if row["parent_image"]:
            assert row["parent_image"] not in val_test_paths

    # Determinism check: running split again produces identical CSV files.
    first_test_text = (splits_dir / "test.csv").read_text(encoding="utf-8")
    first_train_text = (splits_dir / "train.csv").read_text(encoding="utf-8")
    split_dataset(
        labels_csv=labels_csv,
        data_dir=data_dir,
        splits_dir=splits_dir,
        seed=42,
        test_size=0.20,
        val_size=0.20,
    )
    assert (splits_dir / "test.csv").read_text(encoding="utf-8") == first_test_text
    assert (splits_dir / "train.csv").read_text(encoding="utf-8") == first_train_text

    # Generate report and verify exact numbers appear in dataset_summary.md.
    report_stats = generate_dataset_report(
        labels_csv=labels_csv,
        splits_dir=splits_dir,
        output_path=report_path,
    )
    assert report_stats["total"] == 40  # 30 real + 10 synthetic (5 sessions * 2 variants)
    assert report_stats["real"] == 30
    assert report_stats["synthetic"] == 10

    md = report_path.read_text(encoding="utf-8")
    assert "| Total labeled images | 40 |" in md
    assert "| Real photos (`source=real`) | 30 (75.0%) |" in md
    assert "| Synthetic photos (`source=synthetic`) | 10 (25.0%) |" in md
    assert "| Distinct real sessions (`session_id`) | 5 |" in md
    assert "| Test set contains real photos only | PASS | synthetic in test = 0 |" in md
    assert "| Zero `session_id` overlap across splits | PASS | overlapping sessions = 0 |" in md
    assert "| Zero `parent_image` overlap into val/test | PASS | overlapping parents = 0 |" in md
