import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { EventEmitter } from 'node:events';
import sharp from 'sharp';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { db, initDatabase } from '../db.ts';
import { INBOX_DIR, MODELS_DIR } from '../paths.ts';
import {
  createFolderWatchers,
  waitForStableFile,
  normalizeWatcherPathKey,
} from '../scanner/folderWatcher.ts';
import {
  markPathAsUploadIngesting,
  uploadIgnoredPaths,
  softDeleteMissingDirectoryRows,
} from '../scanner/ingester.ts';
import {
  processStandardImageInWorker,
  terminateMediaWorker,
} from '../mediaWorkerClient.ts';
import { terminateAiWorker } from '../aiWorkerClient.ts';
import { terminateSiglip2Worker } from '../siglip2Client.ts';
import { terminateWdTaggerWorker } from '../wdTaggerClient.ts';
import {
  clearSkippedAutoEmbedIds,
  getSkippedAutoEmbedCount,
  startContinuousEmbedJob,
  stopAiAutoScheduler,
} from '../aiAutoScheduler.ts';
import {
  app,
  isBlockedDatabaseAssetPath,
  isStrictLocalhostRequest,
} from '../index.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createSyntheticPng(destPath: string, width = 96, height = 64): Promise<void> {
  const buf = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 64, g: 128, b: 192 },
    },
  })
    .png()
    .toBuffer();
  await fs.promises.writeFile(destPath, buf);
}

describe('Stage 2 Batch C — Watcher, Worker Resilience, Media Worker & Server Hardening', () => {
  beforeAll(() => {
    initDatabase();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    clearSkippedAutoEmbedIds();
    stopAiAutoScheduler();
    await terminateMediaWorker('shutdown');
    await terminateAiWorker('shutdown');
    await terminateSiglip2Worker('shutdown');
    await terminateWdTaggerWorker('shutdown');
    delete process.env.ARCHIVOLT_MEDIA_WORKER_TIMEOUT_MS;
  });

  // ── High #15: waitForStableFile strict two-consecutive-stat stability ──
  it('High #15: waitForStableFile returns unstable for an actively growing file and exists only after two matching stats', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-stable-'));
    try {
      const growingPath = path.join(tmpDir, 'growing.mp4');
      fs.writeFileSync(growingPath, 'chunk-0');

      let step = 0;
      const statusGrowing = await waitForStableFile(growingPath, () => false, {
        pollMs: 10,
        maxAttempts: 3,
        delayFn: async () => {
          step++;
          fs.appendFileSync(growingPath, `-chunk-${step}`);
          await sleep(15);
        },
      });
      expect(statusGrowing).toBe('unstable');

      // Once writes stop, two consecutive matching stats return 'exists'
      const statusStable = await waitForStableFile(growingPath, () => false, {
        pollMs: 15,
        maxAttempts: 4,
      });
      expect(statusStable).toBe('exists');

      // Missing file returns 'missing'
      fs.unlinkSync(growingPath);
      const statusMissing = await waitForStableFile(growingPath, () => false, {
        pollMs: 10,
        maxAttempts: 3,
      });
      expect(statusMissing).toBe('missing');

      // Aborted check returns 'aborted' immediately
      const statusAborted = await waitForStableFile(growingPath, () => true, {
        pollMs: 10,
        maxAttempts: 3,
      });
      expect(statusAborted).toBe('aborted');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // ── High #13: Subdirectory move/rename/delete events + softDeleteMissingDirectoryRows ──
  it('High #13: detects moved-in subdirectories (walking nested media) and deleted subdirectories via onDirMissing', async () => {
    const outerTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-dirwatch-'));
    const watchedRoot = path.join(outerTmp, 'watched');
    const stagingDir = path.join(outerTmp, 'staging_album');
    fs.mkdirSync(watchedRoot);
    fs.mkdirSync(stagingDir);
    fs.writeFileSync(path.join(stagingDir, 'photo_a.jpg'), 'fake-jpeg-a');
    fs.writeFileSync(path.join(stagingDir, 'photo_b.png'), 'fake-png-b');
    fs.writeFileSync(path.join(stagingDir, 'readme.txt'), 'ignore-me');
    fs.writeFileSync(path.join(stagingDir, '.hidden.jpg'), 'ignore-hidden');

    const seenPresent: string[] = [];
    const seenMissingDirs: string[] = [];

    const controller = createFolderWatchers(
      [{ id: 77, rootAbs: watchedRoot }],
      {
        shouldIgnorePath: () => false,
        onFilePresent: async (_folderId, _rootAbs, fileAbsPath) => {
          seenPresent.push(path.basename(fileAbsPath));
        },
        onFileMissing: () => {},
        onDirMissing: (_folderId, _rootAbs, _dirAbsPath, relDir) => {
          seenMissingDirs.push(relDir);
        },
      },
      {
        debounceMs: 80,
        stabilityPollMs: 40,
        stabilityMaxAttempts: 4,
        unlinkConfirmDelayMs: 150,
      }
    );

    try {
      await sleep(120);
      // Move an entire subfolder into watchedRoot (emits directory rename on Windows)
      const movedSubdir = path.join(watchedRoot, 'album_in');
      fs.renameSync(stagingDir, movedSubdir);

      const addDeadline = Date.now() + 4000;
      while (
        !(seenPresent.includes('photo_a.jpg') && seenPresent.includes('photo_b.png')) &&
        Date.now() < addDeadline
      ) {
        await sleep(80);
      }

      expect(seenPresent).toContain('photo_a.jpg');
      expect(seenPresent).toContain('photo_b.png');
      expect(seenPresent).not.toContain('readme.txt');
      expect(seenPresent).not.toContain('.hidden.jpg');

      // Move the entire subfolder out of watchedRoot (simulates Recycle Bin / folder delete)
      const movedOutDir = path.join(outerTmp, 'album_out');
      fs.renameSync(movedSubdir, movedOutDir);

      const rmDeadline = Date.now() + 4000;
      while (!seenMissingDirs.includes('album_in') && Date.now() < rmDeadline) {
        await sleep(80);
      }
      expect(seenMissingDirs).toContain('album_in');
    } finally {
      controller.stop();
      fs.rmSync(outerTmp, { recursive: true, force: true });
    }
  }, 15000);

  it('High #13 (DB): softDeleteMissingDirectoryRows soft-deletes exact dir prefix only and escapes SQL LIKE wildcards', () => {
    const folderId = Number(
      db
        .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)')
        .run('DirSoftDeleteTest', INBOX_DIR).lastInsertRowid
    );
    const ins = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, is_deleted)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, 0)`
    );
    const idTarget1 = Number(ins.run(folderId, 'trip_2025/a.jpg', 'a.jpg', 'h_dir_1').lastInsertRowid);
    const idTarget2 = Number(ins.run(folderId, 'trip_2025/sub/b.jpg', 'b.jpg', 'h_dir_2').lastInsertRowid);
    const idWildcardSibling = Number(ins.run(folderId, 'tripX2025/c.jpg', 'c.jpg', 'h_dir_3').lastInsertRowid);
    const idPrefixSibling = Number(ins.run(folderId, 'trip_2025_extra/d.jpg', 'd.jpg', 'h_dir_4').lastInsertRowid);

    try {
      const deletedCount = softDeleteMissingDirectoryRows(folderId, 'trip_2025');
      expect(deletedCount).toBe(2);

      const rows = db
        .prepare('SELECT id, is_deleted, original_path_before_trash FROM files WHERE id IN (?, ?, ?, ?)')
        .all(idTarget1, idTarget2, idWildcardSibling, idPrefixSibling) as Array<{
        id: number;
        is_deleted: number;
        original_path_before_trash: string | null;
      }>;
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(idTarget1)?.is_deleted).toBe(1);
      expect(byId.get(idTarget1)?.original_path_before_trash).toBe('watcher_unlink:trip_2025/a.jpg');
      expect(byId.get(idTarget2)?.is_deleted).toBe(1);
      // `_` wildcard must NOT match `tripX2025`, and prefix must NOT match `trip_2025_extra`
      expect(byId.get(idWildcardSibling)?.is_deleted).toBe(0);
      expect(byId.get(idPrefixSibling)?.is_deleted).toBe(0);
    } finally {
      db.prepare('DELETE FROM files WHERE folder_id = ?').run(folderId);
      db.prepare('DELETE FROM watched_folders WHERE id = ?').run(folderId);
    }
  });

  // ── High #14: Per-path in-flight lock + dirty-rerun + bounded ingestion concurrency ──
  it('High #14: serializes same-path in-flight runs with dirty-rerun and bounds global concurrency on bursts', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-concur-'));
    try {
      let activeTotal = 0;
      let peakTotal = 0;
      const activePerPath = new Map<string, number>();
      let maxPerPathOverlap = 0;
      const seenFiles = new Set<string>();
      let hotFileCalls = 0;

      const controller = createFolderWatchers(
        [{ id: 88, rootAbs: tmpRoot }],
        {
          shouldIgnorePath: () => false,
          onFilePresent: async (_folderId, _rootAbs, fileAbsPath) => {
            const key = normalizeWatcherPathKey(fileAbsPath);
            activeTotal++;
            peakTotal = Math.max(peakTotal, activeTotal);

            const perPath = (activePerPath.get(key) ?? 0) + 1;
            activePerPath.set(key, perPath);
            maxPerPathOverlap = Math.max(maxPerPathOverlap, perPath);

            try {
              const base = path.basename(fileAbsPath);
              if (base === 'hot.jpg') {
                hotFileCalls++;
                // While first run is in-flight, trigger another write to force dirty-rerun
                if (hotFileCalls === 1) {
                  fs.writeFileSync(fileAbsPath, 'updated-content-during-inflight');
                }
              }
              await sleep(120);
              seenFiles.add(base);
            } finally {
              activePerPath.set(key, (activePerPath.get(key) ?? 1) - 1);
              activeTotal--;
            }
          },
          onFileMissing: () => {},
        },
        {
          debounceMs: 60,
          stabilityPollMs: 30,
          stabilityMaxAttempts: 4,
          maxIngestConcurrency: 2,
        }
      );

      try {
        await sleep(100);
        // Burst 8 distinct files + 1 hot file
        for (let i = 0; i < 8; i++) {
          fs.writeFileSync(path.join(tmpRoot, `burst_${i}.jpg`), `data-${i}`);
        }
        fs.writeFileSync(path.join(tmpRoot, 'hot.jpg'), 'initial-content');

        const deadline = Date.now() + 8000;
        while ((seenFiles.size < 9 || hotFileCalls < 2) && Date.now() < deadline) {
          await sleep(100);
        }

        expect(seenFiles.size).toBe(9);
        expect(peakTotal).toBeLessThanOrEqual(2);
        expect(maxPerPathOverlap).toBe(1);
        expect(hotFileCalls).toBeGreaterThanOrEqual(2);
      } finally {
        controller.stop();
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 15000);

  // ── Medium #21: FSWatcher error closes handle, null filename triggers overflow rescan, case-folded upload ignore ──
  it('Medium #21: closes dead FSWatcher on error, triggers onOverflowRescan on null filename, and case-folds upload ignore paths', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-errwatch-'));
    try {
      const fakeWatcher = new EventEmitter() as EventEmitter & { close: ReturnType<typeof vi.fn> };
      fakeWatcher.close = vi.fn();
      let capturedListener: ((eventType: string, filename: string | Buffer | null) => void) | null = null;

      vi.spyOn(fs, 'watch').mockImplementation(((_path: unknown, _opts: unknown, listener: unknown) => {
        capturedListener = listener as (eventType: string, filename: string | Buffer | null) => void;
        return fakeWatcher as unknown as fs.FSWatcher;
      }) as typeof fs.watch);

      let overflowCount = 0;
      const controller = createFolderWatchers(
        [{ id: 99, rootAbs: tmpRoot }],
        {
          shouldIgnorePath: () => false,
          onFilePresent: async () => {},
          onFileMissing: () => {},
          onOverflowRescan: () => {
            overflowCount++;
          },
        },
        {
          overflowRescanDebounceMs: 60,
          errorRecoveryDelayMs: 60_000,
        }
      );

      try {
        expect(controller.getActiveWatcherCount()).toBe(1);
        expect(capturedListener).not.toBeNull();

        // Emit null filename overflow event
        capturedListener!('rename', null);
        await sleep(150);
        expect(overflowCount).toBe(1);

        // Emit watcher error -> must close and drop from active count
        fakeWatcher.emit('error', new Error('EPERM watch lost'));
        expect(fakeWatcher.close).toHaveBeenCalledTimes(1);
        expect(controller.getActiveWatcherCount()).toBe(0);
      } finally {
        controller.stop();
      }

      // Case-folded upload ignore path (on win32) & timer replacement
      const samplePath = path.join(tmpRoot, 'MixedCase', 'Photo.JPG');
      markPathAsUploadIngesting(samplePath);
      markPathAsUploadIngesting(samplePath); // replaces timer without throwing
      expect(uploadIgnoredPaths.has(normalizeWatcherPathKey(samplePath))).toBe(true);
      if (process.platform === 'win32') {
        expect(
          uploadIgnoredPaths.has(normalizeWatcherPathKey(samplePath.toLowerCase()))
        ).toBe(true);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  // ── High #16, #17, #18: mediaWorker atomic WebP writes, 0-byte overwrite, graceful shutdown & shutdown-respawn guard ──
  it('High #16/#17/#18: mediaWorker writes WebP atomically, overwrites 0-byte corrupt cache, and rejects spawns during shutdown', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-mw-'));
    try {
      const srcImg = path.join(tmpDir, 'source.png');
      const thumbPath = path.join(tmpDir, 'thumb.webp');
      await createSyntheticPng(srcImg, 160, 120);

      // Seed a corrupted 0-byte thumbnail file — worker must overwrite it atomically
      fs.writeFileSync(thumbPath, Buffer.alloc(0));
      expect(fs.statSync(thumbPath).size).toBe(0);

      const dims = await processStandardImageInWorker(srcImg, thumbPath);
      expect(dims).toEqual({ width: 160, height: 120 });
      expect(fs.statSync(thumbPath).size).toBeGreaterThan(20);

      // Verify zero leftover .tmp files in output directory
      const leftoverTmps = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'));
      expect(leftoverTmps).toEqual([]);

      // Graceful shutdown rejects concurrent spawn requests instead of leaking a respawned worker
      const shutdownPromise = terminateMediaWorker('shutdown');
      await expect(
        processStandardImageInWorker(srcImg, path.join(tmpDir, 'thumb2.webp'))
      ).rejects.toThrow(/shutting down/i);
      await shutdownPromise;

      // After shutdown finishes, subsequent requests can spawn a fresh worker cleanly
      const thumb3 = path.join(tmpDir, 'thumb3.webp');
      const dims2 = await processStandardImageInWorker(srcImg, thumb3);
      expect(dims2).toEqual({ width: 160, height: 120 });
      expect(fs.statSync(thumb3).size).toBeGreaterThan(20);
    } finally {
      await terminateMediaWorker('shutdown');
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15000);

  // ── Low: aiAutoScheduler >=200 backed-off unembedded candidates ──
  it('Low (aiAutoScheduler): skips subsequent auto cycles even when >=200 unembedded images are all in backoff', async () => {
    const clipDir = path.join(MODELS_DIR, 'clip-vit-base-patch32');
    fs.mkdirSync(clipDir, { recursive: true });
    const dummyModelPath = path.join(clipDir, 'vision_model.onnx');
    const existed = fs.existsSync(dummyModelPath);
    if (!existed) {
      const fd = fs.openSync(dummyModelPath, 'w');
      try {
        fs.ftruncateSync(fd, 105 * 1024 * 1024);
      } finally {
        fs.closeSync(fd);
      }
    }

    const folderId = Number(
      db
        .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)')
        .run('Backoff210Folder', INBOX_DIR).lastInsertRowid
    );
    const ins = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, thumbnail_path)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, 'missing_210_thumb.webp')`
    );
    const insertMany = db.transaction(() => {
      for (let i = 0; i < 210; i++) {
        ins.run(folderId, `missing_210_${i}.jpg`, `missing_210_${i}.jpg`, `hash_missing_210_${i}`);
      }
    });
    insertMany();

    const modelId = 'Xenova/clip-vit-base-patch32';
    try {
      clearSkippedAutoEmbedIds();
      const firstRun = startContinuousEmbedJob({
        mode: 'auto',
        triggerReason: 'periodic',
        modelVersion: modelId,
      });
      expect(firstRun.started).toBe(true);

      const deadline = Date.now() + 5000;
      while (getSkippedAutoEmbedCount(modelId) < 210 && Date.now() < deadline) {
        await sleep(50);
      }
      expect(getSkippedAutoEmbedCount(modelId)).toBeGreaterThanOrEqual(210);

      // Allow job finally block to clear isBatchRunning
      await sleep(150);

      const secondRun = startContinuousEmbedJob({
        mode: 'auto',
        triggerReason: 'periodic',
        modelVersion: modelId,
      });
      expect(secondRun.started).toBe(false);
      expect(secondRun.alreadyRunning).toBe(false);
    } finally {
      db.prepare('DELETE FROM files WHERE folder_id = ?').run(folderId);
      db.prepare('DELETE FROM watched_folders WHERE id = ?').run(folderId);
      if (!existed && fs.existsSync(dummyModelPath)) {
        fs.unlinkSync(dummyModelPath);
      }
    }
  }, 15000);

  // ── High #4 / Medium #13 / #5: Strict localhost guard, .sqlite/.db block & localized 401 ──
  describe('Server index.ts security & localization guards', () => {
    let server: http.Server;
    let baseUrl = '';

    beforeAll(async () => {
      server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterAll(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('rejects X-Forwarded-For / X-Forwarded-Host on strict localhost bypass and localizes 401 error', async () => {
      // Direct helper check
      expect(
        isStrictLocalhostRequest({
          headers: {},
          socket: { remoteAddress: '127.0.0.1' },
        } as unknown as Parameters<typeof isStrictLocalhostRequest>[0])
      ).toBe(true);
      expect(
        isStrictLocalhostRequest({
          headers: { 'x-forwarded-for': '203.0.113.5' },
          socket: { remoteAddress: '127.0.0.1' },
        } as unknown as Parameters<typeof isStrictLocalhostRequest>[0])
      ).toBe(false);
      expect(
        isStrictLocalhostRequest({
          headers: { 'x-forwarded-host': 'remote.ts.net' },
          socket: { remoteAddress: '::1' },
        } as unknown as Parameters<typeof isStrictLocalhostRequest>[0])
      ).toBe(false);

      // Live HTTP checks against Express app
      const directStatus = await fetch(`${baseUrl}/api/status`);
      expect(directStatus.status).toBe(200);

      const spoofedStatusEn = await fetch(`${baseUrl}/api/status`, {
        headers: {
          'x-forwarded-for': '198.51.100.10',
          'x-archivolt-lang': 'en',
        },
      });
      expect(spoofedStatusEn.status).toBe(401);
      const enBody = (await spoofedStatusEn.json()) as { error: string; requiresAuth: boolean };
      expect(enBody.error).toBe('Unauthorized');
      expect(enBody.requiresAuth).toBe(true);

      const spoofedStatusJa = await fetch(`${baseUrl}/api/status`, {
        headers: {
          'x-forwarded-host': 'proxy.example.ts.net',
          'x-archivolt-lang': 'ja',
        },
      });
      expect(spoofedStatusJa.status).toBe(401);
      const jaBody = (await spoofedStatusJa.json()) as { error: string; requiresAuth: boolean };
      expect(jaBody.error).toBe('認証が必要です');
      expect(jaBody.requiresAuth).toBe(true);
    });

    it('blocks .sqlite / .db / WAL / SHM static paths with HTTP 404', async () => {
      expect(isBlockedDatabaseAssetPath('/library.sqlite')).toBe(true);
      expect(isBlockedDatabaseAssetPath('/sub/backup.db')).toBe(true);
      expect(isBlockedDatabaseAssetPath('/library.sqlite-wal')).toBe(true);
      expect(isBlockedDatabaseAssetPath('/library.sqlite-shm')).toBe(true);
      expect(isBlockedDatabaseAssetPath('/index.html')).toBe(false);

      for (const blockedPath of ['/library.sqlite', '/data.db', '/library.sqlite-wal', '/%6cibrary.sqlite']) {
        const res = await fetch(`${baseUrl}${blockedPath}`);
        expect(res.status).toBe(404);
      }
    });
  });

  // ── Deterministic Mock-Worker Tests for High #16, #17, #18 across worker clients ──
  describe('Deterministic worker-client resilience (High #16, #17, #18)', () => {
    afterEach(() => {
      vi.doUnmock('node:worker_threads');
      vi.resetModules();
      delete process.env.ARCHIVOLT_MEDIA_WORKER_TIMEOUT_MS;
    });

    it('High #16/#17/#18: isolates pendingRequests per worker, guards postMessage throws, recycles hung workers on timeout, and blocks idle-vs-shutdown respawn race', async () => {
      const spawnedWorkers: Array<
        EventEmitter & {
          postMessage: ReturnType<typeof vi.fn>;
          ref: ReturnType<typeof vi.fn>;
          unref: ReturnType<typeof vi.fn>;
          terminate: ReturnType<typeof vi.fn>;
          messages: Array<Record<string, unknown>>;
        }
      > = [];

      let nextPostThrow = false;
      let nextTerminateDelayMs = 0;

      class FakeWorker extends EventEmitter {
        messages: Array<Record<string, unknown>> = [];
        ref = vi.fn();
        unref = vi.fn();
        postMessage = vi.fn((msg: Record<string, unknown>) => {
          if (nextPostThrow) {
            nextPostThrow = false;
            throw new Error('DataCloneError simulated');
          }
          this.messages.push(msg);
          if (msg.type === 'shutdown') {
            if (nextTerminateDelayMs > 0) {
              const d = nextTerminateDelayMs;
              nextTerminateDelayMs = 0;
              setTimeout(() => {
                this.emit('message', { type: 'response', requestId: msg.requestId, ok: true });
              }, d);
            } else {
              queueMicrotask(() => {
                this.emit('message', { type: 'response', requestId: msg.requestId, ok: true });
              });
            }
          }
        });
        terminate = vi.fn(async () => {
          this.emit('exit', 0);
          return 0;
        });

        constructor() {
          super();
          spawnedWorkers.push(this);
        }
      }

      vi.resetModules();
      vi.doMock('node:worker_threads', () => ({ Worker: FakeWorker }));

      const client = await import('../mediaWorkerClient.ts');

      // 1) High #16: w1 errors -> w2 spawns with R2 -> delayed w1 exit must NOT reject R2
      const r1 = client.processStandardImageInWorker('/a.png', '/a.webp');
      await sleep(10);
      expect(spawnedWorkers.length).toBe(1);
      const w1 = spawnedWorkers[0];
      w1.emit('error', new Error('w1 crashed'));
      await expect(r1).rejects.toThrow('w1 crashed');

      const r2 = client.processStandardImageInWorker('/b.png', '/b.webp');
      await sleep(10);
      expect(spawnedWorkers.length).toBe(2);
      const w2 = spawnedWorkers[1];
      const r2ReqId = w2.messages[0].requestId;

      // Delayed exit from stale w1 arrives while R2 is still pending on w2
      w1.emit('exit', 1);
      await sleep(10);

      // w2 responds normally -> R2 MUST resolve
      w2.emit('message', { type: 'response', requestId: r2ReqId, ok: true, width: 320, height: 240 });
      await expect(r2).resolves.toEqual({ width: 320, height: 240 });

      // 2) High #17a: synchronous postMessage throw rejects cleanly without leaking pending count
      nextPostThrow = true;
      await expect(client.processStandardImageInWorker('/c.png', '/c.webp')).rejects.toThrow(
        'DataCloneError simulated'
      );
      // Because pending was cleaned up on throw, terminate('idle') must proceed and terminate w2
      await client.terminateMediaWorker('idle');
      expect(w2.terminate).toHaveBeenCalledTimes(1);

      // 3) High #17b: hung request times out and recycles the hung worker (w3)
      process.env.ARCHIVOLT_MEDIA_WORKER_TIMEOUT_MS = '60';
      const r3 = client.processStandardImageInWorker('/hung.png', '/hung.webp');
      await sleep(10);
      expect(spawnedWorkers.length).toBe(3);
      const w3 = spawnedWorkers[2];
      await expect(r3).rejects.toThrow(/timed out/i);
      expect(w3.terminate).toHaveBeenCalledTimes(1);
      delete process.env.ARCHIVOLT_MEDIA_WORKER_TIMEOUT_MS;

      // 4) High #18: idle termination in-flight + queued request + shutdown must NOT respawn a new worker
      const r4 = client.processStandardImageInWorker('/d.png', '/d.webp');
      await sleep(10);
      expect(spawnedWorkers.length).toBe(4);
      const w4 = spawnedWorkers[3];
      w4.emit('message', {
        type: 'response',
        requestId: w4.messages[0].requestId,
        ok: true,
        width: 100,
        height: 100,
      });
      await expect(r4).resolves.toEqual({ width: 100, height: 100 });

      nextTerminateDelayMs = 80;
      const idleTermPromise = client.terminateMediaWorker('idle');
      const queuedDuringIdle = client.processStandardImageInWorker('/e.png', '/e.webp');
      const shutdownPromise = client.terminateMediaWorker('shutdown');

      await expect(queuedDuringIdle).rejects.toThrow(/shutting down/i);
      await Promise.all([idleTermPromise, shutdownPromise]);
      // Crucially, no 5th worker was spawned during the idle-vs-shutdown race
      expect(spawnedWorkers.length).toBe(4);
    });
  });
});
