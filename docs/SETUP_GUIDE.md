# Archivolt Standard — Post-Install Setup Guide

Last updated: 2026-12-10  
Target: Windows 10 / 11 (64-bit) One-Click Installer (`Archivolt-Standard-Setup-*.exe`)

Get your local photo, video, and PDF archive running in about **3 minutes**.

---

## Step 1. Install & First Launch

1. Double-click `Archivolt-Standard-Setup-1.0.0.exe` (extract the ZIP first if downloaded from BOOTH).
2. If **Windows Defender SmartScreen** shows *"Windows protected your PC"*:
   - Click **"More info"**
   - Click **"Run anyway"**
3. Follow the installer wizard (installs per-user into `%LOCALAPPDATA%\Programs\Archivolt` with no admin UAC prompt required).
4. Keep **"Launch Archivolt now"** checked and click **Finish**—your default browser will open `http://localhost:3000` automatically.

---

## Step 2. Initial Security Setup

- **Single PC use**: Choose no password to jump straight in on every launch.
- **LAN / Smartphone & Tablet sharing (Recommended)**: Set a login password to protect access on your local network.

---

## Step 3. Add Your Media Folders (Non-Destructive)

Archivolt **never moves, renames, or uploads** your original files.

1. Click the **Folder Manager** button in the top-right header.
2. Add one or more local or external HDD folders (e.g., `D:\Photos`, `E:\PDF_Books`).
3. Background scanning starts automatically—items appear as thumbnails finish generating.
4. **Offline-Drive Guard**: Unplugging an external HDD will never erase your tags or Bookshelf metadata.

---

## Step 4. Start 30-Day Trial or Activate License

1. Click the **`Core`** badge in the left sidebar (or any locked Standard feature).
2. Click **"Start 30-Day Free Trial"** (no credit card required), or paste your **Gumroad** / **BOOTH (`ARCHIVOLT-1....`)** license key and click **Activate**.
   - **Gumroad**: Verifies online once and caches locally (offline thereafter, up to 2 PCs).
   - **BOOTH**: Verified 100% offline from the very first launch.

---

## Step 5. Browse from Smartphones & Tablets

- **Same Wi-Fi (LAN)**: Open `http://<Your-PC-Local-IP>:3000` in any smartphone or tablet browser.
- **Remote Access (Tailscale)**: Install [Tailscale](https://tailscale.com/) on both devices and open `http://<Tailscale-IP>:3000` securely from anywhere.

---

## Step 6. Stop, Update & Uninstall

- **Stop**: Start Menu → *Archivolt Standard* → **Stop Archivolt**.
- **Update**: Run the newer setup `.exe` directly over your existing install—your database, tags, and license stay intact.
- **Uninstall**: Windows *Settings → Apps → Installed apps → Archivolt Standard* (original media and `%LOCALAPPDATA%\Archivolt\data` are preserved).

See also: [FAQ & Known Issues](./FAQ.md)
