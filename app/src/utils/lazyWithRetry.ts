import React, { lazy } from 'react';

const CHUNK_RELOAD_STORAGE_KEY = 'archivolt_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

/**
 * Returns true if an error was caused by a stale/missing dynamic ES module chunk
 * after a frontend build deployment.
 */
export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '');
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Loading chunk [\w-]+ failed/i.test(msg) ||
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
          const lastReloadRaw = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
          const lastReloadAt = lastReloadRaw ? Number(lastReloadRaw) : 0;
          if (!lastReloadAt || Date.now() - lastReloadAt > CHUNK_RELOAD_COOLDOWN_MS) {
            window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(Date.now()));
            window.location.reload();
            return new Promise<{ default: T }>(() => {});
          }
        } catch {
          // sessionStorage unavailable; fall through and let ErrorBoundary handle it
        }
      }
      throw err;
    }
  });
}
