"""Safe local image I/O, CSV helpers, and lightweight subject detection.

Shared across dataset tooling (Phase 2), feature extraction (Phase 3), and
backend ingestion/analysis (Phase 4). Every function runs 100% locally and
handles corrupt or unsupported files gracefully without crashing batches.
"""

from __future__ import annotations

import csv
import io
import os
import tempfile
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from ml import config

# Register HEIC/HEIF support in Pillow once at import time if available.
try:
    import pillow_heif

    pillow_heif.register_heif_opener()
    HEIF_SUPPORTED = True
except ImportError:
    HEIF_SUPPORTED = False


class CorruptImageError(ValueError):
    """Raised when an image file is unreadable, truncated, or unsupported."""


def is_supported_image(path: Path) -> bool:
    """Return True if the file extension is in Picksel's supported list."""
    return path.is_file() and path.suffix.lower() in config.SUPPORTED_EXTENSIONS


def iter_images(root_dir: Path) -> list[Path]:
    """Return a sorted list of all supported image files under ``root_dir``."""
    if not root_dir.exists():
        return []
    files = [
        p for p in root_dir.rglob("*") if p.is_file() and p.suffix.lower() in config.SUPPORTED_EXTENSIONS
    ]
    return sorted(files, key=lambda p: p.as_posix().lower())


def load_pil_image(path: Path) -> Image.Image:
    """Open an image (JPG/PNG/HEIC), apply EXIF orientation, and convert to RGB.

    Raises:
        CorruptImageError: If the file cannot be decoded or has invalid dimensions.
    """
    if not path.is_file():
        raise CorruptImageError(f"Image file not found: {path}")
    if path.suffix.lower() not in config.SUPPORTED_EXTENSIONS:
        raise CorruptImageError(f"Unsupported image extension '{path.suffix}': {path}")
    if path.suffix.lower() == ".heic" and not HEIF_SUPPORTED:
        raise CorruptImageError(f"HEIC support requires pillow-heif: {path}")

    try:
        with Image.open(path) as img:
            img.load()
            oriented = ImageOps.exif_transpose(img)
            rgb = oriented.convert("RGB")
            if rgb.width <= 0 or rgb.height <= 0:
                raise CorruptImageError(f"Image has invalid dimensions: {path}")
            return rgb
    except CorruptImageError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise CorruptImageError(f"Failed to decode image '{path}': {exc}") from exc


def load_image_rgb(path: Path) -> np.ndarray:
    """Load an image as an ``(H, W, 3)`` uint8 RGB NumPy array."""
    pil_img = load_pil_image(path)
    return np.asarray(pil_img, dtype=np.uint8)


def load_image_bgr(path: Path) -> np.ndarray:
    """Load an image as an ``(H, W, 3)`` uint8 BGR NumPy array for OpenCV."""
    rgb = load_image_rgb(path)
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def create_preview_jpeg_bytes(path: Path, max_size: int = 1280, quality: int = 85) -> bytes:
    """Render any supported photo (including HEIC) as an in-memory JPEG preview."""
    pil_img = load_pil_image(path)
    if max(pil_img.width, pil_img.height) > max_size:
        pil_img.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    pil_img.save(buffer, format="JPEG", quality=quality, optimize=True)
    return buffer.getvalue()


def infer_session_id(image_path: Path, raw_dir: Path) -> str:
    """Infer ``session_id`` from ``raw/<session_id>/...`` or fall back to ``default_session``."""
    try:
        rel = image_path.resolve().relative_to(raw_dir.resolve())
    except ValueError:
        return "default_session"
    if len(rel.parts) >= 2:
        return rel.parts[0]
    return "default_session"


def to_relative_posix(path: Path, base_dir: Path) -> str:
    """Convert ``path`` to a forward-slash relative path under ``base_dir``."""
    return path.resolve().relative_to(base_dir.resolve()).as_posix()


def normalize_label_row(row: dict[str, Any]) -> dict[str, str]:
    """Normalize a row dictionary so every column in ``LABELS_CSV_COLUMNS`` is present."""
    normalized: dict[str, str] = {}
    for col in config.LABELS_CSV_COLUMNS:
        raw_val = row.get(col, "")
        if raw_val is None:
            normalized[col] = ""
        elif col in config.LABEL_COLUMNS:
            normalized[col] = str(int(raw_val)) if str(raw_val).strip() != "" else "0"
        elif col == "filepath" or col == "parent_image":
            normalized[col] = str(raw_val).replace("\\", "/").strip()
        else:
            normalized[col] = str(raw_val).strip()
    return normalized


def read_labels_csv(csv_path: Path) -> list[dict[str, str]]:
    """Read ``labels.csv`` into a list of normalized row dictionaries."""
    if not csv_path.is_file():
        return []
    rows: list[dict[str, str]] = []
    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None:
            return []
        for raw_row in reader:
            if not any((v or "").strip() for v in raw_row.values()):
                continue
            rows.append(normalize_label_row(raw_row))
    return rows


def write_labels_csv_atomic(csv_path: Path, rows: list[dict[str, Any]]) -> None:
    """Atomically write ``labels.csv`` so interrupted writes never corrupt labels."""
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".labels_", suffix=".tmp", dir=str(csv_path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(config.LABELS_CSV_COLUMNS))
            writer.writeheader()
            for row in rows:
                writer.writerow(normalize_label_row(row))
        os.replace(tmp_path, csv_path)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def _detect_face_haar(rgb: np.ndarray) -> tuple[float, float, float, float] | None:
    """Detect the largest frontal face using OpenCV's bundled offline Haar cascade.

    Returns normalized ``(x, y, w, h)`` in ``[0, 1]`` or ``None`` if no face is found.
    """
    cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
    if not cascade_path.is_file():
        return None
    detector = cv2.CascadeClassifier(str(cascade_path))
    if detector.empty():
        return None

    h, w = rgb.shape[:2]
    # Resize large images down for fast, consistent detection.
    scale = min(1.0, 640.0 / max(h, w))
    small = cv2.resize(rgb, (max(1, int(w * scale)), max(1, int(h * scale)))) if scale < 1.0 else rgb
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
    gray = cv2.equalizeHist(gray)

    faces = detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(30, 30))
    if len(faces) == 0:
        return None

    # Pick the largest detected face as the primary subject.
    fx, fy, fw, fh = max(faces, key=lambda box: int(box[2]) * int(box[3]))
    sh, sw = gray.shape[:2]
    return (fx / sw, fy / sh, fw / sw, fh / sh)


def _detect_saliency_center(rgb: np.ndarray) -> tuple[float, float]:
    """Compute a fast spectral-residual + gradient saliency centroid in normalized ``[0, 1]``."""
    h, w = rgb.shape[:2]
    scale = min(1.0, 256.0 / max(h, w))
    small = cv2.resize(rgb, (max(8, int(w * scale)), max(8, int(h * scale)))) if scale < 1.0 else rgb
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY).astype(np.float32)

    # Spectral residual saliency (Hou & Zhang, 2007) + local edge energy.
    fft = np.fft.fft2(gray)
    log_amp = np.log(np.abs(fft) + 1e-6)
    phase = np.angle(fft)
    avg_log_amp = cv2.blur(log_amp, (3, 3))
    spectral_residual = log_amp - avg_log_amp
    saliency = np.abs(np.fft.ifft2(np.exp(spectral_residual + 1j * phase))) ** 2
    saliency = cv2.GaussianBlur(saliency.astype(np.float32), (9, 9), 2.5)

    # Blend gently with Sobel gradient magnitude so sharp textured subjects stand out.
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad = cv2.GaussianBlur(np.hypot(gx, gy), (9, 9), 2.5)

    sal_norm = saliency / (float(saliency.max()) + 1e-6)
    grad_norm = grad / (float(grad.max()) + 1e-6)
    combined = 0.6 * sal_norm + 0.4 * grad_norm

    # Focus on the top 20% most salient pixels to avoid uniform background diluting the center.
    threshold = float(np.percentile(combined, 80))
    mask = np.where(combined >= threshold, combined, 0.0)
    total_weight = float(mask.sum())
    if total_weight <= 1e-6:
        return (0.5, 0.5)

    ys, xs = np.indices(mask.shape, dtype=np.float32)
    cx = float((xs * mask).sum() / total_weight) / max(1, mask.shape[1] - 1)
    cy = float((ys * mask).sum() / total_weight) / max(1, mask.shape[0] - 1)
    return (float(np.clip(cx, 0.0, 1.0)), float(np.clip(cy, 0.0, 1.0)))


def find_subject_center_normalized(rgb: np.ndarray) -> tuple[float, float, str]:
    """Locate the main subject center ``(cx, cy)`` in normalized ``[0, 1]`` coordinates.

    Tries offline face detection first, then falls back to spectral/gradient saliency.
    Returns ``(cx, cy, method_name)``.
    """
    face_box = _detect_face_haar(rgb)
    if face_box is not None:
        x, y, bw, bh = face_box
        return (float(np.clip(x + bw / 2.0, 0.0, 1.0)), float(np.clip(y + bh / 2.0, 0.0, 1.0)), "face_haar")
    cx, cy = _detect_saliency_center(rgb)
    return (cx, cy, "saliency")
