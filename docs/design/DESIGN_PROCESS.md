# Picksel — Design Process (Low-Fidelity to High-Fidelity)

> **Live Implementation:** https://picksel.vercel.app  
> **Editable Source Files:** [Low-Fidelity Wireframes (.figcraft)](./lofi/picksel-lofi-wireframes.figcraft) · [High-Fidelity Final (.figcraft)](./hifi/picksel-hifi-v2.figcraft)

This document records the product design progression of Picksel from early structural wireframes to the final Optical Editorial interface shipped in `frontend/`.

---

## 1. Design Problem & Photographer Ergonomics

Photographers returning from a wedding, editorial, or commercial shoot typically face 500 to 2,000 frames in a single folder. Most of the fatigue happens in the first pass: separating technically soft or mis-exposed bursts from sharp frames before color grading begins.

Four practical constraints shaped every layout decision:

1. **Zero color-cast interference during review.** Blue-tinted dark UIs bias how the human eye judges skin tones and white balance. The culling workspace needs neutral, calibrated graphite surfaces.
2. **Keyboard velocity over mouse hunting.** Reviewing hundreds of frames requires one-hand triage (`K` Keep, `R` Reject, `←` / `→` navigate, `Space` 1:1 loupe, `C` compare) without closing and reopening modals on every photo.
3. **Verifiable AI suggestions.** Photographers reject black-box scores. Every flag needs a visible 64-bin luminance histogram, EXIF shutter/aperture context, and a plain-language reason in Indonesian so the user can tell whether blur or darkness was accidental or intentional.
4. **Local-first trust.** Client galleries cannot be uploaded to external servers just to run a first-pass filter.

---

## 2. Stage 1 — Low-Fidelity Wireframes (`docs/design/lofi/`)

Before picking typography, color tokens, or photography samples, the core user flows were laid out in monochrome grayscale wireframes to validate information hierarchy, pane proportions, and interaction density.

### Lo-Fi 01 — Ingest & Landing Flow
![Low-Fidelity Wireframe 01 — Ingest and Landing](./lofi/lofi-01-ingest-wireframe.png)

**Wireframe decisions:**
- Cut marketing feature grids and multi-section landing clutter. Above the fold contains only two things: a concise statement of local processing plus a direct drag-and-drop zone for an SD card or shoot folder.
- Place a one-click **Demo Shoot** CTA next to the dropzone so evaluators and first-time users can test the full workflow without hunting for local images.
- Keep a compact **Recent Sessions** row at the bottom backed by local `IndexedDB` so refreshing the browser never loses an in-progress cull.

### Lo-Fi 02 — 3-Pane Culling Workspace
![Low-Fidelity Wireframe 02 — 3-Pane Culling Workspace](./lofi/lofi-02-culling-workspace-wireframe.png)

**Wireframe decisions:**
- **Left Rail (236px):** AI detection groups with live counts, Keep/Reject decision filters, composition mode toggle (`Center` / `1/3` / `Bebas`), and sensitivity sliders with instant re-analysis.
- **Center Contact Sheet:** Thumbnail-only grid (`<= 480px`, lazy-loaded, 60 frames/page) with a bulk toolbar on top (`Pilih Semua`, `Simpan`, `Tolak`, `Bandingkan A/B`, `Abaikan Flag`) so 500+ photo sessions stay responsive.
- **Persistent Right Inspector (340px):** Replaces repetitive modal clicks. Single-clicking a frame immediately displays its preview, Keep/Reject buttons, manual group override dropdown, 64-bin luminance histogram, category probabilities, and plain-Indonesian diagnostic text.
- **Bottom Status Bar:** Always-visible keyboard shortcut legend and non-destructive local storage indicator.

### Lo-Fi 03 — Side-by-Side A/B Focus Compare
![Low-Fidelity Wireframe 03 — A/B Focus Compare](./lofi/lofi-03-compare-ab-wireframe.png)

**Wireframe decisions:**
- Burst shooting produces near-identical frames where only one has crisp eye focus. The compare view pairs two frames at equal scale with synchronized 1:1 zoom, direct sharpness delta (Laplacian variance % and Tenengrad score), EXIF shutter speed, and one-key `[1]` / `[2]` selection.

---

## 3. Stage 2 — Brand Critique & Visual Iteration

An early high-fidelity experiment used a dark navy-blue SaaS dashboard aesthetic and a plain letter "P" icon. Both failed real-world scrutiny:

- **Logo problem:** A boxed letter "P" carried no photographic or pixel-level meaning and blended into generic app templates.
- **Palette problem:** Cold dark-blue surfaces felt like a developer analytics panel rather than a photography tool, and shifted perceived color warmth on portraits.

To fix both, v2 pivoted to an **Optical Editorial** system:

| Element | Early Iteration (Discarded) | Final v2 Direction (Shipped) |
|---|---|---|
| **Logo Mark** | Plain letter "P" inside a rounded square | **Optical Aperture-Pixel**: viewfinder corner brackets framing a 2x2 sensor grid with one detached Optical Vermilion (`#D94B26`) picked pixel |
| **Ingest & Ethics Surface** | Same dark navy background across all pages | **Warm Daylight Paper** (`#F4F1EA` canvas, `#FFFFFF` cards, `#161513` ink) with Newsreader display serif and JetBrains Mono metadata |
| **Culling Workspace Surface** | Cool blue-slate dark mode | **Calibrated Graphite Darkroom** (`#141312` canvas, `#181715` panels, `#292724` hairlines) — strictly neutral to protect color judgment |
| **Accent Usage** | Saturated purple/blue gradients | Restrained functional color: Vermilion (`#BF3D1B` on paper for WCAG AA, `#D94B26` in darkroom) for active selection, Sage (`#3D8B68`) Keep, Amber (`#C88A2E`) Exposure/Framing flags, Crimson (`#C84B4B`) Reject/Blur |

---

## 4. Stage 3 — High-Fidelity Design (`docs/design/hifi/`)

Each wireframe above was translated into the final Optical Editorial system using real studio portrait samples and controlled optical degradations (`docs/design/samples/`).

### Hi-Fi 00 — Brand Identity & Optical Aperture-Pixel Mark
![High-Fidelity 00 — Brand System and Logo](./hifi/hifi-00-brand-logo.png)

### Hi-Fi 01 — Warm Daylight Paper Ingest
![High-Fidelity 01 — Daylight Ingest View](./hifi/hifi-01-ingest-daylight.png)

### Hi-Fi 02 — Calibrated Graphite Darkroom Contact Sheet
![High-Fidelity 02 — Graphite Darkroom Culling Workspace](./hifi/hifi-02-darkroom-culling.png)

### Hi-Fi 03 — 1:1 Loupe & A/B Focus Compare
![High-Fidelity 03 — Loupe and A/B Focus Compare](./hifi/hifi-03-loupe-compare.png)

---

## 5. Lo-Fi to Hi-Fi Evolution Summary

| Screen | What Stayed from Lo-Fi | What Changed in Hi-Fi & Production |
|---|---|---|
| **01 Ingest** | Two-column hero + dashed folder dropzone + bottom recent sessions strip | Added Warm Daylight Paper palette, Newsreader editorial typography, bespoke Aperture-Pixel logo, and live Dual-Engine status pill (`Browser Local` / `FastAPI ML`) |
| **02 Culling Workspace** | 3-pane layout (236px left rail, contact sheet center, 340px persistent right inspector, bottom shortcut bar) | Switched to neutral Graphite Darkroom (`#141312`), added 64-bin SVG luminance histogram with shadow/highlight clipping markers, density toggles (`S/M/L`), and real EXIF badges |
| **03 A/B Compare** | Equal 50/50 split canvas, Laplacian/Tenengrad sharpness readout, `[1]` / `[2]` single-key actions | Added darkroom framing, synchronized pan/zoom loupe, highlight indicator on the sharper frame, and instant swap/close controls |

---

## 6. Design Assets Directory

| File | Description |
|---|---|
| [`lofi/picksel-lofi-wireframes.figcraft`](./lofi/picksel-lofi-wireframes.figcraft) | Editable FigCraft source file containing all 3 low-fidelity wireframe artboards |
| [`lofi/lofi-01-ingest-wireframe.png`](./lofi/lofi-01-ingest-wireframe.png) | Exported wireframe — Ingest & Landing flow |
| [`lofi/lofi-02-culling-workspace-wireframe.png`](./lofi/lofi-02-culling-workspace-wireframe.png) | Exported wireframe — 3-Pane Culling Workspace & Persistent Inspector |
| [`lofi/lofi-03-compare-ab-wireframe.png`](./lofi/lofi-03-compare-ab-wireframe.png) | Exported wireframe — Side-by-Side A/B Focus Compare |
| [`hifi/picksel-hifi-v2.figcraft`](./hifi/picksel-hifi-v2.figcraft) | Editable FigCraft source file containing the final v2 high-fidelity screens & brand board |
| [`hifi/hifi-00-brand-logo.png`](./hifi/hifi-00-brand-logo.png) | Exported Hi-Fi — Brand sheet, color tokens, and Optical Aperture-Pixel logo |
| [`hifi/hifi-01-ingest-daylight.png`](./hifi/hifi-01-ingest-daylight.png) | Exported Hi-Fi — Warm Daylight Paper Ingest screen |
| [`hifi/hifi-02-darkroom-culling.png`](./hifi/hifi-02-darkroom-culling.png) | Exported Hi-Fi — Calibrated Graphite Darkroom 3-pane workspace |
| [`hifi/hifi-03-loupe-compare.png`](./hifi/hifi-03-loupe-compare.png) | Exported Hi-Fi — A/B Focus Compare & 1:1 Loupe inspection |
| [`samples/`](./samples/) | Real studio portrait samples and optical degradation variants used in Hi-Fi previews and Demo Shoot |
