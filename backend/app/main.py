"""FastAPI REST API for Picksel (100% local backend).

Endpoints:
  - GET  /health
  - POST /sessions
  - GET  /sessions
  - GET  /sessions/{id}
  - POST /sessions/{id}/photos
  - POST /sessions/{id}/analyze
  - GET  /sessions/{id}/progress
  - GET  /sessions/{id}/groups
  - GET  /sessions/{id}/photos?group=...&decision=...&page=1&page_size=60
  - GET  /photos/{id}
  - GET  /photos/{id}/thumb
  - GET  /photos/{id}/original
  - PATCH /photos/{id}/decision
  - POST /sessions/{id}/decisions/bulk
  - PUT  /sessions/{id}/settings
  - GET  /sessions/{id}/export
"""

from __future__ import annotations

import csv
import io
import json
import re
import uuid
import zipfile
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse

from ml import config as ml_config
from ml.image_io import CorruptImageError, create_preview_jpeg_bytes, load_pil_image

from backend.app.analyzer import AnalysisService
from backend.app.config import BackendSettings, load_settings
from backend.app.db import Database
from backend.app.schemas import (
    BulkDecisionPayload,
    DecisionPatchPayload,
    SessionSettingsPayload,
)

SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._\- ]+")


def _sanitize_filename(name: str) -> str:
    base = Path(name or "photo.jpg").name
    cleaned = SAFE_FILENAME_RE.sub("_", base).strip(" .")
    return cleaned or "photo.jpg"


def create_app(settings: BackendSettings | None = None) -> FastAPI:
    """Application factory so production and pytest can inject isolated storage/DB."""
    cfg = settings or load_settings()
    cfg.storage_dir.mkdir(parents=True, exist_ok=True)

    db = Database(cfg.db_path)
    analyzer = AnalysisService(db=db, settings=cfg)

    api = FastAPI(
        title="Picksel Local API",
        version="1.0.0",
        description="100% local AI-assisted photo culling backend for photographers.",
    )
    api.add_middleware(
        CORSMiddleware,
        allow_origins=list(cfg.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    api.state.settings = cfg
    api.state.db = db
    api.state.analyzer = analyzer

    @api.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "modelVersion": analyzer.active_model_version(),
            "localOnly": True,
        }

    # ------------------------------------------------------------------
    # Sessions
    # ------------------------------------------------------------------
    @api.post("/sessions")
    def create_session(payload: SessionSettingsPayload | None = None) -> dict[str, Any]:
        session_id = uuid.uuid4().hex[:12]
        settings_dict = payload.model_dump() if payload is not None else None
        return db.create_session(session_id=session_id, settings=settings_dict)

    @api.get("/sessions")
    def list_sessions() -> dict[str, Any]:
        return {"sessions": db.list_sessions(limit=25)}

    @api.get("/sessions/{session_id}")
    def get_session(session_id: str) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        return session

    # ------------------------------------------------------------------
    # Multi-photo upload (validates JPG/PNG/HEIC and rejects corrupt files)
    # ------------------------------------------------------------------
    @api.post("/sessions/{session_id}/photos")
    async def upload_photos(
        session_id: str,
        files: list[UploadFile] = File(...),
    ) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")

        originals_dir = cfg.storage_dir / session_id / "originals"
        originals_dir.mkdir(parents=True, exist_ok=True)

        accepted: list[dict[str, Any]] = []
        rejected: list[dict[str, str]] = []

        for upload in files:
            raw_name = upload.filename or "unnamed"
            safe_name = _sanitize_filename(raw_name)
            ext = Path(safe_name).suffix.lower()

            if ext not in ml_config.SUPPORTED_EXTENSIONS:
                rejected.append(
                    {
                        "filename": raw_name,
                        "reason": f"Format '{ext or '(tanpa ekstensi)'}' tidak didukung. Gunakan JPG, PNG, atau HEIC.",
                    }
                )
                await upload.close()
                continue

            photo_id = uuid.uuid4().hex[:14]
            dest_path = originals_dir / f"{photo_id}{ext}"

            content = await upload.read()
            await upload.close()

            if not content:
                rejected.append({"filename": raw_name, "reason": "File kosong (0 byte)."})
                continue

            dest_path.write_bytes(content)
            try:
                pil_img = load_pil_image(dest_path)
                width, height = pil_img.size
            except CorruptImageError:
                dest_path.unlink(missing_ok=True)
                rejected.append({"filename": raw_name, "reason": "File rusak atau tidak dapat dibaca sebagai gambar."})
                continue

            db.insert_photo(
                photo_id=photo_id,
                session_id=session_id,
                filename=safe_name,
                original_path=str(dest_path),
                width=width,
                height=height,
                file_size=len(content),
            )
            accepted.append(
                {
                    "id": photo_id,
                    "filename": safe_name,
                    "width": width,
                    "height": height,
                    "fileSize": len(content),
                }
            )

        return {
            "sessionId": session_id,
            "acceptedCount": len(accepted),
            "rejectedCount": len(rejected),
            "accepted": accepted,
            "rejected": rejected,
        }

    # ------------------------------------------------------------------
    # Background analysis & progress polling
    # ------------------------------------------------------------------
    @api.post("/sessions/{session_id}/analyze")
    def trigger_analysis(
        session_id: str,
        force: bool = Query(default=False),
    ) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        started = analyzer.start_analysis_job(session_id, force=force)
        return {
            "sessionId": session_id,
            "started": started,
            "status": "running" if started else session["status"],
            "modelVersion": analyzer.active_model_version(),
        }

    @api.get("/sessions/{session_id}/progress")
    def get_progress(session_id: str) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        total = int(session["totalPhotos"])
        processed = int(session["processedPhotos"])
        pct = round((processed / total) * 100.0, 1) if total > 0 else (100.0 if session["status"] == "completed" else 0.0)
        return {
            "sessionId": session_id,
            "status": session["status"],
            "total": total,
            "processed": min(processed, total) if total > 0 else 0,
            "percent": min(100.0, pct),
            "errorMessage": session["errorMessage"],
            "modelVersion": analyzer.active_model_version(),
            "recentThumbs": db.list_recent_analyzed_thumbs(session_id, limit=24),
        }

    # ------------------------------------------------------------------
    # Groups & paginated photos
    # ------------------------------------------------------------------
    @api.get("/sessions/{session_id}/groups")
    def get_groups(session_id: str) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        return db.get_group_counts(session_id)

    @api.get("/sessions/{session_id}/photos")
    def list_session_photos(
        session_id: str,
        group: str = Query(default="all"),
        decision: str | None = Query(default=None),
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=60, ge=1, le=200),
    ) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        return db.list_photos_paginated(
            session_id=session_id,
            group=group,
            decision=decision,
            page=page,
            page_size=page_size,
        )

    # ------------------------------------------------------------------
    # Photo detail & media streaming (thumbnails & originals)
    # ------------------------------------------------------------------
    @api.get("/photos/{photo_id}")
    def get_photo_detail(photo_id: str) -> dict[str, Any]:
        detail = db.get_photo_detail(photo_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Foto tidak ditemukan.")
        return detail

    @api.get("/photos/{photo_id}/thumb")
    def get_photo_thumb(photo_id: str) -> Response:
        detail = db.get_photo_detail(photo_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Foto tidak ditemukan.")
        thumb_path = Path(detail["thumbPath"]) if detail.get("thumbPath") else None
        if thumb_path and thumb_path.is_file():
            return FileResponse(thumb_path, media_type="image/jpeg")
        # Fallback: generate on-the-fly JPEG preview if thumbnail isn't ready yet.
        orig = Path(detail["originalPath"])
        if not orig.is_file():
            raise HTTPException(status_code=404, detail="File gambar tidak ditemukan.")
        try:
            jpg = create_preview_jpeg_bytes(orig, max_size=cfg.thumb_max_size, quality=80)
            return Response(content=jpg, media_type="image/jpeg")
        except CorruptImageError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @api.get("/photos/{photo_id}/original")
    def get_photo_original(photo_id: str) -> Response:
        detail = db.get_photo_detail(photo_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Foto tidak ditemukan.")
        orig = Path(detail["originalPath"])
        if not orig.is_file():
            raise HTTPException(status_code=404, detail="File asli tidak ditemukan.")

        ext = orig.suffix.lower()
        if ext == ".heic":
            # Convert HEIC to high-res JPEG in memory for browser viewing without modifying original.
            jpg = create_preview_jpeg_bytes(orig, max_size=2400, quality=92)
            return Response(content=jpg, media_type="image/jpeg")

        media_type = "image/png" if ext == ".png" else "image/jpeg"
        return FileResponse(orig, media_type=media_type)

    # ------------------------------------------------------------------
    # Decisions & Bulk Actions (User ALWAYS overrides AI)
    # ------------------------------------------------------------------
    @api.patch("/photos/{photo_id}/decision")
    def patch_photo_decision(photo_id: str, payload: DecisionPatchPayload) -> dict[str, Any]:
        update_override = payload.clearOverride or (payload.overriddenCategory is not None)
        override_val = None if payload.clearOverride else payload.overriddenCategory
        updated = db.update_decision(
            photo_id=photo_id,
            status=payload.status,
            overridden_category=override_val,
            update_override=update_override,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="Foto tidak ditemukan.")
        return updated

    @api.post("/sessions/{session_id}/decisions/bulk")
    def bulk_decisions(session_id: str, payload: BulkDecisionPayload) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        if not payload.photoIds and not payload.group:
            raise HTTPException(status_code=400, detail="Berikan 'photoIds' atau 'group' untuk aksi massal.")

        update_override = payload.ignoreFlags or (payload.overriddenCategory is not None)
        override_val = "bagus" if payload.ignoreFlags else payload.overriddenCategory

        updated_count = db.bulk_update_decisions(
            session_id=session_id,
            photo_ids=payload.photoIds,
            group=payload.group,
            status=payload.status,
            overridden_category=override_val,
            update_override=update_override,
        )
        return {
            "sessionId": session_id,
            "updatedCount": updated_count,
            "groups": db.get_group_counts(session_id),
        }

    # ------------------------------------------------------------------
    # Settings + instant re-analysis (no re-uploading!)
    # ------------------------------------------------------------------
    @api.put("/sessions/{session_id}/settings")
    def update_settings_and_reanalyze(
        session_id: str,
        payload: SessionSettingsPayload,
    ) -> dict[str, Any]:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        updated_session = db.update_session_settings(session_id, payload.model_dump())
        reanalyzed = analyzer.reanalyze_from_stored_features(session_id)
        return {
            "session": updated_session,
            "reanalyzedCount": reanalyzed,
            "groups": db.get_group_counts(session_id),
        }

    # ------------------------------------------------------------------
    # Export kept photos (ZIP of originals + CSV manifest)
    # ------------------------------------------------------------------
    @api.get("/sessions/{session_id}/export")
    def export_kept_photos(session_id: str) -> StreamingResponse:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")

        rows = db.get_session_photos_raw(session_id)
        kept_rows = [r for r in rows if (r.get("decision_status") or "undecided") == "keep"]
        if not kept_rows:
            raise HTTPException(
                status_code=400,
                detail="Belum ada foto berstatus 'Simpan' (Keep) untuk diekspor.",
            )

        zip_buffer = io.BytesIO()
        csv_buffer = io.StringIO()
        csv_writer = csv.writer(csv_buffer)
        csv_writer.writerow(
            [
                "exported_filename",
                "original_filename",
                "decision_status",
                "ai_primary_category",
                "overridden_category",
                "effective_category",
                "active_flags",
                "model_version",
            ]
        )

        used_names: dict[str, int] = {}
        with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for r in kept_rows:
                orig_path = Path(r["original_path"])
                if not orig_path.is_file():
                    continue
                base_name = r["filename"]
                if base_name in used_names:
                    used_names[base_name] += 1
                    stem = Path(base_name).stem
                    ext = Path(base_name).suffix
                    arc_name = f"{stem}_{used_names[base_name]}{ext}"
                else:
                    used_names[base_name] = 1
                    arc_name = base_name

                zf.write(orig_path, arcname=f"photos/{arc_name}")

                flags_dict = json.loads(r["flags_json"]) if r.get("flags_json") else {}
                active_flags = ";".join(k for k, v in flags_dict.items() if v)
                ai_cat = r.get("primary_category") or ""
                override_cat = r.get("overridden_category") or ""
                eff_cat = override_cat or ai_cat

                csv_writer.writerow(
                    [
                        arc_name,
                        r["filename"],
                        "keep",
                        ai_cat,
                        override_cat,
                        eff_cat,
                        active_flags,
                        r.get("model_version") or "",
                    ]
                )

            zf.writestr("kept_photos.csv", csv_buffer.getvalue().encode("utf-8"))

        zip_buffer.seek(0)
        headers = {
            "Content-Disposition": f'attachment; filename="picksel_export_{session_id}.zip"',
        }
        return StreamingResponse(zip_buffer, media_type="application/zip", headers=headers)

    return api


app = create_app()
