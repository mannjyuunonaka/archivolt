import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, it, expect, beforeAll } from 'vitest';
import { db, initDatabase, getMediaFileById } from '../db.ts';
import {
  getMediaType,
  isAnimatedImage,
  isJellyfinArtworkOrMetadata,
  ingestSingleFile,
} from '../scanner.ts';
import { INBOX_DIR } from '../paths.ts';

describe('scanner core & ingestSingleFile characterization', () => {
  let inboxFolderId = 0;

  beforeAll(() => {
    initDatabase();
    const info = db
      .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)')
      .run('Test Inbox', INBOX_DIR);
    inboxFolderId = Number(info.lastInsertRowid);
  });

  it('detects media types and Jellyfin sidecar artwork accurately', () => {
    expect(getMediaType('.jpg')).toBe('image');
    expect(getMediaType('.MP4')).toBe('video');
    expect(getMediaType('.pdf')).toBe('pdf');
    expect(getMediaType('.txt')).toBeNull();

    expect(isJellyfinArtworkOrMetadata('/movies/poster.jpg')).toBe(true);
    expect(isJellyfinArtworkOrMetadata('/movies/movie-fanart.png')).toBe(true);
    expect(isJellyfinArtworkOrMetadata('/photos/IMG_2025.jpg')).toBe(false);
  });

  it('distinguishes static vs animated WebP headers', () => {
    // Minimal RIFF WEBP VP8X header with animation bit (0x02 at byte 20)
    const animWebp = Buffer.alloc(32);
    animWebp.write('RIFF', 0, 'ascii');
    animWebp.writeUInt32LE(24, 4);
    animWebp.write('WEBP', 8, 'ascii');
    animWebp.write('VP8X', 12, 'ascii');
    animWebp.writeUInt32LE(10, 16);
    animWebp[20] = 0x02; // Animation flag ON
    const animPath = path.join(INBOX_DIR, 'anim_check.webp');
    fs.writeFileSync(animPath, animWebp);
    expect(isAnimatedImage(animPath, '.webp')).toBe(true);

    animWebp[20] = 0x00; // Animation flag OFF
    fs.writeFileSync(animPath, animWebp);
    expect(isAnimatedImage(animPath, '.webp')).toBe(false);
    fs.unlinkSync(animPath);
  });

  it('ingests synthetic image preserving clientLastModifiedMs and auto-restores watcher-soft-deleted record', async () => {
    const imgPath = path.join(INBOX_DIR, 'synth_date_test.png');
    const pngBuf = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: { r: 40, g: 120, b: 220 },
      },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(imgPath, pngBuf);

    const customTimestamp = Date.UTC(2023, 7, 15, 9, 30, 0); // 2023-08-15T09:30:00.000Z
    const fileId = await ingestSingleFile(
      inboxFolderId,
      INBOX_DIR,
      imgPath,
      'synth_date_test.png',
      customTimestamp
    );
    expect(fileId).toBeTruthy();

    const rec = getMediaFileById(fileId!);
    expect(rec).toBeTruthy();
    expect(rec?.width).toBe(120);
    expect(rec?.height).toBe(80);
    expect(rec?.taken_at).toBe('2023-08-15T09:30:00.000Z');
    expect(rec?.mtime).toBe(customTimestamp);

    // Simulate watcher soft-delete (is_deleted=1, original_path_before_trash='watcher_unlink:...')
    db.prepare(
      "UPDATE files SET is_deleted = 1, deleted_at = datetime('now'), original_path_before_trash = 'watcher_unlink:synth_date_test.png' WHERE id = ?"
    ).run(fileId);
    expect(getMediaFileById(fileId!)?.is_deleted).toBe(1);

    // Re-ingest same path -> auto-restores is_deleted = 0
    const restoredId = await ingestSingleFile(inboxFolderId, INBOX_DIR, imgPath);
    expect(restoredId).toBe(fileId);
    expect(getMediaFileById(fileId!)?.is_deleted).toBe(0);
  });
});
