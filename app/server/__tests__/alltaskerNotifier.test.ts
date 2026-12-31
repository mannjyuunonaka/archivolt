import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { initDatabase } from '../db.ts';
import { ensureDirectories } from '../paths.ts';
import systemRouter from '../routes/system.ts';
import { recordTaskError, clearTaskError } from '../statusTracker.ts';
import {
  getAllTaskerConfig,
  updateAllTaskerConfig,
  getAllTaskerNotifierStatus,
  resetAllTaskerNotifierStateForTests,
  notifyAllTaskerStartup,
  notifyAllTaskerShutdown,
  notifyAllTaskerScanComplete,
  notifyAllTaskerAiJobComplete,
  notifyAllTaskerBackupComplete,
} from '../alltaskerNotifier.ts';

interface CapturedMessage {
  agent?: string;
  kind?: string;
  title?: string;
  body?: string;
  requiresAction?: boolean;
  allowReply?: boolean;
  url?: string;
  meta?: Record<string, unknown>;
}

describe('AllTasker AI Notification Feed Integration', () => {
  let mockAllTaskerServer: http.Server;
  let mockAllTaskerUrl = '';
  let mockShouldFail = false;
  const receivedMessages: CapturedMessage[] = [];

  let archivoltServer: http.Server;
  let archivoltBaseUrl = '';

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    const receiverApp = express();
    receiverApp.use(express.json());
    receiverApp.post('/api/ai/messages', (req, res) => {
      if (mockShouldFail) {
        res.status(503).json({ detail: 'Simulated AllTasker outage' });
        return;
      }
      receivedMessages.push(req.body as CapturedMessage);
      res.status(200).json({ ok: true, id: `msg-${receivedMessages.length}` });
    });

    mockAllTaskerServer = await new Promise<http.Server>((resolve) => {
      const s = receiverApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const mockAddr = mockAllTaskerServer.address() as AddressInfo;
    mockAllTaskerUrl = `http://127.0.0.1:${mockAddr.port}`;

    const apiApp = express();
    apiApp.use(express.json());
    apiApp.use('/api', systemRouter);

    archivoltServer = await new Promise<http.Server>((resolve) => {
      const s = apiApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const apiAddr = archivoltServer.address() as AddressInfo;
    archivoltBaseUrl = `http://127.0.0.1:${apiAddr.port}`;
  });

  afterAll(async () => {
    resetAllTaskerNotifierStateForTests();
    clearTaskError();
    if (archivoltServer) {
      await new Promise<void>((resolve) => archivoltServer.close(() => resolve()));
    }
    if (mockAllTaskerServer) {
      await new Promise<void>((resolve) => mockAllTaskerServer.close(() => resolve()));
    }
  });

  beforeEach(() => {
    resetAllTaskerNotifierStateForTests();
    clearTaskError();
    receivedMessages.length = 0;
    mockShouldFail = false;
  });

  it('defaults to disabled under Vitest until explicitly configured', async () => {
    const cfg = getAllTaskerConfig();
    expect(cfg.enabled).toBe(false);

    const res = await notifyAllTaskerStartup({ port: 3000 });
    expect(res.sent).toBe(false);
    expect(res.skipped).toBe('disabled');
    expect(receivedMessages).toHaveLength(0);
  });

  it('sends typed startup, shutdown, scan, AI job, and periodic/manual backup payloads when enabled', async () => {
    updateAllTaskerConfig({
      enabled: true,
      apiUrl: `${mockAllTaskerUrl}/`,
      webUrl: 'http://127.0.0.1:3000/',
    });

    const saved = getAllTaskerConfig();
    expect(saved.enabled).toBe(true);
    expect(saved.apiUrl).toBe(mockAllTaskerUrl);
    expect(saved.webUrl).toBe('http://127.0.0.1:3000');

    const r1 = await notifyAllTaskerStartup({ port: 3000 });
    const r2 = await notifyAllTaskerScanComplete({
      processedFiles: 42,
      totalFiles: 120,
      durationMs: 3250,
    });
    const r3 = await notifyAllTaskerAiJobComplete({
      engine: 'SigLIP 2',
      processedCount: 150,
      speedImgPerSec: 38.4,
      stopped: false,
    });
    const rStartupBackup = await notifyAllTaskerBackupComplete({
      filename: 'startup-skip.sqlite',
      sizeBytes: 2048,
      trigger: 'startup',
    });
    const r4 = await notifyAllTaskerBackupComplete({
      filename: 'periodic-backup.sqlite',
      sizeBytes: 1_048_576,
      trigger: 'periodic',
    });
    const r5 = await notifyAllTaskerShutdown('SIGINT');

    expect(r1.sent).toBe(true);
    expect(r2.sent).toBe(true);
    expect(r3.sent).toBe(true);
    expect(rStartupBackup.sent).toBe(false);
    expect(rStartupBackup.skipped).toBe('event_disabled');
    expect(r4.sent).toBe(true);
    expect(r5.sent).toBe(true);

    expect(receivedMessages).toHaveLength(5);
    expect(receivedMessages.map((m) => m.meta?.event)).toEqual([
      'startup',
      'scan_complete',
      'ai_job_complete',
      'backup_complete',
      'shutdown',
    ]);
    expect(receivedMessages[0].agent).toBe('Archivolt');
    expect(receivedMessages[0].requiresAction).toBe(false);
    expect(receivedMessages[0].url).toBe('http://127.0.0.1:3000');
    expect(receivedMessages[0].title).toBe('Archivolt サーバーを起動しました');
    expect(receivedMessages[1].title).toBe('フォルダスキャン完了 (+42 件処理)');
    expect(receivedMessages[2].title).toBe('SigLIP 2 AI解析完了 (150 件)');
    expect(receivedMessages[2].body).toContain('38.4 img/s');
    expect(receivedMessages[3].title).toBe('DB 定期バックアップ完了 (periodic-backup.sqlite)');
    expect(receivedMessages[4].title).toBe('Archivolt サーバーを停止します');
  });

  it('throttles repeated error notifications for the same context using errorCooldownMs', async () => {
    updateAllTaskerConfig({
      enabled: true,
      apiUrl: mockAllTaskerUrl,
      errorCooldownMs: 60_000,
    });

    recordTaskError('scan', new Error('Disk read failure'));
    // Allow async fire-and-forget dispatch to finish
    await new Promise((r) => setTimeout(r, 40));

    recordTaskError('scan', new Error('Repeated disk failure'));
    await new Promise((r) => setTimeout(r, 40));

    recordTaskError('backup', new Error('Backup write failure'));
    await new Promise((r) => setTimeout(r, 40));

    expect(receivedMessages).toHaveLength(2);
    expect(receivedMessages[0].kind).toBe('alert');
    expect(receivedMessages[0].title).toContain('scan');
    expect(receivedMessages[1].kind).toBe('alert');
    expect(receivedMessages[1].title).toContain('backup');
  });

  it('never throws when AllTasker returns an error or is unreachable', async () => {
    updateAllTaskerConfig({
      enabled: true,
      apiUrl: mockAllTaskerUrl,
    });
    mockShouldFail = true;

    const failHttp = await notifyAllTaskerStartup({ port: 3000 });
    expect(failHttp.sent).toBe(false);
    expect(failHttp.status).toBe(503);

    updateAllTaskerConfig({
      apiUrl: 'http://127.0.0.1:1',
    });
    const failNet = await notifyAllTaskerStartup({ port: 3000 });
    expect(failNet.sent).toBe(false);
    expect(failNet.error).toBeTruthy();

    const status = getAllTaskerNotifierStatus();
    expect(status.stats.failedCount).toBe(2);
    expect(status.stats.lastErrorMessage).toBeTruthy();
  });

  it('exposes AllTasker status in /api/status and manages settings/test via /api/system/alltasker', async () => {
    const putRes = await fetch(`${archivoltBaseUrl}/api/system/alltasker`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        apiUrl: mockAllTaskerUrl,
        notifyOnScan: false,
      }),
    });
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as {
      ok: boolean;
      enabled: boolean;
      apiUrl: string;
      config: { notifyOnScan: boolean };
    };
    expect(putJson.ok).toBe(true);
    expect(putJson.enabled).toBe(true);
    expect(putJson.apiUrl).toBe(mockAllTaskerUrl);
    expect(putJson.config.notifyOnScan).toBe(false);

    const statusRes = await fetch(`${archivoltBaseUrl}/api/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      alltasker?: { enabled: boolean; apiUrl: string };
    };
    expect(statusJson.alltasker?.enabled).toBe(true);
    expect(statusJson.alltasker?.apiUrl).toBe(mockAllTaskerUrl);

    const testRes = await fetch(`${archivoltBaseUrl}/api/system/alltasker/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '疎通テスト', body: 'Hello AllTasker' }),
    });
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as { ok: boolean; result: { sent: boolean } };
    expect(testJson.ok).toBe(true);
    expect(testJson.result.sent).toBe(true);
    expect(receivedMessages).toHaveLength(1);
    expect(receivedMessages[0].title).toBe('疎通テスト');
    expect(receivedMessages[0].meta?.event).toBe('test');

    // Default test notification stays in Japanese even when x-archivolt-lang is en
    const defaultTestRes = await fetch(`${archivoltBaseUrl}/api/system/alltasker/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-archivolt-lang': 'en',
      },
      body: JSON.stringify({}),
    });
    expect(defaultTestRes.status).toBe(200);
    expect(receivedMessages).toHaveLength(2);
    expect(receivedMessages[1].title).toBe('Archivolt 接続テスト');
    expect(receivedMessages[1].body).toBe(
      'Archivolt からの AllTasker AI フィード疎通テスト通知です。'
    );
  });
});
