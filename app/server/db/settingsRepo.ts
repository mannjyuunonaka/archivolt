import type Database from 'better-sqlite3';

export interface UploadDefaultFolders {
  defaultFolderId: number | null;
  imageFolderId: number | null;
  videoFolderId: number | null;
  pdfFolderId: number | null;
}

export interface AiAutoConfig {
  enabled: boolean;
  triggerOnIngest: boolean;
  periodicEnabled: boolean;
  intervalMinutes: number;
  chunkDelayMs: number;
  maxImagesPerAutoCycle: number;
  debounceMs: number;
}

const DEFAULT_AI_AUTO_CONFIG: AiAutoConfig = {
  enabled: true,
  triggerOnIngest: true,
  periodicEnabled: true,
  intervalMinutes: 10,
  chunkDelayMs: 180,
  maxImagesPerAutoCycle: 400,
  debounceMs: 6000,
};

export function getUploadDefaultFoldersWithDb(db: Database.Database): UploadDefaultFolders {
  const enabledFolders = db
    .prepare(
      'SELECT id, name, path, is_default_inbox FROM watched_folders WHERE enabled = 1 ORDER BY id ASC'
    )
    .all() as Array<{ id: number; name: string; path: string; is_default_inbox: number }>;

  const validIds = new Set(enabledFolders.map((f) => f.id));
  const fallbackInbox =
    enabledFolders.find((f) => f.is_default_inbox === 1)?.id ?? enabledFolders[0]?.id ?? null;

  let stored: Partial<UploadDefaultFolders> | null = null;
  try {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'upload_defaults'")
      .get() as { value?: string } | undefined;
    if (row?.value) {
      stored = JSON.parse(row.value) as Partial<UploadDefaultFolders>;
    }
  } catch {
    stored = null;
  }

  const pickValid = (id: unknown): number | null => {
    const num = typeof id === 'number' ? id : Number(id);
    return Number.isInteger(num) && num > 0 && validIds.has(num) ? num : null;
  };

  if (stored) {
    return {
      defaultFolderId: pickValid(stored.defaultFolderId) ?? fallbackInbox,
      imageFolderId: pickValid(stored.imageFolderId),
      videoFolderId: pickValid(stored.videoFolderId),
      pdfFolderId: pickValid(stored.pdfFolderId),
    };
  }

  const detectedPdfFolder = enabledFolders.find(
    (f) =>
      f.name.trim().toLowerCase() === 'pdf' ||
      f.path.replace(/\\/g, '/').toLowerCase().endsWith('/pdf')
  );

  return {
    defaultFolderId: fallbackInbox,
    imageFolderId: null,
    videoFolderId: null,
    pdfFolderId: detectedPdfFolder ? detectedPdfFolder.id : null,
  };
}

export function saveUploadDefaultFoldersWithDb(
  db: Database.Database,
  next: Partial<UploadDefaultFolders>
): UploadDefaultFolders {
  const enabledFolders = db
    .prepare('SELECT id, is_default_inbox FROM watched_folders WHERE enabled = 1 ORDER BY id ASC')
    .all() as Array<{ id: number; is_default_inbox: number }>;
  const validIds = new Set(enabledFolders.map((f) => f.id));
  const current = getUploadDefaultFoldersWithDb(db);

  const normalizeId = (val: unknown, fallback: number | null): number | null => {
    if (val === undefined) return fallback;
    if (val === null || val === '') return null;
    const num = Number(val);
    return Number.isInteger(num) && num > 0 && validIds.has(num) ? num : null;
  };

  const merged: UploadDefaultFolders = {
    defaultFolderId:
      normalizeId(next.defaultFolderId, current.defaultFolderId) ??
      current.defaultFolderId ??
      enabledFolders[0]?.id ??
      null,
    imageFolderId: normalizeId(next.imageFolderId, current.imageFolderId),
    videoFolderId: normalizeId(next.videoFolderId, current.videoFolderId),
    pdfFolderId: normalizeId(next.pdfFolderId, current.pdfFolderId),
  };

  const tx = db.transaction(() => {
    if (merged.defaultFolderId !== null) {
      db.prepare(
        'UPDATE watched_folders SET is_default_inbox = CASE WHEN id = ? THEN 1 ELSE 0 END'
      ).run(merged.defaultFolderId);
    }
    db.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES ('upload_defaults', ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = datetime('now')
    `).run(JSON.stringify(merged));
  });
  tx();

  return getUploadDefaultFoldersWithDb(db);
}

function sanitizeAiAutoConfig(
  raw: Partial<AiAutoConfig> | null | undefined,
  base = DEFAULT_AI_AUTO_CONFIG
): AiAutoConfig {
  const clampInt = (val: unknown, fallback: number, min: number, max: number): number => {
    const num = Number(val);
    return Number.isFinite(num) ? Math.max(min, Math.min(max, Math.round(num))) : fallback;
  };
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : base.enabled,
    triggerOnIngest:
      typeof raw?.triggerOnIngest === 'boolean' ? raw.triggerOnIngest : base.triggerOnIngest,
    periodicEnabled:
      typeof raw?.periodicEnabled === 'boolean' ? raw.periodicEnabled : base.periodicEnabled,
    intervalMinutes: clampInt(raw?.intervalMinutes, base.intervalMinutes, 5, 120),
    chunkDelayMs: clampInt(raw?.chunkDelayMs, base.chunkDelayMs, 50, 1000),
    maxImagesPerAutoCycle: clampInt(
      raw?.maxImagesPerAutoCycle,
      base.maxImagesPerAutoCycle,
      50,
      2000
    ),
    debounceMs: clampInt(raw?.debounceMs, base.debounceMs, 2000, 30000),
  };
}

export function getAiAutoConfigWithDb(db: Database.Database): AiAutoConfig {
  try {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'ai_auto_config'")
      .get() as { value?: string } | undefined;
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Partial<AiAutoConfig>;
      return sanitizeAiAutoConfig(parsed, DEFAULT_AI_AUTO_CONFIG);
    }
  } catch {
    // Fallback to safe defaults
  }
  return { ...DEFAULT_AI_AUTO_CONFIG };
}

export function saveAiAutoConfigWithDb(
  db: Database.Database,
  patch: Partial<AiAutoConfig>
): AiAutoConfig {
  const current = getAiAutoConfigWithDb(db);
  const merged = sanitizeAiAutoConfig(patch, current);
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES ('ai_auto_config', ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now')
  `).run(JSON.stringify(merged));
  return getAiAutoConfigWithDb(db);
}
