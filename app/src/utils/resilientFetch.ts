export interface FetchRetryOptions {
  retries?: number;
  baseDelayMs?: number;
  retryableStatuses?: number[];
}

const DEFAULT_RETRYABLE_STATUSES = [502, 503, 504];

function sleepWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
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
  const maxRetries = options.retries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 400;
  const retryableStatuses = options.retryableStatuses ?? DEFAULT_RETRYABLE_STATUSES;
  const signal = init?.signal;

  let attempt = 0;
  while (true) {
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
