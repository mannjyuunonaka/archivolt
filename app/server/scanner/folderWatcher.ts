import fs from 'node:fs';
import path from 'node:path';
import { normalizeSlashes } from '../paths.ts';
import {
  getMediaType,
  isJellyfinArtworkOrMetadata,
  walkDirectoryRecursiveAsync,
} from './mediaProbe.ts';

export interface WatchedFolderTarget {
  id: number;
  rootAbs: string;
}

export interface FolderWatcherHandlers {
  shouldIgnorePath: (normPath: string) => boolean;
  onFilePresent: (folderId: number, rootAbs: string, fileAbsPath: string) => Promise<void>;
  onFileMissing: (folderId: number, rootAbs: string, fileAbsPath: string, relativePath: string) => void;
  onDirMissing?: (folderId: number, rootAbs: string, dirAbsPath: string, relativeDirPath: string) => void;
  onOverflowRescan?: (folderId: number, rootAbs: string) => void | Promise<void>;
}

export interface FolderWatcherOptions {
  debounceMs?: number;
  stabilityPollMs?: number;
  stabilityMaxAttempts?: number;
  stabilityRetryDelayMs?: number;
  stabilityMaxReschedules?: number;
  unlinkConfirmDelayMs?: number;
  maxIngestConcurrency?: number;
  overflowRescanDebounceMs?: number;
  errorRecoveryDelayMs?: number;
}

export interface FolderWatcherController {
  getActiveWatcherCount: () => number;
  stop: () => void;
}

const DEFAULT_DEBOUNCE_MS = 500;
const DEFAULT_STABILITY_POLL_MS = 400;
const DEFAULT_STABILITY_MAX_ATTEMPTS = 10;
const DEFAULT_STABILITY_RETRY_DELAY_MS = 1500;
const DEFAULT_STABILITY_MAX_RESCHEDULES = 10;
const DEFAULT_UNLINK_CONFIRM_DELAY_MS = 1500;
const DEFAULT_MAX_INGEST_CONCURRENCY = 3;
const DEFAULT_OVERFLOW_RESCAN_DEBOUNCE_MS = 1500;
const DEFAULT_ERROR_RECOVERY_DELAY_MS = 5000;

export function normalizeWatcherPathKey(p: string): string {
  const normalized = path.normalize(p);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function hasHiddenSegment(relPath: string): boolean {
  const segments = relPath.split(/[\\/]/);
  for (const seg of segments) {
    if (seg.startsWith('.') && seg !== '.' && seg !== '..') {
      return true;
    }
  }
  return false;
}

export type FileStabilityStatus = 'exists' | 'missing' | 'unstable' | 'aborted';

export interface WaitForStableFileOptions {
  pollMs?: number;
  maxAttempts?: number;
  delayFn?: (ms: number) => Promise<void>;
}

function defaultUnrefDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });
}

/**
 * Waits until two consecutive stat() calls return matching (size, mtimeMs) for a regular file.
 * Never reports 'exists' for a file that is still growing/changing at timeout; returns 'unstable' instead.
 */
export async function waitForStableFile(
  filePath: string,
  isAborted: () => boolean,
  options?: WaitForStableFileOptions
): Promise<FileStabilityStatus> {
  const pollMs = options?.pollMs ?? DEFAULT_STABILITY_POLL_MS;
  const maxAttempts = Math.max(2, options?.maxAttempts ?? DEFAULT_STABILITY_MAX_ATTEMPTS);
  const delayFn = options?.delayFn ?? defaultUnrefDelay;

  let prevSize = -1;
  let prevMtimeMs = -1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (isAborted()) return 'aborted';

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(filePath);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return 'missing';
      }
      // Transient lock/EBUSY resets stability streak
      prevSize = -1;
      prevMtimeMs = -1;
      if (attempt === maxAttempts - 1) {
        return 'unstable';
      }
      await delayFn(pollMs);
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

    if (attempt < maxAttempts - 1) {
      await delayFn(pollMs);
    }
  }

  // Final verification after maxAttempts: only treat as 'exists' if it matches the previous observation
  if (isAborted()) return 'aborted';
  await delayFn(pollMs);
  if (isAborted()) return 'aborted';
  try {
    const finalStat = await fs.promises.stat(filePath);
    if (!finalStat.isFile()) return 'aborted';
    if (prevSize === finalStat.size && prevMtimeMs === finalStat.mtimeMs) {
      return 'exists';
    }
    return 'unstable';
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unstable';
  }
}

interface PendingPathTarget {
  folder: WatchedFolderTarget;
  filePath: string;
  normPath: string;
  retryCount: number;
}

interface ActiveDelayEntry {
  timer: NodeJS.Timeout;
  resolve: () => void;
}

/**
 * Starts native OS recursive directory watchers (1 handle per watched root on Windows/macOS).
 * Avoids chokidar's per-file fs.watch on Windows which leaks one directory handle per file.
 */
export function createFolderWatchers(
  folders: WatchedFolderTarget[],
  handlers: FolderWatcherHandlers,
  options?: FolderWatcherOptions
): FolderWatcherController {
  const debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const stabilityPollMs = options?.stabilityPollMs ?? DEFAULT_STABILITY_POLL_MS;
  const stabilityMaxAttempts = options?.stabilityMaxAttempts ?? DEFAULT_STABILITY_MAX_ATTEMPTS;
  const stabilityRetryDelayMs = options?.stabilityRetryDelayMs ?? DEFAULT_STABILITY_RETRY_DELAY_MS;
  const stabilityMaxReschedules = options?.stabilityMaxReschedules ?? DEFAULT_STABILITY_MAX_RESCHEDULES;
  const unlinkConfirmDelayMs = options?.unlinkConfirmDelayMs ?? DEFAULT_UNLINK_CONFIRM_DELAY_MS;
  const maxIngestConcurrency = Math.max(1, options?.maxIngestConcurrency ?? DEFAULT_MAX_INGEST_CONCURRENCY);
  const overflowRescanDebounceMs = options?.overflowRescanDebounceMs ?? DEFAULT_OVERFLOW_RESCAN_DEBOUNCE_MS;
  const errorRecoveryDelayMs = options?.errorRecoveryDelayMs ?? DEFAULT_ERROR_RECOVERY_DELAY_MS;

  const watchers = new Set<fs.FSWatcher>();
  const pendingFileTimers = new Map<string, NodeJS.Timeout>();
  const pendingDirTimers = new Map<string, NodeJS.Timeout>();
  const overflowRescanTimers = new Map<number, NodeJS.Timeout>();
  const recoveryTimers = new Map<number, NodeJS.Timeout>();
  const activeDelays = new Set<ActiveDelayEntry>();

  // Per-path in-flight lock + dirty-rerun + monotonic epoch (keyed by case-folded normalized path on win32)
  const inFlightPaths = new Set<string>();
  const dirtyPaths = new Map<string, PendingPathTarget>();
  const pathEpochs = new Map<string, number>();

  // Bounded ingestion concurrency queue to prevent HDD thrashing / OOM on bulk copies
  let activeIngestCount = 0;
  const ingestQueue: Array<{
    run: () => Promise<void>;
    resolve: () => void;
    reject: (err: unknown) => void;
  }> = [];

  let generation = 0;
  let closed = false;

  const isStale = (gen: number) => closed || gen !== generation;
  const activeGen = generation;

  const unrefTimer = (timer: NodeJS.Timeout): NodeJS.Timeout => {
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    return timer;
  };

  const cancellableDelay = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (isStale(activeGen)) {
        resolve();
        return;
      }
      const entry: ActiveDelayEntry = {
        timer: null as unknown as NodeJS.Timeout,
        resolve,
      };
      entry.timer = unrefTimer(
        setTimeout(() => {
          activeDelays.delete(entry);
          resolve();
        }, ms)
      );
      activeDelays.add(entry);
    });

  const pumpIngestQueue = () => {
    while (!isStale(activeGen) && activeIngestCount < maxIngestConcurrency && ingestQueue.length > 0) {
      const next = ingestQueue.shift()!;
      activeIngestCount++;
      void next
        .run()
        .then(next.resolve, next.reject)
        .finally(() => {
          activeIngestCount--;
          pumpIngestQueue();
        });
    }
  };

  const enqueueBoundedIngest = (run: () => Promise<void>): Promise<void> => {
    if (isStale(activeGen)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      ingestQueue.push({ run, resolve, reject });
      pumpIngestQueue();
    });
  };

  const scheduleOverflowRescan = (folder: WatchedFolderTarget) => {
    if (isStale(activeGen) || !handlers.onOverflowRescan) return;
    const prev = overflowRescanTimers.get(folder.id);
    if (prev) clearTimeout(prev);

    const timer = unrefTimer(
      setTimeout(() => {
        overflowRescanTimers.delete(folder.id);
        if (isStale(activeGen)) return;
        try {
          void Promise.resolve(handlers.onOverflowRescan?.(folder.id, folder.rootAbs)).catch((err) => {
            console.warn('[Watcher] Overflow rescan error:', err);
          });
        } catch (err) {
          console.warn('[Watcher] Overflow rescan error:', err);
        }
      }, overflowRescanDebounceMs)
    );
    overflowRescanTimers.set(folder.id, timer);
  };

  const processFilePath = async (
    folder: WatchedFolderTarget,
    filePath: string,
    normPath: string,
    pathKey: string,
    retryCount: number
  ): Promise<void> => {
    if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;

    inFlightPaths.add(pathKey);
    const myEpoch = pathEpochs.get(pathKey) ?? 0;
    const isRunAborted = () => isStale(activeGen) || (pathEpochs.get(pathKey) ?? 0) !== myEpoch;

    let shouldRescheduleUnstable = false;

    try {
      const status = await waitForStableFile(filePath, isRunAborted, {
        pollMs: stabilityPollMs,
        maxAttempts: stabilityMaxAttempts,
        delayFn: cancellableDelay,
      });

      if (status === 'aborted' || isRunAborted() || handlers.shouldIgnorePath(normPath)) {
        return;
      }

      if (status === 'unstable') {
        if (retryCount < stabilityMaxReschedules) {
          shouldRescheduleUnstable = true;
        } else {
          console.warn(
            `[Watcher] File remained unstable after ${stabilityMaxReschedules} retries; deferring until next write event: ${filePath}`
          );
        }
        return;
      }

      if (status === 'exists') {
        await enqueueBoundedIngest(async () => {
          if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;
          try {
            await handlers.onFilePresent(folder.id, folder.rootAbs, filePath);
          } catch (err) {
            console.error('[Watcher] Error ingesting changed file:', err);
          }
        });
        return;
      }

      // Missing file confirmation delay (matches prior chokidar unlink behavior)
      await cancellableDelay(unlinkConfirmDelayMs);
      if (isRunAborted() || handlers.shouldIgnorePath(normPath)) return;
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
    } finally {
      inFlightPaths.delete(pathKey);

      const dirty = dirtyPaths.get(pathKey);
      if (dirty) {
        dirtyPaths.delete(pathKey);
        if (!isStale(activeGen)) {
          void processFilePath(
            dirty.folder,
            dirty.filePath,
            dirty.normPath,
            pathKey,
            dirty.retryCount
          );
        }
      } else if (shouldRescheduleUnstable && !isStale(activeGen) && !pendingFileTimers.has(pathKey)) {
        const retryTimer = unrefTimer(
          setTimeout(() => {
            pendingFileTimers.delete(pathKey);
            if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;
            if (inFlightPaths.has(pathKey)) {
              dirtyPaths.set(pathKey, { folder, filePath, normPath, retryCount: 0 });
              return;
            }
            void processFilePath(folder, filePath, normPath, pathKey, retryCount + 1);
          }, stabilityRetryDelayMs)
        );
        pendingFileTimers.set(pathKey, retryTimer);
      } else if (!pendingFileTimers.has(pathKey)) {
        pathEpochs.delete(pathKey);
      }
    }
  };

  const scheduleFileEvent = (folder: WatchedFolderTarget, filePath: string, delayMs = debounceMs) => {
    if (isStale(activeGen)) return;
    const normPath = path.normalize(filePath);
    if (handlers.shouldIgnorePath(normPath)) return;
    if (isJellyfinArtworkOrMetadata(filePath)) return;

    const ext = path.extname(filePath);
    if (!ext || !getMediaType(ext)) return;

    const pathKey = normalizeWatcherPathKey(filePath);
    pathEpochs.set(pathKey, (pathEpochs.get(pathKey) ?? 0) + 1);

    const prevTimer = pendingFileTimers.get(pathKey);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }

    const timer = unrefTimer(
      setTimeout(() => {
        pendingFileTimers.delete(pathKey);
        if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;
        if (inFlightPaths.has(pathKey)) {
          dirtyPaths.set(pathKey, { folder, filePath, normPath, retryCount: 0 });
          return;
        }
        void processFilePath(folder, filePath, normPath, pathKey, 0);
      }, delayMs)
    );

    pendingFileTimers.set(pathKey, timer);
  };

  const scheduleDirectoryOrNonMediaEvent = (
    folder: WatchedFolderTarget,
    targetPath: string,
    normPath: string,
    pathKey: string
  ) => {
    const prevTimer = pendingDirTimers.get(pathKey);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }

    const timer = unrefTimer(
      setTimeout(() => {
        pendingDirTimers.delete(pathKey);
        void (async () => {
          if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;

          try {
            const stat = await fs.promises.stat(targetPath);
            if (isStale(activeGen)) return;
            if (stat.isDirectory()) {
              const discoveredMedia = await walkDirectoryRecursiveAsync(targetPath);
              if (isStale(activeGen)) return;
              for (const mediaPath of discoveredMedia) {
                scheduleFileEvent(folder, mediaPath, 0);
              }
            }
            // Regular non-media files (e.g. .txt, .json) are ignored
            return;
          } catch (err: unknown) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code !== 'ENOENT' && code !== 'ENOTDIR') {
              return;
            }
          }

          if (!handlers.onDirMissing) return;

          await cancellableDelay(unlinkConfirmDelayMs);
          if (isStale(activeGen) || handlers.shouldIgnorePath(normPath)) return;
          if (fs.existsSync(targetPath)) return;
          if (!fs.existsSync(folder.rootAbs)) {
            console.warn(
              `[Watcher] Skipped directory unlink because watched root is temporarily offline: ${folder.rootAbs}`
            );
            return;
          }

          const relativeDirPath = normalizeSlashes(path.relative(folder.rootAbs, targetPath)).replace(
            /^\/+|\/+$/g,
            ''
          );
          if (!relativeDirPath || relativeDirPath.startsWith('..')) return;

          try {
            handlers.onDirMissing(folder.id, folder.rootAbs, targetPath, relativeDirPath);
          } catch (err) {
            console.warn('[Watcher] Error handling unlinked directory:', err);
          }
        })();
      }, debounceMs)
    );

    pendingDirTimers.set(pathKey, timer);
  };

  const handleRawEvent = (
    folder: WatchedFolderTarget,
    eventType: string,
    rawFilename: string | Buffer | null
  ) => {
    if (isStale(activeGen)) return;
    if (rawFilename === null || rawFilename === undefined) {
      // On Windows/macOS, null filename indicates an OS watch buffer overflow; schedule a rescan
      scheduleOverflowRescan(folder);
      return;
    }

    const relName = Buffer.isBuffer(rawFilename)
      ? rawFilename.toString('utf8')
      : String(rawFilename);
    if (!relName || hasHiddenSegment(relName)) return;

    const filePath = path.join(folder.rootAbs, relName);
    const normPath = path.normalize(filePath);
    if (handlers.shouldIgnorePath(normPath)) return;
    if (isJellyfinArtworkOrMetadata(filePath)) return;

    const ext = path.extname(filePath);
    if (ext && getMediaType(ext)) {
      scheduleFileEvent(folder, filePath);
      return;
    }

    // Extensionless or non-media path: only treat 'rename' (add/move/rename/delete) as a directory event.
    // Ignore directory 'change' events (mtime bumps fired by Windows when any child file changes).
    if (eventType !== 'rename') return;

    const pathKey = normalizeWatcherPathKey(filePath);
    scheduleDirectoryOrNonMediaEvent(folder, filePath, normPath, pathKey);
  };

  const attachFolderWatcher = (folder: WatchedFolderTarget, isRecovery = false) => {
    if (isStale(activeGen) || !fs.existsSync(folder.rootAbs)) return;

    let watcher: fs.FSWatcher | null = null;
    try {
      watcher = fs.watch(
        folder.rootAbs,
        { recursive: true, persistent: true },
        (eventType, filename) => {
          handleRawEvent(folder, eventType, filename);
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
            (eventType, filename) => {
              handleRawEvent(folder, eventType, filename);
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
      const activeWatcher = watcher;
      activeWatcher.on('error', (err) => {
        console.warn('[Watcher] Folder watch error (closing dead handle):', folder.rootAbs, err);
        watchers.delete(activeWatcher);
        try {
          activeWatcher.close();
        } catch {
          // ignore close errors
        }

        if (!isStale(activeGen) && !recoveryTimers.has(folder.id)) {
          const recTimer = unrefTimer(
            setTimeout(() => {
              recoveryTimers.delete(folder.id);
              if (isStale(activeGen)) return;
              attachFolderWatcher(folder, true);
            }, errorRecoveryDelayMs)
          );
          recoveryTimers.set(folder.id, recTimer);
        }
      });
      watchers.add(activeWatcher);
      if (isRecovery) {
        scheduleOverflowRescan(folder);
      }
    }
  };

  for (const folder of folders) {
    attachFolderWatcher(folder, false);
  }

  return {
    getActiveWatcherCount: () => watchers.size,
    stop: () => {
      if (closed) return;
      closed = true;
      generation++;

      for (const timer of pendingFileTimers.values()) clearTimeout(timer);
      pendingFileTimers.clear();

      for (const timer of pendingDirTimers.values()) clearTimeout(timer);
      pendingDirTimers.clear();

      for (const timer of overflowRescanTimers.values()) clearTimeout(timer);
      overflowRescanTimers.clear();

      for (const timer of recoveryTimers.values()) clearTimeout(timer);
      recoveryTimers.clear();

      for (const entry of activeDelays) {
        clearTimeout(entry.timer);
        entry.resolve();
      }
      activeDelays.clear();

      // Drain unstarted queued ingest tasks so awaiting callers settle cleanly
      while (ingestQueue.length > 0) {
        const queued = ingestQueue.shift()!;
        queued.resolve();
      }

      dirtyPaths.clear();
      pathEpochs.clear();

      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // ignore close errors
        }
      }
      watchers.clear();
    },
  };
}
