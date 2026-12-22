import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  initDatabase,
  getAuthConfig,
  completeInitialAuthSetup,
  verifyPasswordAndCreateToken,
  verifySessionToken,
  listDeviceSessions,
  revokeDeviceSessionById,
  revokeSessionToken,
  updateAuthSettings,
} from '../db.ts';
import { ensureDirectories } from '../paths.ts';
import systemRouter, { extractTokenFromReq } from '../routes/system.ts';

describe('Authentication, Device Sessions & Brute-Force Protection', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    const app = express();
    app.use((_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; frame-ancestors 'none'"
      );
      next();
    });
    app.use(express.json());

    // Simulate auth gate for protected route
    app.get('/api/protected-ping', (req, res) => {
      const cfg = getAuthConfig();
      if (cfg.authEnabled) {
        const token = extractTokenFromReq(req);
        if (!verifySessionToken(token)) {
          res.status(401).json({ error: 'Unauthorized' });
          return;
        }
      }
      res.json({ ok: true });
    });

    app.use('/api', systemRouter);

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

  it('completes initial password setup and enforces 401 on unauthenticated requests + CSP headers', async () => {
    const initialCfg = getAuthConfig();
    expect(initialCfg.needsInitialSetup).toBe(true);

    const setupResult = completeInitialAuthSetup({
      authEnabled: true,
      newPassword: 'CorrectHorseBatteryStaple!42',
      hint: 'xkcd',
      userAgent: 'Vitest/1.0',
      ip: '127.0.0.1',
    });

    expect(setupResult.authEnabled).toBe(true);
    expect(setupResult.newToken.startsWith('s1.')).toBe(true);
    expect(verifySessionToken(setupResult.newToken)).toBe(true);

    // Unauthenticated call must fail with 401 and carry security headers
    const unauthRes = await fetch(`${baseUrl}/api/protected-ping`);
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(unauthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(unauthRes.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");

    // Authenticated call via Bearer token succeeds
    const authBearerRes = await fetch(`${baseUrl}/api/protected-ping`, {
      headers: { Authorization: `Bearer ${setupResult.newToken}` },
    });
    expect(authBearerRes.status).toBe(200);

    // Authenticated call via HttpOnly cookie succeeds
    const authCookieRes = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Cookie: `mm_session=${encodeURIComponent(setupResult.newToken)}` },
    });
    expect(authCookieRes.status).toBe(200);
    const statusJson = (await authCookieRes.json()) as {
      authEnabled: boolean;
      authenticated: boolean;
      hint: string;
    };
    expect(statusJson.authEnabled).toBe(true);
    expect(statusJson.authenticated).toBe(true);
    expect(statusJson.hint).toBe('xkcd');
  });

  it('manages multi-device s1.* sessions and revokes individual tokens cleanly', () => {
    const ipadToken = verifyPasswordAndCreateToken('CorrectHorseBatteryStaple!42', {
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
      ip: '100.64.1.20',
    });
    expect(ipadToken).not.toBeNull();
    expect(ipadToken!.startsWith('s1.')).toBe(true);

    const sessions = listDeviceSessions(ipadToken);
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const currentSession = sessions.find((s) => s.isCurrent);
    expect(currentSession).toBeDefined();

    // Revoke iPad session by sessionId
    const revoked = revokeDeviceSessionById(currentSession!.id);
    expect(revoked).toBe(true);
    expect(verifySessionToken(ipadToken)).toBe(false);

    // Create & revoke via revokeSessionToken
    const tempToken = verifyPasswordAndCreateToken('CorrectHorseBatteryStaple!42', {
      userAgent: 'DesktopChrome',
      ip: '127.0.0.1',
    });
    expect(verifySessionToken(tempToken)).toBe(true);
    revokeSessionToken(tempToken);
    expect(verifySessionToken(tempToken)).toBe(false);
  });

  it('locks out brute-force login attempts after 5 consecutive failures with HTTP 429', async () => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: `wrong-pass-${attempt}` }),
      });
      expect(res.status).toBe(401);
    }

    // 5th failure triggers 429 lockout with Retry-After header
    const fifthRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-pass-5' }),
    });
    expect(fifthRes.status).toBe(429);
    expect(Number(fifthRes.headers.get('retry-after'))).toBeGreaterThan(0);

    // Updating auth settings still works directly via store
    const updated = updateAuthSettings({
      authEnabled: false,
    });
    expect(updated.authEnabled).toBe(false);
  });
});
