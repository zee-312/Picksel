"""Phase 8 performance benchmark for Picksel (500-photo batch + 12MP latency).

Measures real local wall-clock execution time using temporary JPEG files:
  1. Single 12MP (4000x3000) photo: decode + thumbnail (<=480px) + feature
     extraction + model inference + Indonesian explanation generation.
     Target from spec: <= 1.0 second per 12MP photo.
  2. 500-photo session batch through FastAPI's AnalysisService multiprocessing
     worker pool + SQLite persistence + paginated group query responsiveness.

Usage:
  python -m backend.tests.benchmark_500
"""

from __future__ import annotations

import tempfile
import time
from pathlib import Path

import numpy as np
from PIL import Image

from backend.app.analyzer import AnalysisService, analyze_photo_worker
from backend.app.config import load_settings
from backend.app.db import Database
from ml import config as ml_config


def _write_jpeg(path: Path, width: int, height: int, seed: int) -> None:
    rng = np.random.default_rng(seed)
    base = int(rng.integers(70, 190))
    arr = np.full((height, width, 3), base, dtype=np.uint8)
    cx, cy = width // 2, height // 2
    box = min(width, height) // 5
    arr[cy - box : cy + box, cx - box : cx + box] = (
        int(rng.integers(30, 230)),
        int(rng.integers(30, 230)),
        int(rng.integers(30, 230)),
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr, mode="RGB").save(path, format="JPEG", quality=88)


def run_benchmark(num_photos: int = 500, workers: int = 4) -> dict[str, float]:
    with tempfile.TemporaryDirectory(prefix="picksel_bench_") as tmp_str:
        tmp = Path(tmp_str)
        storage_dir = tmp / "storage"
        db_path = storage_dir / "bench.db"

        # 1. Measure single 12MP photo end-to-end worker latency.
        p12 = tmp / "sample_12mp.jpg"
        _write_jpeg(p12, width=4000, height=3000, seed=1)
        t0 = time.perf_counter()
        res_12mp = analyze_photo_worker(
            {
                "photo_id": "p12mp",
                "original_path": str(p12),
                "thumb_path": str(tmp / "thumb_12mp.jpg"),
                "model_path": str(ml_config.MODELS_DIR / "best_model.joblib"),
                "thumb_max_size": 480,
                "thresholds": dict(ml_config.DEFAULT_THRESHOLDS),
                "composition_mode": "center",
            }
        )
        elapsed_12mp = time.perf_counter() - t0
        assert res_12mp["ok"], f"12MP worker failed: {res_12mp}"

        # 2. Measure 500-photo batch with ProcessPoolExecutor + SQLite persistence.
        settings = load_settings(
            storage_dir=storage_dir,
            db_path=db_path,
            max_workers=workers,
        )
        db = Database(db_path)
        service = AnalysisService(db=db, settings=settings)
        session_id = "bench500"
        db.create_session(session_id)

        # Prepare 10 distinct template JPEGs (1600x1200) and copy to 500 originals rapidly.
        orig_dir = storage_dir / session_id / "originals"
        orig_dir.mkdir(parents=True, exist_ok=True)
        templates: list[bytes] = []
        for idx in range(10):
            tp = tmp / f"tpl_{idx}.jpg"
            _write_jpeg(tp, width=1600, height=1200, seed=100 + idx)
            templates.append(tp.read_bytes())

        for i in range(num_photos):
            pid = f"photo_{i:04d}"
            fp = orig_dir / f"{pid}.jpg"
            raw_bytes = templates[i % len(templates)]
            fp.write_bytes(raw_bytes)
            db.insert_photo(
                photo_id=pid,
                session_id=session_id,
                filename=f"IMG_{i:04d}.jpg",
                original_path=str(fp),
                width=1600,
                height=1200,
                file_size=len(raw_bytes),
            )

        t_batch_start = time.perf_counter()
        service.start_analysis_job(session_id, force=True)
        while True:
            sess = db.get_session(session_id)
            assert sess is not None
            if sess["status"] in ("completed", "failed"):
                break
            time.sleep(0.1)
        batch_elapsed = time.perf_counter() - t_batch_start
        assert sess["status"] == "completed", f"Batch failed: {sess['errorMessage']}"

        # 3. Measure instant settings re-analysis across all 500 photos (no re-upload).
        t_re = time.perf_counter()
        re_count = service.reanalyze_from_stored_features(session_id)
        reanalyze_elapsed = time.perf_counter() - t_re
        assert re_count == num_photos

        # 4. Measure paginated query latency on 500 photos.
        t_page = time.perf_counter()
        page_res = db.list_photos_paginated(session_id, group="all", page=1, page_size=60)
        page_elapsed_ms = (time.perf_counter() - t_page) * 1000.0
        assert page_res["total"] == num_photos

        return {
            "single_12mp_sec": round(elapsed_12mp, 3),
            "batch_500_sec": round(batch_elapsed, 2),
            "photos_per_sec": round(num_photos / max(0.001, batch_elapsed), 2),
            "reanalyze_500_sec": round(reanalyze_elapsed, 3),
            "paginate_500_ms": round(page_elapsed_ms, 2),
            "workers": float(workers),
        }


if __name__ == "__main__":
    stats = run_benchmark(num_photos=500, workers=4)
    print("Picksel Performance Benchmark Results:")
    print(f"  - Single 12MP photo (decode + thumb + features + inference): {stats['single_12mp_sec']:.3f}s (target <= 1.0s)")
    print(f"  - 500-photo batch ({int(stats['workers'])} workers): {stats['batch_500_sec']:.2f}s ({stats['photos_per_sec']:.1f} photos/sec)")
    print(f"  - Re-analyze 500 photos on settings change (no re-upload):   {stats['reanalyze_500_sec']:.3f}s")
    print(f"  - Paginated query (page 1 / 60 of 500):                      {stats['paginate_500_ms']:.2f}ms")
