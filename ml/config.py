"""Central configuration for the Picksel ML pipeline and dataset tooling.

All scripts in ``ml/`` import paths, label definitions, supported file formats,
and the fixed random seed from this module so configuration stays consistent
and easy to explain during presentation.
"""

from pathlib import Path

# Reproducibility seed used across synthetic generation, splitting, and training.
RANDOM_SEED: int = 42

# Canonical directory paths (anchored to this file so CWD never breaks scripts).
ML_DIR: Path = Path(__file__).resolve().parent
PROJECT_ROOT: Path = ML_DIR.parent
DATA_DIR: Path = ML_DIR / "data"
RAW_DATA_DIR: Path = DATA_DIR / "raw"
SYNTHETIC_DATA_DIR: Path = DATA_DIR / "synthetic"
SPLITS_DIR: Path = DATA_DIR / "splits"
LABELS_CSV_PATH: Path = DATA_DIR / "labels.csv"
MODELS_DIR: Path = ML_DIR / "models"
REPORTS_DIR: Path = ML_DIR / "reports"
NOTEBOOKS_DIR: Path = ML_DIR / "notebooks"

# Multi-label issue columns (binary 0 or 1). All zeros means "bagus" (good).
LABEL_COLUMNS: tuple[str, ...] = (
    "blur",
    "off_center",
    "poor_quality",
    "overexposed",
    "underexposed",
)

# Canonical column order for ml/data/labels.csv.
LABELS_CSV_COLUMNS: tuple[str, ...] = (
    "filepath",
    "source",
    "session_id",
    "parent_image",
    *LABEL_COLUMNS,
    "scene_lighting",
    "has_face",
    "notes",
)

VALID_SOURCES: tuple[str, ...] = ("real", "synthetic")
VALID_SCENE_LIGHTING: tuple[str, ...] = ("", "bright", "normal", "dark")

# Indonesian display names for the user-facing UI groups.
GROUP_LABELS_ID: dict[str, str] = {
    "all": "Semua",
    "bagus": "Bagus",
    "blur": "Blur",
    "off_center": "Tidak Center",
    "poor_quality": "Kualitas Buruk",
    "overexposed": "Overexposed",
    "underexposed": "Underexposed",
}

# Supported input image formats (lowercase extensions).
SUPPORTED_EXTENSIONS: frozenset[str] = frozenset({".jpg", ".jpeg", ".png", ".heic"})

# Default composition modes supported by the backend and feature analysis.
COMPOSITION_MODES: tuple[str, ...] = ("center", "thirds", "free")

# Default probability threshold per issue category (adjustable by user sliders).
DEFAULT_THRESHOLDS: dict[str, float] = {label: 0.5 for label in LABEL_COLUMNS}
