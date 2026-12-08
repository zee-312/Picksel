# Picksel — AI Algorithm Flow & Technical Specification

This document explains how Picksel's computer-vision and machine-learning pipeline works from raw photo ingestion to multi-label prediction, explanation generation, and human-in-the-loop override. Every formula, feature name, and architectural stage reflects the actual implementation in `ml/`, `backend/app/`, and `frontend/src/lib/engine/`.

---

## 1. End-to-End System & AI Flow

Picksel separates **offline model training & evaluation** (Python `ml/`) from **online photo culling inference** (Dual-Engine: local Browser CV Engine on Vercel or local Python FastAPI ML Backend).

```mermaid
flowchart TD
    subgraph OFFLINE["Offline Training & Evaluation (ml/)"]
        A["Real Photos\nml/data/raw/<session_id>/"] --> B["Manual Labeling UI\nml/label_helper.py"]
        B --> C["ml/data/labels.csv\n5 binary labels + session_id"]
        C --> D["Synthetic Degradations\nml/generate_synthetic.py\n(Gaussian/Motion Blur, Over/Under,\nOff-Center, Noise+JPEG, Combos)"]
        D --> C
        C --> E["Leakage-Free Group Split\nml/split_dataset.py\n(Real-Only Val & Test)"]
        E --> F["24-Feature Extraction\nml/features.py"]
        F --> G["Multi-Label Training + GroupKFold CV\nml/train.py\n(Rule Baseline · Random Forest · SVM · opt. MobileNetV2)"]
        G --> H["Best Model Artifact\nml/models/best_model.joblib"]
        H --> I["Held-Out Real Test Eval\nml/evaluate.py\n(CSV + Confusion Matrix PNG)"]
        H --> J["Subgroup Ethics Eval\nml/ethics_eval.py\n(Lighting & Face Gaps)"]
    end

    subgraph ONLINE["Online Culling Inference (100% Local)"]
        P["Photographer Uploads Batch\n(JPG / PNG / WebP / HEIC)"] --> Q["Safe Decode + EXIF Transpose\n+ Generate <=480px Thumbnail"]
        Q --> R["Subject Detection\n(Haar Face -> Saliency Fallback)"]
        R --> S["Extract 24 CV Features\n+ 64-Bin Luminance Histogram"]
        S --> T{"Active Engine"}
        T -->|Vercel Default| U["Browser CV Scorer\nfrontend/src/lib/engine/scoring.ts"]
        T -->|Python ML Mode| V["FastAPI + best_model.joblib\nbackend/app/analyzer.py"]
        U --> W["5 Probabilities [0..1]\n+ Threshold Sliders\n+ Composition Mode"]
        V --> W
        W --> X["Active Flags + Primary Group\n+ Indonesian Feature Explanation"]
        X --> Y["Human-in-the-Loop Override\n(Keep / Reject / Move Group)\nAlways Wins Over AI"]
    end
```

---

## 2. Stage-by-Stage Algorithm Walkthrough

### Stage 1: Safe Local Decode & Thumbnail Generation
- **Python (`ml/image_io.py`)**: Opens `.jpg`, `.jpeg`, `.png`, and `.heic` (via `pillow-heif`), applies EXIF orientation (`ImageOps.exif_transpose`), converts to RGB, and raises `CorruptImageError` on damaged files without stopping the batch.
- **Browser (`frontend/src/lib/engine/cvAnalyzer.ts`)**: Decodes via `createImageBitmap`, reads camera EXIF metadata (`FocalLength`, `FNumber`, `ExposureTime`, `ISO`) via `exifr`, and renders a `<= 480px` JPEG thumbnail for the contact sheet.
- **Resolution Scaling for Speed**: Original `(width, height)` are preserved for resolution features, while CV operators run on a downscaled working copy (`<= 1024px` in Python, `<= 512px` in Browser). Measured latency on a 12MP (`4000×3000`) photo is **0.946s** end-to-end (including decode, thumbnail, feature extraction, and inference).

### Stage 2: Subject Localization (Face-First with Saliency Fallback)
Blur and composition depend on *where the subject is*, not just the whole frame.

```mermaid
flowchart LR
    IMG["Working RGB Image"] --> FACE{"Offline Face Detector\n(OpenCV Haar Cascade)"}
    FACE -->|Face Found| FBOX["Largest Face BBox\nCenter (cx, cy) + Subject ROI\nhas_detected_face = 1"]
    FACE -->|No Face| SAL["Saliency Fallback\nSpectral Residual (FFT)\n+ Sobel Edge Energy"]
    SAL --> TOP["Top 20% Salient Pixels\nWeighted Centroid (cx, cy)\n+ 36% ROI Window\nhas_detected_face = 0"]
```

- **Python (`ml/features.py` & `ml/image_io.py`)**: Runs OpenCV's bundled offline frontal face cascade (`haarcascade_frontalface_default.xml`) on a `<= 640px` equalized grayscale copy. If no face is found, computes a 60/40 blend of Hou & Zhang spectral-residual FFT saliency and Sobel gradient magnitude on a `<= 256px` grayscale image, then takes the weighted centroid of the top 20% salient pixels.
- **Browser (`frontend/src/lib/engine/cvAnalyzer.ts`)**: Computes a `32×24` cell energy grid combining local edge gradient and luminance contrast, averaging the top 22% most salient cells to locate `(cx, cy)` and the subject ROI.

### Stage 3: Extraction of 24 Interpretable CV Features (`ml/features.py`)

Every photo is represented as a fixed 24-dimensional vector `FEATURE_NAMES`:

| Group | Feature Name | Mathematical Definition | Primary Target Category |
|---|---|---|---|
| **Sharpness (5)** | `laplacian_var_global` | $\text{Var}(\nabla^2 I)$ on full grayscale image | `blur` |
| | `laplacian_var_subject` | $\text{Var}(\nabla^2 I_{\text{ROI}})$ inside detected face/saliency ROI | `blur` |
| | `tenengrad_global` | $\text{Mean}(G_x^2 + G_y^2)$ using 3×3 Sobel operators | `blur` |
| | `tenengrad_subject` | Mean squared Sobel gradient inside subject ROI | `blur` |
| | `high_freq_ratio` | Fraction of 2D FFT magnitude energy at radius $r \ge 40$ (256×256) | `blur` |
| **Exposure & Histogram (9)** | `mean_luminance` | Mean grayscale intensity $\mu \in [0, 255]$ | `overexposed`, `underexposed` |
| | `std_luminance` | Standard deviation of luminance (global contrast) | `poor_quality`, exposure |
| | `p05_luminance`, `p50_luminance`, `p95_luminance` | 5th, 50th (median), and 95th luminance percentiles | `overexposed`, `underexposed` |
| | `pct_clipped_highlights` | Fraction of pixels with $I > 250$ | `overexposed` |
| | `pct_dark_pixels` | Fraction of pixels with $I < 40$ | `underexposed` |
| | `dynamic_range` | $p_{95} - p_{05}$ | exposure & contrast |
| | `hist_entropy` | Shannon entropy $-\sum p_i \log_2 p_i$ of 256-bin histogram | exposure & quality |
| **Composition (6)** | `subject_cx`, `subject_cy` | Normalized subject centroid in $[0, 1]^2$ | `off_center` |
| | `subject_offset_center` | $\sqrt{(c_x - 0.5)^2 + (c_y - 0.5)^2}$ | `off_center` (`center` mode) |
| | `subject_offset_thirds` | $\min_{(t_x, t_y) \in \{\frac{1}{3}, \frac{2}{3}\}^2} \sqrt{(c_x - t_x)^2 + (c_y - t_y)^2}$ | `off_center` (`thirds` mode) |
| | `has_detected_face` | `1.0` if face detected, else `0.0` | `off_center`, ethics subgroup |
| | `subject_area_ratio` | Area of subject ROI divided by total image area | `blur`, `off_center` |
| **Quality & Resolution (4)** | `noise_estimate` | Immerkaer (1996) 3×3 high-pass noise $\hat{\sigma}$ estimator | `poor_quality` |
| | `jpeg_blockiness` | Ratio of pixel differences at 8×8 JPEG boundaries vs interior | `poor_quality` |
| | `resolution_mp` | $(\text{width} \times \text{height}) / 10^6$ | `poor_quality` |
| | `min_dimension` | $\min(\text{width}, \text{height})$ in original pixels | `poor_quality` |

In addition, a **64-bin luminance histogram** is computed for visual inspection in the UI.

---

## 3. Multi-Label Classification Models (`ml/train.py`, `ml/baseline.py`, `ml/modeling.py`)

A single photograph can suffer from multiple simultaneous issues (for example, handheld low-light photos that are both `blur=1` and `underexposed=1`). Therefore Picksel models culling as **5 independent binary classification tasks** (`blur`, `off_center`, `poor_quality`, `overexposed`, `underexposed`). A photo with all 5 flags equal to `0` is grouped into **Bagus**.

### Model Candidates Compared in `ml/train.py`

1. **Explainable Rule-Based Baseline (`RuleBasedDetector` in `ml/baseline.py`)**
   Computes smooth probabilities in $[0, 1]$ using logistic ramps $\sigma(z) = \frac{1}{1 + e^{-z}}$ centered on interpretable photography thresholds:
   - **Blur:** $0.50\,\sigma\!\left(\frac{110 - \text{lap}_{\text{sub}}}{35}\right) + 0.35\,\sigma\!\left(\frac{650 - \text{ten}_{\text{sub}}}{250}\right) + 0.15\,\sigma\!\left(\frac{0.18 - \text{hf}}{0.05}\right)$
   - **Off-Center:** `0.0` in `free` mode; $\sigma\!\left(\frac{\text{offset}_{\text{thirds}} - 0.18}{0.045}\right)$ in `thirds` mode; $\sigma\!\left(\frac{\text{offset}_{\text{center}} - 0.24}{0.055}\right)$ in `center` mode.
   - **Poor Quality:** $\max\!\left(\sigma\!\left(\frac{\text{noise} - 8.5}{2.5}\right),\; \sigma\!\left(\frac{\text{block} - 1.28}{0.12}\right),\; 0.85\,\sigma\!\left(\frac{420 - \min\text{dim}}{80}\right)\right)$
   - **Overexposed:** $0.55\,\sigma\!\left(\frac{\text{clipped} - 0.06}{0.025}\right) + 0.35\,\sigma\!\left(\frac{\mu - 185}{18}\right) + 0.10\,\sigma\!\left(\frac{p_{95} - 246}{5}\right)$
   - **Underexposed:** $0.50\,\sigma\!\left(\frac{\text{dark} - 0.42}{0.10}\right) + 0.35\,\sigma\!\left(\frac{72 - \mu}{16}\right) + 0.15\,\sigma\!\left(\frac{60 - p_{50}}{15}\right)$

2. **Random Forest (`random_forest` in `ml/train.py`)**
   - `Pipeline([SimpleImputer(strategy="median"), RandomForestClassifier(n_estimators=200, max_depth=12, min_samples_leaf=2, class_weight="balanced_subsample", random_state=42)])` wrapped in `SafeMultiLabelClassifier` (one binary forest per label).
   - Captures nonlinear feature interactions (e.g., low Laplacian variance combined with low luminance vs intentional dark scenes).

3. **Support Vector Machine (`svm_rbf` in `ml/train.py`)**
   - `Pipeline([SimpleImputer(strategy="median"), StandardScaler(), SVC(C=2.0, kernel="rbf", gamma="scale", class_weight="balanced", probability=True, random_state=42)])` wrapped in `SafeMultiLabelClassifier`.
   - Effective on compact, standardized numerical feature spaces.

4. **Optional Transfer Learning (`--include-mobilenet`)**
   - Frozen ImageNet `MobileNetV2` backbone with a trainable linear binary classification head trained with `BCEWithLogitsLoss` on `poor_quality` images (`224×224`).

> **Single-Class Fold Safeguard:** `SafeMultiLabelClassifier` in `ml/modeling.py` checks whether a binary label has both classes in a CV fold; if a rare label has only one class in a small fold, it falls back to `DummyClassifier(strategy="constant")` for that label instead of crashing training.

---

## 4. Leakage-Free Split, Evaluation & Ethics Pipeline

```mermaid
flowchart LR
    ALL["labels.csv\n(Real + Synthetic)"] --> REAL["Real Photos Only\nGrouped by session_id"]
    ALL --> SYN["Synthetic Variants\n(inherit session_id & parent_image)"]

    REAL -->|Greedy Multi-Label\nGroup Stratification| TR_R["Train (Real)"]
    REAL --> VAL["Val (Real Only)"]
    REAL --> TEST["Test (Real Only\nHeld-Out)"]

    SYN -->|session_id in Train\nAND parent in Train| TR_S["Train (Synthetic)"]
    SYN -->|parent or session\nin Val or Test| DROP["Excluded\n(Anti-Leakage Guard)"]

    TR_R --> TRAIN["train.csv"]
    TR_S --> TRAIN
```

1. **Zero Data Leakage (`ml/split_dataset.py`)**:
   - `val.csv` and `test.csv` contain **0 synthetic images** (`test_real_only == True`, `val_real_only == True`).
   - Entire photo shoots (`session_id`) are kept together in one split so burst frames from the same shoot never appear in both train and test.
   - Any synthetic image derived from a `val` or `test` photo is automatically excluded.
2. **Model Selection & Reporting (`ml/train.py`, `ml/evaluate.py`, `ml/ethics_eval.py`)**:
   - Models are cross-validated with `GroupKFold` (grouped by `session_id`, fixed `RANDOM_SEED = 42`), compared on held-out `test.csv` via per-class Precision/Recall/F1, Macro-F1, Overall Accuracy, and 2×2 Confusion Matrices (`ml/reports/*.csv` + `*.png`).
   - `ml/ethics_eval.py` evaluates subgroup performance gaps across **lighting** (`bright` / `normal` / `dark`) and **face presence** (`with_face` / `no_face`), then assembles `docs/evaluation_for_report.md` directly from real computed outputs.

---

## 5. Runtime Decision Logic, Instant Re-Analysis & Human Override

```mermaid
flowchart TD
    F["Stored 24 Features\n(SQLite or IndexedDB)"] --> P["Predict 5 Probabilities\n(best_model.joblib or Browser Scorer)"]
    S["User Settings\n- 5 Threshold Sliders (0.10–0.90)\n- Composition Mode (Center / 1/3 / Bebas)"] --> G["Flag Evaluation\nflag[c] = (prob[c] >= threshold[c])\noff_center = False if mode == 'free'"]
    P --> G
    G --> PR{"Any Active Flag?"}
    PR -->|No| BG["primaryCategory = 'bagus'"]
    PR -->|Yes| MAX["primaryCategory = argmax(prob[c])\namong active flags"]
    BG --> EXP["Generate Indonesian Explanation\n(citing exact Laplacian, % clipped,\n% dark, offset, noise)"]
    MAX --> EXP
    EXP --> OVR{"User Manual Override\n(overriddenCategory)?"}
    OVR -->|Yes| UCAT["effectiveCategory = overriddenCategory\n(User ALWAYS wins)"]
    OVR -->|No| ACAT["effectiveCategory = primaryCategory"]
```

- **Instant Re-Analysis Without Re-Uploading**: Because the 24 extracted features and 64-bin histogram are persisted in SQLite (`analyses.features_json`) and IndexedDB, adjusting any sensitivity slider or switching composition mode (`Center` / `Rule of Thirds` / `Bebas`) re-runs only the lightweight scoring step (measured at **4.27s for 500 photos** in SQLite and **< 50ms** in IndexedDB).
- **Non-Destructive Guarantee**: Marking a photo as `reject` updates only the decision status; original image files are never deleted or modified.
