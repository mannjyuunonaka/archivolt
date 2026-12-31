import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from '../paths.ts';
import { pickLocale, type ServerLocale } from '../i18n.ts';

const SYSTEM_AUTH_HINT_ENTRIES: ReadonlyArray<{ ja: string; en: string }> = [
  {
    ja: '環境変数 MEDIA_PASSWORD で初期パスワードが設定されています',
    en: 'Initial password is set via the MEDIA_PASSWORD environment variable',
  },
  {
    ja: '初回セットアップが必要です（ローカルPCから初期パスワードを設定してください）',
    en: 'Initial setup required (set an initial password from localhost)',
  },
  {
    ja: 'カスタムパスワード設定済み',
    en: 'Custom password configured',
  },
  {
    ja: 'ローカル専用（認証無効）',
    en: 'Local only (auth disabled)',
  },
];

export function localizeAuthHint(hint: string, locale: ServerLocale = 'en'): string {
  const trimmed = (hint || '').trim();
  if (!trimmed) return '';
  for (const entry of SYSTEM_AUTH_HINT_ENTRIES) {
    if (trimmed === entry.ja || trimmed === entry.en) {
      return locale === 'ja' ? entry.ja : entry.en;
    }
  }
  return hint;
}

export const AUTH_CONFIG_PATH = path.join(DATA_DIR, 'auth_config.json');

export interface StoredDeviceSession {
  id: string;
  tokenHash: string;
  label: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface PublicDeviceSession {
  id: string;
  label: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  isCurrent: boolean;
}

interface AuthConfigFile {
  authEnabled: boolean;
  needsInitialSetup?: boolean;
  hasUserPassword?: boolean;
  passwordHash: string;
  secret: string;
  sessionBinding?: string;
  localApiKey?: string;
  sessions?: StoredDeviceSession[];
  hint: string;
}

const MAX_DEVICE_SESSIONS = 32;

function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function summarizeUserAgent(userAgent?: string): string {
  const ua = String(userAgent || '').trim();
  if (!ua) return 'Unknown Device';
  const os = /iPad/i.test(ua)
    ? 'iPad'
    : /iPhone/i.test(ua)
      ? 'iPhone'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Macintosh|Mac OS/i.test(ua)
          ? 'macOS'
          : /Android/i.test(ua)
            ? 'Android'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome|CriOS/i.test(ua)
      ? 'Chrome'
      : /Firefox|FxiOS/i.test(ua)
        ? 'Firefox'
        : /Safari/i.test(ua)
          ? 'Safari'
          : 'Client';
  return `${os} ${browser}`;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export function hashPasswordScrypt(plainPassword: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(plainPassword), salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifyStoredPassword(
  inputPassword: string,
  storedHash: string
): { valid: boolean; needsScryptUpgrade: boolean } {
  const pwd = String(inputPassword);

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) {
      return { valid: false, needsScryptUpgrade: false };
    }
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const saltHex = parts[4];
    const expectedHex = parts[5];

    if (
      !Number.isInteger(N) ||
      N < 1024 ||
      N > 131072 ||
      !Number.isInteger(r) ||
      r < 1 ||
      r > 32 ||
      !Number.isInteger(p) ||
      p < 1 ||
      p > 16 ||
      !/^[0-9a-f]+$/i.test(saltHex) ||
      !/^[0-9a-f]+$/i.test(expectedHex) ||
      expectedHex.length % 2 !== 0
    ) {
      return { valid: false, needsScryptUpgrade: false };
    }

    try {
      const saltBuf = Buffer.from(saltHex, 'hex');
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (saltBuf.length < 8 || expectedBuf.length < 32) {
        return { valid: false, needsScryptUpgrade: false };
      }
      const actualBuf = crypto.scryptSync(pwd, saltBuf, expectedBuf.length, {
        N,
        r,
        p,
        maxmem: SCRYPT_MAXMEM,
      });
      const valid =
        actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
      return { valid, needsScryptUpgrade: false };
    } catch {
      return { valid: false, needsScryptUpgrade: false };
    }
  }

  // Legacy unsalted SHA-256 hex support (transparently upgraded to scrypt upon successful login)
  if (/^[0-9a-f]{64}$/i.test(storedHash)) {
    const actualBuf = crypto.createHash('sha256').update(pwd).digest();
    const expectedBuf = Buffer.from(storedHash, 'hex');
    const valid =
      actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
    return { valid, needsScryptUpgrade: valid };
  }

  return { valid: false, needsScryptUpgrade: false };
}

let cachedAuthState: {
  cfg: AuthConfigFile;
  expectedTokenHex: string;
  expectedTokenBuf: Buffer;
  mtimeMs: number;
  lastStatCheckMs: number;
} | null = null;

function computeTokenForConfig(cfg: AuthConfigFile): string {
  const binding = cfg.sessionBinding || cfg.passwordHash;
  return crypto
    .createHmac('sha256', cfg.secret)
    .update(`session:${binding}`)
    .digest('hex');
}

function writeAuthConfigFile(cfg: AuthConfigFile): void {
  const tmpPath = `${AUTH_CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), 'utf-8');
  fs.renameSync(tmpPath, AUTH_CONFIG_PATH);
  let mtimeMs = Date.now();
  try {
    mtimeMs = fs.statSync(AUTH_CONFIG_PATH).mtimeMs;
  } catch {
    // ignore stat race
  }
  const expectedTokenHex = computeTokenForConfig(cfg);
  cachedAuthState = {
    cfg,
    expectedTokenHex,
    expectedTokenBuf: Buffer.from(expectedTokenHex, 'utf-8'),
    mtimeMs,
    lastStatCheckMs: Date.now(),
  };
}

export function ensureAuthConfigInitialized(): AuthConfigFile {
  if (fs.existsSync(AUTH_CONFIG_PATH)) {
    return readAuthConfigFile();
  }
  const envPassword = process.env.MEDIA_PASSWORD?.trim();
  const hasEnvPassword = Boolean(envPassword && envPassword.length > 0);
  const initialPassword = hasEnvPassword ? envPassword! : crypto.randomBytes(24).toString('hex');
  const fresh: AuthConfigFile = {
    authEnabled: true,
    needsInitialSetup: !hasEnvPassword,
    hasUserPassword: hasEnvPassword,
    passwordHash: hashPasswordScrypt(initialPassword),
    secret: crypto.randomBytes(32).toString('hex'),
    sessionBinding: crypto.randomBytes(32).toString('hex'),
    localApiKey: crypto.randomBytes(32).toString('hex'),
    sessions: [],
    hint: hasEnvPassword
      ? 'Initial password is set via the MEDIA_PASSWORD environment variable'
      : 'Initial setup required (set an initial password from localhost)',
  };
  writeAuthConfigFile(fresh);
  return fresh;
}

function readAuthConfigFile(): AuthConfigFile {
  const now = Date.now();
  if (cachedAuthState && now - cachedAuthState.lastStatCheckMs < 2000) {
    return cachedAuthState.cfg;
  }

  try {
    if (fs.existsSync(AUTH_CONFIG_PATH)) {
      const stat = fs.statSync(AUTH_CONFIG_PATH);
      if (cachedAuthState && cachedAuthState.mtimeMs === stat.mtimeMs) {
        cachedAuthState.lastStatCheckMs = now;
        return cachedAuthState.cfg;
      }
      const parsed = JSON.parse(fs.readFileSync(AUTH_CONFIG_PATH, 'utf-8')) as AuthConfigFile;
      let needsWrite = false;
      if (!parsed.secret || parsed.secret === 'default_allusion_vault_secret') {
        parsed.secret = crypto.randomBytes(32).toString('hex');
        needsWrite = true;
      }
      if (!parsed.localApiKey) {
        parsed.localApiKey = crypto.randomBytes(32).toString('hex');
        needsWrite = true;
      }
      if (!Array.isArray(parsed.sessions)) {
        parsed.sessions = [];
      }
      if (needsWrite) {
        writeAuthConfigFile(parsed);
        return parsed;
      }
      const expectedTokenHex = computeTokenForConfig(parsed);
      cachedAuthState = {
        cfg: parsed,
        expectedTokenHex,
        expectedTokenBuf: Buffer.from(expectedTokenHex, 'utf-8'),
        mtimeMs: stat.mtimeMs,
        lastStatCheckMs: now,
      };
      return parsed;
    }
  } catch {
    // fallback to re-initializing below
  }

  return ensureAuthConfigInitialized();
}

export function getAuthConfig(locale: ServerLocale = 'en'): {
  authEnabled: boolean;
  needsInitialSetup: boolean;
  hint: string;
} {
  const cfg = readAuthConfigFile();
  return {
    authEnabled: Boolean(cfg.authEnabled),
    needsInitialSetup: Boolean(cfg.needsInitialSetup),
    hint: localizeAuthHint(cfg.hint || '', locale),
  };
}

export function computeExpectedSessionToken(): string {
  readAuthConfigFile();
  return cachedAuthState!.expectedTokenHex;
}

function issueDeviceSessionToken(
  cfg: AuthConfigFile,
  meta?: { userAgent?: string; ip?: string }
): string {
  const rawToken = `s1.${crypto.randomBytes(32).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const sessions = Array.isArray(cfg.sessions) ? [...cfg.sessions] : [];
  sessions.push({
    id: crypto.randomBytes(8).toString('hex'),
    tokenHash: hashOpaqueToken(rawToken),
    label: summarizeUserAgent(meta?.userAgent),
    ip: meta?.ip || 'unknown',
    createdAt: nowIso,
    lastSeenAt: nowIso,
  });
  // Cap active sessions to prevent unbounded growth
  cfg.sessions = sessions.slice(-MAX_DEVICE_SESSIONS);
  writeAuthConfigFile(cfg);
  return rawToken;
}

export function verifyPasswordAndCreateToken(
  inputPassword: string,
  meta?: { userAgent?: string; ip?: string }
): string | null {
  const cfg = readAuthConfigFile();
  const { valid, needsScryptUpgrade } = verifyStoredPassword(inputPassword, cfg.passwordHash);
  if (!valid) {
    return null;
  }

  // Transparently upgrade legacy unsalted SHA-256 hash to salted scrypt while preserving active sessions
  if (needsScryptUpgrade) {
    if (!cfg.sessionBinding) {
      cfg.sessionBinding = cfg.passwordHash;
    }
    cfg.passwordHash = hashPasswordScrypt(inputPassword);
    console.log('[Auth] Transparently upgraded legacy SHA-256 password hash to salted scrypt.');
  }

  return issueDeviceSessionToken(cfg, meta);
}

export function verifySessionToken(token: string | undefined | null): boolean {
  const cfg = readAuthConfigFile();
  if (!cfg.authEnabled) return true;
  if (!token || typeof token !== 'string' || token.length > 256) return false;

  // 1. Per-device revocable session token (s1.<hex>)
  if (token.startsWith('s1.') && Array.isArray(cfg.sessions) && cfg.sessions.length > 0) {
    const actualHashBuf = Buffer.from(hashOpaqueToken(token), 'utf8');
    for (const s of cfg.sessions) {
      const storedBuf = Buffer.from(s.tokenHash, 'utf8');
      if (actualHashBuf.length === storedBuf.length && crypto.timingSafeEqual(actualHashBuf, storedBuf)) {
        return true;
      }
    }
    return false;
  }

  // 2. Legacy shared session token compatibility (auto-invalidated on password change)
  const expectedBuf = cachedAuthState!.expectedTokenBuf;
  const actualBuf = Buffer.from(token, 'utf-8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifyLocalApiKey(candidate: string | undefined | null): boolean {
  if (!candidate || typeof candidate !== 'string' || candidate.length > 256) return false;
  const cfg = readAuthConfigFile();
  if (!cfg.localApiKey) return false;
  const expectedBuf = Buffer.from(cfg.localApiKey, 'utf8');
  const actualBuf = Buffer.from(candidate.trim(), 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function revokeSessionToken(token: string | undefined | null): boolean {
  if (!token || !token.startsWith('s1.')) return false;
  const cfg = readAuthConfigFile();
  if (!Array.isArray(cfg.sessions) || cfg.sessions.length === 0) return false;
  const targetHash = hashOpaqueToken(token);
  const next = cfg.sessions.filter((s) => s.tokenHash !== targetHash);
  if (next.length === cfg.sessions.length) return false;
  cfg.sessions = next;
  writeAuthConfigFile(cfg);
  return true;
}

export function listDeviceSessions(currentToken?: string | null): PublicDeviceSession[] {
  const cfg = readAuthConfigFile();
  const currentHash = currentToken && currentToken.startsWith('s1.') ? hashOpaqueToken(currentToken) : null;
  return (cfg.sessions || []).map((s) => ({
    id: s.id,
    label: s.label,
    ip: s.ip,
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    isCurrent: currentHash !== null && s.tokenHash === currentHash,
  }));
}

export function revokeDeviceSessionById(sessionId: string): boolean {
  const cfg = readAuthConfigFile();
  if (!Array.isArray(cfg.sessions) || cfg.sessions.length === 0) return false;
  const next = cfg.sessions.filter((s) => s.id !== sessionId);
  if (next.length === cfg.sessions.length) return false;
  cfg.sessions = next;
  writeAuthConfigFile(cfg);
  return true;
}

export function completeInitialAuthSetup(options: {
  authEnabled: boolean;
  newPassword?: string;
  hint?: string;
  userAgent?: string;
  ip?: string;
  locale?: ServerLocale;
}): { authEnabled: boolean; hint: string; newToken: string } {
  const locale: ServerLocale = options.locale ?? 'en';
  const cfg = readAuthConfigFile();
  if (!cfg.needsInitialSetup) {
    throw new Error(
      pickLocale(locale, '初期セットアップはすでに完了しています', 'Initial setup is already complete')
    );
  }
  const trimmedPwd = typeof options.newPassword === 'string' ? options.newPassword.trim() : '';
  if (options.authEnabled && trimmedPwd.length < 4) {
    throw new Error(
      pickLocale(
        locale,
        'パスワードは4文字以上で設定してください',
        'Password must be at least 4 characters'
      )
    );
  }

  cfg.authEnabled = options.authEnabled;
  cfg.needsInitialSetup = false;
  cfg.hasUserPassword = Boolean(options.authEnabled);
  cfg.passwordHash = hashPasswordScrypt(
    options.authEnabled ? trimmedPwd : crypto.randomBytes(24).toString('hex')
  );
  cfg.secret = crypto.randomBytes(32).toString('hex');
  cfg.sessionBinding = crypto.randomBytes(32).toString('hex');
  cfg.sessions = [];
  cfg.hint =
    typeof options.hint === 'string' && options.hint.trim().length > 0
      ? options.hint.trim()
      : options.authEnabled
        ? 'Custom password configured'
        : 'Local only (auth disabled)';

  const newToken = issueDeviceSessionToken(cfg, {
    userAgent: options.userAgent,
    ip: options.ip,
  });
  return {
    authEnabled: cfg.authEnabled,
    hint: localizeAuthHint(cfg.hint, locale),
    newToken,
  };
}

function hasValidDeviceSessionInConfig(cfg: AuthConfigFile, token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string' || !token.startsWith('s1.') || !Array.isArray(cfg.sessions)) {
    return false;
  }
  const actualHashBuf = Buffer.from(hashOpaqueToken(token), 'utf8');
  for (const s of cfg.sessions) {
    const storedBuf = Buffer.from(s.tokenHash, 'utf8');
    if (actualHashBuf.length === storedBuf.length && crypto.timingSafeEqual(actualHashBuf, storedBuf)) {
      return true;
    }
  }
  return false;
}

export function updateAuthSettings(options: {
  authEnabled?: boolean;
  newPassword?: string;
  hint?: string;
  userAgent?: string;
  ip?: string;
  currentToken?: string | null;
  locale?: ServerLocale;
}): { authEnabled: boolean; hint: string; newToken: string } {
  const locale: ServerLocale = options.locale ?? 'en';
  const cfg = readAuthConfigFile();

  const hasPasswordInput =
    typeof options.newPassword === 'string' && options.newPassword.length > 0;
  const trimmedPwd = hasPasswordInput ? options.newPassword!.trim() : '';
  if (hasPasswordInput && trimmedPwd.length < 4) {
    throw new Error(
      pickLocale(
        locale,
        'パスワードは4文字以上で設定してください',
        'Password must be at least 4 characters'
      )
    );
  }

  const nextAuthEnabled =
    typeof options.authEnabled === 'boolean' ? options.authEnabled : cfg.authEnabled;
  const alreadyHasUserPassword =
    cfg.hasUserPassword !== undefined
      ? Boolean(cfg.hasUserPassword)
      : !cfg.needsInitialSetup &&
        !(
          !cfg.authEnabled &&
          (cfg.hint === 'Local only (auth disabled)' || cfg.hint === 'ローカル専用（認証無効）')
        );

  if (nextAuthEnabled && !hasPasswordInput && !alreadyHasUserPassword) {
    throw new Error(
      pickLocale(
        locale,
        '認証を有効にするには4文字以上のパスワードを設定してください',
        'Password must be at least 4 characters to enable authentication'
      )
    );
  }

  let rotatedPassword = false;
  if (typeof options.authEnabled === 'boolean') {
    cfg.authEnabled = options.authEnabled;
    cfg.needsInitialSetup = false;
  }
  if (hasPasswordInput) {
    cfg.passwordHash = hashPasswordScrypt(trimmedPwd);
    cfg.hasUserPassword = true;
    cfg.secret = crypto.randomBytes(32).toString('hex');
    cfg.sessionBinding = crypto.randomBytes(32).toString('hex');
    cfg.sessions = []; // Revoke all other devices immediately upon password change
    cfg.needsInitialSetup = false;
    rotatedPassword = true;
    if (options.hint === undefined) {
      cfg.hint = 'Custom password configured';
    }
  }
  if (options.hint !== undefined) {
    cfg.hint = options.hint;
  }

  let newToken: string;
  if (rotatedPassword) {
    newToken = issueDeviceSessionToken(cfg, { userAgent: options.userAgent, ip: options.ip });
  } else if (hasValidDeviceSessionInConfig(cfg, options.currentToken)) {
    writeAuthConfigFile(cfg);
    newToken = options.currentToken!;
  } else if (cfg.authEnabled) {
    newToken = issueDeviceSessionToken(cfg, { userAgent: options.userAgent, ip: options.ip });
  } else {
    writeAuthConfigFile(cfg);
    newToken = options.currentToken || '';
  }

  return {
    authEnabled: cfg.authEnabled,
    hint: localizeAuthHint(cfg.hint, locale),
    newToken,
  };
}
