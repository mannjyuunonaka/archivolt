export const DEFAULT_AI_WORKER_IDLE_MS = 5 * 60 * 1000;
export const DEFAULT_MEDIA_WORKER_IDLE_MS = 3 * 60 * 1000;

export function resolveWorkerEntry(
  baseName: string,
  callerMetaUrl: string
): { url: URL; execArgv: string[] } {
  const isCompiledJs = callerMetaUrl.endsWith('.js') || callerMetaUrl.endsWith('.mjs');
  const ext = isCompiledJs ? '.js' : '.ts';
  return {
    url: new URL(`./${baseName}${ext}`, callerMetaUrl),
    execArgv: isCompiledJs ? [] : process.execArgv,
  };
}

function parseIdleMs(rawValue: string | undefined, defaultMs: number): number {
  if (rawValue === undefined || rawValue.trim() === '') {
    return defaultMs;
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num)) return defaultMs;
  if (num <= 0) return 0;
  const minMs = process.env.VITEST === 'true' ? 50 : 10_000;
  return Math.max(minMs, Math.floor(num));
}

export function getAiWorkerIdleMs(): number {
  return parseIdleMs(process.env.ARCHIVOLT_AI_WORKER_IDLE_MS, DEFAULT_AI_WORKER_IDLE_MS);
}

export function getMediaWorkerIdleMs(): number {
  return parseIdleMs(process.env.ARCHIVOLT_MEDIA_WORKER_IDLE_MS, DEFAULT_MEDIA_WORKER_IDLE_MS);
}
