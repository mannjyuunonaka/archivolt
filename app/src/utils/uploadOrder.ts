export type UploadSortMode = 'date-asc' | 'name-asc' | 'date-desc' | 'name-desc' | 'original';
export type UploadTimestampDirection = 'asc' | 'desc';

export interface UploadOrderFileLike {
  name: string;
  lastModified?: number;
}

export interface PreparedUploadFile<T extends UploadOrderFileLike = File> {
  file: T;
  effectiveLastModifiedMs: number | null;
  preferClientLastModified: boolean;
}

export interface UploadOrderPreferences {
  sortMode: UploadSortMode;
  stabilizeTimestamps: boolean;
  timestampDirection: UploadTimestampDirection;
}

export const UPLOAD_ORDER_PREFS_STORAGE_KEY = 'archivolt_upload_order_prefs_v1';

export const DEFAULT_UPLOAD_ORDER_PREFS: UploadOrderPreferences = {
  sortMode: 'date-asc',
  stabilizeTimestamps: true,
  timestampDirection: 'asc',
};

const VALID_SORT_MODES = new Set<UploadSortMode>([
  'date-asc',
  'name-asc',
  'date-desc',
  'name-desc',
  'original',
]);

export function normalizeUploadOrderPrefs(raw: unknown): UploadOrderPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_UPLOAD_ORDER_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  const sortMode: UploadSortMode =
    typeof obj.sortMode === 'string' && VALID_SORT_MODES.has(obj.sortMode as UploadSortMode)
      ? (obj.sortMode as UploadSortMode)
      : DEFAULT_UPLOAD_ORDER_PREFS.sortMode;
  const stabilizeTimestamps =
    typeof obj.stabilizeTimestamps === 'boolean'
      ? obj.stabilizeTimestamps
      : DEFAULT_UPLOAD_ORDER_PREFS.stabilizeTimestamps;
  const timestampDirection: UploadTimestampDirection =
    obj.timestampDirection === 'asc' || obj.timestampDirection === 'desc'
      ? obj.timestampDirection
      : DEFAULT_UPLOAD_ORDER_PREFS.timestampDirection;
  return {
    sortMode,
    stabilizeTimestamps,
    timestampDirection,
  };
}

export function readStoredUploadOrderPrefs(): UploadOrderPreferences {
  if (typeof window === 'undefined') {
    return normalizeUploadOrderPrefs(null);
  }
  try {
    const raw = window.localStorage.getItem(UPLOAD_ORDER_PREFS_STORAGE_KEY);
    if (!raw) return normalizeUploadOrderPrefs(null);
    return normalizeUploadOrderPrefs(JSON.parse(raw));
  } catch {
    return normalizeUploadOrderPrefs(null);
  }
}

export function writeStoredUploadOrderPrefs(prefs: UploadOrderPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      UPLOAD_ORDER_PREFS_STORAGE_KEY,
      JSON.stringify(normalizeUploadOrderPrefs(prefs))
    );
  } catch {
    // ignore storage quota errors
  }
}

const MIN_VALID_TIMESTAMP_MS = Date.UTC(1975, 0, 1);

export function compareFilenamesNatural(a: string, b: string, locale?: string): number {
  const safeLocale = locale || undefined;
  try {
    const primary = a.localeCompare(b, safeLocale, {
      numeric: true,
      sensitivity: 'base',
    });
    if (primary !== 0) return primary;
    const secondary = a.localeCompare(b, safeLocale, { numeric: true });
    if (secondary !== 0) return secondary;
  } catch {
    const primary = a.localeCompare(b, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    if (primary !== 0) return primary;
    const secondary = a.localeCompare(b, undefined, { numeric: true });
    if (secondary !== 0) return secondary;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function getValidFileLastModifiedMs(file: UploadOrderFileLike): number | null {
  if (
    typeof file.lastModified === 'number' &&
    Number.isFinite(file.lastModified) &&
    file.lastModified >= MIN_VALID_TIMESTAMP_MS
  ) {
    return Math.floor(file.lastModified);
  }
  return null;
}

export function sortUploadFiles<T extends UploadOrderFileLike>(
  files: readonly T[],
  sortMode: UploadSortMode = 'date-asc',
  locale?: string
): T[] {
  if (sortMode === 'original' || files.length <= 1) {
    return [...files];
  }

  const decorated = files.map((file, idx) => ({
    file,
    idx,
    ms: getValidFileLastModifiedMs(file),
  }));

  decorated.sort((a, b) => {
    switch (sortMode) {
      case 'date-asc': {
        if (a.ms !== b.ms) {
          if (a.ms === null) return 1;
          if (b.ms === null) return -1;
          return a.ms - b.ms;
        }
        const nameCmp = compareFilenamesNatural(a.file.name, b.file.name, locale);
        return nameCmp !== 0 ? nameCmp : a.idx - b.idx;
      }
      case 'date-desc': {
        if (a.ms !== b.ms) {
          if (a.ms === null) return 1;
          if (b.ms === null) return -1;
          return b.ms - a.ms;
        }
        const nameCmp = compareFilenamesNatural(b.file.name, a.file.name, locale);
        return nameCmp !== 0 ? nameCmp : a.idx - b.idx;
      }
      case 'name-asc': {
        const nameCmp = compareFilenamesNatural(a.file.name, b.file.name, locale);
        if (nameCmp !== 0) return nameCmp;
        if (a.ms !== b.ms) {
          if (a.ms === null) return 1;
          if (b.ms === null) return -1;
          return a.ms - b.ms;
        }
        return a.idx - b.idx;
      }
      case 'name-desc': {
        const nameCmp = compareFilenamesNatural(b.file.name, a.file.name, locale);
        if (nameCmp !== 0) return nameCmp;
        if (a.ms !== b.ms) {
          if (a.ms === null) return 1;
          if (b.ms === null) return -1;
          return b.ms - a.ms;
        }
        return a.idx - b.idx;
      }
      default:
        return a.idx - b.idx;
    }
  });

  return decorated.map((item) => item.file);
}

export function prepareUploadBatch<T extends UploadOrderFileLike>(
  files: readonly T[],
  options: {
    sortMode?: UploadSortMode;
    stabilizeTimestamps?: boolean;
    timestampDirection?: UploadTimestampDirection;
    locale?: string;
    nowMs?: number;
  } = {}
): PreparedUploadFile<T>[] {
  const {
    sortMode = 'date-asc',
    stabilizeTimestamps = true,
    timestampDirection = 'asc',
    locale,
    nowMs = Date.now(),
  } = options;

  const ordered = sortUploadFiles(files, sortMode, locale);

  if (!stabilizeTimestamps || ordered.length <= 1) {
    return ordered.map((file) => ({
      file,
      effectiveLastModifiedMs: getValidFileLastModifiedMs(file),
      preferClientLastModified: false,
    }));
  }

  const rawMs = ordered.map(getValidFileLastModifiedMs);
  let minValidMs: number | null = null;
  let maxValidMs: number | null = null;
  for (let i = 0; i < rawMs.length; i++) {
    const ms = rawMs[i];
    if (ms === null) continue;
    if (minValidMs === null || ms < minValidMs) minValidMs = ms;
    if (maxValidMs === null || ms > maxValidMs) maxValidMs = ms;
  }
  const safeNow = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
  const effective = new Array<number>(ordered.length);

  if (timestampDirection !== 'desc') {
    const fallbackBase =
      minValidMs !== null ? minValidMs : safeNow - (ordered.length - 1);
    effective[0] = rawMs[0] ?? fallbackBase;
    for (let i = 1; i < ordered.length; i++) {
      const cand = rawMs[i];
      effective[i] = cand !== null ? Math.max(cand, effective[i - 1] + 1) : effective[i - 1] + 1;
    }
    const maxRaw = maxValidMs !== null ? maxValidMs : safeNow;
    const ceiling = Math.max(safeNow, maxRaw);
    const overflow = effective[ordered.length - 1] - ceiling;
    if (overflow > 0) {
      for (let i = 0; i < effective.length; i++) {
        effective[i] -= overflow;
      }
    }
  } else {
    let isAllValidNonIncreasing = rawMs.every((m) => m !== null);
    if (isAllValidNonIncreasing) {
      for (let i = 1; i < rawMs.length; i++) {
        if (rawMs[i]! > rawMs[i - 1]!) {
          isAllValidNonIncreasing = false;
          break;
        }
      }
    }

    if (isAllValidNonIncreasing) {
      effective[0] = rawMs[0]!;
      for (let i = 1; i < ordered.length; i++) {
        effective[i] = Math.min(rawMs[i]!, effective[i - 1] - 1);
      }
    } else {
      const anchor = maxValidMs !== null ? maxValidMs : safeNow;
      for (let i = 0; i < ordered.length; i++) {
        effective[i] = anchor - i;
      }
    }
  }

  return ordered.map((file, i) => ({
    file,
    effectiveLastModifiedMs: effective[i],
    preferClientLastModified: true,
  }));
}
