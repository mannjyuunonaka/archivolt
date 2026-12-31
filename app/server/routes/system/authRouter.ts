import express from 'express';
import {
  getAuthConfig,
  verifyPasswordAndCreateToken,
  verifySessionToken,
  revokeSessionToken,
  listDeviceSessions,
  revokeDeviceSessionById,
  completeInitialAuthSetup,
  updateAuthSettings,
} from '../../db.ts';
import { getErrorMessage, isDirectLocalhostRequest } from '../utils.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';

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
  const config = getAuthConfig(resolveRequestLocale(req));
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
  const locale = resolveRequestLocale(req);
  if (!isDirectLocalhostRequest(req)) {
    res.status(403).json({
      ok: false,
      error: pickLocale(
        locale,
        '初回セットアップはサーバー本体のブラウザ（localhost）からのみ実行できます',
        'Initial setup can only be run from the host browser (localhost)'
      ),
    });
    return;
  }

  const current = getAuthConfig(locale);
  if (!current.needsInitialSetup) {
    res.status(409).json({
      ok: false,
      error: pickLocale(
        locale,
        '初期セットアップはすでに完了しています',
        'Initial setup is already complete'
      ),
    });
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
      locale,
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
  const locale = resolveRequestLocale(req);
  const nowMs = Date.now();
  const clientIp = normalizeClientIp(req);
  const existing = loginAttemptMap.get(clientIp);

  if (existing && existing.lockedUntilMs > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.lockedUntilMs - nowMs) / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      ok: false,
      retryAfterSeconds,
      error: pickLocale(
        locale,
        `ログイン試行回数が上限（${LOGIN_MAX_FAILURES}回）を超えました。あと ${retryAfterSeconds} 秒待ってから再試行してください。`,
        `Too many login attempts (${LOGIN_MAX_FAILURES} max). Please wait ${retryAfterSeconds}s and try again.`
      ),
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
        error: pickLocale(
          locale,
          `ログインに${LOGIN_MAX_FAILURES}回連続で失敗したため、${retryAfterSeconds}秒間ロックされました。`,
          `Locked for ${retryAfterSeconds}s after ${LOGIN_MAX_FAILURES} consecutive failed login attempts.`
        ),
      });
      return;
    }

    res.status(401).json({
      ok: false,
      error: pickLocale(locale, 'パスワードが正しくありません', 'Incorrect password'),
    });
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
  const locale = resolveRequestLocale(req);
  const sessionId = String(req.params.sessionId || '').trim();
  if (!sessionId) {
    res.status(400).json({
      ok: false,
      error: pickLocale(locale, 'セッションIDが不正です', 'Invalid sessionId'),
    });
    return;
  }
  const revoked = revokeDeviceSessionById(sessionId);
  res.json({ ok: true, revoked, sessions: listDeviceSessions(extractTokenFromReq(req)) });
});

router.post('/auth/settings', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { authEnabled, newPassword, hint } = req.body || {};
  const currentToken = extractTokenFromReq(req);
  try {
    const updated = updateAuthSettings({
      authEnabled: typeof authEnabled === 'boolean' ? authEnabled : undefined,
      newPassword: typeof newPassword === 'string' ? newPassword : undefined,
      hint: typeof hint === 'string' ? hint : undefined,
      userAgent: String(req.headers['user-agent'] || ''),
      ip: normalizeClientIp(req),
      currentToken,
      locale,
    });
    if (updated.newToken && updated.newToken !== currentToken) {
      res.setHeader('Set-Cookie', buildSessionCookieHeader(req, updated.newToken, 31536000));
    }
    res.json({
      ok: true,
      authEnabled: updated.authEnabled,
      hint: updated.hint,
    });
  } catch (err: unknown) {
    res.status(400).json({ ok: false, error: getErrorMessage(err) });
  }
});

export default router;
