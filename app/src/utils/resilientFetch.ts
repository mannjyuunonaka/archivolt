export interface FetchRetryOptions {
  retries?: number;
  baseDelayMs?: number;
  retryableStatuses?: number[];
}

const DEFAULT_RETRYABLE_STATUSES = [502, 503, 504];

function createAbortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function sleepWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return true;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Tailscale / モバイル回線瞬断・iPad Safari スリープ復帰直後のソケット断に耐える
 * 指数バックオフ付き fetch ラッパー（AbortError・4xx は即時返却し再試行しない）。
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: FetchRetryOptions = {}
): Promise<Response> {
  const rawRetries = options.retries ?? 2;
  const maxRetries = Number.isFinite(rawRetries) ? Math.max(0, Math.floor(rawRetries)) : 2;
  const rawBaseDelayMs = options.baseDelayMs ?? 400;
  const baseDelayMs = Number.isFinite(rawBaseDelayMs) ? Math.max(0, rawBaseDelayMs) : 400;
  const retryableStatuses = options.retryableStatuses ?? DEFAULT_RETRYABLE_STATUSES;
  const signal = init?.signal;

  if (signal?.aborted) {
    throw createAbortError();
  }

  let attempt = 0;
  while (true) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    try {
      const res = await fetch(input, init);
      if (retryableStatuses.includes(res.status) && attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt);
        attempt++;
        await sleepWithSignal(delay, signal);
        continue;
      }
      return res;
    } catch (err) {
      if (isAbortError(err) || signal?.aborted || attempt >= maxRetries) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      attempt++;
      await sleepWithSignal(delay, signal);
    }
  }
}
