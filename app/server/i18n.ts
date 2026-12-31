export type ServerLocale = 'en' | 'ja';

export interface LocalizedText {
  ja: string;
  en: string;
}

export type LocalizableText = string | LocalizedText;

interface RequestLike {
  headers?: Record<string, string | string[] | undefined>;
}

function normalizeLocaleToken(raw: string | undefined | null): ServerLocale | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'ja' || cleaned.startsWith('ja-') || cleaned.startsWith('ja_')) {
    return 'ja';
  }
  if (cleaned === 'en' || cleaned.startsWith('en-') || cleaned.startsWith('en_')) {
    return 'en';
  }
  return null;
}

function getHeaderValue(
  req: RequestLike | undefined,
  headerName: string
): string | undefined {
  const val = req?.headers?.[headerName];
  if (Array.isArray(val)) return val[0];
  return val;
}

function parseCookieLocale(cookieHeader: string | undefined): ServerLocale | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === 'archivolt_lang') {
      try {
        const value = decodeURIComponent(part.slice(eqIdx + 1).trim());
        return normalizeLocaleToken(value);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function parseAcceptLanguageLocale(header: string | undefined): ServerLocale | null {
  if (!header) return null;
  const candidates = header
    .split(',')
    .map((entry) => {
      const [tag, ...params] = entry.trim().split(';');
      let q = 1;
      for (const param of params) {
        const m = /^q=([0-9.]+)$/i.exec(param.trim());
        if (m) q = Number(m[1]);
      }
      return { tag: tag?.trim() || '', q: Number.isFinite(q) ? q : 0 };
    })
    .filter((c) => c.tag.length > 0 && c.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const c of candidates) {
    const norm = normalizeLocaleToken(c.tag);
    if (norm) return norm;
  }
  return null;
}

export function getDefaultServerLocale(): ServerLocale {
  return process.env.ARCHIVOLT_LOCALE?.trim().toLowerCase() === 'ja' ? 'ja' : 'en';
}

export function resolveRequestLocale(req?: RequestLike): ServerLocale {
  const explicitHeader = normalizeLocaleToken(getHeaderValue(req, 'x-archivolt-lang'));
  if (explicitHeader) return explicitHeader;

  const cookieLocale = parseCookieLocale(getHeaderValue(req, 'cookie'));
  if (cookieLocale) return cookieLocale;

  const acceptLocale = parseAcceptLanguageLocale(getHeaderValue(req, 'accept-language'));
  if (acceptLocale) return acceptLocale;

  return getDefaultServerLocale();
}

export function pickLocale(locale: ServerLocale, ja: string, en: string): string {
  return locale === 'ja' ? ja : en;
}

export function lText(ja: string, en: string): LocalizedText {
  return { ja, en };
}

export function resolveLocalizedText(value: LocalizableText, locale: ServerLocale): string {
  if (typeof value === 'string') return value;
  return locale === 'ja' ? value.ja : value.en;
}

export function formatServerUptime(seconds: number, locale: ServerLocale): string {
  const safe = Math.max(0, Math.floor(seconds));
  const d = Math.floor(safe / 86400);
  const h = Math.floor((safe % 86400) / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (locale === 'ja') {
    if (d > 0) return `${d}日 ${h}時間 ${m}分`;
    if (h > 0) return `${h}時間 ${m}分 ${s}秒`;
    if (m > 0) return `${m}分 ${s}秒`;
    return `${s}秒`;
  }
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
