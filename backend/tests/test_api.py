"""Phase 4 pytest suite for the Picksel FastAPI backend & SQLite store."""

from __future__ import annotations

import csv
import io
import time
import zipfile
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from backend.app.config import load_settings
from backend.app.main import create_app
from ml.generate_synthetic import apply_gaussian_blur, apply_off_center_crop, apply_overexposure


def _make_clean_jpeg_bytes(width: int = 320, height: int = 240) -> tuple[bytes, np.ndarray]:
    img = np.full((height, width, 3), 126, dtype=np.uint8)
    cx, cy = width // 2, height // 2
    img[cy - 40 : cy + 40, cx - 40 : cx + 40] = (210, 70, 50)
    for y in range(cy - 36, cy + 36, 6):
        for x in range(cx - 36, cx + 36, 6):
            color = (20, 20, 20) if ((x + y) // 6) % 2 == 0 else (245, 245, 245)
            img[y : y + 4, x : x + 4] = color
    buf = io.BytesIO()
    Image.fromarray(img, mode="RGB").save(buf, format="JPEG", quality=95)
    return buf.getvalue(), img


def _rgb_to_jpeg_bytes(rgb: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(rgb, mode="RGB").save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _wait_for_analysis(client: TestClient, session_id: str, timeout: float = 15.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        resp = client.get(f"/sessions/{session_id}/progress")
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] in ("completed", "failed"):
            return data
        time.sleep(0.05)
    raise AssertionError("Analysis job timed out.")


def test_full_backend_lifecycle(tmp_path: Path) -> None:
    settings = load_settings(
        storage_dir=tmp_path / "storage",
        db_path=tmp_path / "storage" / "test.db",
        model_path=tmp_path / "nonexistent_model.joblib",  # Exercises fallback cleanly.
        max_workers=1,
    )
    client = TestClient(create_app(settings))

    # 1. Health check
    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["localOnly"] is True

    # 2. Create session
    s_resp = client.post("/sessions")
    assert s_resp.status_code == 200
    session_id = s_resp.json()["id"]

    # 3. Upload valid photos + corrupt file + unsupported format
    rng = np.random.default_rng(42)
    clean_bytes, clean_rgb = _make_clean_jpeg_bytes()
    blur_bytes = _rgb_to_jpeg_bytes(apply_gaussian_blur(clean_rgb, rng))
    over_bytes = _rgb_to_jpeg_bytes(apply_overexposure(clean_rgb, rng))
    off_bytes = _rgb_to_jpeg_bytes(apply_off_center_crop(clean_rgb, rng))

    upload_resp = client.post(
        f"/sessions/{session_id}/photos",
        files=[
            ("files", ("good.jpg", clean_bytes, "image/jpeg")),
            ("files", ("blurry.jpg", blur_bytes, "image/jpeg")),
            ("files", ("bright.jpg", over_bytes, "image/jpeg")),
            ("files", ("offcenter.jpg", off_bytes, "image/jpeg")),
            ("files", ("corrupt.jpg", b"broken-bytes", "image/jpeg")),
            ("files", ("readme.txt", b"hello", "text/plain")),
        ],
    )
    assert upload_resp.status_code == 200
    up = upload_resp.json()
    assert up["acceptedCount"] == 4
    assert up["rejectedCount"] == 2
    photo_by_name = {item["filename"]: item["id"] for item in up["accepted"]}

    # 4. Trigger background analysis & poll progress
    a_resp = client.post(f"/sessions/{session_id}/analyze")
    assert a_resp.status_code == 200
    progress = _wait_for_analysis(client, session_id)
    assert progress["status"] == "completed"
    assert progress["processed"] == 4
    assert progress["percent"] == 100.0
    assert len(progress["recentThumbs"]) == 4

    # 5. Groups & paginated photos
    g_resp = client.get(f"/sessions/{session_id}/groups")
    assert g_resp.status_code == 200
    groups = g_resp.json()["groups"]
    assert groups["all"] == 4

    list_resp = client.get(f"/sessions/{session_id}/photos", params={"group": "all", "page": 1, "page_size": 2})
    assert list_resp.status_code == 200
    page1 = list_resp.json()
    assert len(page1["items"]) == 2
    assert page1["total"] == 4
    assert page1["totalPages"] == 2

    # 6. Photo detail, histogram, reasons, thumb, and original streaming
    bright_id = photo_by_name["bright.jpg"]
    detail = client.get(f"/photos/{bright_id}").json()
    assert detail["flags"]["overexposed"] is True
    assert "overexposed" in detail["reasons"]
    assert len(detail["histogram"]) == 64

    thumb_resp = client.get(f"/photos/{bright_id}/thumb")
    assert thumb_resp.status_code == 200
    assert thumb_resp.headers["content-type"] == "image/jpeg"

    orig_resp = client.get(f"/photos/{bright_id}/original")
    assert orig_resp.status_code == 200

    # 7. User decision ALWAYS overrides AI & reject NEVER deletes original file
    blur_id = photo_by_name["blurry.jpg"]
    blur_orig_path = Path(client.get(f"/photos/{blur_id}").json()["originalPath"])
    assert blur_orig_path.is_file()

    patch_resp = client.patch(
        f"/photos/{blur_id}/decision",
        json={"status": "reject", "overriddenCategory": "bagus"},
    )
    assert patch_resp.status_code == 200
    patched = patch_resp.json()
    assert patched["decision"]["status"] == "reject"
    assert patched["decision"]["overriddenCategory"] == "bagus"
    assert patched["effectiveCategory"] == "bagus"
    assert blur_orig_path.is_file()  # Hard rule: never delete originals!

    # 8. Settings update + instant re-analysis without re-uploading
    off_id = photo_by_name["offcenter.jpg"]
    before_off = client.get(f"/photos/{off_id}").json()
    assert before_off["flags"]["off_center"] is True

    set_resp = client.put(
        f"/sessions/{session_id}/settings",
        json={
            "thresholds": {
                "blur": 0.5,
                "off_center": 0.5,
                "poor_quality": 0.5,
                "overexposed": 0.5,
                "underexposed": 0.5,
            },
            "compositionMode": "free",
        },
    )
    assert set_resp.status_code == 200
    assert set_resp.json()["reanalyzedCount"] == 4
    after_off = client.get(f"/photos/{off_id}").json()
    assert after_off["flags"]["off_center"] is False

    # 9. Bulk keep decision + export ZIP with originals & CSV manifest
    good_id = photo_by_name["good.jpg"]
    bulk_resp = client.post(
        f"/sessions/{session_id}/decisions/bulk",
        json={"photoIds": [good_id, off_id], "status": "keep"},
    )
    assert bulk_resp.status_code == 200
    assert bulk_resp.json()["updatedCount"] == 2

    exp_resp = client.get(f"/sessions/{session_id}/export")
    assert exp_resp.status_code == 200
    assert "application/zip" in exp_resp.headers["content-type"]

    with zipfile.ZipFile(io.BytesIO(exp_resp.content), "r") as zf:
        names = set(zf.namelist())
        assert "kept_photos.csv" in names
        assert "photos/good.jpg" in names
        assert "photos/offcenter.jpg" in names
        assert "photos/blurry.jpg" not in names

        csv_rows = list(csv.DictReader(io.StringIO(zf.read("kept_photos.csv").decode("utf-8"))))
        assert len(csv_rows) == 2
        assert {r["original_filename"] for r in csv_rows} == {"good.jpg", "offcenter.jpg"}
