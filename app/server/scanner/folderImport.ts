import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { db } from '../db.ts';
import {
  ICLOUD_PHOTOS_DIR,
  JELLYFIN_VIDEOS_DIR,
  INBOX_DIR,
  resolvePortableFolderPath,
  toPortableFolderPath,
  normalizeSlashes,
} from '../paths.ts';
import { runFfmpegToTempFile } from './mediaProbe.ts';
import { scanAllWatchedFolders } from './ingester.ts';
import { getDefaultServerLocale, pickLocale } from '../i18n.ts';

/**
 * Generates initial demo images and sample video ONLY if the library is completely empty.
 */
export async function generateDemoMediaIfEmpty(): Promise<void> {
  const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM files').get() as { cnt: number })
    .cnt;
  if (existingCount > 0) return;

  console.log('[DemoSeed] Generating initial sample images and video for prototype verification...');

  const locale = getDefaultServerLocale();
  const L = (ja: string, en: string) => pickLocale(locale, ja, en);

  const folderCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM watched_folders').get() as { cnt: number }
  ).cnt;
  if (folderCount === 0) {
    const insertFolder = db.prepare(
      'INSERT OR IGNORE INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, ?, 1)'
    );
    insertFolder.run(L('インボックス (Upload)', 'Inbox (Upload)'), toPortableFolderPath(INBOX_DIR), 1);
    insertFolder.run(L('サンプル写真', 'Sample Photos'), toPortableFolderPath(ICLOUD_PHOTOS_DIR), 0);
    insertFolder.run(L('サンプル動画', 'Sample Videos'), toPortableFolderPath(JELLYFIN_VIDEOS_DIR), 0);
  }

  const tagFavorite = L('お気に入り', 'Favorite');
  const tagSample = L('サンプル', 'Sample');
  const tagSampleVideo = L('サンプル動画', 'Sample Video');
  const tagNight = L('夜景', 'Night View');
  const tagNature = L('自然・空', 'Nature & Sky');
  const tagIndoor = L('室内', 'Indoor');
  const tagPortrait = L('人物・ポートレート', 'Portrait');
  const tagCafe = L('料理・カフェ', 'Food & Cafe');
  const tagLater = L('あとで整理', 'Sort Later');
  const tagLandscape = L('風景', 'Landscape');
  const tagArch = L('建築', 'Architecture');

  const existingTagCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM tags').get() as { cnt: number }
  ).cnt;
  if (existingTagCount === 0) {
    const insertTag = db.prepare(
      'INSERT INTO tags (name, parent_id, color, is_pinned, sort_order, hide_unclassified_badge) VALUES (?, ?, ?, ?, ?, 1)'
    );
    const seedTags: Array<{ name: string; color: string; pinned: number; order: number }> = [
      { name: tagFavorite, color: '#f59e0b', pinned: 1, order: 10 },
      { name: tagSample, color: '#3b82f6', pinned: 1, order: 20 },
      { name: tagSampleVideo, color: '#8b5cf6', pinned: 1, order: 30 },
      { name: tagNight, color: '#6366f1', pinned: 0, order: 40 },
      { name: tagNature, color: '#10b981', pinned: 0, order: 50 },
      { name: tagIndoor, color: '#14b8a6', pinned: 0, order: 60 },
      { name: tagPortrait, color: '#ec4899', pinned: 0, order: 70 },
      { name: tagCafe, color: '#f97316', pinned: 0, order: 80 },
      { name: tagLater, color: '#64748b', pinned: 1, order: 90 },
    ];
    for (const t of seedTags) {
      insertTag.run(t.name, null, t.color, t.pinned, t.order);
    }
    const sampleParent = db
      .prepare('SELECT id FROM tags WHERE name = ? LIMIT 1')
      .get(tagSample) as { id: number } | undefined;
    if (sampleParent) {
      insertTag.run(tagLandscape, sampleParent.id, '#0ea5e9', 0, 10);
      insertTag.run(tagArch, sampleParent.id, '#94a3b8', 0, 20);
    }
  }

  const sampleItems = [
    {
      name: 'tokyo_night_skyline.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1600,
      h: 1000,
      c1: '#0f172a',
      c2: '#1d4ed8',
      accent: '#38bdf8',
      title: 'Tokyo Night Skyline',
      subtitle: 'Archivolt Sample • 16:10 Landscape',
      tagNames: [tagFavorite, tagNight, tagSample],
    },
    {
      name: 'minimal_architectural_interior.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1200,
      h: 1500,
      c1: '#18181b',
      c2: '#3f3f46',
      accent: '#f59e0b',
      title: 'Warm Minimalist Interior',
      subtitle: 'Archivolt Sample • 4:5 Portrait',
      tagNames: [tagIndoor, tagSample],
    },
    {
      name: 'alpine_aurora_peaks.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1800,
      h: 1012,
      c1: '#064e3b',
      c2: '#0f766e',
      accent: '#34d399',
      title: 'Aurora Mountain Peaks',
      subtitle: 'Archivolt Sample • 16:9 Wide',
      tagNames: [tagFavorite, tagNature, tagSample],
    },
    {
      name: 'portrait_studio_lighting.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1080,
      h: 1440,
      c1: '#2e1065',
      c2: '#6d28d9',
      accent: '#c084fc',
      title: 'Studio Portrait Session',
      subtitle: 'Archivolt Sample • 3:4 Portrait',
      tagNames: [tagPortrait, tagIndoor, tagSample],
    },
    {
      name: 'specialty_latte_art.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1200,
      h: 1200,
      c1: '#451a03',
      c2: '#78350f',
      accent: '#fb923c',
      title: 'Morning Espresso &amp; Latte',
      subtitle: 'Archivolt Sample • 1:1 Square',
      tagNames: [tagCafe, tagSample],
    },
    {
      name: 'cyberpunk_alley_rain.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1000,
      h: 1600,
      c1: '#1e1b4b',
      c2: '#701a75',
      accent: '#f472b6',
      title: 'Neon Rain Reflections',
      subtitle: 'Archivolt Sample • 10:16 Vertical',
      tagNames: [tagFavorite, tagNight, tagLater],
    },
    {
      name: 'untagged_sunset_horizon.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1600,
      h: 1066,
      c1: '#4c0519',
      c2: '#9f1239',
      accent: '#fda4af',
      title: 'Golden Horizon (Untagged Sample)',
      subtitle: 'Untagged Filter Test Image',
      tagNames: [],
    },
  ];

  for (const item of sampleItems) {
    const svg = `
      <svg width="${item.w}" height="${item.h}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="${item.c1}"/>
            <stop offset="100%" stop-color="${item.c2}"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#bg)"/>
        <circle cx="${Math.round(item.w * 0.78)}" cy="${Math.round(item.h * 0.25)}" r="${Math.round(Math.min(item.w, item.h) * 0.16)}" fill="${item.accent}" opacity="0.22"/>
        <circle cx="${Math.round(item.w * 0.22)}" cy="${Math.round(item.h * 0.75)}" r="${Math.round(Math.min(item.w, item.h) * 0.24)}" fill="${item.accent}" opacity="0.12"/>
        <rect x="60" y="${item.h - 220}" width="${item.w - 120}" height="160" rx="24" fill="#121214" opacity="0.65"/>
        <text x="100" y="${item.h - 145}" font-family="Segoe UI, sans-serif" font-size="44" font-weight="bold" fill="#ffffff">${item.title}</text>
        <text x="100" y="${item.h - 95}" font-family="Segoe UI, sans-serif" font-size="28" fill="${item.accent}">${item.subtitle} (${item.w}×${item.h})</text>
      </svg>
    `;
    const outPath = path.join(item.dir, item.name);
    const outBuf = await sharp(Buffer.from(svg), { failOn: 'none' }).webp({ quality: 88 }).toBuffer();
    await fs.promises.writeFile(outPath, outBuf);
  }

  const sampleVideoPath = path.join(JELLYFIN_VIDEOS_DIR, 'sample_cinematic_demo_1080p.mp4');
  try {
    await runFfmpegToTempFile(
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=30:duration=6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=6',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'ultrafast',
        '-c:a',
        'aac',
        '-shortest',
      ],
      sampleVideoPath,
      30000
    );
  } catch (err) {
    console.warn('[DemoSeed] Sample video generation skipped:', err);
  }

  await scanAllWatchedFolders();

  const allTags = db
    .prepare('SELECT id, name FROM tags')
    .all() as Array<{ id: number; name: string }>;
  const tagMap = new Map(allTags.map((t) => [t.name, t.id]));
  const insertFileTag = db.prepare(
    'INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)'
  );

  for (const item of sampleItems) {
    const fileRow = db
      .prepare('SELECT id FROM files WHERE filename = ?')
      .get(item.name) as { id: number } | undefined;
    if (fileRow) {
      for (const tName of item.tagNames) {
        const tid = tagMap.get(tName);
        if (tid) insertFileTag.run(fileRow.id, tid);
      }
    }
  }

  const videoRow = db
    .prepare('SELECT id FROM files WHERE filename = ?')
    .get('sample_cinematic_demo_1080p.mp4') as { id: number } | undefined;
  if (videoRow) {
    for (const tName of [tagFavorite, tagSampleVideo, tagNight]) {
      const tid = tagMap.get(tName);
      if (tid) insertFileTag.run(videoRow.id, tid);
    }
  }
}

const HIERARCHY_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#6366f1',
  '#14b8a6',
  '#f97316',
  '#84cc16',
];

function pickColorForSegment(segment: string, depth: number): string {
  let hash = depth * 31;
  for (let i = 0; i < segment.length; i++) {
    hash = (hash * 33 + segment.charCodeAt(i)) >>> 0;
  }
  return HIERARCHY_PALETTE[hash % HIERARCHY_PALETTE.length];
}

export interface FolderTagConversionOptions {
  folderId?: number | null;
  rootParentTagId?: number | null;
  attachMode?: 'leaf_only' | 'all_levels';
  includeRootFolderName?: boolean;
  dryRun?: boolean;
}

export interface FolderTagConversionResult {
  dryRun: boolean;
  scannedFilesCount: number;
  filesWithSubfoldersCount: number;
  createdTagsCount: number;
  taggedFilesCount: number;
  tagLinksCreated: number;
  hierarchyPaths: Array<{
    pathString: string;
    fileCount: number;
    newTagsInPath: string[];
  }>;
}

export async function convertFolderHierarchyToTags(
  options: FolderTagConversionOptions = {}
): Promise<FolderTagConversionResult> {
  const {
    folderId = null,
    rootParentTagId = null,
    attachMode = 'leaf_only',
    includeRootFolderName = false,
    dryRun = false,
  } = options;

  await scanAllWatchedFolders();

  const whereClauses = ['f.is_deleted = 0'];
  const params: (number | string)[] = [];
  if (folderId !== null && folderId !== undefined) {
    whereClauses.push('f.folder_id = ?');
    params.push(Number(folderId));
  }

  const files = db
    .prepare(`
      SELECT f.id, f.folder_id, f.relative_path, wf.name AS folder_name, wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE ${whereClauses.join(' AND ')}
    `)
    .all(...params) as Array<{
    id: number;
    folder_id: number | null;
    relative_path: string;
    folder_name: string | null;
    folder_path: string | null;
  }>;

  const existingTags = db
    .prepare('SELECT id, name, parent_id FROM tags')
    .all() as Array<{ id: number; name: string; parent_id: number | null }>;

  const tagLookup = new Map<string, number>();
  for (const t of existingTags) {
    tagLookup.set(`${t.parent_id ?? 'root'}:::${t.name.toLowerCase()}`, t.id);
  }

  let nextVirtualTagId = -1;
  let createdTagsCount = 0;
  let taggedFilesCount = 0;
  let tagLinksCreated = 0;
  let filesWithSubfoldersCount = 0;

  const pathSummaryMap = new Map<
    string,
    { pathString: string; fileCount: number; newTagsInPath: Set<string> }
  >();

  const insertTagStmt = db.prepare(`
    INSERT INTO tags (name, parent_id, color, is_pinned, sort_order, hide_unclassified_badge)
    VALUES (?, ?, ?, 0, 0, 1)
  `);
  const insertFileTagStmt = db.prepare(`
    INSERT OR IGNORE INTO file_tags (file_id, tag_id)
    VALUES (?, ?)
  `);

  const runConversion = () => {
    for (const file of files) {
      const normalizedRel = normalizeSlashes(file.relative_path);
      const dirPart = path.posix.dirname(normalizedRel);
      const rawSegments =
        dirPart === '.' || dirPart === ''
          ? []
          : dirPart.split('/').filter((s) => s.trim().length > 0);

      const segments: string[] = [];
      if (includeRootFolderName && file.folder_path) {
        const rootBase = path.basename(resolvePortableFolderPath(file.folder_path));
        if (rootBase) segments.push(rootBase);
      }
      segments.push(...rawSegments);

      if (segments.length === 0) {
        continue;
      }

      filesWithSubfoldersCount++;
      const pathString = segments.join(' > ');
      let summary = pathSummaryMap.get(pathString);
      if (!summary) {
        summary = { pathString, fileCount: 0, newTagsInPath: new Set() };
        pathSummaryMap.set(pathString, summary);
      }
      summary.fileCount++;

      let currentParentId: number | null = rootParentTagId ?? null;
      const resolvedTagIdsForFile: number[] = [];

      for (let depth = 0; depth < segments.length; depth++) {
        const segName = segments[depth].trim();
        const key = `${currentParentId ?? 'root'}:::${segName.toLowerCase()}`;
        let tagId = tagLookup.get(key);

        if (tagId === undefined) {
          createdTagsCount++;
          summary.newTagsInPath.add(segName);
          if (!dryRun) {
            const color = pickColorForSegment(segName, depth);
            const info = insertTagStmt.run(segName, currentParentId, color);
            tagId = Number(info.lastInsertRowid);
          } else {
            tagId = nextVirtualTagId--;
          }
          tagLookup.set(key, tagId);
        }

        resolvedTagIdsForFile.push(tagId);
        currentParentId = tagId;
      }

      if (resolvedTagIdsForFile.length > 0) {
        taggedFilesCount++;
        const targetTagIds =
          attachMode === 'all_levels'
            ? resolvedTagIdsForFile
            : [resolvedTagIdsForFile[resolvedTagIdsForFile.length - 1]];

        for (const tid of targetTagIds) {
          if (!dryRun && tid > 0) {
            const res = insertFileTagStmt.run(file.id, tid);
            if (res.changes > 0) {
              tagLinksCreated++;
            }
          } else if (dryRun) {
            tagLinksCreated++;
          }
        }
      }
    }
  };

  if (dryRun) {
    runConversion();
  } else {
    const tx = db.transaction(runConversion);
    tx();
  }

  const hierarchyPaths = Array.from(pathSummaryMap.values())
    .map((item) => ({
      pathString: item.pathString,
      fileCount: item.fileCount,
      newTagsInPath: Array.from(item.newTagsInPath),
    }))
    .sort((a, b) => b.fileCount - a.fileCount);

  return {
    dryRun,
    scannedFilesCount: files.length,
    filesWithSubfoldersCount,
    createdTagsCount,
    taggedFilesCount,
    tagLinksCreated,
    hierarchyPaths,
  };
}
