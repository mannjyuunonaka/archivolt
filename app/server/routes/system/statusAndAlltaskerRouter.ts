import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  ROOT_DIR,
  DATA_DIR,
  resolvePortableFolderPath,
  getDriveOrMountRoot,
} from '../../paths.ts';
import { db, getDbChangeStamp, getAuthConfig } from '../../db.ts';
import { scanState } from '../../scanner.ts';
import { getActiveTasks, getLastTaskError } from '../../statusTracker.ts';
import { formatServerUptime, pickLocale, resolveRequestLocale } from '../../i18n.ts';
import {
  getAllTaskerNotifierStatus,
  updateAllTaskerConfig,
  isAllowedAllTaskerApiUrl,
  sendAllTaskerMessage,
  type AllTaskerNotifierConfig,
} from '../../alltaskerNotifier.ts';

const router = express.Router();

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
router.get('/stats', (req, res) => {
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
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '統計情報の取得に失敗しました',
        'Failed to retrieve stats'
      ),
    });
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

// 1a. Lightweight Status API for AllTasker Dashboard (Localhost read-only bypass, zero CPU wait)
router.get('/status', (req, res) => {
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
        activeTasks: getActiveTasks(resolveRequestLocale(req)),
      },
      alltasker: getAllTaskerNotifierStatus(),
      lastUpdatedAt,
    });
  } catch (err: unknown) {
    console.error('[API] /api/status error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ステータスの取得に失敗しました',
        'Failed to retrieve status'
      ),
    });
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

function collectStorageTargetSpecs(locale: 'en' | 'ja'): StorageTargetSpec[] {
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

  registerTarget(DATA_DIR, pickLocale(locale, 'データ領域', 'Data'));

  try {
    const folders = db
      .prepare('SELECT path FROM watched_folders WHERE enabled = 1 ORDER BY id ASC')
      .all() as Array<{ path: string }>;
    for (const folder of folders) {
      if (!folder.path) continue;
      registerTarget(
        resolvePortableFolderPath(folder.path),
        pickLocale(locale, '監視フォルダ', 'Watched Folders')
      );
    }
  } catch {
    // ignore DB lookup failure
  }

  const systemRoot = isWin
    ? `${(process.env.SystemDrive || 'C:').replace(/[/\\]+$/, '')}\\`
    : '/';
  registerTarget(systemRoot, pickLocale(locale, 'システム', 'System'));

  return Array.from(targets.values());
}

// 1b. System Status & Resource Monitoring API
router.get('/system/status', async (req, res) => {
  try {
    const locale = resolveRequestLocale(req);
    const storageTargets = collectStorageTargetSpecs(locale);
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
        uptimeText: formatServerUptime(uptimeSeconds, locale),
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
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'システムステータスの取得に失敗しました',
        'Failed to retrieve system status'
      ),
    });
  }
});

// 12. AllTasker AI Notification Feed Settings & Test Routes
router.get('/system/alltasker', (req, res) => {
  try {
    res.json({ ok: true, ...getAllTaskerNotifierStatus() });
  } catch (err: unknown) {
    console.error('[AllTasker] GET /api/system/alltasker error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'AllTasker 設定の取得に失敗しました',
        'Failed to load AllTasker settings'
      ),
    });
  }
});

router.put('/system/alltasker', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const body = (req.body || {}) as Partial<AllTaskerNotifierConfig>;
    if (body.apiUrl !== undefined && !isAllowedAllTaskerApiUrl(body.apiUrl)) {
      res.status(400).json({
        error: pickLocale(
          locale,
          'apiUrl はローカルホスト・LAN・Tailscale 内の http/https URL を指定してください',
          'apiUrl must be an http/https URL on localhost, LAN, or Tailscale'
        ),
      });
      return;
    }
    updateAllTaskerConfig(body);
    res.json({ ok: true, ...getAllTaskerNotifierStatus() });
  } catch (err: unknown) {
    console.error('[AllTasker] PUT /api/system/alltasker error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'AllTasker 設定の保存に失敗しました', 'Failed to save AllTasker settings'),
    });
  }
});

router.post('/system/alltasker/test', async (req, res) => {
  const locale = resolveRequestLocale(req);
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
    console.error('[AllTasker] POST /api/system/alltasker/test error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        'AllTasker テスト通知の送信に失敗しました',
        'Failed to send AllTasker test notification'
      ),
    });
  }
});

export default router;
