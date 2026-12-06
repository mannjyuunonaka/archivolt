import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  buildContentDisposition,
  resolveUniqueZipEntryNames,
  streamFilesAsZip,
} from '../server/utils/zipDownload.ts';

test('buildContentDisposition encodes UTF-8 Japanese filenames with ASCII fallback', () => {
  const header = buildContentDisposition('夜景 資料 #1.png');
  assert.match(header, /^attachment;\s*filename="[^"]+";\s*filename\*=UTF-8''/);
  assert.ok(header.includes(encodeURIComponent('夜景 資料 #1.png')));
});

test('resolveUniqueZipEntryNames deduplicates colliding filenames and strips paths', () => {
  const names = resolveUniqueZipEntryNames([
    'cover.png',
    'cover.png',
    'nested/dir/cover.png',
    '../evil/doc.pdf',
    'noext',
    'noext',
  ]);
  assert.deepEqual(names, [
    'cover.png',
    'cover (2).png',
    'cover (3).png',
    'doc.pdf',
    'noext',
    'noext (2)',
  ]);
});

test('streamFilesAsZip streams valid PKZIP archive containing all input files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-zip-test-'));
  try {
    const f1 = path.join(tmpDir, 'a.txt');
    const f2 = path.join(tmpDir, 'b.txt');
    fs.writeFileSync(f1, 'hello-archivolt-1');
    fs.writeFileSync(f2, 'hello-archivolt-2');

    const chunks = [];
    const mockRes = new PassThrough();
    const headers = {};
    mockRes.setHeader = (k, v) => {
      headers[k.toLowerCase()] = v;
    };
    mockRes.on('data', (c) => chunks.push(c));

    await streamFilesAsZip(
      mockRes,
      [
        { absPath: f1, entryName: 'sample.txt' },
        { absPath: f2, entryName: 'sample (2).txt' },
      ],
      'export.zip'
    );

    const buf = Buffer.concat(chunks);
    assert.equal(headers['content-type'], 'application/zip');
    assert.ok(String(headers['content-disposition']).includes('export.zip'));
    // PK\x03\x04 local file header magic
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
    assert.equal(buf[2], 0x03);
    assert.equal(buf[3], 0x04);
    assert.ok(buf.includes(Buffer.from('hello-archivolt-1')));
    assert.ok(buf.includes(Buffer.from('hello-archivolt-2')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
