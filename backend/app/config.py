"""Backend runtime configuration for Picksel (100% local execution)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from ml import config as ml_config


@dataclass(frozen=True)
class BackendSettings:
    project_root: Path
    storage_dir: Path
    db_path: Path
    model_path: Path
    max_workers: int
    thumb_max_size: int
    cors_origins: tuple[str, ...]


def load_settings(
    storage_dir: Path | None = None,
    db_path: Path | None = None,
    model_path: Path | None = None,
    max_workers: int | None = None,
) -> BackendSettings:
    """Resolve settings from optional overrides, environment variables, or defaults."""
    root = ml_config.PROJECT_ROOT

    def _resolve(env_key: str, default_rel: str) -> Path:
        raw = os.environ.get(env_key, "").strip()
        p = Path(raw) if raw else (root / default_rel)
        return p if p.is_absolute() else (root / p)

    resolved_storage = (storage_dir or _resolve("PICKSEL_STORAGE_DIR", "backend/storage")).resolve()
    resolved_db = (db_path or _resolve("PICKSEL_DB_PATH", "backend/storage/picksel.db")).resolve()
    resolved_model = (model_path or _resolve("PICKSEL_MODEL_PATH", "ml/models/best_model.joblib")).resolve()

    default_workers = max(1, min(4, (os.cpu_count() or 2)))
    workers = max_workers if max_workers is not None else int(os.environ.get("PICKSEL_MAX_WORKERS", str(default_workers)))
    thumb_max = int(os.environ.get("PICKSEL_THUMB_MAX_SIZE", "480"))

    return BackendSettings(
        project_root=root,
        storage_dir=resolved_storage,
        db_path=resolved_db,
        model_path=resolved_model,
        max_workers=max(1, workers),
        thumb_max_size=max(128, thumb_max),
        cors_origins=(
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:3001",
            "http://127.0.0.1:3001",
        ),
    )
