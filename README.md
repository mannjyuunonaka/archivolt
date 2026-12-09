# Archivolt (v0.1 Preview)

**English** | [日本語](./README.ja.md) | [Setup Guide](./docs/SETUP_GUIDE.md) | [FAQ & Known Issues](./docs/FAQ.md)

**Archivolt** is a local-first, non-destructive media and document archive server built with React, TypeScript, Express, SQLite, and FFmpeg.

Turn an unused PC or laptop into your own private media hub — browse images, videos, animations, and PDFs smoothly from your desktop, smartphone, or tablet over LAN / Tailscale without uploading your files to the cloud.

> **Status:** `v0.1` OSS Core (public core edition — fast grid browsing, hierarchical tags, Smart Lists, stacks, lightbox & PDF viewing)
>
> **Language Note:** The web UI is currently available in **Japanese** only. English UI localization (`i18n`) is planned for a future release.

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

- **Non-Destructive Indexing**: Watches your existing folders (`chokidar`) without moving or altering original files by default. Includes offline-drive protection so disconnected external drives do not wipe database tags.
- **High-Speed Virtualized Grid**: Smooth scrolling across large libraries (`@tanstack/react-virtual`), square/original aspect toggle, stacks (series/variations grouping), and custom drag-and-drop ordering.
- **Hierarchical Tags & Smart Lists**: Multi-level tag trees with ancestor/descendant search, category headings, tag avatars, merge tools, and saved Smart Lists.
- **Touch-Friendly Lightbox & PDF Viewing (Desktop / Phone / Tablet)**: Touch/swipe navigation, video streaming (`Range` requests + optional NVENC H.264 transcode), WebP thumbnails for PDFs, and inline continuous PDF page viewing with page thumbnail navigation.
- **Maintenance & Backups**: Orphan record diagnostics, ghost file relinking, WAL database maintenance, and automatic DB backup rotation.
- **LAN / Tailscale Ready**: Built-in scrypt password auth with HttpOnly cookies, brute-force rate limiting, and private-network CORS rules.

> **Note:** Packaged Standard / Pro editions (with PDF Bookshelf metadata grouping, PDF page editing, pHash duplicate cleanup, and local GPU AI search / auto-tagging) are planned separately.

---

## Requirements

- **Node.js** 20+ (tested on Node 22)
- **FFmpeg** installed and available in your system `PATH` (used for video thumbnails, previews, and optional transcoding)

---

## Quick Start

```bash
cd app
npm install
npm run build
npm start
```

Open `http://localhost:3000` in your browser:
1. On first launch, complete the **Initial Setup** screen on `localhost` to set your access password (or choose local-only mode).
2. Open **Folder Settings** and add the media folders you want Archivolt to watch.
3. Access from smartphones, tablets, or other devices on the same LAN (or Tailscale) using the local IP shown in the terminal/settings.

### Development Mode

```bash
cd app
npm run dev
```

---

## Configuration (Environment Variables)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `ARCHIVOLT_DATA_DIR` | `<repo>/data` | Directory for SQLite DB, thumbnails, previews, and backups |
| `ARCHIVOLT_MEDIA_DIR` | `<repo>/media` | Default directory for uploads/samples |
| `MEDIA_PASSWORD` | *(unset)* | Optional initial password (skips interactive first-run setup when set) |
| `ARCHIVOLT_REQUIRE_LOCAL_KEY` | `0` | Set to `1` to require `X-Archivolt-Local-Key` even for localhost `/api/scan` & `/api/status` |

---

## Roadmap

- **Media Download & Bulk ZIP Export**: Download original files directly from the lightbox or selection dock, supporting multi-selection and streaming `.zip` archive downloads for large batches.
- **English UI Localization (`i18n`)**: Language switcher for English and Japanese interfaces.
- **Packaged Distributions (Planned)**: Optional standalone editions with PDF Bookshelf organization & page editing, pHash duplicate cleanup, local GPU AI semantic search / auto-tagging, and system-tray server management.

---

## Support & Contributing (v0.1)

- Archivolt v0.1 is provided **as-is** as an early public preview.
- Individual setup/troubleshooting support via email or DM is not provided.
- Bug reports and reproducible issues are collected via **GitHub Issues** (please remove personal file names or local paths before posting).
- **Pull Requests**: External Pull Requests are currently not merged directly in order to keep copyright single-owner and preserve dual-licensing flexibility. Suggestions and bug reports via Issues are welcome.

---

## License

This project is licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** — see the [LICENSE](./LICENSE) file for details.

> Commercial / alternative licensing options for packaged distributions may be offered separately by the author.
