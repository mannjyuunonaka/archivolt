import type express from 'express';
import fs from 'node:fs';

export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'Unknown error');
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
