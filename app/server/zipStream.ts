import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Writable } from 'node:stream';

export interface ZipStreamEntry {
  absPath: string;
  entryName: string;
  size: number;
  mtime: Date;
}

interface WrittenCentralRecord {
  nameBuf: Buffer;
  crc32: number;
  size: bigint;
  localHeaderOffset: bigint;
  dosTime: number;
  dosDate: number;
}

const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffffn;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const GENERAL_PURPOSE_FLAGS = FLAG_DATA_DESCRIPTOR | FLAG_UTF8;

/**
 * Computes CRC-32 using Node's native zlib.crc32 (available in Node 22.2+).
 */
function computeCrc32(chunk: Buffer, previous?: number): number {
  return zlib.crc32(chunk, previous) >>> 0;
}

/**
 * Converts a JS Date into MS-DOS time and date 16-bit fields for ZIP headers.
 */
function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const year = Math.min(2107, Math.max(1980, safeDate.getFullYear()));
  const month = safeDate.getMonth() + 1;
  const day = safeDate.getDate();
  const hours = safeDate.getHours();
  const minutes = safeDate.getMinutes();
  const seconds = Math.floor(safeDate.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Sanitizes a filename and ensures case-insensitive uniqueness inside a ZIP archive.
 */
export function makeUniqueZipEntryName(rawFilename: string, usedLowerNames: Set<string>): string {
  const baseOnly = path.basename(rawFilename || 'file').replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').trim();
  const sanitized = baseOnly.length > 0 && baseOnly !== '.' && baseOnly !== '..' ? baseOnly : 'file';

  const ext = path.extname(sanitized);
  const stem = ext ? sanitized.slice(0, sanitized.length - ext.length) : sanitized;

  let candidate = sanitized;
  let counter = 2;
  while (usedLowerNames.has(candidate.toLowerCase())) {
    candidate = `${stem} (${counter})${ext}`;
    counter++;
  }
  usedLowerNames.add(candidate.toLowerCase());
  return candidate;
}

async function writeChunkWithBackpressure(
  writable: Writable,
  chunk: Buffer,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted || writable.destroyed || writable.writableEnded) {
    throw new Error('Download stream aborted');
  }
  if (!writable.write(chunk)) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        writable.off('drain', onDrain);
        writable.off('close', onClose);
        writable.off('error', onError);
        signal?.removeEventListener('abort', onAbort);
      };
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new Error('Download stream closed'));
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onAbort = () => {
        cleanup();
        reject(new Error('Download stream aborted'));
      };

      writable.once('drain', onDrain);
      writable.once('close', onClose);
      writable.once('error', onError);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

/**
 * Streams a standards-compliant ZIP (and ZIP64 when >4GB or >65535 files) archive
 * in Store mode (Method 0) directly to `writable` with O(1) memory usage.
 */
export async function streamZipArchive(
  writable: Writable,
  entries: ZipStreamEntry[],
  signal?: AbortSignal
): Promise<void> {
  const records: WrittenCentralRecord[] = [];
  let offset = 0n;

  for (const entry of entries) {
    if (signal?.aborted || writable.destroyed || writable.writableEnded) {
      return;
    }

    // Re-check disk existence right before reading in case a file vanished between prepare & download
    if (!fs.existsSync(entry.absPath)) {
      continue;
    }

    const nameBuf = Buffer.from(entry.entryName, 'utf8');
    const { dosTime, dosDate } = toDosDateTime(entry.mtime);
    const localHeaderOffset = offset;
    const expectZip64Size = entry.size >= 0xffffffff;

    // Local File Header (30 bytes + filename + optional 20-byte ZIP64 extra when >= 4GB)
    // With Data Descriptor (bit 3), crc32/compressedSize/uncompressedSize are 0 here.
    const localZip64Extra = expectZip64Size ? Buffer.alloc(20) : Buffer.alloc(0);
    if (expectZip64Size) {
      localZip64Extra.writeUInt16LE(0x0001, 0);
      localZip64Extra.writeUInt16LE(16, 2);
      localZip64Extra.writeBigUInt64LE(0n, 4);
      localZip64Extra.writeBigUInt64LE(0n, 12);
    }

    const localHeader = Buffer.alloc(30 + nameBuf.length + localZip64Extra.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(expectZip64Size ? 45 : 20, 4); // Version needed to extract
    localHeader.writeUInt16LE(GENERAL_PURPOSE_FLAGS, 6);
    localHeader.writeUInt16LE(0, 8); // Compression method: 0 (Store)
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(0, 14); // CRC-32 (in Data Descriptor)
    localHeader.writeUInt32LE(0, 18); // Compressed size (in Data Descriptor)
    localHeader.writeUInt32LE(0, 22); // Uncompressed size (in Data Descriptor)
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(localZip64Extra.length, 28); // Extra field length
    nameBuf.copy(localHeader, 30);
    if (localZip64Extra.length > 0) {
      localZip64Extra.copy(localHeader, 30 + nameBuf.length);
    }

    await writeChunkWithBackpressure(writable, localHeader, signal);
    offset += BigInt(localHeader.length);

    // Stream file content while computing CRC-32 and exact byte count
    let crc = 0;
    let actualSize = 0n;
    const readStream = fs.createReadStream(entry.absPath, { highWaterMark: 256 * 1024 });

    const onAbortStream = () => {
      readStream.destroy();
    };
    signal?.addEventListener('abort', onAbortStream, { once: true });

    try {
      for await (const rawChunk of readStream) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        crc = computeCrc32(chunk, crc);
        actualSize += BigInt(chunk.length);
        await writeChunkWithBackpressure(writable, chunk, signal);
        offset += BigInt(chunk.length);
      }
    } finally {
      signal?.removeEventListener('abort', onAbortStream);
      if (!readStream.destroyed) {
        readStream.destroy();
      }
    }

    // Data Descriptor (16 bytes for 32-bit sizes, 24 bytes for ZIP64 sizes > 4GB)
    const needsZip64Descriptor = actualSize >= MAX_UINT32;
    const descriptor = Buffer.alloc(needsZip64Descriptor ? 24 : 16);
    descriptor.writeUInt32LE(0x08074b50, 0); // Data descriptor signature
    descriptor.writeUInt32LE(crc >>> 0, 4);
    if (needsZip64Descriptor) {
      descriptor.writeBigUInt64LE(actualSize, 8);
      descriptor.writeBigUInt64LE(actualSize, 16);
    } else {
      descriptor.writeUInt32LE(Number(actualSize), 8);
      descriptor.writeUInt32LE(Number(actualSize), 12);
    }

    await writeChunkWithBackpressure(writable, descriptor, signal);
    offset += BigInt(descriptor.length);

    records.push({
      nameBuf,
      crc32: crc >>> 0,
      size: actualSize,
      localHeaderOffset,
      dosTime,
      dosDate,
    });
  }

  // Central Directory
  const centralDirStartOffset = offset;
  let centralDirSize = 0n;

  for (const rec of records) {
    const needZip64Size = rec.size >= MAX_UINT32;
    const needZip64Offset = rec.localHeaderOffset >= MAX_UINT32;

    let extraBuf: Buffer = Buffer.alloc(0);
    if (needZip64Size || needZip64Offset) {
      const fieldsLen = (needZip64Size ? 16 : 0) + (needZip64Offset ? 8 : 0);
      extraBuf = Buffer.alloc(4 + fieldsLen);
      extraBuf.writeUInt16LE(0x0001, 0); // ZIP64 Extended Information Extra Field ID
      extraBuf.writeUInt16LE(fieldsLen, 2);
      let pos = 4;
      if (needZip64Size) {
        extraBuf.writeBigUInt64LE(rec.size, pos);
        pos += 8;
        extraBuf.writeBigUInt64LE(rec.size, pos);
        pos += 8;
      }
      if (needZip64Offset) {
        extraBuf.writeBigUInt64LE(rec.localHeaderOffset, pos);
      }
    }

    const centralHeader = Buffer.alloc(46 + rec.nameBuf.length + extraBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central file header signature
    centralHeader.writeUInt16LE(45, 4); // Version made by
    centralHeader.writeUInt16LE(45, 6); // Version needed to extract
    centralHeader.writeUInt16LE(GENERAL_PURPOSE_FLAGS, 8);
    centralHeader.writeUInt16LE(0, 10); // Compression method: 0 (Store)
    centralHeader.writeUInt16LE(rec.dosTime, 12);
    centralHeader.writeUInt16LE(rec.dosDate, 14);
    centralHeader.writeUInt32LE(rec.crc32, 16);
    centralHeader.writeUInt32LE(needZip64Size ? 0xffffffff : Number(rec.size), 20);
    centralHeader.writeUInt32LE(needZip64Size ? 0xffffffff : Number(rec.size), 24);
    centralHeader.writeUInt16LE(rec.nameBuf.length, 28);
    centralHeader.writeUInt16LE(extraBuf.length, 30);
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE(0, 38); // External file attributes
    centralHeader.writeUInt32LE(
      needZip64Offset ? 0xffffffff : Number(rec.localHeaderOffset),
      42
    );
    rec.nameBuf.copy(centralHeader, 46);
    if (extraBuf.length > 0) {
      extraBuf.copy(centralHeader, 46 + rec.nameBuf.length);
    }

    await writeChunkWithBackpressure(writable, centralHeader, signal);
    centralDirSize += BigInt(centralHeader.length);
    offset += BigInt(centralHeader.length);
  }

  const totalEntries = BigInt(records.length);
  const needsZip64Eocd =
    records.length >= MAX_UINT16 ||
    centralDirSize >= MAX_UINT32 ||
    centralDirStartOffset >= MAX_UINT32;

  if (needsZip64Eocd) {
    const zip64EocdOffset = offset;
    const zip64Eocd = Buffer.alloc(56);
    zip64Eocd.writeUInt32LE(0x06064b50, 0); // ZIP64 EOCD signature
    zip64Eocd.writeBigUInt64LE(44n, 4); // Size of remaining record
    zip64Eocd.writeUInt16LE(45, 12); // Version made by
    zip64Eocd.writeUInt16LE(45, 14); // Version needed
    zip64Eocd.writeUInt32LE(0, 16); // Number of this disk
    zip64Eocd.writeUInt32LE(0, 20); // Disk with start of central directory
    zip64Eocd.writeBigUInt64LE(totalEntries, 24);
    zip64Eocd.writeBigUInt64LE(totalEntries, 32);
    zip64Eocd.writeBigUInt64LE(centralDirSize, 40);
    zip64Eocd.writeBigUInt64LE(centralDirStartOffset, 48);
    await writeChunkWithBackpressure(writable, zip64Eocd, signal);
    offset += BigInt(zip64Eocd.length);

    const zip64Locator = Buffer.alloc(20);
    zip64Locator.writeUInt32LE(0x07064b50, 0); // ZIP64 EOCD locator signature
    zip64Locator.writeUInt32LE(0, 4); // Disk number with start of ZIP64 EOCD
    zip64Locator.writeBigUInt64LE(zip64EocdOffset, 8);
    zip64Locator.writeUInt32LE(1, 16); // Total number of disks
    await writeChunkWithBackpressure(writable, zip64Locator, signal);
    offset += BigInt(zip64Locator.length);
  }

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Disk with start of central directory
  eocd.writeUInt16LE(records.length >= MAX_UINT16 ? MAX_UINT16 : records.length, 8);
  eocd.writeUInt16LE(records.length >= MAX_UINT16 ? MAX_UINT16 : records.length, 10);
  eocd.writeUInt32LE(centralDirSize >= MAX_UINT32 ? 0xffffffff : Number(centralDirSize), 12);
  eocd.writeUInt32LE(
    centralDirStartOffset >= MAX_UINT32 ? 0xffffffff : Number(centralDirStartOffset),
    16
  );
  eocd.writeUInt16LE(0, 20); // Comment length

  await writeChunkWithBackpressure(writable, eocd, signal);
}
