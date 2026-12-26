import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db, initDatabase } from '../db.ts';
import { INBOX_DIR, MODELS_DIR } from '../paths.ts';
import { createFolderWatchers } from '../scanner/folderWatcher.ts';
import { resolveWorkerEntry } from '../workerPaths.ts';
import {
  clearSkippedAutoEmbedIds,
  getSkippedAutoEmbedCount,
  startContinuousEmbedJob,
  stopAiAutoScheduler,
} from '../aiAutoScheduler.ts';

function getWindowsHandleCount(): number {
  const out = execFileSync(
    'powershell',
    ['-NoProfile', '-Command', `(Get-Process -Id ${process.pid}).HandleCount`],
    { encoding: 'utf8', timeout: 5000 }
  );
  return Number(out.trim());
}

describe('resource leak prevention (native watcher, AI backoff, compiled worker paths)', () => {
  beforeAll(() => {
    initDatabase();
  });

  afterEach(() => {
    clearSkippedAutoEmbedIds();
    stopAiAutoScheduler();
  });

  it('resolves worker entries correctly for both .ts source and .js dist-server builds', () => {
    const jsEntry = resolveWorkerEntry(
      'aiWorker',
      'file:///D:/example/app/dist-server/index.js'
    );
    expect(jsEntry.url.href).toBe('file:///D:/example/app/dist-server/aiWorker.js');
    expect(jsEntry.execArgv).toEqual([]);

    const tsEntry = resolveWorkerEntry(
      'siglip2Worker',
      'file:///D:/example/app/server/siglip2Client.ts'
    );
    expect(tsEntry.url.href).toBe('file:///D:/example/app/server/siglip2Worker.ts');
    expect(tsEntry.execArgv).toEqual(process.execArgv);
  });

  it('watches 500 files using a single recursive OS handle, filters noise, detects changes, and cleans up', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-watch-test-'));
    try {
      for (let d = 0; d < 5; d++) {
        const sub = path.join(tmpRoot, `sub_${d}`);
        fs.mkdirSync(sub);
        for (let i = 0; i < 100; i++) {
          fs.writeFileSync(path.join(sub, `img_${i}.png`), 'x');
        }
      }

      const seenPresent: string[] = [];
      const seenMissing: string[] = [];
      const handlesBefore = process.platform === 'win32' ? getWindowsHandleCount() : 0;

      const controller = createFolderWatchers([{ id: 1, rootAbs: tmpRoot }], {
        shouldIgnorePath: () => false,
        onFilePresent: async (_folderId, _rootAbs, fileAbsPath) => {
          seenPresent.push(path.basename(fileAbsPath));
        },
        onFileMissing: (_folderId, _rootAbs, _fileAbsPath, relativePath) => {
          seenMissing.push(relativePath);
        },
      });

      try {
        expect(controller.getActiveWatcherCount()).toBe(1);
        await new Promise((r) => setTimeout(r, 150));

        if (process.platform === 'win32') {
          const handlesWithWatcher = getWindowsHandleCount();
          expect(handlesWithWatcher - handlesBefore).toBeLessThan(15);
        }

        // Hidden and non-media files must be ignored; valid media must trigger onFilePresent
        fs.writeFileSync(path.join(tmpRoot, '.hidden.png'), 'ignore');
        fs.writeFileSync(path.join(tmpRoot, 'notes.txt'), 'ignore');
        fs.writeFileSync(path.join(tmpRoot, 'sub_0', 'fresh_item.jpg'), 'hello-image');

        const deadline = Date.now() + 4500;
        while (!seenPresent.includes('fresh_item.jpg') && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 100));
        }

        expect(seenPresent).toContain('fresh_item.jpg');
        expect(seenPresent).not.toContain('.hidden.png');
        expect(seenPresent).not.toContain('notes.txt');

        // Removing the media file must trigger onFileMissing after confirmation delay
        fs.unlinkSync(path.join(tmpRoot, 'sub_0', 'fresh_item.jpg'));
        const unlinkDeadline = Date.now() + 5000;
        while (!seenMissing.some((p) => p.endsWith('fresh_item.jpg')) && Date.now() < unlinkDeadline) {
          await new Promise((r) => setTimeout(r, 150));
        }
        expect(seenMissing.some((p) => p.endsWith('fresh_item.jpg'))).toBe(true);
      } finally {
        controller.stop();
        expect(controller.getActiveWatcherCount()).toBe(0);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 15000);

  it('backs off missing-thumbnail auto-embed candidates so subsequent auto runs skip them without spawning workers', async () => {
    // Ensure a dummy CLIP model file passes readiness check inside the isolated test MODELS_DIR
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
        .run('BackoffTestFolder', INBOX_DIR).lastInsertRowid
    );
    const fileId = Number(
      db
        .prepare(
          `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, thumbnail_path)
           VALUES (?, 'missing_thumb.jpg', 'missing_thumb.jpg', '.jpg', 'image', 123, 'missing_thumb_hash_123456', 'does_not_exist.webp')`
        )
        .run(folderId).lastInsertRowid
    );

    const modelId = 'Xenova/clip-vit-base-patch32';
    try {
      clearSkippedAutoEmbedIds();
      const firstRun = startContinuousEmbedJob({
        mode: 'auto',
        triggerReason: 'periodic',
        modelVersion: modelId,
      });
      expect(firstRun.started).toBe(true);

      // Wait briefly for the async loop to mark the missing thumbnail as skipped without launching any worker
      const deadline = Date.now() + 3000;
      while (getSkippedAutoEmbedCount(modelId) === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(getSkippedAutoEmbedCount(modelId)).toBeGreaterThanOrEqual(1);

      // Wait for loop finally to clear isBatchRunning
      await new Promise((r) => setTimeout(r, 100));

      const secondRun = startContinuousEmbedJob({
        mode: 'auto',
        triggerReason: 'periodic',
        modelVersion: modelId,
      });
      expect(secondRun.started).toBe(false);
      expect(secondRun.alreadyRunning).toBe(false);
    } finally {
      db.prepare('DELETE FROM files WHERE id = ?').run(fileId);
      db.prepare('DELETE FROM watched_folders WHERE id = ?').run(folderId);
      if (!existed && fs.existsSync(dummyModelPath)) {
        fs.unlinkSync(dummyModelPath);
      }
    }
  });
});
