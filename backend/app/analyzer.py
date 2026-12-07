"""Multiprocessing photo analysis service for Picksel.

Handles:
  - Loading the best trained ML model (``ml/models/best_model.joblib``), with
    an automatic, honest fallback to ``RuleBasedDetector`` if no trained model
    artifact exists yet.
  - Generating <= 480px JPEG thumbnails during analysis without ever modifying
    original client photos.
  - Parallel photo analysis via ``ProcessPoolExecutor`` (with safe single-worker
    in-process mode for unit tests or ``PICKSEL_MAX_WORKERS=1``).
  - Instant re-analysis when user adjusts sensitivity sliders or composition
    mode (``center`` / ``thirds`` / ``free``), requiring ZERO re-uploading.
"""

from __future__ import annotations

import json
import logging
import threading
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from PIL import Image

from ml import config as ml_config
from ml.features import (
    build_explanations_id,
    choose_primary_category,
    extract_features_with_context,
    features_dict_to_vector,
)
from ml.image_io import CorruptImageError, load_pil_image
from ml.modeling import make_fallback_baseline_bundle, predict_bundle_probabilities

from backend.app.config import BackendSettings
from backend.app.db import Database

LOGGER = logging.getLogger(__name__)

# Process-local cached model bundle so worker processes load joblib only once.
_WORKER_MODEL_CACHE: dict[str, dict[str, Any]] = {}


def load_model_bundle(model_path: Path) -> dict[str, Any]:
    """Load the best trained joblib model bundle, or fall back to RuleBasedDetector."""
    key = str(model_path.resolve())
    if key in _WORKER_MODEL_CACHE:
        return _WORKER_MODEL_CACHE[key]

    if model_path.is_file():
        bundle = joblib.load(model_path)
    else:
        bundle = make_fallback_baseline_bundle()

    _WORKER_MODEL_CACHE[key] = bundle
    return bundle


def _evaluate_probabilities(
    bundle: dict[str, Any],
    features: dict[str, float],
    thresholds: dict[str, float],
    composition_mode: str,
) -> tuple[dict[str, float], dict[str, bool], str, dict[str, str]]:
    vec = features_dict_to_vector(features)
    probs_arr = predict_bundle_probabilities(bundle, vec, composition_mode=composition_mode)[0]

    probabilities = {
        label: round(float(probs_arr[i]), 4) for i, label in enumerate(ml_config.LABEL_COLUMNS)
    }
    flags = {
        label: (
            False
            if (label == "off_center" and composition_mode == "free")
            else probabilities[label] >= float(thresholds.get(label, 0.5))
        )
        for label in ml_config.LABEL_COLUMNS
    }
    primary = choose_primary_category(probabilities, flags)
    reasons = build_explanations_id(features, probabilities, flags, composition_mode=composition_mode)
    return probabilities, flags, primary, reasons


def analyze_photo_worker(task: dict[str, Any]) -> dict[str, Any]:
    """Top-level picklable worker function executed inside ``ProcessPoolExecutor``."""
    photo_id = task["photo_id"]
    original_path = Path(task["original_path"])
    thumb_path = Path(task["thumb_path"])
    model_path = Path(task["model_path"])
    thumb_max_size = int(task["thumb_max_size"])
    thresholds = task["thresholds"]
    composition_mode = task["composition_mode"]

    try:
        pil_img = load_pil_image(original_path)
        orig_w, orig_h = pil_img.size
        rgb = np.asarray(pil_img, dtype=np.uint8)

        # Generate <= 480px JPEG thumbnail without touching the original file.
        thumb_path.parent.mkdir(parents=True, exist_ok=True)
        thumb_img = pil_img.copy()
        thumb_img.thumbnail((thumb_max_size, thumb_max_size), Image.Resampling.LANCZOS)
        thumb_img.save(thumb_path, format="JPEG", quality=82, optimize=True)

        ctx = extract_features_with_context(rgb, orig_width=orig_w, orig_height=orig_h, histogram_bins=64)
        bundle = load_model_bundle(model_path)
        probabilities, flags, primary, reasons = _evaluate_probabilities(
            bundle=bundle,
            features=ctx["features"],
            thresholds=thresholds,
            composition_mode=composition_mode,
        )

        return {
            "ok": True,
            "photo_id": photo_id,
            "thumb_path": str(thumb_path),
            "width": orig_w,
            "height": orig_h,
            "probabilities": probabilities,
            "flags": flags,
            "primary_category": primary,
            "model_version": str(bundle.get("model_version", "unknown")),
            "features": ctx["features"],
            "reasons": reasons,
            "histogram": ctx["histogram"],
        }
    except (CorruptImageError, Exception) as exc:
        return {
            "ok": False,
            "photo_id": photo_id,
            "error": str(exc),
        }


class AnalysisService:
    """Coordinates background photo analysis and fast settings re-analysis."""

    def __init__(self, db: Database, settings: BackendSettings) -> None:
        self.db = db
        self.settings = settings
        self._active_lock = threading.Lock()
        self._active_sessions: set[str] = set()

    def active_model_version(self) -> str:
        bundle = load_model_bundle(self.settings.model_path)
        return str(bundle.get("model_version", "unknown"))

    def start_analysis_job(self, session_id: str, force: bool = False) -> bool:
        """Start asynchronous analysis for all unanalyzed (or all, if force=True) photos."""
        with self._active_lock:
            if session_id in self._active_sessions:
                return False
            self._active_sessions.add(session_id)

        thread = threading.Thread(
            target=self._run_session_analysis,
            args=(session_id, force),
            daemon=True,
        )
        thread.start()
        return True

    def _run_session_analysis(self, session_id: str, force: bool) -> None:
        try:
            session = self.db.get_session(session_id)
            if session is None:
                return

            rows = self.db.get_session_photos_raw(session_id)
            total = len(rows)
            if total == 0:
                self.db.update_session_status(session_id, status="completed", total_photos=0, processed_photos=0)
                return

            cfg = session["settings"]
            thresholds = cfg.get("thresholds", ml_config.DEFAULT_THRESHOLDS)
            comp_mode = cfg.get("compositionMode", "center")

            tasks: list[dict[str, Any]] = []
            already_done = 0
            thumbs_dir = self.settings.storage_dir / session_id / "thumbs"

            for r in rows:
                if not force and r.get("primary_category") is not None and r.get("thumb_path"):
                    already_done += 1
                    continue
                tasks.append(
                    {
                        "photo_id": r["id"],
                        "original_path": r["original_path"],
                        "thumb_path": str(thumbs_dir / f"{r['id']}.jpg"),
                        "model_path": str(self.settings.model_path),
                        "thumb_max_size": self.settings.thumb_max_size,
                        "thresholds": thresholds,
                        "composition_mode": comp_mode,
                    }
                )

            self.db.update_session_status(
                session_id,
                status="running",
                total_photos=total,
                processed_photos=already_done,
                error_message=None,
            )

            if not tasks:
                self.db.update_session_status(session_id, status="completed", total_photos=total, processed_photos=total)
                return

            def _record_result(res: dict[str, Any]) -> None:
                if res["ok"]:
                    self.db.save_analysis(
                        photo_id=res["photo_id"],
                        thumb_path=res["thumb_path"],
                        width=res["width"],
                        height=res["height"],
                        probabilities=res["probabilities"],
                        flags=res["flags"],
                        primary_category=res["primary_category"],
                        model_version=res["model_version"],
                        features=res["features"],
                        reasons=res["reasons"],
                        histogram=res["histogram"],
                    )
                else:
                    LOGGER.warning("Photo %s failed analysis: %s", res["photo_id"], res.get("error"))
                self.db.increment_session_processed(session_id, 1)

            workers = min(self.settings.max_workers, len(tasks))
            if workers <= 1:
                for task in tasks:
                    _record_result(analyze_photo_worker(task))
            else:
                with ProcessPoolExecutor(max_workers=workers) as executor:
                    futures = [executor.submit(analyze_photo_worker, t) for t in tasks]
                    for fut in as_completed(futures):
                        _record_result(fut.result())

            self.db.update_session_status(
                session_id,
                status="completed",
                total_photos=total,
                processed_photos=total,
                error_message=None,
            )
        except Exception as exc:
            LOGGER.exception("Session %s analysis failed", session_id)
            self.db.update_session_status(session_id, status="failed", error_message=str(exc))
        finally:
            with self._active_lock:
                self._active_sessions.discard(session_id)

    def reanalyze_from_stored_features(self, session_id: str) -> int:
        """Instantly re-evaluate all analyzed photos when settings change (no re-upload)."""
        session = self.db.get_session(session_id)
        if session is None:
            return 0

        cfg = session["settings"]
        thresholds = cfg.get("thresholds", ml_config.DEFAULT_THRESHOLDS)
        comp_mode = cfg.get("compositionMode", "center")
        bundle = load_model_bundle(self.settings.model_path)
        model_version = str(bundle.get("model_version", "unknown"))

        rows = self.db.get_session_photos_raw(session_id)
        reanalyzed = 0
        unanalyzed_exists = False

        for r in rows:
            if not r.get("features_json"):
                unanalyzed_exists = True
                continue
            features = json.loads(r["features_json"])
            histogram = json.loads(r["histogram_json"]) if r.get("histogram_json") else []
            probabilities, flags, primary, reasons = _evaluate_probabilities(
                bundle=bundle,
                features=features,
                thresholds=thresholds,
                composition_mode=comp_mode,
            )
            self.db.save_analysis(
                photo_id=r["id"],
                thumb_path=r.get("thumb_path"),
                width=int(r["width"]),
                height=int(r["height"]),
                probabilities=probabilities,
                flags=flags,
                primary_category=primary,
                model_version=model_version,
                features=features,
                reasons=reasons,
                histogram=histogram,
            )
            reanalyzed += 1

        # If any newly uploaded photos weren't analyzed yet, kick off background analysis for them.
        if unanalyzed_exists:
            self.start_analysis_job(session_id, force=False)

        return reanalyzed
