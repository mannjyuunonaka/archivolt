import { db } from './db.ts';

export type AllTaskerMessageKind = 'info' | 'thought' | 'approval' | 'alert' | 'briefing';

export interface AllTaskerNotifierConfig {
  enabled: boolean;
  apiUrl: string;
  webUrl: string;
  notifyOnStartupShutdown: boolean;
  notifyOnScan: boolean;
  notifyOnAiJob: boolean;
  notifyOnBackup: boolean;
  notifyOnError: boolean;
  errorCooldownMs: number;
}

export interface AllTaskerMessageInput {
  agent?: string;
  kind?: AllTaskerMessageKind;
  title: string;
  body: string;
  url?: string;
  dedupeKey?: string;
  meta?: Record<string, unknown>;
}

export interface AllTaskerSendResult {
  sent: boolean;
  skipped?: 'disabled' | 'event_disabled' | 'cooldown' | 'empty';
  status?: number;
  error?: string;
  messageId?: string;
}

export interface AllTaskerNotifierStatus {
  enabled: boolean;
  apiUrl: string;
  webUrl: string;
  config: AllTaskerNotifierConfig;
  stats: {
    sentCount: number;
    failedCount: number;
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    lastErrorAt: string | null;
    lastErrorMessage: string | null;
  };
}

const SETTINGS_KEY = 'alltasker_notifier_config';
const FETCH_TIMEOUT_MS = 2000;
const DEFAULT_ERROR_COOLDOWN_MS = 5 * 60 * 1000;

let sentCount = 0;
let failedCount = 0;
let lastAttemptAt: string | null = null;
let lastSuccessAt: string | null = null;
let lastErrorAt: string | null = null;
let lastErrorMessage: string | null = null;
const lastErrorSentByContext = new Map<string, number>();

function isVitestRuntime(): boolean {
  return process.env.VITEST === 'true';
}

function isAllowedLocalOrLanHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (host.startsWith('192.168.') || host.startsWith('10.')) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) {
    return true;
  }
  // Tailscale CGNAT (100.64.0.0/10) & Tailscale MagicDNS (*.ts.net)
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || host.endsWith('.ts.net')) {
    return true;
  }
  return false;
}

export function isAllowedAllTaskerApiUrl(raw: unknown): boolean {
  const value = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!value) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const allowExternal =
      process.env.ARCHIVOLT_ALLTASKER_ALLOW_EXTERNAL === '1' ||
      process.env.ARCHIVOLT_ALLTASKER_ALLOW_EXTERNAL === 'true';
    if (allowExternal) return true;
    return isAllowedLocalOrLanHost(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizeHttpUrl(raw: unknown, fallback: string, restrictToLan = false): string {
  const value = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!value) return fallback;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (restrictToLan && !isAllowedAllTaskerApiUrl(value)) {
        return fallback;
      }
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    // Fall through to fallback
  }
  return fallback;
}

function getDefaultConfig(): AllTaskerNotifierConfig {
  const envEnabled = process.env.ARCHIVOLT_ALLTASKER_ENABLED;
  const defaultEnabled =
    envEnabled !== undefined
      ? envEnabled === 'true' || envEnabled === '1'
      : !isVitestRuntime();

  const port = process.env.PORT || '3000';
  return {
    enabled: defaultEnabled,
    apiUrl: normalizeHttpUrl(process.env.ALLTASKER_API_URL, 'http://127.0.0.1:8090', true),
    webUrl: normalizeHttpUrl(process.env.ARCHIVOLT_PUBLIC_URL, `http://127.0.0.1:${port}`),
    notifyOnStartupShutdown: true,
    notifyOnScan: true,
    notifyOnAiJob: true,
    notifyOnBackup: true,
    notifyOnError: true,
    errorCooldownMs: DEFAULT_ERROR_COOLDOWN_MS,
  };
}

function sanitizeConfig(
  raw: Partial<AllTaskerNotifierConfig> | null | undefined,
  base: AllTaskerNotifierConfig
): AllTaskerNotifierConfig {
  if (!raw || typeof raw !== 'object') return base;
  const cooldownRaw = Number(raw.errorCooldownMs);
  const errorCooldownMs = Number.isFinite(cooldownRaw)
    ? Math.max(1000, Math.min(3_600_000, Math.round(cooldownRaw)))
    : base.errorCooldownMs;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    apiUrl:
      raw.apiUrl !== undefined ? normalizeHttpUrl(raw.apiUrl, base.apiUrl, true) : base.apiUrl,
    webUrl: raw.webUrl !== undefined ? normalizeHttpUrl(raw.webUrl, base.webUrl) : base.webUrl,
    notifyOnStartupShutdown:
      typeof raw.notifyOnStartupShutdown === 'boolean'
        ? raw.notifyOnStartupShutdown
        : base.notifyOnStartupShutdown,
    notifyOnScan: typeof raw.notifyOnScan === 'boolean' ? raw.notifyOnScan : base.notifyOnScan,
    notifyOnAiJob: typeof raw.notifyOnAiJob === 'boolean' ? raw.notifyOnAiJob : base.notifyOnAiJob,
    notifyOnBackup:
      typeof raw.notifyOnBackup === 'boolean' ? raw.notifyOnBackup : base.notifyOnBackup,
    notifyOnError: typeof raw.notifyOnError === 'boolean' ? raw.notifyOnError : base.notifyOnError,
    errorCooldownMs,
  };
}

export function getAllTaskerConfig(): AllTaskerNotifierConfig {
  const defaults = getDefaultConfig();
  try {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(SETTINGS_KEY) as { value?: string } | undefined;
    if (!row?.value) {
      return defaults;
    }
    const parsed = JSON.parse(row.value) as Partial<AllTaskerNotifierConfig>;
    return sanitizeConfig(parsed, defaults);
  } catch {
    return defaults;
  }
}

export function updateAllTaskerConfig(
  patch: Partial<AllTaskerNotifierConfig>
): AllTaskerNotifierConfig {
  const current = getAllTaskerConfig();
  const next = sanitizeConfig(patch, current);
  db.prepare(
    `INSERT INTO app_settings (key, value)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export function getAllTaskerNotifierStatus(): AllTaskerNotifierStatus {
  const config = getAllTaskerConfig();
  return {
    enabled: config.enabled,
    apiUrl: config.apiUrl,
    webUrl: config.webUrl,
    config,
    stats: {
      sentCount,
      failedCount,
      lastAttemptAt,
      lastSuccessAt,
      lastErrorAt,
      lastErrorMessage,
    },
  };
}

export function resetAllTaskerNotifierStateForTests(): void {
  sentCount = 0;
  failedCount = 0;
  lastAttemptAt = null;
  lastSuccessAt = null;
  lastErrorAt = null;
  lastErrorMessage = null;
  lastErrorSentByContext.clear();
  try {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(SETTINGS_KEY);
  } catch {
    // Ignore if DB is not initialized yet
  }
}

function truncateText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLen - 1))}…`;
}

export async function sendAllTaskerMessage(
  input: AllTaskerMessageInput,
  options?: { forceWhenDisabled?: boolean }
): Promise<AllTaskerSendResult> {
  const config = getAllTaskerConfig();
  if (!config.enabled && !options?.forceWhenDisabled) {
    return { sent: false, skipped: 'disabled' };
  }

  const title = truncateText(input.title || '', 160);
  const body = truncateText(input.body || '', 2000);
  if (!title && !body) {
    return { sent: false, skipped: 'empty' };
  }

  const payload: Record<string, unknown> = {
    agent: truncateText(input.agent || 'Archivolt', 48),
    kind: input.kind || 'info',
    title,
    body,
    requiresAction: false,
    allowReply: false,
    meta: {
      source: 'archivolt',
      ...(input.meta || {}),
    },
  };

  if (input.url) {
    payload.url = truncateText(input.url, 512);
  } else if (config.webUrl) {
    payload.url = truncateText(config.webUrl, 512);
  }

  if (input.dedupeKey) {
    payload.dedupeKey = truncateText(input.dedupeKey, 128);
  }

  lastAttemptAt = new Date().toISOString();
  try {
    const response = await fetch(`${config.apiUrl}/api/ai/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      await response.text().catch(() => '');
      failedCount += 1;
      lastErrorAt = new Date().toISOString();
      lastErrorMessage = `HTTP ${response.status}`;
      return { sent: false, status: response.status, error: lastErrorMessage };
    }

    let messageId: string | undefined;
    try {
      const data = (await response.json()) as { id?: string; message?: { id?: string } };
      messageId = data?.id ?? data?.message?.id;
    } catch {
      // Non-JSON or empty body is still a success on 2xx
    }

    sentCount += 1;
    lastSuccessAt = new Date().toISOString();
    return { sent: true, status: response.status, messageId };
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isTimeout = err instanceof Error && err.name === 'TimeoutError';
    console.warn('[AllTasker] Notification request failed:', rawMsg);
    const safeMsg = isTimeout ? 'Request timed out' : 'Network request failed';
    failedCount += 1;
    lastErrorAt = new Date().toISOString();
    lastErrorMessage = safeMsg;
    return { sent: false, error: safeMsg };
  }
}

export async function notifyAllTaskerStartup(params: {
  port: number | string;
}): Promise<AllTaskerSendResult> {
  const config = getAllTaskerConfig();
  if (!config.enabled) return { sent: false, skipped: 'disabled' };
  if (!config.notifyOnStartupShutdown) return { sent: false, skipped: 'event_disabled' };

  return sendAllTaskerMessage({
    kind: 'info',
    title: 'Archivolt サーバーを起動しました',
    body: `ポート ${params.port} で稼働を開始しました (${config.webUrl})。`,
    url: config.webUrl,
    meta: {
      event: 'startup',
      port: Number(params.port) || params.port,
    },
  });
}

export async function notifyAllTaskerShutdown(signal: string): Promise<AllTaskerSendResult> {
  const config = getAllTaskerConfig();
  if (!config.enabled) return { sent: false, skipped: 'disabled' };
  if (!config.notifyOnStartupShutdown) return { sent: false, skipped: 'event_disabled' };

  return sendAllTaskerMessage({
    kind: 'info',
    title: 'Archivolt サーバーを停止します',
    body: `終了シグナル (${signal}) を受信し、グレースフルシャットダウンを実行しています。`,
    url: config.webUrl,
    meta: {
      event: 'shutdown',
      signal,
    },
  });
}

export async function notifyAllTaskerScanComplete(params: {
  processedFiles: number;
  totalFiles: number;
  durationMs?: number;
}): Promise<AllTaskerSendResult> {
  const config = getAllTaskerConfig();
  if (!config.enabled) return { sent: false, skipped: 'disabled' };
  if (!config.notifyOnScan) return { sent: false, skipped: 'event_disabled' };
  if (params.processedFiles <= 0) return { sent: false, skipped: 'empty' };

  const durationSec =
    typeof params.durationMs === 'number' && params.durationMs >= 0
      ? ` / 所要時間 ${(params.durationMs / 1000).toFixed(1)} 秒`
      : '';

  return sendAllTaskerMessage({
    kind: 'info',
    title: `フォルダスキャン完了 (+${params.processedFiles.toLocaleString('ja-JP')} 件処理)`,
    body: `監視フォルダのスキャンが完了しました（処理: ${params.processedFiles.toLocaleString('ja-JP')} 件 / 対象総数: ${params.totalFiles.toLocaleString('ja-JP')} 件${durationSec}）。`,
    url: config.webUrl,
    meta: {
      event: 'scan_complete',
      processedFiles: params.processedFiles,
      totalFiles: params.totalFiles,
      durationMs: params.durationMs ?? null,
    },
  });
}

export async function notifyAllTaskerAiJobComplete(params: {
  engine: 'CLIP' | 'SigLIP 2' | 'WD-EVA02';
  processedCount: number;
  speedImgPerSec?: number | null;
  triggerReason?: string | null;
  stopped?: boolean;
}): Promise<AllTaskerSendResult> {
  const config = getAllTaskerConfig();
  if (!config.enabled) return { sent: false, skipped: 'disabled' };
  if (!config.notifyOnAiJob) return { sent: false, skipped: 'event_disabled' };
  if (params.processedCount <= 0) return { sent: false, skipped: 'empty' };

  const speedText =
    typeof params.speedImgPerSec === 'number' && params.speedImgPerSec > 0
      ? ` / 速度 ${params.speedImgPerSec} img/s`
      : '';
  const stateLabel = params.stopped ? '中断停止' : '完了';
  const triggerText = params.triggerReason ? ` [トリガー: ${params.triggerReason}]` : '';

  return sendAllTaskerMessage({
    kind: 'info',
    title: `${params.engine} AI解析${stateLabel} (${params.processedCount.toLocaleString('ja-JP')} 件)`,
    body: `${params.engine} バッチ処理が${stateLabel}しました（処理件数: ${params.processedCount.toLocaleString('ja-JP')} 件${speedText}${triggerText}）。`,
    url: config.webUrl,
    meta: {
      event: 'ai_job_complete',
      engine: params.engine,
      processedCount: params.processedCount,
      speedImgPerSec: params.speedImgPerSec ?? null,
      triggerReason: params.triggerReason ?? null,
      stopped: Boolean(params.stopped),
    },
  });
}

export async function notifyAllTaskerBackupComplete(params: {
  filename: string;
  sizeBytes: number;
  trigger: 'startup' | 'periodic' | 'manual';
}): Promise<AllTaskerSendResult> {
  if (params.trigger === 'startup') {
    return { sent: false, skipped: 'event_disabled' };
  }
  const config = getAllTaskerConfig();
  if (!config.enabled) return { sent: false, skipped: 'disabled' };
  if (!config.notifyOnBackup) return { sent: false, skipped: 'event_disabled' };

  const sizeKb = Math.max(1, Math.round(params.sizeBytes / 1024));
  const triggerLabel = params.trigger === 'manual' ? '手動バックアップ' : '定期バックアップ';

  return sendAllTaskerMessage({
    kind: 'info',
    title: `DB ${triggerLabel}完了 (${params.filename})`,
    body: `データベースバックアップ ${params.filename} (${sizeKb.toLocaleString('ja-JP')} KB) を保存しました。`,
    url: config.webUrl,
    meta: {
      event: 'backup_complete',
      filename: params.filename,
      sizeBytes: params.sizeBytes,
      trigger: params.trigger,
    },
  });
}

export async function notifyAllTaskerTaskError(
  context: string,
  err: unknown
): Promise<AllTaskerSendResult> {
  const config = getAllTaskerConfig();
  if (!config.enabled) return { sent: false, skipped: 'disabled' };
  if (!config.notifyOnError) return { sent: false, skipped: 'event_disabled' };

  const now = Date.now();
  const prevAt = lastErrorSentByContext.get(context) ?? 0;
  if (now - prevAt < config.errorCooldownMs) {
    return { sent: false, skipped: 'cooldown' };
  }
  lastErrorSentByContext.set(context, now);

  const msg = err instanceof Error ? err.message : String(err);
  return sendAllTaskerMessage({
    kind: 'alert',
    title: `Archivolt タスクエラー: ${context}`,
    body: msg || '詳細不明なエラーが発生しました。',
    url: config.webUrl,
    meta: {
      event: 'task_error',
      context,
      message: msg,
    },
  });
}
