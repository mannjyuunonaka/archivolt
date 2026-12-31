import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Isolate every test file from production D:\MediaManager\data and E:\MediaVault
const testRootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-vitest-'));
const testDataDir = path.join(testRootDir, 'data');
const testMediaDir = path.join(testRootDir, 'media');

fs.mkdirSync(testDataDir, { recursive: true });
fs.mkdirSync(testMediaDir, { recursive: true });

process.env.ARCHIVOLT_DATA_DIR = testDataDir;
process.env.ARCHIVOLT_MEDIA_DIR = testMediaDir;

afterAll(async () => {
  try {
    // Dynamically close sqlite connection if server/db.ts was loaded in this fork
    const mod = await import('../db.ts').catch(() => null);
    if (mod?.db && mod.db.open) {
      mod.db.close();
    }
  } catch {
    // ignore
  }
  try {
    fs.rmSync(testRootDir, { recursive: true, force: true });
  } catch {
    // ignore Windows file lock cleanup race in temp dir
  }
});
