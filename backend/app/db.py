"""SQLite database access layer for Picksel.

Tables match the specification:
  - sessions(id, created_at, settings_json, status, total_photos, processed_photos, error_message)
  - photos(id, session_id, filename, original_path, thumb_path, width, height, file_size, created_at)
  - analyses(photo_id, probabilities_json, flags_json, primary_category, model_version,
             features_json, reasons_json, histogram_json, analyzed_at)
  - decisions(photo_id, status, overridden_category, updated_at)

All queries use parameterized SQL and SQLite WAL mode for smooth concurrent
polling during background analysis jobs.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from ml import config as ml_config


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def default_session_settings() -> dict[str, Any]:
    return {
        "thresholds": dict(ml_config.DEFAULT_THRESHOLDS),
        "compositionMode": "center",
    }


SCHEMA_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    total_photos INTEGER NOT NULL DEFAULT 0,
    processed_photos INTEGER NOT NULL DEFAULT 0,
    error_message TEXT
);

CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    original_path TEXT NOT NULL,
    thumb_path TEXT,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    file_size INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_photos_session ON photos(session_id);

CREATE TABLE IF NOT EXISTS analyses (
    photo_id TEXT PRIMARY KEY,
    probabilities_json TEXT NOT NULL,
    flags_json TEXT NOT NULL,
    primary_category TEXT NOT NULL,
    model_version TEXT NOT NULL,
    features_json TEXT NOT NULL,
    reasons_json TEXT NOT NULL,
    histogram_json TEXT NOT NULL,
    analyzed_at TEXT NOT NULL,
    FOREIGN KEY (photo_id) REFERENCES photos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS decisions (
    photo_id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'undecided',
    overridden_category TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (photo_id) REFERENCES photos(id) ON DELETE CASCADE
);
"""


class Database:
    """Lightweight SQLite wrapper for Picksel."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        conn = self._connect()
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self.connection() as conn:
            conn.executescript(SCHEMA_SQL)

    # ------------------------------------------------------------------
    # Sessions
    # ------------------------------------------------------------------
    def create_session(self, session_id: str, settings: dict[str, Any] | None = None) -> dict[str, Any]:
        now = utc_now_iso()
        cfg = settings or default_session_settings()
        with self.connection() as conn:
            conn.execute(
                """
                INSERT INTO sessions (id, created_at, settings_json, status, total_photos, processed_photos)
                VALUES (?, ?, ?, 'idle', 0, 0)
                """,
                (session_id, now, json.dumps(cfg)),
            )
        return self.get_session(session_id)  # type: ignore[return-value]

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self.connection() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if row is None:
                return None
            return self._row_to_session(row)

    def list_sessions(self, limit: int = 20) -> list[dict[str, Any]]:
        with self.connection() as conn:
            rows = conn.execute(
                "SELECT * FROM sessions ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [self._row_to_session(r) for r in rows]

    def update_session_status(
        self,
        session_id: str,
        status: str,
        total_photos: int | None = None,
        processed_photos: int | None = None,
        error_message: str | None = None,
    ) -> None:
        with self.connection() as conn:
            current = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if current is None:
                return
            conn.execute(
                """
                UPDATE sessions
                SET status = ?, total_photos = ?, processed_photos = ?, error_message = ?
                WHERE id = ?
                """,
                (
                    status,
                    current["total_photos"] if total_photos is None else total_photos,
                    current["processed_photos"] if processed_photos is None else processed_photos,
                    error_message,
                    session_id,
                ),
            )

    def increment_session_processed(self, session_id: str, delta: int = 1) -> None:
        with self.connection() as conn:
            conn.execute(
                "UPDATE sessions SET processed_photos = processed_photos + ? WHERE id = ?",
                (delta, session_id),
            )

    def update_session_settings(self, session_id: str, settings: dict[str, Any]) -> dict[str, Any] | None:
        with self.connection() as conn:
            conn.execute(
                "UPDATE sessions SET settings_json = ? WHERE id = ?",
                (json.dumps(settings), session_id),
            )
        return self.get_session(session_id)

    @staticmethod
    def _row_to_session(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "createdAt": row["created_at"],
            "settings": json.loads(row["settings_json"]),
            "status": row["status"],
            "totalPhotos": row["total_photos"],
            "processedPhotos": row["processed_photos"],
            "errorMessage": row["error_message"],
        }

    # ------------------------------------------------------------------
    # Photos & Analyses
    # ------------------------------------------------------------------
    def insert_photo(
        self,
        photo_id: str,
        session_id: str,
        filename: str,
        original_path: str,
        width: int,
        height: int,
        file_size: int,
        thumb_path: str | None = None,
    ) -> None:
        now = utc_now_iso()
        with self.connection() as conn:
            conn.execute(
                """
                INSERT INTO photos (id, session_id, filename, original_path, thumb_path, width, height, file_size, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (photo_id, session_id, filename, original_path, thumb_path, width, height, file_size, now),
            )
            conn.execute(
                """
                INSERT INTO decisions (photo_id, status, overridden_category, updated_at)
                VALUES (?, 'undecided', NULL, ?)
                """,
                (photo_id, now),
            )
            conn.execute(
                "UPDATE sessions SET total_photos = (SELECT COUNT(*) FROM photos WHERE session_id = ?) WHERE id = ?",
                (session_id, session_id),
            )

    def save_analysis(
        self,
        photo_id: str,
        thumb_path: str | None,
        width: int,
        height: int,
        probabilities: dict[str, float],
        flags: dict[str, bool],
        primary_category: str,
        model_version: str,
        features: dict[str, float],
        reasons: dict[str, str],
        histogram: list[int],
    ) -> None:
        now = utc_now_iso()
        with self.connection() as conn:
            if thumb_path is not None:
                conn.execute(
                    "UPDATE photos SET thumb_path = ?, width = ?, height = ? WHERE id = ?",
                    (thumb_path, width, height, photo_id),
                )
            conn.execute(
                """
                INSERT INTO analyses (
                    photo_id, probabilities_json, flags_json, primary_category,
                    model_version, features_json, reasons_json, histogram_json, analyzed_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(photo_id) DO UPDATE SET
                    probabilities_json = excluded.probabilities_json,
                    flags_json = excluded.flags_json,
                    primary_category = excluded.primary_category,
                    model_version = excluded.model_version,
                    features_json = excluded.features_json,
                    reasons_json = excluded.reasons_json,
                    histogram_json = excluded.histogram_json,
                    analyzed_at = excluded.analyzed_at
                """,
                (
                    photo_id,
                    json.dumps(probabilities),
                    json.dumps(flags),
                    primary_category,
                    model_version,
                    json.dumps(features),
                    json.dumps(reasons, ensure_ascii=False),
                    json.dumps(histogram),
                    now,
                ),
            )

    def get_session_photos_raw(self, session_id: str) -> list[dict[str, Any]]:
        """Fetch raw photo records for a session (used by analyzer & export)."""
        with self.connection() as conn:
            rows = conn.execute(
                """
                SELECT p.*, a.probabilities_json, a.flags_json, a.primary_category,
                       a.model_version, a.features_json, a.reasons_json, a.histogram_json,
                       d.status AS decision_status, d.overridden_category
                FROM photos p
                LEFT JOIN analyses a ON a.photo_id = p.id
                LEFT JOIN decisions d ON d.photo_id = p.id
                WHERE p.session_id = ?
                ORDER BY p.created_at ASC, p.filename ASC
                """,
                (session_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_group_counts(self, session_id: str) -> dict[str, Any]:
        """Compute counts per effective group (user override always wins over AI)."""
        rows = self.get_session_photos_raw(session_id)
        groups: dict[str, int] = {
            "all": len(rows),
            "bagus": 0,
            "blur": 0,
            "off_center": 0,
            "poor_quality": 0,
            "overexposed": 0,
            "underexposed": 0,
        }
        decisions: dict[str, int] = {"keep": 0, "reject": 0, "undecided": 0}
        analyzed_count = 0

        for r in rows:
            status = r.get("decision_status") or "undecided"
            if status in decisions:
                decisions[status] += 1

            ai_cat = r.get("primary_category")
            if ai_cat is not None:
                analyzed_count += 1

            effective_group = r.get("overridden_category") or ai_cat
            if effective_group in groups:
                groups[effective_group] += 1

        return {
            "sessionId": session_id,
            "total": len(rows),
            "analyzed": analyzed_count,
            "groups": groups,
            "decisions": decisions,
        }

    def list_photos_paginated(
        self,
        session_id: str,
        group: str = "all",
        decision: str | None = None,
        page: int = 1,
        page_size: int = 60,
    ) -> dict[str, Any]:
        """Return paginated lightweight photo cards for the review thumbnail grid."""
        rows = self.get_session_photos_raw(session_id)
        filtered: list[dict[str, Any]] = []

        for r in rows:
            effective_group = r.get("overridden_category") or r.get("primary_category") or "pending"
            dec_status = r.get("decision_status") or "undecided"

            if group and group != "all":
                if effective_group != group:
                    continue
            if decision and decision != "all":
                if dec_status != decision:
                    continue

            flags = json.loads(r["flags_json"]) if r.get("flags_json") else {}
            probs = json.loads(r["probabilities_json"]) if r.get("probabilities_json") else {}
            filtered.append(
                {
                    "id": r["id"],
                    "sessionId": r["session_id"],
                    "filename": r["filename"],
                    "width": r["width"],
                    "height": r["height"],
                    "hasThumb": bool(r["thumb_path"]),
                    "thumbUrl": f"/photos/{r['id']}/thumb" if r["thumb_path"] else None,
                    "probabilities": probs,
                    "flags": flags,
                    "primaryCategory": r.get("primary_category"),
                    "effectiveCategory": effective_group,
                    "modelVersion": r.get("model_version"),
                    "decision": {
                        "status": dec_status,
                        "overriddenCategory": r.get("overridden_category"),
                    },
                }
            )

        total = len(filtered)
        start = max(0, (page - 1) * page_size)
        end = start + page_size
        return {
            "items": filtered[start:end],
            "total": total,
            "page": page,
            "pageSize": page_size,
            "totalPages": max(1, (total + page_size - 1) // page_size),
        }

    def list_recent_analyzed_thumbs(self, session_id: str, limit: int = 24) -> list[dict[str, Any]]:
        """Return most recently analyzed photos so the progress screen shows thumbnails live."""
        with self.connection() as conn:
            rows = conn.execute(
                """
                SELECT p.id, p.filename, p.thumb_path, a.primary_category, a.flags_json,
                       d.overridden_category, d.status AS decision_status
                FROM photos p
                JOIN analyses a ON a.photo_id = p.id
                LEFT JOIN decisions d ON d.photo_id = p.id
                WHERE p.session_id = ?
                ORDER BY a.analyzed_at DESC
                LIMIT ?
                """,
                (session_id, limit),
            ).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                out.append(
                    {
                        "id": r["id"],
                        "filename": r["filename"],
                        "thumbUrl": f"/photos/{r['id']}/thumb" if r["thumb_path"] else None,
                        "primaryCategory": r["overridden_category"] or r["primary_category"],
                        "flags": json.loads(r["flags_json"]),
                        "decisionStatus": r["decision_status"] or "undecided",
                    }
                )
            return out

    def get_photo_detail(self, photo_id: str) -> dict[str, Any] | None:
        with self.connection() as conn:
            r = conn.execute(
                """
                SELECT p.*, a.probabilities_json, a.flags_json, a.primary_category,
                       a.model_version, a.features_json, a.reasons_json, a.histogram_json, a.analyzed_at,
                       d.status AS decision_status, d.overridden_category, d.updated_at AS decision_updated_at
                FROM photos p
                LEFT JOIN analyses a ON a.photo_id = p.id
                LEFT JOIN decisions d ON d.photo_id = p.id
                WHERE p.id = ?
                """,
                (photo_id,),
            ).fetchone()
            if r is None:
                return None

            ai_cat = r["primary_category"]
            overridden = r["overridden_category"]
            return {
                "id": r["id"],
                "sessionId": r["session_id"],
                "filename": r["filename"],
                "originalPath": r["original_path"],
                "thumbPath": r["thumb_path"],
                "width": r["width"],
                "height": r["height"],
                "fileSize": r["file_size"],
                "thumbUrl": f"/photos/{r['id']}/thumb" if r["thumb_path"] else None,
                "originalUrl": f"/photos/{r['id']}/original",
                "probabilities": json.loads(r["probabilities_json"]) if r["probabilities_json"] else {},
                "flags": json.loads(r["flags_json"]) if r["flags_json"] else {},
                "primaryCategory": ai_cat,
                "effectiveCategory": overridden or ai_cat or "pending",
                "modelVersion": r["model_version"],
                "features": json.loads(r["features_json"]) if r["features_json"] else {},
                "reasons": json.loads(r["reasons_json"]) if r["reasons_json"] else {},
                "histogram": json.loads(r["histogram_json"]) if r["histogram_json"] else [],
                "analyzedAt": r["analyzed_at"],
                "decision": {
                    "status": r["decision_status"] or "undecided",
                    "overriddenCategory": overridden,
                    "updatedAt": r["decision_updated_at"],
                },
            }

    # ------------------------------------------------------------------
    # Decisions (User ALWAYS overrides AI)
    # ------------------------------------------------------------------
    def update_decision(
        self,
        photo_id: str,
        status: str | None = None,
        overridden_category: str | None = None,
        update_override: bool = False,
    ) -> dict[str, Any] | None:
        now = utc_now_iso()
        with self.connection() as conn:
            exists = conn.execute("SELECT id FROM photos WHERE id = ?", (photo_id,)).fetchone()
            if exists is None:
                return None
            current = conn.execute("SELECT * FROM decisions WHERE photo_id = ?", (photo_id,)).fetchone()
            cur_status = current["status"] if current else "undecided"
            cur_override = current["overridden_category"] if current else None

            new_status = status if status is not None else cur_status
            new_override = overridden_category if update_override else cur_override

            conn.execute(
                """
                INSERT INTO decisions (photo_id, status, overridden_category, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(photo_id) DO UPDATE SET
                    status = excluded.status,
                    overridden_category = excluded.overridden_category,
                    updated_at = excluded.updated_at
                """,
                (photo_id, new_status, new_override, now),
            )
        return self.get_photo_detail(photo_id)

    def bulk_update_decisions(
        self,
        session_id: str,
        photo_ids: list[str] | None,
        group: str | None,
        status: str | None = None,
        overridden_category: str | None = None,
        update_override: bool = False,
    ) -> int:
        """Apply a bulk decision or category override to selected IDs or an entire group."""
        target_ids: list[str] = []
        if photo_ids:
            with self.connection() as conn:
                placeholders = ",".join("?" for _ in photo_ids)
                rows = conn.execute(
                    f"SELECT id FROM photos WHERE session_id = ? AND id IN ({placeholders})",
                    [session_id, *photo_ids],
                ).fetchall()
                target_ids = [r["id"] for r in rows]
        elif group:
            rows = self.get_session_photos_raw(session_id)
            for r in rows:
                eff = r.get("overridden_category") or r.get("primary_category") or "pending"
                if group == "all" or eff == group:
                    target_ids.append(r["id"])

        now = utc_now_iso()
        updated = 0
        with self.connection() as conn:
            for pid in target_ids:
                current = conn.execute("SELECT * FROM decisions WHERE photo_id = ?", (pid,)).fetchone()
                cur_status = current["status"] if current else "undecided"
                cur_override = current["overridden_category"] if current else None
                new_status = status if status is not None else cur_status
                new_override = overridden_category if update_override else cur_override
                conn.execute(
                    """
                    INSERT INTO decisions (photo_id, status, overridden_category, updated_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(photo_id) DO UPDATE SET
                        status = excluded.status,
                        overridden_category = excluded.overridden_category,
                        updated_at = excluded.updated_at
                    """,
                    (pid, new_status, new_override, now),
                )
                updated += 1
        return updated
