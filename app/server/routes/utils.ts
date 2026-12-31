import type express from 'express';
import fs from 'node:fs';

export const SQL_IN_CHUNK_SIZE = 400;

export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'Unknown error');
}

export function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

export function chunkArray<T>(items: readonly T[], chunkSize = SQL_IN_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Returns true ONLY for direct loopback requests (not proxied through X-Forwarded-* headers).
 */
export function isDirectLocalhostRequest(req: express.Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']) {
    return false;
  }
  const isLoopbackIp = (ip: string) =>
    ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

  const socketIp = String(req.socket?.remoteAddress || '').trim().toLowerCase();
  const reqIp = String(req.ip || '').trim().toLowerCase();

  if (socketIp) {
    if (!isLoopbackIp(socketIp)) return false;
  } else if (!isLoopbackIp(reqIp)) {
    return false;
  }
  if (reqIp && !isLoopbackIp(reqIp)) {
    return false;
  }
  return true;
}

export function pipeFileStreamSafely(
  fileAbsPath: string,
  res: express.Response,
  rangeOpts?: { start: number; end: number }
): void {
  const stream = rangeOpts
    ? fs.createReadStream(fileAbsPath, rangeOpts)
    : fs.createReadStream(fileAbsPath);

  let destroyed = false;
  const cleanup = () => {
    if (!destroyed) {
      destroyed = true;
      stream.destroy();
    }
  };

  stream.on('error', (err) => {
    cleanup();
    if (!res.headersSent) {
      res.status(404).end();
    } else {
      res.end();
    }
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.warn(`[Stream] Read stream error for ${fileAbsPath}:`, getErrorMessage(err));
    }
  });

  res.on('close', cleanup);
  stream.pipe(res);
}
