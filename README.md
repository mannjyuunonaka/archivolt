# Archivolt (v1.0)

**English** | [日本語](./README.ja.md) | [Setup Guide](./docs/SETUP_GUIDE.md) | [FAQ & Known Issues](./docs/FAQ.md)

**Archivolt** is a 100% local-first, non-destructive media & PDF archive server built with React, TypeScript, Express, SQLite, FFmpeg, and optional local ONNX Runtime AI.

Turn any PC or laptop into your own private media hub — organize, search, and browse tens of thousands of photos, videos, animations, and PDFs smoothly from your desktop, smartphone, or tablet over LAN or Tailscale, without cloud fees, upload queues, or privacy compromises.

> **Edition:** **Archivolt v1.0 — Full Open-Source Edition (`AGPL-3.0-or-later`)**  
> All features — including PDF Bookshelf & page editing, perceptual duplicate cleanup, bulk ZIP download, bilingual English/Japanese UI, and optional local GPU/CPU AI search & auto-tagging — are unlocked and free in this repository.

---

## Screenshots

| Gallery & Hierarchical Tag Tree | 2-Column Upload & Tag Picker |
| :---: | :---: |
| ![Gallery View](./docs/screenshots/01-gallery-desktop.png) | ![Upload Modal](./docs/screenshots/02-upload-modal.png) |

| Tag Manager & Hierarchy Editor | Lightbox & Synced Tag Inspector |
| :---: | :---: |
| ![Tag Manager](./docs/screenshots/03-tag-manager.png) | ![Lightbox View](./docs/screenshots/04-lightbox.png) |

---

## Key Features

- **Non-Destructive Indexing & Offline-Drive Guard**: Watches your existing local or external HDD folders (native recursive `fs.watch`, 1 OS handle per watched root) without moving, renaming, or altering original files by default. Disconnecting an external drive never wipes your database tags or metadata.
- **High-Speed Virtualized Grid**: Smooth scrolling across 40,000+ items (`@tanstack/react-virtual`), square/original aspect toggle, version/series stacks, and custom drag-and-drop ordering.
- **Hierarchical Tags & Smart Lists**: Multi-level tag trees with automatic ancestor cleanup, descendant-inclusive search, category headings, tag avatars, merge tools, and saved Smart Lists.
- **Single & Bulk ZIP Download**: Download original files directly from the lightbox or selection tray, including streaming `.zip` archives for multi-file batches.
- **Touch-Friendly Lightbox (Desktop / Smartphone / Tablet)**: Swipe navigation, custom video controls (HTTP `Range` streaming + optional NVENC H.264 transcode + double-tap ±10s seek), long-press mobile multi-select, and synced tag inspector.
- **PDF Bookshelf & Page Editor**: Group PDFs by author, source work, series, and volume in Bookshelf mode, read continuously or in two-page spread view, and reorder or delete PDF pages in place.
- **Duplicate & Similar Media Resolver**: Detect duplicates by exact SHA-256 hash, timestamp match, or perceptual visual similarity (`pHash`) and compare candidates side by side before cleaning up.
- **100% Local AI Search & Tag Suggestions (Optional)**: Powered by ONNX Runtime (`DirectML` / `CUDA` / `CPU`) with zero cloud API calls:
  - Natural-language & visual similarity search (**CLIP ViT-B/32** or multilingual **SigLIP 2 Base-384**)
  - Anime/illustration auto-tagging & hybrid AI tag suggestions (**WD-EVA02-Large-Tagger v3**)
  - Automatic idle/background indexing scheduler
- **Bilingual English / Japanese UI**: Automatic browser-language detection with instant EN / 日本語 switching synced across the web UI and server API responses (`ARCHIVOLT_LOCALE` controls initial defaults).
- **Maintenance, Backups & LAN Security**: Orphan record diagnostics, ghost file relinking, WAL maintenance, automatic SQLite backup rotation, `scrypt` password auth (`HttpOnly` cookies), login rate limiting, and private-network CORS.

---

## Requirements

- **Node.js** 20+ (LTS Node 22 recommended)
- **FFmpeg** *(optional, recommended)*: Available in system `PATH` for video thumbnails, previews, and optional H.264 transcoding
- **Local ONNX Models** *(optional)*: Only needed if you enable local AI semantic search or WD-Tagger auto-tagging (see [Setup Guide](./docs/SETUP_GUIDE.md))

---

## Quick Start

```bash
git clone https://github.com/mannjyuunonaka/archivolt.git
cd archivolt/app
npm install
npm run build
npm start
```

Open `http://localhost:3000` in your browser:
1. Complete the **Initial Security Setup** screen on `localhost` to set a login password (or choose local-only mode without a password).
2. Click **Folder Settings** and register the media folders you want Archivolt to watch (external HDDs supported).
3. Access from smartphones, tablets, or other PCs on the same LAN (or via [Tailscale](https://tailscale.com/)) using the local IP printed in the terminal.

### Development & Verification

```bash
cd app
npm run dev      # Start Express + Vite dev server
npm run verify   # Type-check (tsc --noEmit), production build, and Vitest suite
```

---

## Configuration (Environment Variables)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `ARCHIVOLT_DATA_DIR` | `<repo>/data` | Directory for SQLite DB, thumbnails, previews, backups, and optional AI models (`models/`) |
| `ARCHIVOLT_MEDIA_DIR` | `<repo>/media` | Default directory for uploads |
| `MEDIA_PASSWORD` | *(unset)* | Optional initial password (skips interactive first-run setup when set) |
| `ARCHIVOLT_REQUIRE_LOCAL_KEY` | `0` | Set to `1` to require `X-Archivolt-Local-Key` even for localhost `/api/scan` & `/api/status` |
| `ARCHIVOLT_AI_WORKER_IDLE_MS` | `300000` | Idle timeout (ms) before unloading ONNX/DirectML AI workers to free GPU/RAM commit (`0` disables auto-unload) |
| `ARCHIVOLT_LOG_FILE` | *(unset)* | Optional log file path for direct single-process runs (rotates to `.old` above 5 MB on startup) |
| `ARCHIVOLT_LOCALE` | `en` | Default server locale (`en` or `ja`) when no explicit request language header/cookie is supplied |

---

## Documentation

- [Setup Guide (English)](./docs/SETUP_GUIDE.md) / [初回セットアップガイド (日本語)](./docs/SETUP_GUIDE.ja.md)
- [FAQ & Known Issues (English)](./docs/FAQ.md) / [FAQ・既知の問題 (日本語)](./docs/FAQ.ja.md)
- [Security Policy](./SECURITY.md)

---

## Support & Issues

- Archivolt is developed and maintained as an open-source project and provided **as-is**.
- Please submit bug reports and feature ideas via **GitHub Issues** (be sure to omit personal file names, thumbnails, or local paths).

---

## License

This project is licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** — see the [LICENSE](./LICENSE) file for details.
