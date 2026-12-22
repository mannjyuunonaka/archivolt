import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getFfmpegGpuCapabilities } from '../ffmpegGpu.ts';
import {
  ROOT_DIR,
  DATA_DIR,
  toPortableFolderPath,
  resolvePortableFolderPath,
  getDriveOrMountRoot,
} from '../paths.ts';
import {
  db,
  getDbChangeStamp,
  runDatabaseMaintenance,
  getOrphanDbStats,
  checkpointWal,
  countFiles,
  createDatabaseBackup,
  listDatabaseBackups,
  deleteDatabaseBackup,
  getAuthConfig,
  verifyPasswordAndCreateToken,
  verifySessionToken,
  revokeSessionToken,
  listDeviceSessions,
  revokeDeviceSessionById,
  completeInitialAuthSetup,
  updateAuthSettings,
  cleanupGhostRecords as cleanupGhostRecordsDb,
  getUploadDefaultFolders,
  saveUploadDefaultFolders,
  repairStacksIntegrity,
  type SearchQueryOptions,
} from '../db.ts';
import {
  scanAllWatchedFolders,
  scanState,
  startFolderWatchers,
  convertFolderHierarchyToTags,
  runStorageHealthCheck,
  relinkMissingFiles,
  cleanupMissingFileRecords,
  inspectOrphanThumbnails,
  purgeOrphanThumbnails,
} from '../scanner.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
  getActiveTasks,
  getLastTaskError,
} from '../statusTracker.ts';
import { getErrorMessage } from './utils.ts';
import {
  getAllTaskerNotifierStatus,
  updateAllTaskerConfig,
  notifyAllTaskerBackupComplete,
  sendAllTaskerMessage,
  type AllTaskerNotifierConfig,
} from '../alltaskerNotifier.ts';

const router = express.Router();

export function extractTokenFromReq(req: express.Request): string | null {
  // 1. Check Authorization header (API / CLI clients)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  // 2. Check HttpOnly Cookie (mm_session=...; primary browser/media path)
  // Note: ?token= query parameter authentication is intentionally disabled to prevent URL/history leakage.
  const rawCookie = req.headers.cookie;
  if (rawCookie) {
    const parts = rawCookie.split(';');
    for (const part of parts) {
      const [k, ...v] = part.trim().split('=');
      if (k === 'mm_session') {
        try {
          return decodeURIComponent(v.join('='));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function buildSessionCookieHeader(
  req: express.Request,
  tokenValue: string,
  maxAgeSeconds: number
): string {
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const encoded = tokenValue ? encodeURIComponent(tokenValue) : '';
  return `mm_session=${encoded}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${
    isHttps ? '; Secure' : ''
  }`;
}

// Per-IP Login Brute-Force Protection (5 failed attempts within 5 min -> 60s lockout)
interface LoginRateRecord {
  failures: number;
  windowStartMs: number;
  lockedUntilMs: number;
}

const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_LOCKOUT_MS = 60 * 1000;
const LOGIN_MAX_TRACKED_IPS = 2000;
const loginAttemptMap = new Map<string, LoginRateRecord>();

function normalizeClientIp(req: express.Request): string {
  const raw = String(req.ip || req.socket.remoteAddress || 'unknown').trim();
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function pruneLoginAttemptMap(nowMs: number): void {
  if (loginAttemptMap.size < LOGIN_MAX_TRACKED_IPS) return;
  for (const [ip, rec] of loginAttemptMap.entries()) {
    if (rec.lockedUntilMs <= nowMs && nowMs - rec.windowStartMs > LOGIN_WINDOW_MS) {
      loginAttemptMap.delete(ip);
    }
  }
  if (loginAttemptMap.size >= LOGIN_MAX_TRACKED_IPS) {
    const oldestKey = loginAttemptMap.keys().next().value;
    if (oldestKey !== undefined) {
      loginAttemptMap.delete(oldestKey);
    }
  }
}

// Public Auth Routes
router.get('/auth/status', (req, res) => {
  const config = getAuthConfig();
  const token = extractTokenFromReq(req);
  const authenticated = verifySessionToken(token);
  res.json({
    authEnabled: config.authEnabled,
    needsInitialSetup: config.needsInitialSetup,
    authenticated,
    hint: config.hint,
  });
});

router.post('/auth/setup', (req, res) => {
  const rawIp = String(req.ip || req.socket.remoteAddress || '').trim();
  const isLocalhost =
    rawIp === '127.0.0.1' || rawIp === '::1' || rawIp === '::ffff:127.0.0.1';
  if (!isLocalhost) {
    res.status(403).json({
      ok: false,
      error: '初回セットアップはサーバー本体のブラウザ（localhost）からのみ実行できます',
    });
    return;
  }

  const current = getAuthConfig();
  if (!current.needsInitialSetup) {
    res.status(409).json({ ok: false, error: '初期セットアップはすでに完了しています' });
    return;
  }

  const { authEnabled = true, newPassword, hint } = req.body || {};
  try {
    const setupResult = completeInitialAuthSetup({
      authEnabled: Boolean(authEnabled),
      newPassword: typeof newPassword === 'string' ? newPassword : '',
      hint: typeof hint === 'string' ? hint : undefined,
      userAgent: String(req.headers['user-agent'] || ''),
      ip: normalizeClientIp(req),
    });
    res.setHeader('Set-Cookie', buildSessionCookieHeader(req, setupResult.newToken, 31536000));
    res.json({
      ok: true,
      authEnabled: setupResult.authEnabled,
      needsInitialSetup: false,
      hint: setupResult.hint,
    });
  } catch (err: unknown) {
    res.status(400).json({ ok: false, error: getErrorMessage(err) });
  }
});

router.post('/auth/login', (req, res) => {
  const nowMs = Date.now();
  const clientIp = normalizeClientIp(req);
  const existing = loginAttemptMap.get(clientIp);

  if (existing && existing.lockedUntilMs > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.lockedUntilMs - nowMs) / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      ok: false,
      retryAfterSeconds,
      error: `ログイン試行回数が上限（${LOGIN_MAX_FAILURES}回）を超えました。あと ${retryAfterSeconds} 秒待ってから再試行してください。`,
    });
    return;
  }

  const { password } = req.body || {};
  const token = verifyPasswordAndCreateToken(String(password ?? ''), {
    userAgent: String(req.headers['user-agent'] || ''),
    ip: clientIp,
  });
  if (!token) {
    pruneLoginAttemptMap(nowMs);
    const withinWindow =
      existing && nowMs - existing.windowStartMs <= LOGIN_WINDOW_MS ? existing.failures : 0;
    const nextFailures = withinWindow + 1;
    const lockedUntilMs = nextFailures >= LOGIN_MAX_FAILURES ? nowMs + LOGIN_LOCKOUT_MS : 0;
    loginAttemptMap.set(clientIp, {
      failures: nextFailures,
      windowStartMs: withinWindow > 0 && existing ? existing.windowStartMs : nowMs,
      lockedUntilMs,
    });

    if (lockedUntilMs > nowMs) {
      const retryAfterSeconds = Math.ceil(LOGIN_LOCKOUT_MS / 1000);
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        ok: false,
        retryAfterSeconds,
        error: `ログインに${LOGIN_MAX_FAILURES}回連続で失敗したため、${retryAfterSeconds}秒間ロックされました。`,
      });
      return;
    }

    res.status(401).json({ ok: false, error: 'パスワードが正しくありません' });
    return;
  }

  loginAttemptMap.delete(clientIp);
  res.setHeader('Set-Cookie', buildSessionCookieHeader(req, token, 31536000));
  res.json({ ok: true });
});

router.post('/auth/logout', (req, res) => {
  const token = extractTokenFromReq(req);
  revokeSessionToken(token);
  res.setHeader('Set-Cookie', buildSessionCookieHeader(req, '', 0));
  res.json({ ok: true });
});

router.get('/auth/sessions', (req, res) => {
  const token = extractTokenFromReq(req);
  res.json({ ok: true, sessions: listDeviceSessions(token) });
});

router.delete('/auth/sessions/:sessionId', (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  if (!sessionId) {
    res.status(400).json({ ok: false, error: 'Invalid sessionId' });
    return;
  }
  const revoked = revokeDeviceSessionById(sessionId);
  res.json({ ok: true, revoked, sessions: listDeviceSessions(extractTokenFromReq(req)) });
});

router.post('/auth/settings', (req, res) => {
  const { authEnabled, newPassword, hint } = req.body || {};
  const updated = updateAuthSettings({
    authEnabled: typeof authEnabled === 'boolean' ? authEnabled : undefined,
    newPassword: typeof newPassword === 'string' ? newPassword : undefined,
    hint: typeof hint === 'string' ? hint : undefined,
    userAgent: String(req.headers['user-agent'] || ''),
    ip: normalizeClientIp(req),
  });
  res.setHeader('Set-Cookie', buildSessionCookieHeader(req, updated.newToken, 31536000));
  res.json({
    ok: true,
    authEnabled: updated.authEnabled,
    hint: updated.hint,
  });
});

export function getLocalIpAddresses(): string[] {
  const nets = os.networkInterfaces();
  const lanIps: string[] = [];
  const otherIps: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        // Ignore APIPA / link-local addresses (e.g. disconnected Tailscale 169.254.x.x)
        if (net.address.startsWith('169.254.')) continue;
        if (
          net.address.startsWith('192.168.') ||
          net.address.startsWith('10.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(net.address)
        ) {
          lanIps.push(net.address);
        } else {
          otherIps.push(net.address);
        }
      }
    }
  }
  return [...lanIps, ...otherIps];
}

interface StatsCountsSnapshot {
  totalActive: number;
  totalImages: number;
  totalVideos: number;
  totalAnimations: number;
  totalPdfs: number;
  totalUntagged: number;
  totalFavorites: number;
  totalTrash: number;
  totalSize: number;
}

let statsCountsCache: { stamp: string; counts: StatsCountsSnapshot } | null = null;

// 1. System Stats & Overview (Single-pass aggregation + DB-stamp zero-staleness cache)
router.get('/stats', (_req, res) => {
  try {
    const dbStamp = getDbChangeStamp();
    if (statsCountsCache && statsCountsCache.stamp === dbStamp) {
      res.json({
        ...statsCountsCache.counts,
        rootDir: ROOT_DIR,
        localIps: getLocalIpAddresses(),
        scanState,
      });
      return;
    }

    const statsRow = db
      .prepare(`
        SELECT
          COUNT(CASE WHEN is_deleted = 0 AND (media_type IS NULL OR media_type != 'pdf') THEN 1 END) AS totalActive,
          COUNT(CASE WHEN is_deleted = 0 AND media_type = 'image' THEN 1 END) AS totalImages,
          COUNT(CASE WHEN is_deleted = 0 AND media_type = 'video' THEN 1 END) AS totalVideos,
          COUNT(CASE WHEN is_deleted = 0 AND is_animated = 1 THEN 1 END) AS totalAnimations,
          COUNT(CASE WHEN is_deleted = 0 AND media_type = 'pdf' THEN 1 END) AS totalPdfs,
          COUNT(CASE WHEN is_deleted = 0 AND (media_type IS NULL OR media_type != 'pdf') AND is_favorite = 1 THEN 1 END) AS totalFavorites,
          COUNT(CASE WHEN is_deleted = 1 THEN 1 END) AS totalTrash,
          COALESCE(SUM(CASE WHEN is_deleted = 0 THEN file_size ELSE 0 END), 0) AS totalSize
        FROM files
      `)
      .get() as {
        totalActive: number;
        totalImages: number;
        totalVideos: number;
        totalAnimations: number;
        totalPdfs: number;
        totalFavorites: number;
        totalTrash: number;
        totalSize: number;
      };

    const taggedRow = db
      .prepare(`
        SELECT COUNT(DISTINCT ft.file_id) AS taggedActive
        FROM file_tags ft
        JOIN files f ON f.id = ft.file_id
        WHERE f.is_deleted = 0 AND (f.media_type IS NULL OR f.media_type != 'pdf')
      `)
      .get() as { taggedActive: number } | undefined;

    const totalActive = statsRow.totalActive || 0;
    const totalUntagged = Math.max(0, totalActive - (taggedRow?.taggedActive || 0));
    const counts: StatsCountsSnapshot = {
      totalActive,
      totalImages: statsRow.totalImages || 0,
      totalVideos: statsRow.totalVideos || 0,
      totalAnimations: statsRow.totalAnimations || 0,
      totalPdfs: statsRow.totalPdfs || 0,
      totalUntagged,
      totalFavorites: statsRow.totalFavorites || 0,
      totalTrash: statsRow.totalTrash || 0,
      totalSize: statsRow.totalSize || 0,
    };
    statsCountsCache = { stamp: dbStamp, counts };

    res.json({
      ...counts,
      rootDir: ROOT_DIR,
      localIps: getLocalIpAddresses(),
      scanState,
    });
  } catch (err: unknown) {
    console.error('[API] /api/stats error:', err);
    res.status(500).json({ error: 'Failed to retrieve stats' });
  }
});

/** SQLite datetime('now') 文字列またはISO文字列を ISO-8601 UTC 文字列へ正規化する */
function toIsoTimestamp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/** ステータス監視用・バックアップ処理の共通トラッキングラッパー */
export function runTrackedBackup(
  customDestDir?: string,
  trigger: 'startup' | 'periodic' | 'manual' = 'manual'
) {
  const taskId = `backup-${Date.now()}`;
  startTrackedTask({
    id: taskId,
    type: 'backup',
    label: 'バックアップ作成',
    processed: 0,
    total: 1,
    detail: 'library.sqlite を保存中...',
  });
  try {
    const result = createDatabaseBackup(customDestDir, 10);
    updateTrackedTask(taskId, { processed: 1, detail: result.filename });
    void notifyAllTaskerBackupComplete({
      filename: result.filename,
      sizeBytes: result.size,
      trigger,
    });
    return result;
  } catch (err) {
    recordTaskError('backup', err);
    throw err;
  } finally {
    finishTrackedTask(taskId);
  }
}

// 1a. Lightweight Status API for AllTasker Dashboard (Localhost read-only bypass, zero CPU wait)
router.get('/status', (_req, res) => {
  try {
    const row = db
      .prepare(`
        SELECT
          COUNT(CASE WHEN is_deleted = 0 AND (media_type IS NULL OR media_type != 'pdf') THEN 1 END) AS totalActive,
          COUNT(CASE WHEN is_deleted = 0 AND media_type = 'image' THEN 1 END) AS images,
          COUNT(CASE WHEN is_deleted = 0 AND media_type = 'video' THEN 1 END) AS videos,
          COUNT(CASE WHEN is_deleted = 0 AND is_animated = 1 THEN 1 END) AS animations,
          COUNT(CASE WHEN is_deleted = 0 AND media_type = 'pdf' THEN 1 END) AS pdfs,
          COUNT(CASE WHEN is_deleted = 0 AND (media_type IS NULL OR media_type != 'pdf') AND is_favorite = 1 THEN 1 END) AS favorites,
          COUNT(CASE WHEN is_deleted = 1 THEN 1 END) AS trash,
          COUNT(CASE WHEN is_deleted = 0 AND (thumbnail_path IS NULL OR length(thumbnail_path) = 0) THEN 1 END) AS pendingThumbnails,
          COALESCE(SUM(CASE WHEN is_deleted = 0 THEN file_size ELSE 0 END), 0) AS totalSizeBytes,
          MAX(created_at) AS maxCreatedAt
        FROM files
      `)
      .get() as {
        totalActive: number;
        images: number;
        videos: number;
        animations: number;
        pdfs: number;
        favorites: number;
        trash: number;
        pendingThumbnails: number;
        totalSizeBytes: number;
        maxCreatedAt: string | null;
      };

    const taggedRow = db
      .prepare(`
        SELECT COUNT(DISTINCT ft.file_id) AS taggedActive
        FROM file_tags ft
        JOIN files f ON f.id = ft.file_id
        WHERE f.is_deleted = 0 AND (f.media_type IS NULL OR f.media_type != 'pdf')
      `)
      .get() as { taggedActive: number } | undefined;

    const totalActive = row.totalActive || 0;
    const untagged = Math.max(0, totalActive - (taggedRow?.taggedActive || 0));

    const dbUpdatedIso = toIsoTimestamp(row.maxCreatedAt);
    const scanCompletedIso = toIsoTimestamp(scanState.lastCompletedAt);
    let lastUpdatedAt: string | null = dbUpdatedIso ?? scanCompletedIso;
    if (dbUpdatedIso && scanCompletedIso) {
      lastUpdatedAt =
        Date.parse(scanCompletedIso) > Date.parse(dbUpdatedIso) ? scanCompletedIso : dbUpdatedIso;
    }

    res.json({
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      authEnabled: getAuthConfig().authEnabled,
      counts: {
        totalActive,
        images: row.images || 0,
        videos: row.videos || 0,
        animations: row.animations || 0,
        pdfs: row.pdfs || 0,
        favorites: row.favorites || 0,
        trash: row.trash || 0,
        untagged,
      },
      storage: {
        totalSizeBytes: row.totalSizeBytes || 0,
      },
      tasks: {
        scannerStatus: scanState.isScanning ? 'scanning' : 'idle',
        scanProgress: {
          total: scanState.totalFiles || 0,
          processed: scanState.processedFiles || 0,
          currentFile: scanState.currentFile ? scanState.currentFile : null,
        },
        pendingThumbnails: row.pendingThumbnails || 0,
        lastCompletedAt: scanCompletedIso,
        lastError: getLastTaskError(),
        activeTasks: getActiveTasks(),
      },
      alltasker: getAllTaskerNotifierStatus(),
      lastUpdatedAt,
    });
  } catch (err: unknown) {
    console.error('[API] /api/status error:', err);
    res.status(500).json({ error: 'Failed to retrieve status' });
  }
});

// CPU Usage Sampling (120ms interval difference)
function getCpuUsage(sampleMs = 120): Promise<number> {
  const getCpuTimes = () => {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      for (const type in cpu.times) {
        total += (cpu.times as Record<string, number>)[type] || 0;
      }
      idle += cpu.times.idle;
    }
    return { idle, total };
  };

  const start = getCpuTimes();
  return new Promise((resolve) => {
    setTimeout(() => {
      const end = getCpuTimes();
      const idleDiff = end.idle - start.idle;
      const totalDiff = end.total - start.total;
      const usage = totalDiff > 0 ? 100 - (100 * idleDiff) / totalDiff : 0;
      resolve(+Math.max(0, Math.min(100, usage)).toFixed(1));
    }, sampleMs);
  });
}

// Drive Usage via Node.js standard fs.promises.statfs
async function getDriveUsage(probePath: string, displayDrive = probePath, label?: string) {
  try {
    const stats = await fs.promises.statfs(probePath);
    const bsize = BigInt(stats.bsize);
    const blocks = BigInt(stats.blocks);
    const bfree = BigInt(stats.bfree);
    const totalBytes = Number(bsize * blocks);
    const freeBytes = Number(bsize * bfree);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const totalGB = +(totalBytes / 1024 ** 3).toFixed(1);
    const usedGB = +(usedBytes / 1024 ** 3).toFixed(1);
    const freeGB = +(freeBytes / 1024 ** 3).toFixed(1);
    const usagePercent = totalBytes > 0 ? +((usedBytes / totalBytes) * 100).toFixed(1) : 0;
    return {
      drive: displayDrive,
      ...(label ? { label } : {}),
      totalGB,
      usedGB,
      freeGB,
      usagePercent,
    };
  } catch {
    return null;
  }
}

interface StorageTargetSpec {
  key: string;
  probePath: string;
  displayDrive: string;
  roles: Set<string>;
}

function collectStorageTargetSpecs(): StorageTargetSpec[] {
  const isWin = process.platform === 'win32';
  const targets = new Map<string, StorageTargetSpec>();

  const registerTarget = (rawPath: string, roleLabel: string) => {
    const resolved = path.resolve(rawPath);
    const root = getDriveOrMountRoot(resolved);
    const key = isWin ? root : resolved;
    const displayDrive = isWin ? root : resolved;
    const probePath = isWin ? root : resolved;
    const existing = targets.get(key);
    if (existing) {
      existing.roles.add(roleLabel);
      return;
    }
    targets.set(key, {
      key,
      probePath,
      displayDrive,
      roles: new Set([roleLabel]),
    });
  };

  registerTarget(DATA_DIR, 'データ領域');

  try {
    const folders = db
      .prepare('SELECT path FROM watched_folders WHERE enabled = 1 ORDER BY id ASC')
      .all() as Array<{ path: string }>;
    for (const folder of folders) {
      if (!folder.path) continue;
      registerTarget(resolvePortableFolderPath(folder.path), '監視フォルダ');
    }
  } catch {
    // ignore DB lookup failure
  }

  const systemRoot = isWin
    ? `${(process.env.SystemDrive || 'C:').replace(/[/\\]+$/, '')}\\`
    : '/';
  registerTarget(systemRoot, 'システム');

  return Array.from(targets.values());
}

function formatUptimeText(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}日 ${h}時間 ${m}分`;
  if (h > 0) return `${h}時間 ${m}分 ${s}秒`;
  if (m > 0) return `${m}分 ${s}秒`;
  return `${s}秒`;
}

// 1b. System Status & Resource Monitoring API
router.get('/system/status', async (_req, res) => {
  try {
    const storageTargets = collectStorageTargetSpecs();
    const [cpuPercent, ...driveResults] = await Promise.all([
      getCpuUsage(),
      ...storageTargets.map((target) =>
        getDriveUsage(target.probePath, target.displayDrive, Array.from(target.roles).join(' / '))
      ),
    ]);

    const drives = driveResults.filter(
      (d): d is NonNullable<typeof d> => d !== null
    );
    const findDriveByLetter = (letter: string) =>
      drives.find((d) => d.drive.toUpperCase().startsWith(`${letter}:`)) ?? null;
    const driveD = findDriveByLetter('D');
    const driveE = findDriveByLetter('E');
    const driveC = findDriveByLetter('C');

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);

    const totalMedia = (
      db.prepare('SELECT COUNT(*) as count FROM files WHERE is_deleted = 0').get() as { count: number }
    ).count;

    const pendingThumbnails = (
      db
        .prepare(
          'SELECT COUNT(*) as count FROM files WHERE is_deleted = 0 AND (thumbnail_path IS NULL OR length(thumbnail_path) = 0)'
        )
        .get() as { count: number }
    ).count;

    const uptimeSeconds = Math.floor(process.uptime());

    res.json({
      hardware: {
        cpu: {
          usagePercent: cpuPercent,
          cores: os.cpus().length,
          model: os.cpus()[0]?.model || 'Unknown CPU',
        },
        memory: {
          totalGB: +(totalMem / 1024 ** 3).toFixed(1),
          usedGB: +(usedMem / 1024 ** 3).toFixed(1),
          freeGB: +(freeMem / 1024 ** 3).toFixed(1),
          usagePercent: +((usedMem / totalMem) * 100).toFixed(1),
        },
        storage: {
          ssdD: driveD,
          hddE: driveE,
          driveD,
          driveE,
          driveC,
          drives,
        },
      },
      system: {
        uptimeSeconds,
        uptimeText: formatUptimeText(uptimeSeconds),
        platform: os.platform(),
        arch: os.arch(),
        nodeVersion: process.version,
      },
      tasks: {
        totalMedia,
        pendingThumbnails,
        scannerStatus: scanState.isScanning ? 'scanning' : 'idle',
        isScannerActive: Boolean(scanState.isScanning),
        scanProgress: scanState,
      },
    });
  } catch (error) {
    console.error('[API] /api/system/status error:', error);
    res.status(500).json({ error: 'Failed to retrieve system status' });
  }
});

// 9. Smart Lists API (Saved AND/OR/NOT Search Queries)
router.get('/smart-lists', (_req, res) => {
  const lists = db
    .prepare('SELECT * FROM smart_lists ORDER BY sort_order ASC, id ASC')
    .all() as Array<{
      id: number;
      name: string;
      icon: string;
      color: string;
      query_json: string;
      sort_order: number;
      created_at: string;
    }>;

  const parsed = lists.map((item) => {
    let query: SearchQueryOptions = {};
    try {
      query = JSON.parse(String(item.query_json || '{}'));
    } catch {
      query = {};
    }
    const matchingCount = countFiles(query);
    return {
      ...item,
      query,
      matchingCount,
    };
  });

  res.json({ smartLists: parsed });
});

// スマートリストの並び順一括更新
router.post('/smart-lists/reorder', (req, res) => {
  const { updates }: { updates: Array<{ id: number; sort_order: number }> } = req.body || {};
  if (!Array.isArray(updates) || updates.length === 0) {
    res.status(400).json({ error: 'updates array is required' });
    return;
  }

  const runTransaction = db.transaction(() => {
    const stmt = db.prepare('UPDATE smart_lists SET sort_order = ? WHERE id = ?');
    for (const item of updates) {
      stmt.run(item.sort_order, item.id);
    }
  });

  try {
    runTransaction();
    res.json({ success: true });
  } catch (err: unknown) {
    console.error('Failed to reorder smart lists:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

interface SmartListRow {
  id: number;
  name: string;
  icon: string;
  color: string;
  query_json: string;
  sort_order: number;
  created_at: string;
}

router.post('/smart-lists', (req, res) => {
  const { name, icon = 'Sparkles', color = '#8b5cf6', query = {}, sort_order } = req.body;
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'スマートリスト名を入力してください' });
    return;
  }

  try {
    const maxOrder = db
      .prepare('SELECT MAX(sort_order) as max_order FROM smart_lists')
      .get() as { max_order: number | null } | undefined;
    const nextOrder = sort_order ?? ((maxOrder?.max_order ?? 0) + 10);

    const info = db
      .prepare('INSERT INTO smart_lists (name, icon, color, query_json, sort_order) VALUES (?, ?, ?, ?, ?)')
      .run(name.trim(), icon, color, JSON.stringify(query || {}), nextOrder);

    const created = db
      .prepare('SELECT * FROM smart_lists WHERE id = ?')
      .get(info.lastInsertRowid) as SmartListRow | undefined;
    res.json({
      success: true,
      smartList: created,
      item: created ? { ...created, query: JSON.parse(created.query_json || '{}') } : null,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.patch('/smart-lists/:id', (req, res) => {
  const id = Number(req.params.id);
  const { name, icon, color, query, sort_order } = req.body;
  try {
    const existing = db.prepare('SELECT * FROM smart_lists WHERE id = ?').get(id) as
      | SmartListRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    const newName = name !== undefined ? name.trim() : existing.name;
    const newIcon = icon !== undefined ? icon : existing.icon;
    const newColor = color !== undefined ? color : existing.color;
    const newOrder = sort_order !== undefined ? sort_order : existing.sort_order;
    const newQueryJson = query !== undefined ? JSON.stringify(query) : existing.query_json;

    db.prepare(`
      UPDATE smart_lists 
      SET name = ?, icon = ?, color = ?, query_json = ?, sort_order = ?
      WHERE id = ?
    `).run(newName, newIcon, newColor, newQueryJson, newOrder, id);

    const updated = db.prepare('SELECT * FROM smart_lists WHERE id = ?').get(id) as
      | SmartListRow
      | undefined;
    res.json({
      success: true,
      item: updated ? { ...updated, query: JSON.parse(updated.query_json || '{}') } : null,
      smartList: updated,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.delete('/smart-lists/:id', (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM smart_lists WHERE id = ?').run(id);
  res.json({ ok: true });
});

// 10. Watched Folders & Scanner API
router.get('/folders', (_req, res) => {
  const folders = db
    .prepare(`
      SELECT
        wf.*,
        (SELECT COUNT(*) FROM files f WHERE f.folder_id = wf.id AND f.is_deleted = 0) AS file_count
      FROM watched_folders wf
      ORDER BY wf.id ASC
    `)
    .all() as Array<{
      id: number;
      name: string;
      path: string;
      is_default_inbox: number;
      enabled: number;
      last_scanned_at: string | null;
      created_at: string;
      file_count: number;
    }>;

  const enriched = folders.map((f) => {
    const absPath = resolvePortableFolderPath(f.path);
    return {
      ...f,
      absPath,
      exists: fs.existsSync(absPath),
    };
  });

  res.json({ folders: enriched, scanState, uploadDefaults: getUploadDefaultFolders() });
});

router.put('/folders/upload-defaults', (req, res) => {
  try {
    const { defaultFolderId, imageFolderId, videoFolderId, pdfFolderId } = req.body || {};
    const uploadDefaults = saveUploadDefaultFolders({
      defaultFolderId,
      imageFolderId,
      videoFolderId,
      pdfFolderId,
    });
    res.json({ ok: true, uploadDefaults });
  } catch (err: unknown) {
    console.error('[API] PUT /api/folders/upload-defaults error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/folders', async (req, res) => {
  const { name, folderPath }: { name: string; folderPath: string } = req.body;
  if (!name || !folderPath) {
    res.status(400).json({ error: 'フォルダ名とパスを指定してください' });
    return;
  }

  const portablePath = toPortableFolderPath(folderPath.trim());
  const absPath = resolvePortableFolderPath(portablePath);

  if (!fs.existsSync(absPath)) {
    try {
      fs.mkdirSync(absPath, { recursive: true });
    } catch (err) {
      res.status(400).json({ error: `フォルダにアクセスできません: ${String(err)}` });
      return;
    }
  }

  try {
    const info = db
      .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)')
      .run(name.trim(), portablePath);
    startFolderWatchers();
    void getFfmpegGpuCapabilities();
    void scanAllWatchedFolders();
    res.json({ ok: true, id: info.lastInsertRowid, portablePath, absPath });
  } catch (err) {
    res.status(400).json({ error: `すでに登録されているか無効なパスです: ${String(err)}` });
  }
});

router.delete('/folders/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid folder ID' });
    return;
  }

  try {
    const folder = db
      .prepare('SELECT id, is_default_inbox FROM watched_folders WHERE id = ?')
      .get(id) as { id: number; is_default_inbox: number } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }
    if (folder.is_default_inbox === 1) {
      res.status(400).json({ error: 'デフォルトインボックスフォルダは削除できません' });
      return;
    }

    const deleteFolderTx = db.transaction(() => {
      const affectedStacks = db
        .prepare('SELECT DISTINCT stack_id FROM files WHERE folder_id = ? AND stack_id IS NOT NULL')
        .all(id) as Array<{ stack_id: number }>;

      db.prepare(`
        DELETE FROM file_tags
        WHERE file_id IN (SELECT id FROM files WHERE folder_id = ?)
      `).run(id);
      db.prepare(`
        DELETE FROM ignored_duplicates
        WHERE file_id_a IN (SELECT id FROM files WHERE folder_id = ?)
           OR file_id_b IN (SELECT id FROM files WHERE folder_id = ?)
      `).run(id, id);
      db.prepare('DELETE FROM files WHERE folder_id = ?').run(id);
      db.prepare('DELETE FROM watched_folders WHERE id = ? AND is_default_inbox = 0').run(id);

      if (affectedStacks.length > 0) {
        repairStacksIntegrity(
          affectedStacks.map((s) => s.stack_id),
          { dissolveSingleMember: true }
        );
      }
    });
    deleteFolderTx();
    startFolderWatchers();
    res.json({ ok: true });
  } catch (err: unknown) {
    console.error('[Folders] DELETE /folders/:id error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/scan', (_req, res) => {
  void scanAllWatchedFolders();
  res.json({ ok: true, scanState });
});

router.post('/folders/auto-tag-hierarchy', async (req, res) => {
  try {
    const {
      folderId = null,
      rootParentTagId = null,
      attachMode = 'leaf_only',
      includeRootFolderName = false,
      dryRun = false,
    } = req.body || {};

    const result = await convertFolderHierarchyToTags({
      folderId: folderId !== null && folderId !== '' ? Number(folderId) : null,
      rootParentTagId:
        rootParentTagId !== null && rootParentTagId !== '' ? Number(rootParentTagId) : null,
      attachMode: attachMode === 'all_levels' ? 'all_levels' : 'leaf_only',
      includeRootFolderName: Boolean(includeRootFolderName),
      dryRun: Boolean(dryRun),
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[API] /api/folders/auto-tag-hierarchy error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// 11. Database Backup & Maintenance / Health Check API
router.get('/backups', (_req, res) => {
  try {
    const backups = listDatabaseBackups();
    res.json({ ok: true, backups, maxGenerations: 10 });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.post('/backup', (req, res) => {
  try {
    const { customDestDir } = req.body || {};
    const result = runTrackedBackup(customDestDir);
    const backups = listDatabaseBackups();
    res.json({ ok: true, ...result, backups, maxGenerations: 10 });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.delete('/backups/:filename', (req, res) => {
  try {
    const deleted = deleteDatabaseBackup(req.params.filename);
    const backups = listDatabaseBackups();
    res.json({ ok: true, deleted, backups, maxGenerations: 10 });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.get('/maintenance/health', (_req, res) => {
  try {
    const report = runStorageHealthCheck();
    res.json({ ok: true, report });
  } catch (err) {
    console.error('[Maintenance] Health check error:', err);
    res.status(500).json({ error: String(err) });
  }
});

router.post('/maintenance/relink', (_req, res) => {
  try {
    const result = relinkMissingFiles();
    if (result.relinkedCount > 0) {
      checkpointWal('TRUNCATE');
    }
    const report = runStorageHealthCheck();
    res.json({ ok: true, ...result, report });
  } catch (err) {
    console.error('[Maintenance] Relink error:', err);
    res.status(500).json({ error: String(err) });
  }
});

router.post('/maintenance/cleanup-missing', (req, res) => {
  try {
    const { fileIds } = req.body || {};
    const result = cleanupMissingFileRecords(Array.isArray(fileIds) ? fileIds : undefined);
    const report = runStorageHealthCheck();
    res.json({ ok: true, ...result, report });
  } catch (err) {
    console.error('[Maintenance] Cleanup missing records error:', err);
    res.status(500).json({ error: String(err) });
  }
});

router.get('/maintenance/orphan-thumbnails', (req, res) => {
  try {
    const rawScope = String(req.query.scope || 'all');
    const scope =
      rawScope === 'thumbnails' || rawScope === 'previews' ? rawScope : 'all';
    const limit =
      req.query.limit !== undefined ? Number(req.query.limit) : 200;
    const offset =
      req.query.offset !== undefined ? Number(req.query.offset) : 0;

    const diagnostic = inspectOrphanThumbnails({ scope, limit, offset });
    res.json({ ok: true, ...diagnostic });
  } catch (err: unknown) {
    console.error('[Maintenance] Orphan thumbnails diagnostic error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/maintenance/db-cleanup', (_req, res) => {
  try {
    const maintenance = runDatabaseMaintenance({ runWalCheckpoint: true });
    const dbIntegrity = getOrphanDbStats();
    const report = runStorageHealthCheck();
    res.json({ ok: true, maintenance, dbIntegrity, report });
  } catch (err: unknown) {
    console.error('[Maintenance] DB cleanup error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/maintenance/purge-orphans', (_req, res) => {
  try {
    const result = purgeOrphanThumbnails();
    const report = runStorageHealthCheck();
    res.json({ ok: true, ...result, report });
  } catch (err) {
    console.error('[Maintenance] Purge orphan thumbnails error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Ghost Records Cleanup API: Removes records whose physical file is missing from disk
router.post(
  [
    '/system/cleanup-ghosts',
    '/maintenance/cleanup-ghosts',
    '/maintenance/cleanup-ghost-records',
  ],
  async (_req, res) => {
    try {
      const removedCount = cleanupGhostRecordsDb();
      const report = runStorageHealthCheck();
      res.json({ success: true, removedCount, report });
    } catch (err: unknown) {
      console.error('[Maintenance] Cleanup ghost records error:', err);
      res.status(500).json({ success: false, error: getErrorMessage(err) });
    }
  }
);

interface GhostFileRecordRow {
  id: number;
  folder_id: number | null;
  relative_path: string;
  filename: string;
  original_name?: string | null;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string | null;
  file_size?: number;
  created_at?: string;
  folder_path?: string | null;
}

interface GhostTagBadgeRow {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
}

// 11.2 Ghost Candidates Detection & Tag Transfer Resolver APIs
router.get(['/system/ghost-pairs', '/maintenance/ghost-pairs'], (_req, res) => {
  try {
    const allFiles = db
      .prepare(`
        SELECT f.*, wf.path as folder_path
        FROM files f
        LEFT JOIN watched_folders wf ON wf.id = f.folder_id
        ORDER BY f.id DESC
      `)
      .all() as GhostFileRecordRow[];

    const ghostList: GhostFileRecordRow[] = [];
    const validFiles: GhostFileRecordRow[] = [];

    // フォルダパス解決をキャッシュしてI/Oオーバーヘッドを削減
    const folderAbsCache = new Map<string, string>();
    const getResolvedFolder = (fp: string): string => {
      let cached = folderAbsCache.get(fp);
      if (!cached) {
        cached = resolvePortableFolderPath(fp);
        folderAbsCache.set(fp, cached);
      }
      return cached;
    };

    // ディスク上の実体ファイルの有無で分類
    for (const file of allFiles) {
      let fullPath: string | null = null;
      const isAbs =
        file.relative_path &&
        (path.isAbsolute(file.relative_path) || /^[a-zA-Z]:[/\\]/.test(file.relative_path));

      if (isAbs) {
        fullPath = path.normalize(file.relative_path);
      } else if (file.folder_path) {
        const folderAbs = getResolvedFolder(file.folder_path);
        fullPath = path.join(folderAbs, file.relative_path);
      } else if (file.relative_path) {
        fullPath = resolvePortableFolderPath(file.relative_path);
      }

      if (!fullPath || !fs.existsSync(fullPath)) {
        ghostList.push(file);
      } else {
        validFiles.push(file);
      }
    }

    // O(G * V) 線形探索を排除するための O(1) ルックアップインデックス構築
    const validByContentHash = new Map<string, GhostFileRecordRow>();
    const validByFileHash = new Map<string, GhostFileRecordRow>();
    const validByOriginalName = new Map<string, GhostFileRecordRow>();
    const validWithStems: Array<{ vf: GhostFileRecordRow; vfBase: string }> = [];

    for (const vf of validFiles) {
      if (vf.content_hash && !validByContentHash.has(vf.content_hash)) {
        validByContentHash.set(vf.content_hash, vf);
      }
      if (vf.file_hash && !validByFileHash.has(vf.file_hash)) {
        validByFileHash.set(vf.file_hash, vf);
      }
      if (vf.original_name && !validByOriginalName.has(vf.original_name)) {
        validByOriginalName.set(vf.original_name, vf);
      }
      const vfBase = path.basename(vf.filename, path.extname(vf.filename));
      validWithStems.push({ vf, vfBase });
    }

    // タグ情報を一括取得して N+1 クエリを完全排除
    const allTagRows = db
      .prepare('SELECT id, name, color, parent_id FROM tags ORDER BY sort_order ASC, name ASC')
      .all() as GhostTagBadgeRow[];
    const tagById = new Map<number, GhostTagBadgeRow>(allTagRows.map((t) => [t.id, t]));
    const allFileTagRows = db
      .prepare('SELECT file_id, tag_id FROM file_tags')
      .all() as Array<{ file_id: number; tag_id: number }>;
    const tagsByFileId = new Map<number, GhostTagBadgeRow[]>();
    for (const ft of allFileTagRows) {
      const t = tagById.get(ft.tag_id);
      if (!t) continue;
      let list = tagsByFileId.get(ft.file_id);
      if (!list) {
        list = [];
        tagsByFileId.set(ft.file_id, list);
      }
      list.push(t);
    }

    // ゴーストに紐づくタグを取得し、実体ペア候補（例: 1.png に対して 1_17400000_xxxx.png）を探索
    const pairs = ghostList.map((ghost) => {
      const ghostTags = tagsByFileId.get(ghost.id) || [];

      const rawName = ghost.original_name || ghost.filename || '';
      const ext = path.extname(rawName);
      const baseName = path.basename(rawName, ext);

      let candidate: GhostFileRecordRow | undefined;
      if (ghost.content_hash) {
        candidate = validByContentHash.get(ghost.content_hash);
      }
      if (!candidate && ghost.file_hash) {
        candidate = validByFileHash.get(ghost.file_hash);
      }
      if (!candidate && ghost.filename) {
        candidate = validByOriginalName.get(ghost.filename);
      }
      if (!candidate && ghost.original_name) {
        candidate = validByOriginalName.get(ghost.original_name);
      }
      if (!candidate && baseName) {
        const prefix = `${baseName}_`;
        const matched = validWithStems.find(
          ({ vf, vfBase }) => vf.filename.startsWith(prefix) || vfBase.startsWith(prefix)
        );
        if (matched) candidate = matched.vf;
      }

      const candidateTags = candidate ? tagsByFileId.get(candidate.id) || [] : [];

      const ghostThumb =
        ghost.thumbnail_path ||
        (ghost.content_hash || ghost.file_hash
          ? `${ghost.content_hash || ghost.file_hash}.webp`
          : null);
      const candidateThumb = candidate
        ? candidate.thumbnail_path ||
          (candidate.content_hash || candidate.file_hash
            ? `${candidate.content_hash || candidate.file_hash}.webp`
            : null)
        : null;

      return {
        ghost: {
          ...ghost,
          thumbnail_path: ghostThumb,
          tags: ghostTags,
        },
        candidate: candidate
          ? {
              ...candidate,
              thumbnail_path: candidateThumb,
              tags: candidateTags,
            }
          : null,
      };
    });

    res.json({ success: true, count: pairs.length, pairs });
  } catch (err: unknown) {
    console.error('[GhostResolver] Error fetching ghost pairs:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post(['/system/resolve-ghost', '/maintenance/resolve-ghost'], (req, res) => {
  const { action, ghostId, candidateId, pairs } = req.body || {};

  try {
    const runTransaction = db.transaction(() => {
      // 一括統合（batch_merge）
      if (action === 'batch_merge' && Array.isArray(pairs)) {
        for (const p of pairs) {
          if (p.ghostId && p.candidateId) {
            db.prepare(`
              INSERT OR IGNORE INTO file_tags (file_id, tag_id)
              SELECT ?, tag_id FROM file_tags WHERE file_id = ?
            `).run(p.candidateId, p.ghostId);
            db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(p.ghostId);
            db.prepare('DELETE FROM files WHERE id = ?').run(p.ghostId);
          }
        }
        return;
      }

      // 単一ペアの処理
      if (action === 'merge' && candidateId) {
        // 1. ゴーストのタグを実体側へ移行（重複エラー回避のため INSERT OR IGNORE）
        db.prepare(`
          INSERT OR IGNORE INTO file_tags (file_id, tag_id)
          SELECT ?, tag_id FROM file_tags WHERE file_id = ?
        `).run(candidateId, ghostId);
        // 2. ゴーストのタグ紐付けを削除
        db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(ghostId);
        // 3. ゴースト本体を削除
        db.prepare('DELETE FROM files WHERE id = ?').run(ghostId);
      } else if (action === 'delete_ghost') {
        db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(ghostId);
        db.prepare('DELETE FROM files WHERE id = ?').run(ghostId);
      } else if (action === 'delete_both') {
        db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(ghostId);
        db.prepare('DELETE FROM files WHERE id = ?').run(ghostId);
        if (candidateId) {
          db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(candidateId);
          db.prepare('DELETE FROM files WHERE id = ?').run(candidateId);
        }
      }
    });

    runTransaction();
    res.json({ success: true, action, ghostId, candidateId });
  } catch (err: unknown) {
    console.error('[GhostResolver] Error resolving ghost:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 11.3 Manual Ghost Resolver APIs (2-Column Picker & Direct Transfer)
router.get(['/system/ghost-manual-data', '/maintenance/ghost-manual-data'], (_req, res) => {
  try {
    const folderRows = db.prepare('SELECT id, path FROM watched_folders').all() as Array<{ id: number; path: string }>;
    const folderAbsMap = new Map<number, string>();
    for (const wf of folderRows) {
      folderAbsMap.set(wf.id, resolvePortableFolderPath(wf.path));
    }

    const allFiles = db
      .prepare(`
        SELECT f.id, f.folder_id, f.filename, f.original_name, f.relative_path, f.thumbnail_path, f.content_hash, f.file_hash, f.file_size, f.created_at
        FROM files f
        WHERE f.is_deleted = 0
        ORDER BY f.id DESC
      `)
      .all() as GhostFileRecordRow[];

    const ghosts: Array<GhostFileRecordRow & { tags: GhostTagBadgeRow[] }> = [];
    const validFiles: GhostFileRecordRow[] = [];

    const tagStmt = db.prepare(`
      SELECT t.id, t.name, t.color, t.parent_id
      FROM tags t
      JOIN file_tags ft ON ft.tag_id = t.id
      WHERE ft.file_id = ?
      ORDER BY t.sort_order ASC, t.name ASC
    `);

    for (const f of allFiles) {
      let fullPath: string | null = null;
      if (
        f.relative_path &&
        (path.isAbsolute(f.relative_path) || /^[a-zA-Z]:[/\\]/.test(f.relative_path))
      ) {
        fullPath = path.normalize(f.relative_path);
      } else if (f.folder_id && folderAbsMap.has(f.folder_id)) {
        fullPath = path.join(folderAbsMap.get(f.folder_id)!, f.relative_path || f.filename);
      } else if (f.relative_path) {
        fullPath = resolvePortableFolderPath(f.relative_path);
      }

      if (!fullPath || !fs.existsSync(fullPath)) {
        // 実体なしゴースト（タグ情報付き）
        const tags = tagStmt.all(f.id) as GhostTagBadgeRow[];
        ghosts.push({ ...f, tags });
      } else {
        // 実体が存在する正常ファイル（初期表示用として最新150件）
        if (validFiles.length < 150) {
          validFiles.push(f);
        }
      }
    }

    res.json({ success: true, ghosts, validFiles });
  } catch (err: unknown) {
    console.error('[GhostManual] Error fetching ghost data:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.get(['/system/search-valid-files', '/maintenance/search-valid-files'], (req, res) => {
  try {
    const rawQ = String(req.query.q || '').trim();

    // 検索語が空の場合は最新の正常ファイルを最大150件取得して即返却
    if (!rawQ) {
      const files = db
        .prepare(`
          SELECT id, filename, original_name, thumbnail_path, content_hash, file_hash, file_size, created_at
          FROM files
          WHERE is_deleted = 0
          ORDER BY id DESC
          LIMIT 150
        `)
        .all();
      return res.json({ success: true, files });
    }

    const isNumeric = /^\d+$/.test(rawQ);
    const queryNum = isNumeric ? Number(rawQ) : -1;
    const wildCard = `%${rawQ}%`;

    const files = db
      .prepare(`
        SELECT id, filename, original_name, thumbnail_path, content_hash, file_hash, file_size, created_at
        FROM files
        WHERE is_deleted = 0
          AND (id = ? OR filename LIKE ? OR original_name LIKE ?)
        ORDER BY id DESC
        LIMIT 100
      `)
      .all(queryNum, wildCard, wildCard);

    res.json({ success: true, files });
  } catch (err: unknown) {
    console.error('[GhostManual] search-valid-files error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post(['/system/resolve-ghost-manual', '/maintenance/resolve-ghost-manual'], (req, res) => {
  const { action, ghostId, targetFileId } = req.body || {};

  const runTransaction = db.transaction(() => {
    if (action === 'merge' && targetFileId && ghostId) {
      // ゴーストのタグを実体ファイルへ移行（重複時はスキップ）
      db.prepare(`
        INSERT OR IGNORE INTO file_tags (file_id, tag_id)
        SELECT ?, tag_id FROM file_tags WHERE file_id = ?
      `).run(targetFileId, ghostId);

      // ゴースト側のタグとレコードを削除
      db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(ghostId);
      db.prepare('DELETE FROM files WHERE id = ?').run(ghostId);
    } else if (action === 'delete_only' && ghostId) {
      db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(ghostId);
      db.prepare('DELETE FROM files WHERE id = ?').run(ghostId);
    }
  });

  try {
    runTransaction();
    res.json({ success: true, action, ghostId, targetFileId });
  } catch (err: unknown) {
    console.error('[GhostManual] Error resolving ghost manually:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 12. AllTasker AI Notification Feed Settings & Test Routes
router.get('/system/alltasker', (_req, res) => {
  try {
    res.json({ ok: true, ...getAllTaskerNotifierStatus() });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.put('/system/alltasker', (req, res) => {
  try {
    const body = (req.body || {}) as Partial<AllTaskerNotifierConfig>;
    updateAllTaskerConfig(body);
    res.json({ ok: true, ...getAllTaskerNotifierStatus() });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/system/alltasker/test', async (req, res) => {
  try {
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim()
        : 'Archivolt 接続テスト';
    const body =
      typeof req.body?.body === 'string' && req.body.body.trim()
        ? req.body.body.trim()
        : 'Archivolt からの AllTasker AI フィード疎通テスト通知です。';
    const result = await sendAllTaskerMessage(
      {
        kind: 'info',
        title,
        body,
        meta: { event: 'test' },
      },
      { forceWhenDisabled: true }
    );
    res.json({
      ok: result.sent,
      result,
      status: getAllTaskerNotifierStatus(),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

export default router;
