# Archivolt FAQ, Known Issues & Refund Policy

Last updated: 2026-12-07

---

## Frequently Asked Questions

### 1. Installation & Windows SmartScreen

**Q. Windows Defender SmartScreen says "Windows protected your PC" when running the installer. Is it safe?**  
A. Yes. The Windows installer is currently not signed with a commercial code-signing certificate, so Windows automatically shows this warning for unsigned indie software. To proceed:

1. Click **"More info"** on the SmartScreen dialog.
2. Click **"Run anyway"**.

The Core codebase is open-source (AGPL-3.0) on [GitHub](https://github.com/mannjyuunonaka/archivolt) for full transparency.

**Q. Does installation require Administrator (UAC) privileges?**  
A. No. Archivolt installs per-user into `%LOCALAPPDATA%\Programs\Archivolt` by default, requiring no admin prompt.

**Q. Do I need to install Node.js separately?**  
A. No for **Archivolt Standard**—the Windows installer bundles its own runtime. Only the free **Core** OSS edition built from source requires Node.js.

---

### 2. Data Safety & Offline Use

**Q. Does Archivolt move or modify my original photos, videos, or PDFs?**  
A. No. Archivolt is **non-destructive by design**. It reads your existing folders in place and stores only thumbnails and index metadata in `%LOCALAPPDATA%\Archivolt\data` (original files are only modified if you explicitly use actions such as Trash or PDF Page Editor).

**Q. Is any of my media uploaded to the cloud?**  
A. Never. Everything runs 100% locally on your PC and local network.

**Q. What happens if I unplug an external HDD/SSD?**  
A. Archivolt's offline-drive guard preserves your indexed records and tags safely until the drive is reconnected.

**Q. Will uninstalling Archivolt delete my media or tag database?**  
A. No. The uninstaller removes only the application binaries and shortcuts. Your original media and `%LOCALAPPDATA%\Archivolt\data` (database, tags, license) remain untouched.

---

### 3. Smartphones & Tablets

**Q. Can I browse my library from smartphones and tablets?**  
A. Yes. While Archivolt is running on your PC, open its LAN or Tailscale URL from any modern smartphone or tablet browser—no companion app required.

---

### 4. Licensing & 30-Day Free Trial

**Q. What happens when the 30-day Standard trial expires?**  
A. Archivolt cleanly reverts to Core (free) features. None of your files, tags, or Smart Lists are deleted. Paid features appear grayed-out with a lock icon and can be unlocked anytime with a license key.

**Q. How many PCs can I use with one license?**  
A. Up to **2 PCs** per license (if you replace a PC and hit the limit, contact support with your order ID).

**Q. Can I launch Archivolt offline?**  
A. Yes.
- **Gumroad**: Verifies online once on first activation and caches locally; all subsequent launches work 100% offline.
- **BOOTH**: Uses an Ed25519 signed offline key (`ARCHIVOLT-1....`) verified locally with zero network calls.

---

## Known Issues

1. **Windows SmartScreen warning on first run** — Expected for unsigned installers; click *"More info"* → *"Run anyway"*.
2. **Port 3000 already in use** — The launcher automatically picks the next free port (`3001`–`3020`) and opens it in your browser.
3. **Video thumbnails/transcoding for uncommon codecs** — Standard MP4/WebM playback works out of the box; having `ffmpeg` installed on your PC improves thumbnail generation for uncommon video codecs.
4. **Initial scan of very large libraries (10,000+ files)** — First-time thumbnail generation can take several minutes; you can browse completed items immediately, and subsequent scans only process changes.

---

## Refund Policy

Because Archivolt is a digital software download with a **30-day free trial**, **all sales are generally final and non-refundable**. Please test the 30-day free trial on your PC before purchasing.

However, we will gladly review and issue a refund within **14 days of purchase** if:
- A critical bug prevents Archivolt from starting or functioning on a supported OS (Windows 10 / 11 64-bit) and cannot be resolved through support, or
- You accidentally purchased a duplicate license for the same edition.

To request support or a refund, reply to your Gumroad receipt email, message us on BOOTH, or report bugs on [GitHub Issues](https://github.com/mannjyuunonaka/archivolt/issues).
