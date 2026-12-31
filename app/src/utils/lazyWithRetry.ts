import React, { lazy } from 'react';

const CHUNK_RELOAD_STORAGE_KEY = 'archivolt_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

/**
 * Returns true if an error was caused by a stale/missing dynamic ES module chunk
 * after a frontend build deployment.
 */
export function isChunkLoadError(err: unknown): boolean {
  let msg: string;
  if (err instanceof Error) {
    msg = `${err.name}: ${err.message}`;
  } else if (typeof err === 'object' && err !== null && ('name' in err || 'message' in err)) {
    const errObj = err as { name?: unknown; message?: unknown };
    msg = `${String(errObj.name ?? '')}: ${String(errObj.message ?? '')}`;
  } else {
    msg = String(err ?? '');
  }
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /Failed to load module script/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Unable to preload CSS/i.test(msg) ||
    /Loading (?:CSS )?chunk [\w-]+ failed/i.test(msg) ||
    /ChunkLoadError/i.test(msg)
  );
}

/**
 * Wraps React.lazy so stale dynamic chunks after a rebuild trigger a single
 * safe page reload to fetch the latest asset manifest instead of crashing.
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      if (typeof window !== 'undefined' && isChunkLoadError(err)) {
        try {
          const storage = window.sessionStorage;
          if (storage) {
            const lastReloadRaw = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
            const lastReloadAt = lastReloadRaw ? Number(lastReloadRaw) : 0;
            const now = Date.now();
            if (
              !Number.isFinite(lastReloadAt) ||
              lastReloadAt <= 0 ||
              now - lastReloadAt > CHUNK_RELOAD_COOLDOWN_MS
            ) {
              storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          }
        } catch {
          // sessionStorage unavailable; fall through and let ErrorBoundary handle it
        }
      }
      throw err;
    }
  });
}
