# Security Policy

## Security Model

Archivolt is designed as a **local-first / LAN / Tailscale** personal archive server:

- **Password Authentication**: Passwords are hashed using `scrypt` (`N=16384, r=8, p=1`) with random salts and verified with constant-time comparison. Sessions use `HttpOnly`, `SameSite=Lax` cookies (`Secure` over HTTPS / reverse proxy).
- **First-Run Setup**: Fresh installations require setting a password from `localhost` (`127.0.0.1` / `::1`) via `/api/auth/setup`, or supplying `MEDIA_PASSWORD` via environment variables. There is no hardcoded default login password.
- **Brute-Force Protection**: `/api/auth/login` rate-limits repeated failed attempts per IP.
- **Network Exposure**: Do **not** expose port `3000` directly to the public internet without a trusted VPN/reverse proxy (such as Tailscale Serve with HTTPS).

## Reporting a Vulnerability

If you discover a security issue (such as path traversal, authentication bypass, or XSS), please avoid posting exploit details on public issues if sensitive, or report clearly with reproduction steps so it can be patched in the next release.
