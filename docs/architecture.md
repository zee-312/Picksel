# Picksel — System Architecture

## 1. System Overview (100% Local Processing)

Picksel runs completely on the photographer's local machine. No photographs, thumbnails, or session metadata are ever sent to third-party servers.

```mermaid
flowchart LR
    U["Photographer (Browser - Indonesian UI)"] --> FE["Next.js 15 Frontend (App Router + Tailwind)"]
    FE -->|REST API localhost:8000| API["FastAPI Backend (backend/app/main.py)"]
    API --> DB["SQLite WAL (sessions, photos, analyses, decisions)"]
    API --> FS["Local Storage (originals/ & thumbs/)"]
    API --> POOL["AnalysisService (ProcessPoolExecutor)"]
    POOL --> IO["ml/image_io.py (JPG/PNG/HEIC + EXIF)"]
    POOL --> FEAT["ml/features.py (24 CV Features + Histogram)"]
    POOL --> MODEL["ml/models/best_model.joblib (or RuleBasedDetector fallback)"]
```

## 2. Data Flow

```mermaid
sequenceDiagram
    participant User as Photographer
    participant FE as Next.js UI
    participant API as FastAPI
    participant Pool as Worker Pool
    participant DB as SQLite

    User->>FE: Drop photos / folder (500+ supported)
    FE->>API: POST /sessions -> POST /sessions/{id}/photos (chunked)
    API->>DB: Validate JPG/PNG/HEIC, store originals, reject corrupt files
    FE->>API: POST /sessions/{id}/analyze
    API->>Pool: Dispatch photos to ProcessPoolExecutor
    loop Per photo
        Pool->>Pool: Generate <=480px thumbnail + 24 CV features + ML probabilities
        Pool->>DB: Save analysis, flags, Indonesian reasons & 64-bin histogram
    end
    FE->>API: Poll GET /sessions/{id}/progress (thumbnails stream live)
    User->>FE: Review groups, zoom detail, compare 2 photos, override Keep/Reject
    FE->>API: PATCH /photos/{id}/decision or POST /sessions/{id}/decisions/bulk
    User->>FE: Adjust sensitivity sliders / composition mode ("Analisis ulang")
    FE->>API: PUT /sessions/{id}/settings (instant re-evaluation from stored features)
    User->>FE: Export kept photos
    FE->>API: GET /sessions/{id}/export -> ZIP of originals + kept_photos.csv
```

## 3. SQLite Schema (`backend/app/db.py`)

- `sessions(id, created_at, settings_json, status, total_photos, processed_photos, error_message)`
- `photos(id, session_id, filename, original_path, thumb_path, width, height, file_size, created_at)`
- `analyses(photo_id, probabilities_json, flags_json, primary_category, model_version, features_json, reasons_json, histogram_json, analyzed_at)`
- `decisions(photo_id, status, overridden_category, updated_at)`

## 4. Machine Learning Pipeline (`ml/`)

```mermaid
flowchart TD
    RAW["ml/data/raw/<session_id>/ (Real Photos)"] --> LH["ml/label_helper.py (Manual Labeling UI)"]
    LH --> CSV["ml/data/labels.csv"]
    CSV --> SYN["ml/generate_synthetic.py (Gaussian/Motion Blur, Over/Under, Off-Center, Noise/JPEG, Combos)"]
    SYN --> CSV
    CSV --> SPLIT["ml/split_dataset.py (Session-Grouped, Real-Only Test & Val)"]
    SPLIT --> REP["ml/dataset_report.py -> ml/reports/dataset_summary.md"]
    SPLIT --> TRAIN["ml/train.py (Baseline vs Random Forest vs SVM + Optional MobileNetV2)"]
    TRAIN --> BEST["ml/models/best_model.joblib"]
    BEST --> EVAL["ml/evaluate.py (Held-Out Real Test CSV + PNG Confusion Matrices)"]
    BEST --> ETH["ml/ethics_eval.py (Lighting & Face Subgroup Analysis -> docs/evaluation_for_report.md)"]
```

## 5. Hard Engineering & Ethical Guarantees
1. **User Always Wins**: `effectiveCategory = decisions.overridden_category ?? analyses.primary_category`; `decisions.status` (`keep` / `reject` / `undecided`) is never overwritten by re-analysis.
2. **Non-Destructive**: Original photos under `backend/storage/<session>/originals/` are never edited or deleted; `reject` only sets a SQLite status flag.
3. **Zero Leakage**: `split_dataset.py` enforces real-only test/val sets, zero `session_id` overlap, and automatic exclusion of synthetic variants derived from `val`/`test` parents.
4. **Honest Metrics**: No metrics are hardcoded anywhere; all tables and charts in `ml/reports/` and `docs/evaluation_for_report.md` are computed live from real data.
