# Archivolt FAQ & Known Issues

Last updated: 2027-01-01

---

## Frequently Asked Questions

### 1. Data Safety & Privacy

**Q. Does Archivolt move or modify my original photos, videos, or PDFs?**  
A. No. Archivolt is **non-destructive by design**. It watches your existing folders in place and stores only thumbnails, previews, and SQLite index metadata in `data/` (or `ARCHIVOLT_DATA_DIR`). Original files are only touched when you explicitly invoke actions such as Trash/Permanent Delete or the PDF Page Editor.

**Q. Is any of my media sent to the cloud or external AI APIs?**  
A. Never. Indexing, viewing, tagging, duplicate analysis, ZIP export, and optional ONNX AI inference all run 100% locally on your own machine and local network.

**Q. What happens if I unplug an external HDD/SSD?**  
A. Archivolt's offline-drive guard preserves your indexed records, tags, and PDF Bookshelf metadata safely until the drive is reconnected.

**Q. How do I back up my tags and library database?**  
A. Archivolt includes automatic SQLite backup rotation under `<ARCHIVOLT_DATA_DIR>/backups/` and manual backup controls inside Maintenance settings. Backing up `library.sqlite` preserves all tags, hierarchy, Smart Lists, stacks, and Bookshelf metadata.

**Q. Can I switch between English and Japanese?**  
A. Yes. Archivolt includes full bilingual English and Japanese localization across both the web UI and server API responses. Your browser language is auto-detected on first visit, can be toggled live in the UI (persisted via `localStorage` and the `archivolt_lang` cookie), and `ARCHIVOLT_LOCALE` (`en` or `ja`) sets the server default.

---

## 2. Smartphones & Tablets

**Q. Can I browse and download media from smartphones and tablets?**  
A. Yes. While Archivolt is running on your PC, open its LAN or Tailscale URL in any modern smartphone or tablet browser — no companion app required. Touch swipe navigation, long-press multi-select, and single/ZIP downloads are built in.

---

## 3. Local AI & Performance

**Q. Are AI models required to run Archivolt?**  
A. No. All AI features (CLIP / SigLIP 2 search and WD-EVA02-Tagger) are completely optional. Without ONNX model files in `data/models/`, Archivolt runs cleanly with zero AI memory overhead.

**Q. Does local AI require an NVIDIA GPU?**  
A. No. ONNX Runtime automatically uses **DirectML** (supporting NVIDIA, AMD, and Intel GPUs on Windows), **CUDA** where configured, or falls back to **CPU**.

**Q. Why are some video thumbnails missing or slow to play?**  
A. Standard MP4/WebM playback works directly via HTTP `Range` streaming, but generating video thumbnails/previews or transcoding uncommon codecs requires **FFmpeg** to be installed and available in your system `PATH`.

---

## 4. License

**Q. Is Archivolt completely free to use?**  
A. Yes. The full feature set in this repository is open source under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)**.

---

## Known Issues

1. **Native dependency (`better-sqlite3`) on brand-new Node.js releases**: If a freshly released Node.js major version does not yet have prebuilt binaries for `better-sqlite3`, `npm install` may require C++ build tools. Using an LTS Node.js release (such as **Node 22 LTS**) avoids native compilation issues.
2. **Initial scan of very large libraries (10,000+ files)**: First-time thumbnail generation can take several minutes. Completed items appear immediately in the grid, and subsequent scans only process changes.
3. **Port 3000 already in use**: Set a different port via environment variable (e.g., `PORT=3001 npm start`).

For bug reports or ideas, please open an issue on [GitHub Issues](https://github.com/mannjyuunonaka/archivolt/issues).
