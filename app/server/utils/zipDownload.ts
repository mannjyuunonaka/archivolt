import path from 'node:path';
import type { Writable } from 'node:stream';
import * as archiverModule from 'archiver';

export interface ZipFileEntry {
  absPath: string;
  entryName: string;
}

export interface HeaderWritable extends Writable {
  setHeader(name: string, value: string): unknown;
}

interface ZipArchiverLike {
  on(event: string, listener: (...args: unknown[]) => void): this;
  pipe<T extends NodeJS.WritableStream>(destination: T): T;
  file(filename: string, data: { name: string }): this;
  finalize(): Promise<void>;
}

function createZipArchiver(): ZipArchiverLike {
  const mod = archiverModule as unknown as {
    ZipArchive?: new (options?: { zlib?: { level?: number } }) => ZipArchiverLike;
    default?: (format: 'zip', options?: { zlib?: { level?: number } }) => ZipArchiverLike;
  };
  if (typeof mod.ZipArchive === 'function') {
    return new mod.ZipArchive({ zlib: { level: 0 } });
  }
  if (typeof mod.default === 'function') {
    return mod.default('zip', { zlib: { level: 0 } });
  }
  throw new Error('Unsupported archiver module export shape');
}

/**
 * RFC 5987 Content-Disposition attachment header with ASCII fallback and UTF-8 filename*.
 */
export function buildContentDisposition(rawFilename: string): string {
  const safeBase = path.basename(String(rawFilename || 'download')).replace(/[\r\n"]/g, '_');
  const asciiFallback =
    safeBase
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/[\\/;]/g, '_')
      .trim() || 'download';
  const encoded = encodeURIComponent(safeBase).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Strips any directory components and deduplicates colliding filenames (e.g. `cover (2).png`).
 */
export function resolveUniqueZipEntryNames(filenames: string[]): string[] {
  const used = new Set<string>();
  const result: string[] = [];

  for (const raw of filenames) {
    const normalized = String(raw || 'file').replace(/\\/g, '/');
    const base = path.posix.basename(normalized).replace(/[\x00-\x1f]/g, '_').trim() || 'file';
    const ext = path.posix.extname(base);
    const stem = ext ? base.slice(0, -ext.length) : base;

    let candidate = base;
    let counter = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = ext ? `${stem} (${counter})${ext}` : `${stem} (${counter})`;
      counter += 1;
    }
    used.add(candidate.toLowerCase());
    result.push(candidate);
  }

  return result;
}

/**
 * Streams files into a PKZIP archive (STORE mode / level 0 for zero-overhead media streaming).
 */
export async function streamFilesAsZip(
  res: HeaderWritable,
  entries: ZipFileEntry[],
  archiveFilename: string
): Promise<void> {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', buildContentDisposition(archiveFilename));
  res.setHeader('Cache-Control', 'no-store');

  const archive = createZipArchiver();

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    archive.on('error', (err) => finish(err instanceof Error ? err : new Error(String(err))));
    archive.on('warning', (err) => {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== 'ENOENT') {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });
    res.on('close', () => finish());
    res.on('finish', () => finish());
    res.on('error', (err) => finish(err));

    archive.pipe(res);

    for (const entry of entries) {
      archive.file(entry.absPath, { name: entry.entryName });
    }

    void archive.finalize().catch((err) => finish(err instanceof Error ? err : new Error(String(err))));
  });
}
