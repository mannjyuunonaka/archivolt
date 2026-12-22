import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { PassThrough } from 'node:stream';
import { describe, it, expect, afterAll } from 'vitest';
import {
  makeUniqueZipEntryName,
  streamZipArchive,
  type ZipStreamEntry,
} from '../zipStream.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-zip-test-'));

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('zipStream characterization', () => {
  it('sanitizes unsafe characters and deduplicates case-insensitively', () => {
    const used = new Set<string>();
    expect(makeUniqueZipEntryName('../secret/日本語:テスト?.png', used)).toBe('日本語_テスト_.png');
    expect(makeUniqueZipEntryName('Photo.JPG', used)).toBe('Photo.JPG');
    expect(makeUniqueZipEntryName('photo.jpg', used)).toBe('photo (2).jpg');
    expect(makeUniqueZipEntryName('PHOTO.JPG', used)).toBe('PHOTO (3).JPG');
  });

  it('streams valid Store ZIP with UTF-8 filenames, CRC-32 descriptors, and EOCD', async () => {
    const buf1 = Buffer.from('Hello Archivolt ZIP Stream! 日本語データ', 'utf8');
    const buf2 = crypto.randomBytes(90_000);
    const f1 = path.join(tmpDir, 'sample1.txt');
    const f2 = path.join(tmpDir, 'sample2.bin');
    fs.writeFileSync(f1, buf1);
    fs.writeFileSync(f2, buf2);

    const used = new Set<string>();
    const entries: ZipStreamEntry[] = [
      {
        absPath: f1,
        entryName: makeUniqueZipEntryName('テスト文書.txt', used),
        size: buf1.length,
        mtime: new Date('2025-05-10T12:34:56Z'),
      },
      {
        absPath: f2,
        entryName: makeUniqueZipEntryName('random.bin', used),
        size: buf2.length,
        mtime: new Date('2025-06-15T08:00:00Z'),
      },
    ];

    const chunks: Buffer[] = [];
    const pass = new PassThrough();
    pass.on('data', (c: Buffer) => chunks.push(c));

    await streamZipArchive(pass, entries);
    pass.end();

    const zipBuf = Buffer.concat(chunks);
    // Local file header signature PK\x03\x04 at start
    expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50);
    // End of Central Directory signature PK\x05\x06 at tail - 22
    const eocdOffset = zipBuf.length - 22;
    expect(zipBuf.readUInt32LE(eocdOffset)).toBe(0x06054b50);
    // Total entries in EOCD = 2
    expect(zipBuf.readUInt16LE(eocdOffset + 8)).toBe(2);
    expect(zipBuf.readUInt16LE(eocdOffset + 10)).toBe(2);

    // Verify first entry's CRC32 appears in its Data Descriptor
    const expectedCrc1 = zlib.crc32(buf1) >>> 0;
    const name1Bytes = Buffer.from('テスト文書.txt', 'utf8');
    const desc1Offset = 30 + name1Bytes.length + buf1.length;
    expect(zipBuf.readUInt32LE(desc1Offset)).toBe(0x08074b50);
    expect(zipBuf.readUInt32LE(desc1Offset + 4)).toBe(expectedCrc1);
    expect(zipBuf.readUInt32LE(desc1Offset + 8)).toBe(buf1.length);
  });

  it('aborts cleanly when AbortSignal triggers mid-stream', async () => {
    const fLarge = path.join(tmpDir, 'large.bin');
    fs.writeFileSync(fLarge, crypto.randomBytes(1024 * 1024));

    const ac = new AbortController();
    const pass = new PassThrough();
    let receivedBytes = 0;
    pass.on('data', (c: Buffer) => {
      receivedBytes += c.length;
      if (receivedBytes > 128 * 1024 && !ac.signal.aborted) {
        ac.abort();
      }
    });

    await expect(
      streamZipArchive(
        pass,
        [
          {
            absPath: fLarge,
            entryName: 'large.bin',
            size: 1024 * 1024,
            mtime: new Date(),
          },
        ],
        ac.signal
      )
    ).rejects.toThrow(/aborted|Premature close/i);
  });
});
