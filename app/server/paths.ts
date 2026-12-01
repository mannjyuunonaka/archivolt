import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Root directory is two levels up from app/server/
export const ROOT_DIR = path.resolve(__dirname, '../..');
export const APP_DIR = path.resolve(ROOT_DIR, 'app');
export const DATA_DIR = process.env.ARCHIVOLT_DATA_DIR
  ? path.resolve(process.env.ARCHIVOLT_DATA_DIR)
  : path.resolve(ROOT_DIR, 'data');
export const DB_PATH = path.resolve(DATA_DIR, 'library.sqlite');
export const THUMBNAILS_DIR = path.resolve(DATA_DIR, 'thumbnails');
export const PREVIEWS_DIR = path.resolve(DATA_DIR, 'previews');
export const TAG_AVATARS_DIR = path.resolve(DATA_DIR, 'tag_avatars');
export const TRASH_DIR = path.resolve(DATA_DIR, 'trash');
export const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
export const MODELS_DIR = path.resolve(DATA_DIR, 'models');

export const MEDIA_DIR = process.env.ARCHIVOLT_MEDIA_DIR
  ? path.resolve(process.env.ARCHIVOLT_MEDIA_DIR)
  : path.resolve(ROOT_DIR, 'media');
export const ICLOUD_PHOTOS_DIR = path.resolve(MEDIA_DIR, 'icloud_photos');
export const JELLYFIN_VIDEOS_DIR = path.resolve(MEDIA_DIR, 'jellyfin_videos');
export const INBOX_DIR = path.resolve(MEDIA_DIR, 'inbox');

/**
 * Extracts a normalized drive or mount root (e.g. `D:\` on Windows, `/` on POSIX).
 */
export function getDriveOrMountRoot(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const root = path.parse(resolved).root;
  if (/^[a-zA-Z]:[/\\]?$/.test(root)) {
    return `${root[0].toUpperCase()}:\\`;
  }
  return root || '/';
}

export function ensureDirectories(): void {
  const dirs = [
    DATA_DIR,
    THUMBNAILS_DIR,
    PREVIEWS_DIR,
    TAG_AVATARS_DIR,
    TRASH_DIR,
    BACKUPS_DIR,
    MODELS_DIR,
    MEDIA_DIR,
    ICLOUD_PHOTOS_DIR,
    JELLYFIN_VIDEOS_DIR,
    INBOX_DIR,
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * Converts an absolute path to a portable relative path if inside ROOT_DIR,
 * or keeps it normalized if on an external drive.
 */
export function toPortableFolderPath(inputPath: string): string {
  const abs = path.resolve(ROOT_DIR, inputPath);
  const rel = path.relative(ROOT_DIR, abs);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    return normalizeSlashes(rel);
  }
  return normalizeSlashes(abs);
}

/**
 * Resolves a stored folder path (relative to ROOT_DIR or absolute external path)
 * into an absolute physical filesystem path on the current machine.
 */
export function resolvePortableFolderPath(storedPath: string): string {
  const normalized = normalizeSlashes(storedPath);
  let candidate: string;
  if (path.isAbsolute(storedPath)) {
    candidate = path.normalize(storedPath);
  } else if (
    process.env.ARCHIVOLT_MEDIA_DIR &&
    (normalized === 'media' || normalized.startsWith('media/'))
  ) {
    const sub = normalized === 'media' ? '' : normalized.slice('media/'.length);
    candidate = path.resolve(MEDIA_DIR, sub);
  } else {
    candidate = path.resolve(ROOT_DIR, storedPath);
  }
  try {
    if (fs.existsSync(candidate)) {
      return fs.realpathSync(candidate);
    }
  } catch {
    // fallback to candidate
  }
  return candidate;
}
