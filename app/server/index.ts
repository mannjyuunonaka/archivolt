import express from 'express';
import cors from 'cors';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import sharp from 'sharp';
import { getFfmpegGpuCapabilities } from './ffmpegGpu.ts';
import {
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  TAG_AVATARS_DIR,
  APP_DIR,
  ROOT_DIR,
  ensureDirectories,
} from './paths.ts';
import {
  db,
  initDatabase,
  listDatabaseBackups,
  rotateDatabaseBackups,
  verifySessionToken,
  verifyLocalApiKey,
  cleanupGhostRecordsAsync as cleanupGhostRecordsDbAsync,
} from './db.ts';
import {
  scanAllWatchedFolders,
  scanState,
  startFolderWatchers,
  stopFolderWatchers,
  generateDemoMediaIfEmpty,
} from './scanner.ts';
import { initAiAutoScheduler, stopAiAutoScheduler } from './aiAutoScheduler.ts';
import { terminateAiWorker } from './aiWorkerClient.ts';
import { terminateSiglip2Worker } from './siglip2Client.ts';
import { terminateWdTaggerWorker } from './wdTaggerClient.ts';
import { terminateMediaWorker } from './mediaWorkerClient.ts';
import systemRouter, {
  extractTokenFromReq,
  getLocalIpAddresses,
  runTrackedBackup,
} from './routes/system.ts';
import duplicatesRouter from './routes/duplicates.ts';
import tagsRouter, { cleanupRedundantAncestorFileTags } from './routes/tags.ts';
import mediaRouter, { handleStreamMedia } from './routes/media.ts';
import aiRouter from './routes/ai.ts';
import { devtoolsPrivacyMiddleware } from './devtoolsPrivacy.ts';
import { notifyAllTaskerStartup, notifyAllTaskerShutdown } from './alltaskerNotifier.ts';
import { pickLocale, resolveRequestLocale } from './i18n.ts';

// Disable sharp/libvips file cache to prevent Windows file locking issues during overwrite
sharp.cache(false);

// Prevent server crash from abrupt client disconnection (e.g. streaming ECONNRESET, EPIPE)
process.on('uncaughtException', (err: unknown) => {
  const errCode = (err as NodeJS.ErrnoException)?.code;
  if (errCode === 'ECONNRESET' || errCode === 'EPIPE' || errCode === 'ECANCELED') {
    return;
  }
  console.error('[Process] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason: unknown) => {
  const errCode = (reason as NodeJS.ErrnoException)?.code;
  if (errCode === 'ECONNRESET' || errCode === 'EPIPE' || errCode === 'ECANCELED') {
    return;
  }
  console.error('[Process] Unhandled Rejection:', reason);
});

const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROTATION_BUFFER_BYTES = 256 * 1024;
let logFileStream: fs.WriteStream | null = null;

function rotateLogFileOnDisk(logPath: string): void {
  const oldPath = `${logPath}.old`;
  try {
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  } catch {
    // ignore rotation cleanup failure
  }
  if (fs.existsSync(logPath)) {
    fs.renameSync(logPath, oldPath);
  }
}

function flushLogStreamAndExit(code: number): void {
  const stream = logFileStream;
  if (!stream || stream.destroyed || stream.writableEnded) {
    process.exit(code);
    return;
  }
  let exited = false;
  const finish = () => {
    if (exited) return;
    exited = true;
    process.exit(code);
  };
  const fallback = setTimeout(finish, 300);
  if (typeof fallback.unref === 'function') {
    fallback.unref();
  }
  try {
    stream.end(finish);
  } catch {
    finish();
  }
}

function setupLogFileRedirect(): void {
  const rawLogFile = process.env.ARCHIVOLT_LOG_FILE?.trim();
  if (!rawLogFile) return;

  try {
    const logPath = path.resolve(rawLogFile);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > MAX_LOG_FILE_BYTES) {
      rotateLogFileOnDisk(logPath);
    }

    let currentLogBytes = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
    let rotating = false;
    let bufferedBytes = 0;
    const pendingChunks: Buffer[] = [];

    const origStdoutWrite = process.stdout.write.bind(process.stdout);
    const origStderrWrite = process.stderr.write.bind(process.stderr);

    const openLogStream = (): fs.WriteStream => {
      const s = fs.createWriteStream(logPath, { flags: 'a' });
      s.on('error', () => {
        if (logFileStream === s) {
          process.stdout.write = origStdoutWrite;
          process.stderr.write = origStderrWrite;
        }
      });
      return s;
    };

    let activeStream = openLogStream();
    logFileStream = activeStream;

    const triggerRuntimeRotation = () => {
      if (rotating) return;
      rotating = true;
      const oldStream = activeStream;
      oldStream.once('close', () => {
        try {
          rotateLogFileOnDisk(logPath);
        } catch {
          // ignore runtime rotation error; reopen append stream
        }
        try {
          activeStream = openLogStream();
          logFileStream = activeStream;
          currentLogBytes = 0;
          for (const buf of pendingChunks) {
            if (activeStream.writable && !activeStream.destroyed) {
              activeStream.write(buf);
              currentLogBytes += buf.byteLength;
            }
          }
        } catch {
          process.stdout.write = origStdoutWrite;
          process.stderr.write = origStderrWrite;
        } finally {
          pendingChunks.length = 0;
          bufferedBytes = 0;
          rotating = false;
        }
      });
      try {
        oldStream.end();
      } catch {
        rotating = false;
      }
    };

    const writeChunk = (
      chunk: Uint8Array | string,
      encoding?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void
    ): boolean => {
      const done = typeof encoding === 'function' ? encoding : cb;
      const enc = typeof encoding === 'string' ? encoding : 'utf8';
      const byteLen = typeof chunk === 'string' ? Buffer.byteLength(chunk, enc) : chunk.byteLength;

      if (rotating) {
        if (bufferedBytes + byteLen <= MAX_ROTATION_BUFFER_BYTES) {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, enc) : Buffer.from(chunk);
          pendingChunks.push(buf);
          bufferedBytes += buf.byteLength;
        }
        done?.();
        return true;
      }

      if (currentLogBytes + byteLen > MAX_LOG_FILE_BYTES) {
        if (bufferedBytes + byteLen <= MAX_ROTATION_BUFFER_BYTES) {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, enc) : Buffer.from(chunk);
          pendingChunks.push(buf);
          bufferedBytes += buf.byteLength;
        }
        triggerRuntimeRotation();
        done?.();
        return true;
      }

      if (activeStream.writable && !activeStream.destroyed) {
        currentLogBytes += byteLen;
        if (typeof encoding === 'string') {
          activeStream.write(chunk, encoding, done);
        } else {
          activeStream.write(chunk, done);
        }
        return true;
      }
      done?.();
      return true;
    };

    process.stdout.write = ((
      chunk: Uint8Array | string,
      encoding?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void
    ) => {
      try {
        return writeChunk(chunk, encoding, cb);
      } catch {
        return origStdoutWrite(chunk, encoding as BufferEncoding, cb);
      }
    }) as typeof process.stdout.write;

    process.stderr.write = ((
      chunk: Uint8Array | string,
      encoding?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void
    ) => {
      try {
        return writeChunk(chunk, encoding, cb);
      } catch {
        return origStderrWrite(chunk, encoding as BufferEncoding, cb);
      }
    }) as typeof process.stderr.write;
  } catch (err) {
    console.warn('[Server] Failed to initialize log file redirect:', err);
  }
}

ensureDirectories();
setupLogFileRedirect();
initDatabase();

/** ローカルPC・LAN・Tailscale内の安全なOriginのみCORS許可する */
function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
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
    // Tailscale CGNAT (100.64.0.0/10) & Tailscale MagicDNS HTTPS (*.ts.net)
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || host.endsWith('.ts.net')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export const app = express();
app.disable('x-powered-by');
// Trust loopback reverse proxies (e.g., `tailscale serve https / http://127.0.0.1:3000`) for Secure Cookie / req.ip
app.set('trust proxy', 'loopback');

let isServerShuttingDown = false;

/**
 * Strict localhost check that inspects the direct socket peer address
 * and rejects proxied requests carrying X-Forwarded-For / X-Forwarded-Host / Forwarded headers.
 */
export function isStrictLocalhostRequest(req: express.Request): boolean {
  if (
    req.headers['x-forwarded-for'] !== undefined ||
    req.headers['x-forwarded-host'] !== undefined ||
    req.headers['forwarded'] !== undefined
  ) {
    return false;
  }
  const rawAddr = req.socket?.remoteAddress || '';
  return rawAddr === '127.0.0.1' || rawAddr === '::1' || rawAddr === '::ffff:127.0.0.1';
}

export function isBlockedDatabaseAssetPath(reqPath: string): boolean {
  let decoded = reqPath;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    // malformed encoding: check raw path as well
  }
  return /\.(?:sqlite|sqlite3|db)(?:-(?:wal|shm|journal))?$/i.test(decoded.trim());
}

// Reject new requests immediately once shutdown begins
app.use((req, res, next) => {
  if (isServerShuttingDown) {
    res.setHeader('Connection', 'close');
    const locale = resolveRequestLocale(req);
    res.status(503).json({
      error: pickLocale(locale, 'サーバーを終了しています', 'Server is shutting down'),
    });
    return;
  }
  next();
});

// Security Response Headers (XSS / MIME-sniffing / Clickjacking hardening; iPad Safari & pdfjs compatible)
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  next();
});

app.use(
  cors({
    origin: (origin, callback) => {
      callback(null, isAllowedCorsOrigin(origin));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));

// Non-blocking Async Gzip Compression for JSON APIs & text responses (offloads compression to libuv threadpool)
app.use((req, res, next) => {
  const acceptEncoding = (req.headers['accept-encoding'] as string) || '';
  if (!acceptEncoding.includes('gzip')) {
    return next();
  }

  // Skip binary endpoints that are already compressed or streamed
  if (
    req.path.startsWith('/stream') ||
    req.path.startsWith('/thumbnails') ||
    req.path.startsWith('/previews') ||
    req.path.startsWith('/tag-avatars') ||
    req.path.startsWith('/api/thumbnails') ||
    req.path.includes('/download') ||
    req.path.includes('/batch-download')
  ) {
    return next();
  }

  const originalSend = res.send.bind(res);
  res.send = function (body?: unknown): express.Response {
    if (res.headersSent) {
      return originalSend(body);
    }

    let buffer: Buffer | null = null;
    if (typeof body === 'string') {
      buffer = Buffer.from(body, 'utf8');
    } else if (Buffer.isBuffer(body)) {
      buffer = body;
    }

    if (buffer && buffer.length > 1024 && !res.getHeader('content-encoding')) {
      const payload = buffer;
      zlib.gzip(payload, { level: 6 }, (err, compressed) => {
        if (res.headersSent || res.writableEnded) {
          return;
        }
        if (err || !compressed) {
          originalSend(payload);
          return;
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.removeHeader('Content-Length');
        originalSend(compressed);
      });
      return res;
    }

    return originalSend(body);
  };

  next();
});

// Auth Guard Middleware for /api, /thumbnails, /previews, /tag-avatars, and /stream
app.use((req, res, next) => {
  const p = req.path;
  const isProtected =
    p.startsWith('/api') ||
    p.startsWith('/thumbnails') ||
    p.startsWith('/previews') ||
    p.startsWith('/tag-avatars') ||
    p.startsWith('/stream');

  if (!isProtected) {
    next();
    return;
  }

  // Allow public auth endpoints
  if (
    p === '/api/auth/status' ||
    p === '/api/auth/login' ||
    p === '/api/auth/logout' ||
    p === '/api/auth/setup'
  ) {
    next();
    return;
  }

  // Allow direct local automation scripts (127.0.0.1 / ::1 without proxy headers) via X-Archivolt-Local-Key
  const isLocalhost = isStrictLocalhostRequest(req);
  const localApiKeyHeader = String(req.headers['x-archivolt-local-key'] || '').trim();
  const hasValidLocalKey = isLocalhost && verifyLocalApiKey(localApiKeyHeader);
  const requireStrictLocalKey = process.env.ARCHIVOLT_REQUIRE_LOCAL_KEY === '1';
  if (
    isLocalhost &&
    (p === '/api/scan' || (req.method === 'GET' && p === '/api/status')) &&
    (hasValidLocalKey || !requireStrictLocalKey)
  ) {
    next();
    return;
  }

  const token = extractTokenFromReq(req);
  if (verifySessionToken(token)) {
    next();
    return;
  }

  const locale = resolveRequestLocale(req);
  res.status(401).json({
    error: pickLocale(locale, '認証が必要です', 'Unauthorized'),
    requiresAuth: true,
  });
});

// Internal DevTools Privacy Mode (localhost + opt-in session cookie/header only; invisible to users)
app.use(devtoolsPrivacyMiddleware);

// Serve cached WebP thumbnails and previews with strong caching headers for 60fps iPad scrolling
app.use(
  '/thumbnails',
  express.static(THUMBNAILS_DIR, {
    maxAge: '30d',
    immutable: true,
  })
);
app.use(
  '/previews',
  express.static(PREVIEWS_DIR, {
    maxAge: '30d',
    immutable: true,
  })
);
app.use(
  '/tag-avatars',
  express.static(TAG_AVATARS_DIR, {
    maxAge: '1d',
  })
);

// Mount Domain API Routers
app.use('/api', systemRouter);
app.use('/api', duplicatesRouter);
app.use('/api', aiRouter);
app.use('/api', tagsRouter);
app.use('/api', mediaRouter);

// Root-level HTTP Range Media Streaming alias (/stream/:id)
app.get('/stream/:id', handleStreamMedia);

// Never expose SQLite database / WAL / SHM files through the unauthenticated static webroot
app.use((req, res, next) => {
  if (isBlockedDatabaseAssetPath(req.path)) {
    res.status(404).end();
    return;
  }
  next();
});

// Serve built frontend in production / unified mode
const distDir = path.join(APP_DIR, 'dist');
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        }
      },
    })
  );
  app.get('*', (req, res, next) => {
    if (
      req.path.startsWith('/api') ||
      req.path.startsWith('/thumbnails') ||
      req.path.startsWith('/previews') ||
      req.path.startsWith('/tag-avatars') ||
      req.path.startsWith('/stream')
    ) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 3000);

async function bootstrap() {
  let fallbackServer: http.Server | null = null;
  let bootstrapTimer: NodeJS.Timeout | null = null;
  let periodicBackupTimer: NodeJS.Timeout | null = null;

  // HTTPサーバーを最優先で即時起動し、ブラウザ・iPadからの接続待ちタイムアウトを防ぐ
  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    const ips = getLocalIpAddresses();
    console.log(`\n============================================================`);
    console.log(`🚀 Archivolt Media Server Started`);
    console.log(`📁 Root Directory : ${ROOT_DIR}`);
    console.log(`🖥️ Local PC URL   : http://localhost:${PORT}`);
    for (const ip of ips) {
      console.log(`📱 iPad / LAN URL : http://${ip}:${PORT}`);
    }
    console.log(`============================================================\n`);
    void notifyAllTaskerStartup({ port: PORT });

    if (process.env.ENABLE_FALLBACK_5173 === '1' && PORT !== 5173) {
      fallbackServer = app.listen(5173, '0.0.0.0', () => {
        console.log(`🔗 Port 5173 alias active (serving built web app & API on :5173 as well)`);
      });
      fallbackServer.on('error', () => {
        fallbackServer = null;
        // Ignore if 5173 is already occupied
      });
    }

    // 起動時バックアップ・フォルダ監視・初期スキャン等は待受成功後にのみ非同期実行（二重起動保護）
    bootstrapTimer = setTimeout(async () => {
      bootstrapTimer = null;
      try {
        await generateDemoMediaIfEmpty();
      } catch (err) {
        console.warn('[Bootstrap] Demo media check warning:', err);
      }

      // Automatic startup backup with 10-generation rotation
      try {
        rotateDatabaseBackups(10);
        const existingBackups = listDatabaseBackups();
        const latestMs =
          existingBackups.length > 0 ? new Date(existingBackups[0].createdAt).getTime() : 0;
        // Create startup backup if none exists or latest is older than 5 minutes
        if (Date.now() - latestMs > 5 * 60 * 1000) {
          const b = runTrackedBackup(undefined, 'startup');
          console.log(`[AutoBackup] Created startup DB backup: ${b.filename} (${Math.round(b.size / 1024)} KB)`);
        }
      } catch (err) {
        console.warn('[AutoBackup] Startup backup skipped:', err);
      }

      // Periodic automatic backup every 6 hours (retaining max 10 generations)
      periodicBackupTimer = setInterval(() => {
        try {
          const b = runTrackedBackup(undefined, 'periodic');
          console.log(`[AutoBackup] Periodic DB backup saved: ${b.filename}`);
        } catch (err) {
          console.warn('[AutoBackup] Periodic backup warning:', err);
        }
      }, 6 * 60 * 60 * 1000);
      if (typeof periodicBackupTimer.unref === 'function') {
        periodicBackupTimer.unref();
      }

      try {
        const cleanup = cleanupRedundantAncestorFileTags();
        if (cleanup.removedCount > 0) {
          console.log(
            `[TagHierarchy] Cleaned up ${cleanup.removedCount} redundant ancestor tag(s) across ${cleanup.affectedFiles} file(s).`
          );
        }
      } catch (err) {
        console.warn('[TagHierarchy] Ancestor cleanup warning:', err);
      }

      try {
        const removedCount = await cleanupGhostRecordsDbAsync();
        if (removedCount > 0) {
          console.log(`[Bootstrap] Cleaned up ${removedCount} orphan ghost record(s).`);
        }
      } catch (err) {
        console.warn('[Bootstrap] Ghost record cleanup warning:', err);
      }

      startFolderWatchers();
      initAiAutoScheduler({ isScanActive: () => scanState.isScanning });
      void getFfmpegGpuCapabilities();
      void scanAllWatchedFolders();
    }, 1000);
    if (typeof bootstrapTimer.unref === 'function') {
      bootstrapTimer.unref();
    }
  });

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`[Server] Port ${PORT} is already in use; exiting duplicate instance.`);
      try {
        if (db.open) db.close();
      } catch {
        // ignore close errors
      }
      flushLogStreamAndExit(0);
      return;
    }
    console.error('[Server] HTTP server error:', err);
    flushLogStreamAndExit(1);
  });

  const handleShutdownSignal = (signal: string) => {
    if (isServerShuttingDown) return;
    isServerShuttingDown = true;

    const forceExitTimer = setTimeout(() => {
      try {
        if (typeof httpServer.closeAllConnections === 'function') {
          httpServer.closeAllConnections();
        }
      } catch {
        // ignore
      }
      try {
        if (db.open) db.close();
      } catch {
        // ignore
      }
      flushLogStreamAndExit(0);
    }, 4000);
    forceExitTimer.unref();

    // Stop accepting new HTTP requests and close idle keep-alive sockets immediately
    const httpClosedPromise = new Promise<void>((resolve) => {
      try {
        httpServer.close(() => resolve());
        if (typeof httpServer.closeIdleConnections === 'function') {
          httpServer.closeIdleConnections();
        }
      } catch {
        resolve();
      }
    });

    if (fallbackServer) {
      const fb = fallbackServer;
      fallbackServer = null;
      try {
        fb.close();
        if (typeof fb.closeIdleConnections === 'function') {
          fb.closeIdleConnections();
        }
      } catch {
        // ignore
      }
    }

    stopFolderWatchers();
    stopAiAutoScheduler();
    if (bootstrapTimer) {
      clearTimeout(bootstrapTimer);
      bootstrapTimer = null;
    }
    if (periodicBackupTimer) {
      clearInterval(periodicBackupTimer);
      periodicBackupTimer = null;
    }

    void Promise.allSettled([
      httpClosedPromise,
      terminateAiWorker('shutdown'),
      terminateSiglip2Worker('shutdown'),
      terminateWdTaggerWorker('shutdown'),
      terminateMediaWorker('shutdown'),
      notifyAllTaskerShutdown(signal),
    ]).finally(() => {
      clearTimeout(forceExitTimer);
      try {
        if (db.open) db.close();
      } catch {
        // ignore
      }
      flushLogStreamAndExit(0);
    });
  };
  process.once('SIGINT', () => handleShutdownSignal('SIGINT'));
  process.once('SIGTERM', () => handleShutdownSignal('SIGTERM'));
}

if (process.env.VITEST !== 'true') {
  void bootstrap();
}
