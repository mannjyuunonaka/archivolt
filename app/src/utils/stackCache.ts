import type { MediaFileItem } from '../types';

// アプリケーション全体（Lightbox, Grid, StackManagerModal）で共有するスタックメディアのグローバルキャッシュ
const globalStackCache = new Map<number, MediaFileItem[]>();

type CacheListener = (stackId?: number) => void;
const cacheListeners = new Set<CacheListener>();

export function subscribeStackCache(listener: CacheListener): () => void {
  cacheListeners.add(listener);
  return () => {
    cacheListeners.delete(listener);
  };
}

export function getStackCache(stackId: number): MediaFileItem[] | undefined {
  return globalStackCache.get(stackId);
}

export function setStackCache(stackId: number, files: MediaFileItem[]): void {
  globalStackCache.set(stackId, files);
  for (const l of Array.from(cacheListeners)) {
    try {
      l(stackId);
    } catch {
      // ignore listener errors
    }
  }
}

export function invalidateStackCache(stackId?: number): void {
  if (typeof stackId === 'number') {
    globalStackCache.delete(stackId);
  } else {
    globalStackCache.clear();
  }
  for (const l of Array.from(cacheListeners)) {
    try {
      l(stackId);
    } catch {
      // ignore listener errors
    }
  }
}

// 連続した並べ替え操作（連打・ドラッグ等）をまとめ、サーバー負荷と通信競合を完全排除するデバウンス保存キュー
interface PendingReorder {
  stackId: number;
  orderedFileIds: number[];
  version: number;
  timer: ReturnType<typeof setTimeout> | null;
  callbacks: Array<(files: MediaFileItem[]) => void>;
}

const pendingReorders = new Map<number, PendingReorder>();
const stackVersionCounter = new Map<number, number>();
const inFlightReorders = new Map<number, Promise<void>>();

/**
 * スタックの並び順をデバウンス（250ms）して安全にサーバーへ非同期保存
 * 高速連打時もUIは0msで即時反映され、クリック停止後に最新の最終順序のみを1回送信
 */
export function saveStackReorderDebounced(
  stackId: number,
  orderedFileIds: number[],
  onSuccess?: (files: MediaFileItem[]) => void
): void {
  const currentVer = (stackVersionCounter.get(stackId) || 0) + 1;
  stackVersionCounter.set(stackId, currentVer);
  const copiedIds = [...orderedFileIds];

  let pending = pendingReorders.get(stackId);
  if (pending) {
    if (pending.timer) clearTimeout(pending.timer);
    pending.orderedFileIds = copiedIds;
    pending.version = currentVer;
    if (onSuccess) pending.callbacks.push(onSuccess);
  } else {
    pending = {
      stackId,
      orderedFileIds: copiedIds,
      version: currentVer,
      timer: null,
      callbacks: onSuccess ? [onSuccess] : [],
    };
    pendingReorders.set(stackId, pending);
  }

  pending.timer = setTimeout(() => {
    void executeStackReorder(stackId);
  }, 250);
}

/**
 * モーダルクローズ時や画面遷移前に、未保存の並べ替えを即座にサーバーへフラッシュ保存
 */
export async function flushStackReorder(stackId: number): Promise<void> {
  const pending = pendingReorders.get(stackId);
  if (pending) {
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    await executeStackReorder(stackId);
    return;
  }
  const inFlight = inFlightReorders.get(stackId);
  if (inFlight) {
    await inFlight;
  }
}

function executeStackReorder(stackId: number): Promise<void> {
  const pending = pendingReorders.get(stackId);
  if (!pending) {
    return inFlightReorders.get(stackId) ?? Promise.resolve();
  }
  if (pending.timer) {
    clearTimeout(pending.timer);
    pending.timer = null;
  }
  pendingReorders.delete(stackId);

  const { orderedFileIds, version, callbacks } = pending;
  const previousInFlight = inFlightReorders.get(stackId);

  const runPromise = (async () => {
    if (previousInFlight) {
      await previousInFlight;
    }

    const newerPending = pendingReorders.get(stackId);
    if (newerPending) {
      if (callbacks.length > 0) {
        newerPending.callbacks.unshift(...callbacks);
      }
      return;
    }

    try {
      const res = await fetch(`/api/stacks/${stackId}/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedFileIds }),
      });

      if (res.ok) {
        const data = await res.json();
        const latestVer = stackVersionCounter.get(stackId) || 0;
        // 自分が送信した後に新しい並べ替えが発生していない場合のみ、サーバー結果でキャッシュを確定
        if (data && Array.isArray(data.files) && version >= latestVer) {
          setStackCache(stackId, data.files);
          for (const cb of callbacks) {
            try {
              cb(data.files);
            } catch {
              // ignore callback errors
            }
          }
        }
      }
    } catch (err) {
      console.error(`[stackCache] Error reordering stack ${stackId}:`, err);
    }
  })().finally(() => {
    if (inFlightReorders.get(stackId) === runPromise) {
      inFlightReorders.delete(stackId);
    }
  });

  inFlightReorders.set(stackId, runPromise);
  return runPromise;
}
