import fs from 'node:fs';
import path from 'node:path';
import { normalizeSlashes } from '../paths.ts';
import {
  getMediaType,
  isJellyfinArtworkOrMetadata,
} from './mediaProbe.ts';

export interface WatchedFolderTarget {
  id: number;
  rootAbs: string;
}

export interface FolderWatcherHandlers {
  shouldIgnorePath: (normPath: string) => boolean;
  onFilePresent: (folderId: number, rootAbs: string, fileAbsPath: string) => Promise<void>;
  onFileMissing: (folderId: number, rootAbs: string, fileAbsPath: string, relativePath: string) => void;
}

export interface FolderWatcherController {
  getActiveWatcherCount: () => number;
  stop: () => void;
}

const DEBOUNCE_MS = 500;
const STABILITY_POLL_MS = 400;
const STABILITY_MAX_ATTEMPTS = 10;
const UNLINK_CONFIRM_DELAY_MS = 1500;

function hasHiddenSegment(relPath: string): boolean {
  const segments = relPath.split(/[\\/]/);
  for (const seg of segments) {
    if (seg.startsWith('.') && seg !== '.' && seg !== '..') {
      return true;
    }
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForStableFile(
  filePath: string,
  isAborted: () => boolean
): Promise<'exists' | 'missing' | 'aborted'> {
  let prevSize = -1;
  let prevMtimeMs = -1;

  for (let attempt = 0; attempt < STABILITY_MAX_ATTEMPTS; attempt++) {
    if (isAborted()) return 'aborted';

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(filePath);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return 'missing';
      }
      if (attempt === STABILITY_MAX_ATTEMPTS - 1) {
        return 'aborted';
      }
      await delay(STABILITY_POLL_MS);
      continue;
    }

    if (!stat.isFile()) {
      return 'aborted';
    }

    if (prevSize === stat.size && prevMtimeMs === stat.mtimeMs) {
      return 'exists';
    }

    prevSize = stat.size;
    prevMtimeMs = stat.mtimeMs;
    await delay(STABILITY_POLL_MS);
  }

  // After max attempts, verify the file still exists and is a regular file
  if (isAborted()) return 'aborted';
  try {
    const finalStat = await fs.promises.stat(filePath);
    return finalStat.isFile() ? 'exists' : 'aborted';
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'aborted';
  }
}

/**
 * Starts native OS recursive directory watchers (1 handle per watched root on Windows/macOS).
 * Avoids chokidar's per-file fs.watch on Windows which leaks one directory handle per file.
 */
export function createFolderWatchers(
  folders: WatchedFolderTarget[],
  handlers: FolderWatcherHandlers
): FolderWatcherController {
  const watchers: fs.FSWatcher[] = [];
  const pendingFileTimers = new Map<string, NodeJS.Timeout>();
  let generation = 0;
  let closed = false;

  const isStale = (gen: number) => closed || gen !== generation;
  const activeGen = generation;

  const handleRawEvent = (folder: WatchedFolderTarget, rawFilename: string | Buffer | null) => {
    if (isStale(activeGen) || !rawFilename) return;
    const relName = Buffer.isBuffer(rawFilename)
      ? rawFilename.toString('utf8')
      : String(rawFilename);
    if (!relName || hasHiddenSegment(relName)) return;

    const filePath = path.join(folder.rootAbs, relName);
    const normPath = path.normalize(filePath);
    if (handlers.shouldIgnorePath(normPath)) return;
    if (isJellyfinArtworkOrMetadata(filePath)) return;

    const ext = path.extname(filePath);
    if (!ext || !getMediaType(ext)) return;

    const prevTimer = pendingFileTimers.get(normPath);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }

    const timer = setTimeout(() => {
      pendingFileTimers.delete(normPath);
      void (async () => {
        if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;

        const status = await waitForStableFile(filePath, () => isStale(activeGen));
        if (status === 'aborted' || isStale(activeGen) || handlers.shouldIgnorePath(normPath)) {
          return;
        }

        if (status === 'exists') {
          try {
            await handlers.onFilePresent(folder.id, folder.rootAbs, filePath);
          } catch (err) {
            console.error('[Watcher] Error ingesting changed file:', err);
          }
          return;
        }

        // Missing file confirmation delay (matches prior chokidar unlink behavior)
        await delay(UNLINK_CONFIRM_DELAY_MS);
        if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;
        if (fs.existsSync(filePath)) return;
        if (!fs.existsSync(folder.rootAbs)) {
          console.warn(
            `[Watcher] Skipped unlink because watched root is temporarily offline: ${folder.rootAbs}`
          );
          return;
        }

        const relativePath = normalizeSlashes(path.relative(folder.rootAbs, filePath));
        try {
          handlers.onFileMissing(folder.id, folder.rootAbs, filePath, relativePath);
        } catch (err) {
          console.warn('[Watcher] Error handling unlinked file:', err);
        }
      })();
    }, DEBOUNCE_MS);

    pendingFileTimers.set(normPath, timer);
  };

  for (const folder of folders) {
    if (!fs.existsSync(folder.rootAbs)) continue;

    let watcher: fs.FSWatcher | null = null;
    try {
      watcher = fs.watch(
        folder.rootAbs,
        { recursive: true, persistent: true },
        (_eventType, filename) => {
          handleRawEvent(folder, filename);
        }
      );
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') {
        console.warn(
          `[Watcher] Recursive fs.watch is unavailable on this platform; falling back to non-recursive watch for ${folder.rootAbs}`
        );
        try {
          watcher = fs.watch(
            folder.rootAbs,
            { recursive: false, persistent: true },
            (_eventType, filename) => {
              handleRawEvent(folder, filename);
            }
          );
        } catch (fallbackErr) {
          console.warn('[Watcher] Non-recursive watch failed:', folder.rootAbs, fallbackErr);
          watcher = null;
        }
      } else {
        console.warn('[Watcher] Failed to start folder watch:', folder.rootAbs, err);
        watcher = null;
      }
    }

    if (watcher) {
      watcher.on('error', (err) => {
        console.warn('[Watcher] Folder watch error:', folder.rootAbs, err);
      });
      watchers.push(watcher);
    }
  }

  return {
    getActiveWatcherCount: () => watchers.length,
    stop: () => {
      if (closed) return;
      closed = true;
      generation++;
      for (const timer of pendingFileTimers.values()) {
        clearTimeout(timer);
      }
      pendingFileTimers.clear();
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // ignore close errors
        }
      }
      watchers.length = 0;
    },
  };
}
