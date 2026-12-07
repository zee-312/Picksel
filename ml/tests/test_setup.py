"""Phase 1 smoke tests verifying Picksel folder structure, config, and Python dependencies."""

import csv
import importlib

import pytest

from ml import config


def test_required_directories_exist() -> None:
    expected_dirs = [
        config.PROJECT_ROOT / "frontend",
        config.PROJECT_ROOT / "backend" / "app",
        config.PROJECT_ROOT / "backend" / "storage",
        config.PROJECT_ROOT / "backend" / "tests",
        config.RAW_DATA_DIR,
        config.SYNTHETIC_DATA_DIR,
        config.SPLITS_DIR,
        config.MODELS_DIR,
        config.REPORTS_DIR,
        config.NOTEBOOKS_DIR,
        config.PROJECT_ROOT / "docs",
    ]
    for directory in expected_dirs:
        assert directory.is_dir(), f"Missing expected directory: {directory}"


def test_required_root_files_exist() -> None:
    expected_files = [
        config.PROJECT_ROOT / "README.md",
        config.PROJECT_ROOT / "AI_USAGE_LOG.md",
        config.PROJECT_ROOT / ".env.example",
        config.PROJECT_ROOT / ".gitignore",
        config.PROJECT_ROOT / "docs" / "architecture.md",
        config.PROJECT_ROOT / "docs" / "evaluation_for_report.md",
        config.LABELS_CSV_PATH,
    ]
    for path in expected_files:
        assert path.is_file(), f"Missing expected file: {path}"


def test_labels_csv_header_matches_config() -> None:
    with config.LABELS_CSV_PATH.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.reader(handle)
        header = next(reader)
    assert tuple(header) == config.LABELS_CSV_COLUMNS


def test_config_constants_are_consistent() -> None:
    assert config.RANDOM_SEED == 42
    assert len(config.LABEL_COLUMNS) == 5
    for label in config.LABEL_COLUMNS:
        assert label in config.GROUP_LABELS_ID
        assert 0.0 < config.DEFAULT_THRESHOLDS[label] < 1.0
    assert "bagus" in config.GROUP_LABELS_ID
    assert ".heic" in config.SUPPORTED_EXTENSIONS


@pytest.mark.parametrize(
    "module_name",
    [
        "cv2",
        "numpy",
        "PIL",
        "pillow_heif",
        "sklearn",
        "joblib",
        "pandas",
        "matplotlib",
        "fastapi",
    ],
)
def test_core_python_dependencies_importable(module_name: str) -> None:
    imported = importlib.import_module(module_name)
    assert imported is not None
