"""Lightweight local web labeling helper for Picksel real photos.

Serves a dark-mode, keyboard-driven labeling page on localhost using Python's
standard library ``http.server`` (zero external dependencies or frontend build).
Every photo stays strictly on the local machine and ``labels.csv`` is updated
atomically after every save.

Keyboard shortcuts in the browser:
  1-5           Toggle Blur, Tidak Center, Kualitas Buruk, Overexposed, Underexposed
  0 or G        Mark as Bagus (clears all 5 flags)
  Enter / Right Save current photo and move to next
  Left          Move to previous photo
  S             Skip to next photo without saving

Usage:
  python -m ml.label_helper
  python -m ml.label_helper --port 8765 --no-browser
"""

from __future__ import annotations

import argparse
import json
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from ml import config
from ml.image_io import (
    CorruptImageError,
    create_preview_jpeg_bytes,
    infer_session_id,
    iter_images,
    normalize_label_row,
    read_labels_csv,
    to_relative_posix,
    write_labels_csv_atomic,
)


class LabelStore:
    """Thread-safe coordinator between ``ml/data/raw/`` and ``ml/data/labels.csv``."""

    def __init__(self, data_dir: Path, raw_dir: Path, labels_csv: Path) -> None:
        self.data_dir = data_dir.resolve()
        self.raw_dir = raw_dir.resolve()
        self.labels_csv = labels_csv.resolve()
        self._lock = threading.Lock()

    def _safe_resolve_under_data(self, rel_path: str) -> Path:
        clean_rel = rel_path.replace("\\", "/").lstrip("/")
        candidate = (self.data_dir / clean_rel).resolve()
        try:
            candidate.relative_to(self.data_dir)
        except ValueError as exc:
            raise PermissionError(f"Path escapes data directory: {rel_path}") from exc
        return candidate

    def list_photos_payload(self) -> dict[str, Any]:
        """Return all discovered real photos merged with existing labels and counts."""
        with self._lock:
            existing_rows = read_labels_csv(self.labels_csv)
            by_path = {row["filepath"]: row for row in existing_rows}

            photos: list[dict[str, Any]] = []
            counts: dict[str, int] = {"total": 0, "labeled": 0, "bagus": 0}
            for col in config.LABEL_COLUMNS:
                counts[col] = 0

            for img_path in iter_images(self.raw_dir):
                rel = to_relative_posix(img_path, self.data_dir)
                saved = by_path.get(rel)
                labeled = saved is not None
                session_id = saved["session_id"] if saved and saved["session_id"] else infer_session_id(
                    img_path, self.raw_dir
                )
                labels = {col: int(saved[col]) if saved else 0 for col in config.LABEL_COLUMNS}

                counts["total"] += 1
                if labeled:
                    counts["labeled"] += 1
                    if all(v == 0 for v in labels.values()):
                        counts["bagus"] += 1
                    for col, val in labels.items():
                        counts[col] += val

                photos.append(
                    {
                        "filepath": rel,
                        "filename": img_path.name,
                        "session_id": session_id,
                        "labeled": labeled,
                        "labels": labels,
                        "scene_lighting": saved.get("scene_lighting", "") if saved else "",
                        "has_face": saved.get("has_face", "") if saved else "",
                        "notes": saved.get("notes", "") if saved else "",
                    }
                )

            return {"photos": photos, "counts": counts}

    def save_label(self, payload: dict[str, Any]) -> dict[str, str]:
        """Validate and atomically upsert a single real photo label into ``labels.csv``."""
        filepath = str(payload.get("filepath", "")).replace("\\", "/").strip()
        if not filepath:
            raise ValueError("Missing 'filepath'.")
        abs_path = self._safe_resolve_under_data(filepath)
        if not abs_path.is_file():
            raise FileNotFoundError(f"Photo does not exist: {filepath}")

        labels_obj = payload.get("labels", {})
        if not isinstance(labels_obj, dict):
            raise ValueError("'labels' must be an object.")

        scene_lighting = str(payload.get("scene_lighting", "")).strip()
        if scene_lighting not in config.VALID_SCENE_LIGHTING:
            raise ValueError(f"Invalid scene_lighting '{scene_lighting}'.")

        has_face = str(payload.get("has_face", "")).strip()
        if has_face not in ("", "0", "1"):
            raise ValueError(f"Invalid has_face '{has_face}'. Expected '', '0', or '1'.")

        session_id = str(payload.get("session_id", "")).strip() or infer_session_id(abs_path, self.raw_dir)
        notes = str(payload.get("notes", "")).strip()

        new_row: dict[str, Any] = {
            "filepath": filepath,
            "source": "real",
            "session_id": session_id,
            "parent_image": "",
            "scene_lighting": scene_lighting,
            "has_face": has_face,
            "notes": notes,
        }
        for col in config.LABEL_COLUMNS:
            val = int(bool(labels_obj.get(col, 0)))
            new_row[col] = str(val)

        normalized = normalize_label_row(new_row)

        with self._lock:
            existing_rows = read_labels_csv(self.labels_csv)
            by_path = {row["filepath"]: row for row in existing_rows}
            by_path[filepath] = normalized
            ordered = sorted(by_path.values(), key=lambda r: (r["source"], r["filepath"]))
            write_labels_csv_atomic(self.labels_csv, ordered)

        return normalized

    def render_preview(self, rel_path: str) -> bytes:
        abs_path = self._safe_resolve_under_data(rel_path)
        return create_preview_jpeg_bytes(abs_path, max_size=1400, quality=85)


HTML_PAGE = """<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Picksel — Alat Pelabelan Foto Manual</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, system-ui, sans-serif; background: #0b0b0e; color: #f3f4f6; }
    header { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; background: #141419; border-bottom: 1px solid #262630; gap: 12px; flex-wrap: wrap; }
    .brand { font-weight: 700; font-size: 16px; }
    .stats { font-size: 13px; color: #a1a1aa; display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
    .layout { display: grid; grid-template-columns: 1fr 340px; height: calc(100vh - 57px); }
    @media (max-width: 900px) { .layout { grid-template-columns: 1fr; height: auto; } }
    .viewer { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 16px; background: #08080a; position: relative; min-height: 420px; }
    .viewer img { max-width: 100%; max-height: calc(100vh - 130px); object-fit: contain; border-radius: 6px; box-shadow: 0 8px 30px rgba(0,0,0,0.6); }
    .caption { margin-top: 10px; font-size: 13px; color: #a1a1aa; }
    .panel { padding: 16px; background: #141419; border-left: 1px solid #262630; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
    .section-title { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #a1a1aa; margin: 0 0 6px; }
    .btn-grid { display: grid; gap: 8px; }
    button { cursor: pointer; border: 1px solid #2e2e3a; background: #1d1d24; color: #f3f4f6; padding: 10px 12px; border-radius: 8px; font-size: 14px; text-align: left; display: flex; justify-content: space-between; align-items: center; }
    button:hover { border-color: #525264; }
    button.active { background: #dc2626; border-color: #ef4444; color: #fff; font-weight: 600; }
    button.good.active { background: #15803d; border-color: #22c55e; }
    button.primary { background: #2563eb; border-color: #3b82f6; justify-content: center; font-weight: 600; }
    button.primary:hover { background: #1d4ed8; }
    .kbd { font-size: 11px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.12); color: #e4e4e7; }
    .row { display: flex; gap: 8px; }
    .row > * { flex: 1; justify-content: center; }
    input, select, textarea { width: 100%; background: #0f0f13; border: 1px solid #2e2e3a; color: #f3f4f6; border-radius: 6px; padding: 8px; font-size: 13px; }
    label.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #a1a1aa; }
    .empty { color: #a1a1aa; text-align: center; max-width: 460px; line-height: 1.6; }
    .toast { font-size: 12px; color: #86efac; min-height: 18px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">Picksel — Pelabelan Foto Real (100% Lokal)</div>
    <div class="stats">
      <span id="progressText">Memuat...</span>
      <select id="filterMode" style="width:auto;">
        <option value="unlabeled">Belum dilabeli</option>
        <option value="all">Semua foto</option>
      </select>
    </div>
  </header>
  <main class="layout">
    <section class="viewer" id="viewer">
      <div class="empty" id="emptyMsg" style="display:none;"></div>
      <img id="photoImg" alt="Pratinjau foto" style="display:none;" />
      <div class="caption" id="photoCaption"></div>
    </section>
    <aside class="panel">
      <div>
        <p class="section-title">Kategori Masalah (multi-label)</p>
        <div class="btn-grid">
          <button id="btn-bagus" class="good" onclick="markGood()"><span>Bagus (tanpa masalah)</span><span class="kbd">0 / G</span></button>
          <button id="btn-blur" onclick="toggleFlag('blur')"><span>Blur</span><span class="kbd">1</span></button>
          <button id="btn-off_center" onclick="toggleFlag('off_center')"><span>Tidak Center</span><span class="kbd">2</span></button>
          <button id="btn-poor_quality" onclick="toggleFlag('poor_quality')"><span>Kualitas Buruk</span><span class="kbd">3</span></button>
          <button id="btn-overexposed" onclick="toggleFlag('overexposed')"><span>Overexposed</span><span class="kbd">4</span></button>
          <button id="btn-underexposed" onclick="toggleFlag('underexposed')"><span>Underexposed</span><span class="kbd">5</span></button>
        </div>
      </div>

      <div class="btn-grid">
        <p class="section-title">Metadata Sesi & Subgrup (opsional)</p>
        <label class="field">Session ID (untuk split bebas leakage)
          <input id="sessionInput" type="text" />
        </label>
        <div class="row">
          <label class="field">Pencahayaan
            <select id="lightingInput">
              <option value="">(Kosong)</option>
              <option value="bright">Bright</option>
              <option value="normal">Normal</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label class="field">Ada Wajah?
            <select id="faceInput">
              <option value="">(Kosong)</option>
              <option value="1">Ya (1)</option>
              <option value="0">Tidak (0)</option>
            </select>
          </label>
        </div>
        <label class="field">Catatan (mis. low-key artistik)
          <textarea id="notesInput" rows="2" placeholder="Opsional..."></textarea>
        </label>
      </div>

      <div class="btn-grid">
        <button class="primary" onclick="saveAndNext()">Simpan & Lanjut (Enter)</button>
        <div class="row">
          <button onclick="prevPhoto()">&larr; Sebelumnya</button>
          <button onclick="skipPhoto()">Lewati (S)</button>
        </div>
        <div class="toast" id="statusToast"></div>
      </div>
    </aside>
  </main>

  <script>
    const FLAGS = ["blur", "off_center", "poor_quality", "overexposed", "underexposed"];
    let allPhotos = [];
    let visiblePhotos = [];
    let counts = {};
    let idx = 0;
    let draft = { blur: 0, off_center: 0, poor_quality: 0, overexposed: 0, underexposed: 0 };

    async function loadPhotos(preservePath = null) {
      const res = await fetch("/api/photos");
      const data = await res.json();
      allPhotos = data.photos || [];
      counts = data.counts || {};
      applyFilter(preservePath);
    }

    function applyFilter(preservePath = null) {
      const mode = document.getElementById("filterMode").value;
      visiblePhotos = mode === "unlabeled" ? allPhotos.filter(p => !p.labeled) : [...allPhotos];
      if (preservePath) {
        const found = visiblePhotos.findIndex(p => p.filepath === preservePath);
        idx = found >= 0 ? found : Math.min(idx, Math.max(0, visiblePhotos.length - 1));
      } else {
        idx = Math.min(idx, Math.max(0, visiblePhotos.length - 1));
      }
      render();
    }

    function render() {
      const progress = document.getElementById("progressText");
      progress.textContent = `Dilabeli: ${counts.labeled || 0} / ${counts.total || 0} | Bagus: ${counts.bagus || 0} | Blur: ${counts.blur || 0} | Off-Center: ${counts.off_center || 0} | Poor: ${counts.poor_quality || 0} | Over: ${counts.overexposed || 0} | Under: ${counts.underexposed || 0}`;

      const img = document.getElementById("photoImg");
      const empty = document.getElementById("emptyMsg");
      const caption = document.getElementById("photoCaption");

      if (visiblePhotos.length === 0) {
        img.style.display = "none";
        caption.textContent = "";
        empty.style.display = "block";
        empty.textContent = allPhotos.length === 0
          ? "Belum ada foto di ml/data/raw/. Masukkan foto real ke subfolder ml/data/raw/<nama_sesi>/ lalu muat ulang halaman."
          : "Semua foto pada filter ini sudah dilabeli! Ganti filter ke 'Semua foto' untuk meninjau ulang.";
        return;
      }

      empty.style.display = "none";
      const item = visiblePhotos[idx];
      draft = { ...item.labels };
      img.style.display = "block";
      img.src = "/api/image?path=" + encodeURIComponent(item.filepath);
      caption.textContent = `[${idx + 1}/${visiblePhotos.length}] ${item.filepath}` + (item.labeled ? " (sudah dilabeli)" : "");

      document.getElementById("sessionInput").value = item.session_id || "";
      document.getElementById("lightingInput").value = item.scene_lighting || "";
      document.getElementById("faceInput").value = item.has_face || "";
      document.getElementById("notesInput").value = item.notes || "";
      syncButtons();
    }

    function syncButtons() {
      const isGood = FLAGS.every(f => !draft[f]);
      document.getElementById("btn-bagus").classList.toggle("active", isGood);
      for (const f of FLAGS) {
        document.getElementById("btn-" + f).classList.toggle("active", !!draft[f]);
      }
    }

    function toggleFlag(flag) {
      draft[flag] = draft[flag] ? 0 : 1;
      syncButtons();
    }

    function markGood() {
      for (const f of FLAGS) draft[f] = 0;
      syncButtons();
    }

    async function saveAndNext() {
      if (visiblePhotos.length === 0) return;
      const item = visiblePhotos[idx];
      const payload = {
        filepath: item.filepath,
        session_id: document.getElementById("sessionInput").value.trim(),
        labels: draft,
        scene_lighting: document.getElementById("lightingInput").value,
        has_face: document.getElementById("faceInput").value,
        notes: document.getElementById("notesInput").value.trim(),
      };
      const res = await fetch("/api/label", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const toast = document.getElementById("statusToast");
      if (!res.ok) {
        const err = await res.json();
        toast.textContent = "Gagal menyimpan: " + (err.error || res.statusText);
        toast.style.color = "#f87171";
        return;
      }
      toast.textContent = "Tersimpan: " + item.filename;
      toast.style.color = "#86efac";

      const mode = document.getElementById("filterMode").value;
      const nextPath = mode === "all" && idx + 1 < visiblePhotos.length ? visiblePhotos[idx + 1].filepath : null;
      await loadPhotos(nextPath);
    }

    function prevPhoto() {
      if (visiblePhotos.length === 0) return;
      idx = Math.max(0, idx - 1);
      render();
    }

    function skipPhoto() {
      if (visiblePhotos.length === 0) return;
      idx = Math.min(visiblePhotos.length - 1, idx + 1);
      render();
    }

    document.getElementById("filterMode").addEventListener("change", () => applyFilter());
    document.addEventListener("keydown", (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
      if (e.key === "1") toggleFlag("blur");
      else if (e.key === "2") toggleFlag("off_center");
      else if (e.key === "3") toggleFlag("poor_quality");
      else if (e.key === "4") toggleFlag("overexposed");
      else if (e.key === "5") toggleFlag("underexposed");
      else if (e.key === "0" || e.key.toLowerCase() === "g") markGood();
      else if (e.key === "Enter" || e.key === "ArrowRight") { e.preventDefault(); saveAndNext(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); prevPhoto(); }
      else if (e.key.toLowerCase() === "s") skipPhoto();
    });

    loadPhotos();
  </script>
</body>
</html>
"""


def _build_handler(store: LabelStore) -> type[BaseHTTPRequestHandler]:
    class LabelingRequestHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            # Keep terminal output quiet during labeling and tests.
            return

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/":
                encoded = HTML_PAGE.encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)
                return

            if parsed.path == "/api/photos":
                self._send_json(HTTPStatus.OK, store.list_photos_payload())
                return

            if parsed.path == "/api/image":
                query = parse_qs(parsed.query)
                rel_path = (query.get("path") or [""])[0]
                if not rel_path:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Missing 'path' query parameter."})
                    return
                try:
                    jpeg_bytes = store.render_preview(rel_path)
                except PermissionError as exc:
                    self._send_json(HTTPStatus.FORBIDDEN, {"error": str(exc)})
                    return
                except CorruptImageError as exc:
                    self._send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(exc)})
                    return
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(jpeg_bytes)))
                self.end_headers()
                self.wfile.write(jpeg_bytes)
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path != "/api/label":
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
                return

            content_length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(content_length)
            try:
                payload = json.loads(raw_body.decode("utf-8"))
                saved = store.save_label(payload)
            except PermissionError as exc:
                self._send_json(HTTPStatus.FORBIDDEN, {"error": str(exc)})
                return
            except FileNotFoundError as exc:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": str(exc)})
                return
            except (ValueError, json.JSONDecodeError) as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            self._send_json(HTTPStatus.OK, {"status": "saved", "row": saved})

    return LabelingRequestHandler


def create_server(
    data_dir: Path = config.DATA_DIR,
    raw_dir: Path = config.RAW_DATA_DIR,
    labels_csv: Path = config.LABELS_CSV_PATH,
    host: str = "127.0.0.1",
    port: int = 8765,
) -> ThreadingHTTPServer:
    """Create the local HTTP server (pass ``port=0`` in tests for an ephemeral port)."""
    store = LabelStore(data_dir=data_dir, raw_dir=raw_dir, labels_csv=labels_csv)
    handler_cls = _build_handler(store)
    return ThreadingHTTPServer((host, port), handler_cls)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run Picksel's local web photo labeling helper.")
    parser.add_argument("--data-dir", type=Path, default=config.DATA_DIR)
    parser.add_argument("--raw-dir", type=Path, default=config.RAW_DATA_DIR)
    parser.add_argument("--labels-csv", type=Path, default=config.LABELS_CSV_PATH)
    parser.add_argument("--host", type=str, default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true", help="Do not open browser automatically.")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    server = create_server(
        data_dir=args.data_dir,
        raw_dir=args.raw_dir,
        labels_csv=args.labels_csv,
        host=args.host,
        port=args.port,
    )
    url = f"http://{args.host}:{server.server_port}/"
    print(f"Picksel labeling helper running locally at {url}")
    print(f"Scanning raw photos in: {args.raw_dir}")
    print(f"Saving labels to:       {args.labels_csv}")
    print("Press Ctrl+C to stop.")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping labeling helper.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
