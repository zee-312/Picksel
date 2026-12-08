# Picksel — AI-Assisted Photo Culling for Photographers

> **Live Web App (Vercel):** https://picksel.vercel.app  
> **UI/UX Design Process (Lo-Fi → Hi-Fi):** [docs/design/DESIGN_PROCESS.md](docs/design/DESIGN_PROCESS.md)  
> **AI Algorithm Flow & Technical Spec:** [docs/ai_algorithm_flow.md](docs/ai_algorithm_flow.md)  
> **System Architecture:** [docs/architecture.md](docs/architecture.md)

Picksel is a 100% local, AI-assisted photo culling web application built to help photographers complete first-pass selection faster while reducing information overload and decision fatigue.

Every uploaded photo is analyzed locally using computer-vision feature extraction and multi-label machine learning models, grouping potential issues into 5 categories:
1. **Blur**
2. **Tidak Center** (`off_center`)
3. **Kualitas Buruk** (`poor_quality`)
4. **Overexposed**
5. **Underexposed**

Photos without detected issues go into **Bagus**. The photographer always has the final say: every AI prediction includes measured explanations, can be tuned via sensitivity sliders or composition mode without re-uploading, and can be overridden individually or in bulk. Original photo files are never deleted or sent to any third-party service.

---

## How the AI Algorithm Works (Quick Flow)

For the full mathematical specification, feature table (all 24 CV features), model comparison details, and anti-leakage split rules, see **[docs/ai_algorithm_flow.md](docs/ai_algorithm_flow.md)**.

```mermaid
flowchart LR
    A["Photo Batch\n(JPG / PNG / WebP / HEIC)"] --> B["Safe Decode + EXIF\n+ <=480px Thumbnail"]
    B --> C["Subject Detection\n(Haar Face -> Saliency)"]
    C --> D["24 CV Features\n+ 64-Bin Histogram"]
    D --> E["Multi-Label Scoring\n(RF / SVM / Rule Baseline)"]
    E --> F["Thresholds + Mode\n(Center / 1/3 / Bebas)"]
    F --> G["Flags + Primary Group\n+ Indonesian Explanation"]
    G --> H["Photographer Override\n(Keep / Reject / Move)\nAlways Wins"]
```

---

## Folder Structure

```text
picksel/
├── frontend/                     # Next.js 15 (App Router) + TypeScript + Tailwind CSS (Vercel-ready)
│   ├── public/demo/              # 12 real editorial studio sample photos for 1-click Demo Shoot
│   └── src/
│       ├── app/
│       │   ├── page.tsx          # Dual-theme Studio (Warm Daylight Paper Ingest + Graphite Darkroom)
│       │   ├── ethics/page.tsx   # Tentang & Etika AI page
│       │   ├── icon.svg          # Bespoke Optical Aperture-Pixel SVG favicon
│       │   └── api/              # Vercel Next.js API routes (/api/health, /api/model-meta)
│       ├── components/           # PickselLogo, UploadView, AnalysisProgress, ReviewWorkspace,
│       │                         # PhotoDetailModal, CompareModal, SettingsDrawer,
│       │                         # FinalSelectionView, HistogramChart
│       └── lib/
│           ├── engine/           # Browser CV Engine (cvAnalyzer, scoring, idbStore, exporter, unifiedClient)
│           └── api.ts            # Optional Python FastAPI bridge client
├── backend/                      # FastAPI + SQLite (WAL) + multiprocessing analysis service
│   ├── app/
│   │   ├── main.py               # All REST endpoints + ZIP/CSV export
│   │   ├── analyzer.py           # ProcessPoolExecutor worker + instant settings re-analysis
│   │   ├── db.py                 # SQLite schema & queries
│   │   ├── schemas.py            # Pydantic v2 models
│   │   └── config.py             # Local storage & worker configuration
│   ├── storage/                  # Local originals, thumbnails, picksel.db (gitignored)
│   └── tests/
│       ├── test_api.py           # End-to-end FastAPI test suite
│       └── benchmark_500.py      # 500-photo batch & 12MP latency benchmark
├── ml/                           # End-to-end reproducible ML pipeline
│   ├── config.py                 # Fixed seed (42), labels, Indonesian UI map, paths
│   ├── image_io.py               # Safe JPG/PNG/HEIC loader, EXIF transpose, atomic CSV I/O
│   ├── generate_synthetic.py     # Deterministic synthetic degradation generator
│   ├── label_helper.py           # Local web UI for fast manual real-photo labeling
│   ├── split_dataset.py          # Leakage-free session-grouped splitter (real-only test)
│   ├── dataset_report.py         # Auto-generates ml/reports/dataset_summary.md
│   ├── features.py               # 24 interpretable CV features + histogram + Indonesian reasons
│   ├── baseline.py               # Explainable rule-based baseline detector
│   ├── modeling.py               # Shared serializable multi-label wrapper
│   ├── train.py                  # Trains & cross-validates Baseline, Random Forest, SVM (+ optional MobileNetV2)
│   ├── evaluate.py               # Held-out real test evaluation (CSV + PNG charts)
│   ├── ethics_eval.py            # Subgroup analysis + auto-builds docs/evaluation_for_report.md
│   ├── notebooks/reproduce_evaluation.ipynb
│   └── tests/                    # Pytest suites (setup, dataset pipeline, ML pipeline)
├── docs/
│   ├── ai_algorithm_flow.md      # Detailed AI algorithm flow, 24 features, formulas & anti-leakage rules
│   ├── architecture.md           # Mermaid architecture & data-flow documentation
│   ├── evaluation_for_report.md  # Auto-generated report summary from ml/reports/
│   └── design/
│       ├── DESIGN_PROCESS.md     # Full UX/UI progression (Low-Fidelity Wireframes -> High-Fidelity Optical Editorial)
│       ├── lofi/                 # Low-fidelity wireframes (.figcraft + 3 PNG artboards)
│       └── hifi/                 # High-fidelity v2 UI & brand board (.figcraft + 4 PNG artboards)
├── AI_USAGE_LOG.md               # Honest AI usage declaration template
└── README.md                     # This instruction manual
```

---

## Prerequisites

- **Python 3.11+**
- **Node.js 20+** and **npm 10+**

---

## Installation

From `picksel/` (Windows PowerShell):

### 1. Python environment (shared by `ml/` and `backend/`)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r ml/requirements.txt
pip install -r backend/requirements.txt
```

*(Optional — only needed if you want to train the MobileNetV2 transfer-learning model in `ml/train.py --include-mobilenet`:)*
```powershell
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

### 2. Frontend dependencies

```powershell
cd frontend
npm install
cd ..
```

---

## Running Picksel Locally

Open two terminals in `picksel/`:

### Terminal 1 — FastAPI Backend (`http://127.0.0.1:8000`)

```powershell
.\.venv\Scripts\Activate.ps1
uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

> Note: If `ml/models/best_model.joblib` exists, the backend loads it automatically. Before training on your team's real photos, the backend falls back cleanly to the explainable rule-based detector (`baseline_rule_v1_fallback`) so the app is immediately usable.

### Terminal 2 — Next.js Frontend (`http://localhost:3000`)

```powershell
cd frontend
npm run dev
```

Open **`http://localhost:3000`** in your browser.

---

## Using the App

1. **Unggah**: Drag & drop files or an entire folder (`.jpg`, `.jpeg`, `.png`, `.heic`). Supports 500+ photos per batch via chunked uploads; corrupt/unsupported files are rejected cleanly without stopping the batch.
2. **Progres**: Watch thumbnails stream in live as the local worker pool extracts features and classifies each photo.
3. **Tinjau**:
   - Switch between group tabs (*Semua, Bagus, Blur, Tidak Center, Kualitas Buruk, Overexposed, Underexposed*) with live counts.
   - Click any thumbnail (or press `Space`) to open the **zoomable detail view** with 64-bin luminance histogram, category probabilities, Indonesian feature explanations, and manual group override (*Pindah Grup*).
   - Select any 2 photos and click **Bandingkan (2)** for side-by-side comparison.
   - Use bulk actions: **Pilih Semua**, **Simpan**, **Tolak**, **Abaikan Flag**.
   - **Keyboard shortcuts**: `K` = Simpan, `R` = Tolak, `←` / `→` = Navigasi, `Space` = Detail / Zoom, `Esc` = Tutup modal.
4. **Pengaturan Sensitivitas**: Open the sliders panel to tune per-category probability thresholds or switch composition mode (*Center*, *Rule of Thirds*, *Bebas*) and click **Analisis ulang** (instant, no re-upload).
5. **Seleksi Akhir & Ekspor**: Review Keep vs Reject totals and click **Ekspor Foto Simpan (ZIP + CSV)** to download original kept files plus `kept_photos.csv`.
6. **Tentang & Etika**: Visit `/ethics` from the top bar for a concise explanation of how the AI works, artistic limitations, and 100% local privacy.

---

## How to Retrain and Evaluate (Reproducible ML Pipeline)

1. **Add real photographer photos** grouped by shoot session into subfolders:
   ```text
   ml/data/raw/<session_name_01>/
   ml/data/raw/<session_name_02>/
   ml/data/raw/<session_name_03>/
   ...
   ```
   *(Aim for at least 5+ distinct shoot sessions covering Bagus and all 5 defect categories so the real-only held-out test set is well populated.)*
2. **Manually label real photos** with the local web helper (`http://127.0.0.1:8765`):
   ```powershell
   python -m ml.label_helper
   ```
3. **Generate synthetic degradations** from your clean ("Bagus") real photos:
   ```powershell
   python -m ml.generate_synthetic --seed 42
   ```
4. **Create leakage-free train/val/test splits** (test & val contain ONLY real photos; zero session/parent leakage):
   ```powershell
   python -m ml.split_dataset --seed 42
   python -m ml.dataset_report
   ```
5. **Train and compare models** (Baseline, Random Forest, SVM; add `--include-mobilenet` if PyTorch is installed):
   ```powershell
   python -m ml.train --seed 42
   ```
6. **Evaluate on the held-out real test set** (exports CSVs & PNG charts to `ml/reports/` and updates `ml/models/best_model.joblib`):
   ```powershell
   python -m ml.evaluate
   ```
7. **Run subgroup & ethics analysis** (updates `ml/reports/ethics_report.md` and auto-generates `docs/evaluation_for_report.md`):
   ```powershell
   python -m ml.ethics_eval
   ```
8. **Or reproduce all figures & tables interactively in Jupyter**:
   ```powershell
   jupyter notebook ml/notebooks/reproduce_evaluation.ipynb
   ```

---

## Running Tests & 500-Photo Benchmark

From `picksel/` with `.venv` active:

```powershell
# All ML + Backend automated tests
pytest -v

# 500-photo multiprocessing & 12MP latency benchmark
python -m backend.tests.benchmark_500

# Frontend TypeScript check & production build
cd frontend
npm run typecheck
npm run build
```
