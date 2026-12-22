# Archivolt Setup Guide

Last updated: 2026-12-23  
Target: Windows / macOS / Linux (Node.js 20+)

Get your local photo, video, and PDF archive running in a few minutes.

---

## Step 1. Prerequisites

1. **Node.js 20+** (Node 22 LTS recommended) — [nodejs.org](https://nodejs.org/)
2. **FFmpeg** *(optional, recommended)* — Required for video thumbnail/preview generation and optional H.264 transcoding. Make sure `ffmpeg` is in your system `PATH`.

---

## Step 2. Clone, Build & Start

```bash
git clone https://github.com/mannjyuunonaka/archivolt.git
cd archivolt/app
npm install
npm run build
npm start
```

Open `http://localhost:3000` in your browser.

> **Custom Port / Data Location**: You can set `PORT`, `ARCHIVOLT_DATA_DIR`, and `ARCHIVOLT_MEDIA_DIR` as environment variables before running `npm start`.

---

## Step 3. Initial Security Setup

On first launch (`localhost`), Archivolt shows the Initial Security Setup screen (you can change this later in Settings):

- **Single PC use**: Choose **Start without password** to open directly every time.
- **Smartphone / Tablet & LAN access (Recommended)**: Set a login password to protect your library on your local network.

---

## Step 4. Register Your Media Folders (Non-Destructive)

Archivolt **never moves, renames, or uploads** your original files.

1. Click **Maintenance & Folders** (or the Folder Settings icon) in the sidebar / top header.
2. Add one or more local or external HDD folder paths (e.g., `D:\Photos`, `E:\PDF_Books`).
3. Background scanning starts automatically — thumbnails appear in the grid as they finish generating.
4. **Offline-Drive Guard**: Unplugging an external HDD will never delete your tags, Smart Lists, or Bookshelf metadata.

---

## Step 5. Browse from Smartphones & Tablets

While Archivolt is running on your PC, open it directly from any smartphone or tablet browser — no companion app required.

- **Same Wi-Fi (LAN)**: Open `http://<Your-PC-Local-IP>:3000` (shown in the startup terminal log). Allow private network access if prompted by your OS firewall.
- **Remote Access (Tailscale)**: Install [Tailscale](https://tailscale.com/) on both your PC and smartphone/tablet, then open `http://<Tailscale-IP>:3000` securely from anywhere.

---

## Step 6. Optional Local AI Search & Auto-Tagging

Archivolt works smoothly without any AI models. If you want local natural-language search, visual similarity search, and WD-Tagger tag suggestions:

1. Place ONNX model files inside `<ARCHIVOLT_DATA_DIR>/models/` (default: `<repo>/data/models/`):
   - **CLIP ViT-B/32 (512d)**: `models/clip-vit-base-patch32/vision_model.onnx` (+ text model / tokenizer)
   - **SigLIP 2 Base-384 Multilingual (768d)**: `models/siglip2-base-patch16-384/vision_model.onnx`, `text_model.onnx`, `tokenizer.json`
   - **WD-EVA02-Large-Tagger v3**: `models/wd-eva02-large-tagger-v3/model.onnx`, `selected_tags.csv`
2. Open **AI Analysis** from the sidebar (or **Viewer Settings → AI Analysis** tab) to select your active embedding model and start precomputation.
3. ONNX Runtime automatically selects GPU acceleration (**DirectML** on Windows / **CUDA** where available) and falls back cleanly to **CPU** when no supported GPU is present.

---

## Step 7. Updating Archivolt

```bash
cd archivolt
git pull
cd app
npm install
npm run build
npm start
```

Your SQLite database, tags, Smart Lists, and thumbnails inside `data/` (or `ARCHIVOLT_DATA_DIR`) are preserved across updates.

See also: [FAQ & Known Issues](./FAQ.md)
