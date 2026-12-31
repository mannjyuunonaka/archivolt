import express from 'express';
import path from 'node:path';
import { THUMBNAILS_DIR } from '../paths.ts';
import { db, repairStacksIntegrity } from '../db.ts';
import {
  computeImagePHash,
  getHammingDistance,
  popcnt32,
  findSimilarPhashPairs,
} from '../phash.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from '../statusTracker.ts';
import { lText, pickLocale, resolveRequestLocale } from '../i18n.ts';
import { chunkArray, parsePositiveInt, SQL_IN_CHUNK_SIZE } from './utils.ts';
import { attachTagsWithHierarchy } from './tags.ts';
import { invalidateTagPrototypeCache } from '../tagAiSearch.ts';
import { invalidateDomainCenteringCache } from '../aiDomainCentering.ts';
import { invalidateWdCorrelationCache } from '../wdCorrelationLearner.ts';

const router = express.Router();

type TagBadge = { id: number; name: string; color: string };

function loadTagsMapForFileIds(fileIds: number[]): Map<number, TagBadge[]> {
  const fileTagMap = new Map<number, TagBadge[]>();
  if (fileIds.length === 0) return fileTagMap;
  const uniqueIds = Array.from(new Set(fileIds));
  for (const chunk of chunkArray(uniqueIds, SQL_IN_CHUNK_SIZE)) {
    const ph = chunk.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT ft.file_id, t.id, t.name, t.color
         FROM file_tags ft
         JOIN tags t ON t.id = ft.tag_id
         WHERE ft.file_id IN (${ph})`
      )
      .all(...chunk) as Array<{ file_id: number; id: number; name: string; color: string }>;
    for (const r of rows) {
      let list = fileTagMap.get(r.file_id);
      if (!list) {
        list = [];
        fileTagMap.set(r.file_id, list);
      }
      list.push({ id: r.id, name: r.name, color: r.color });
    }
  }
  return fileTagMap;
}

// 全件または指定件数の未計算 pHash を一括計算するエンドポイント
router.post('/system/phash-batch-compute', async (req, res) => {
  const phashTaskId = 'phash-batch';
  try {
    const unhashed = db
      .prepare(`
        SELECT id, thumbnail_path, file_hash, content_hash 
        FROM files 
        WHERE is_deleted = 0 AND media_type = 'image' AND (phash IS NULL OR phash = '')
        LIMIT 1000
      `)
      .all() as Array<{
        id: number;
        thumbnail_path: string | null;
        file_hash: string;
        content_hash: string | null;
      }>;

    let processed = 0;
    if (unhashed.length > 0) {
      startTrackedTask({
        id: phashTaskId,
        type: 'thumbnail',
        label: lText('類似画像指紋(pHash)解析', 'Computing perceptual hashes (pHash)'),
        processed: 0,
        total: unhashed.length,
        detail: lText(
          `${unhashed.length}件を解析中...`,
          `Analyzing ${unhashed.length} items...`
        ),
      });
      const updateStmt = db.prepare('UPDATE files SET phash = ? WHERE id = ?');
      const results: Array<{ id: number; phash: string }> = [];

      const CONCURRENCY = 8;
      let nextIdx = 0;
      let completedCount = 0;
      const worker = async () => {
        while (true) {
          const current = nextIdx++;
          if (current >= unhashed.length) break;
          const item = unhashed[current];
          const hashName = item.content_hash || item.file_hash;
          const thumbFile = item.thumbnail_path || (hashName ? `${hashName}.webp` : null);
          if (thumbFile) {
            const thumbAbs = path.join(THUMBNAILS_DIR, thumbFile);
            const computed = await computeImagePHash(thumbAbs);
            if (computed) {
              results.push({ id: item.id, phash: computed });
            }
          }
          completedCount++;
          if (completedCount % 25 === 0 || completedCount === unhashed.length) {
            updateTrackedTask(phashTaskId, { processed: completedCount });
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, unhashed.length) }, () => worker())
      );

      const tx = db.transaction(() => {
        for (const r of results) {
          updateStmt.run(r.phash, r.id);
          processed++;
        }
      });
      tx();
    }

    const remaining = (
      db
        .prepare(
          "SELECT COUNT(*) as cnt FROM files WHERE is_deleted = 0 AND media_type = 'image' AND (phash IS NULL OR phash = '')"
        )
        .get() as { cnt: number }
    ).cnt;

    res.json({ success: true, processed, remaining });
  } catch (err: unknown) {
    recordTaskError('phash', err);
    console.error('[pHash Batch] Error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'pHash 一括計算に失敗しました',
        'Batch compute failed'
      ),
    });
  } finally {
    finishTrackedTask(phashTaskId);
  }
});

// 重複・類似ペアの抽出（完全ハッシュ一致 + iCloud撮影日時一致 + pHash 類似ペア）
// mode: 'all' | 'hash' | 'datetime' で検出方式を切り替え可能
router.get('/system/duplicate-pairs', async (req, res) => {
  try {
    const locale = resolveRequestLocale(req);
    const rawThreshold = req.query.threshold !== undefined ? Number(req.query.threshold) : 10;
    const maxThreshold = isNaN(rawThreshold) ? 10 : rawThreshold;
    const rawMode = String(req.query.mode || 'all').toLowerCase();
    const mode: 'all' | 'hash' | 'datetime' =
      rawMode === 'hash' || rawMode === 'phash'
        ? 'hash'
        : rawMode === 'datetime' || rawMode === 'date' || rawMode === 'icloud'
        ? 'datetime'
        : 'all';
    const runHashDetection = mode === 'all' || mode === 'hash';
    const runDateTimeDetection = mode === 'all' || mode === 'datetime';

    interface DuplicateCandidateRow {
      id: number;
      filename: string;
      original_name: string | null;
      width: number;
      height: number;
      file_size: number;
      phash: string | null;
      thumbnail_path: string | null;
      file_hash: string;
      content_hash: string | null;
      taken_at: string | null;
      created_at: string;
      folder_id: number | null;
      relative_path: string;
      aspect_ratio?: number | null;
    }

    type EnrichedDuplicateFile = DuplicateCandidateRow & {
      tags: TagBadge[];
    };

    // 登録済み無視ペアの取得
    const ignoredRows = db
      .prepare('SELECT file_id_a, file_id_b FROM ignored_duplicates')
      .all() as Array<{ file_id_a: number; file_id_b: number }>;
    const ignoredPairSet = new Set<string>();
    for (const row of ignoredRows) {
      const a = Math.min(Number(row.file_id_a), Number(row.file_id_b));
      const b = Math.max(Number(row.file_id_a), Number(row.file_id_b));
      ignoredPairSet.add(`${a}_${b}`);
    }

    const rawPairs: Array<{
      fileA: DuplicateCandidateRow;
      fileB: DuplicateCandidateRow;
      distance: number;
      type: 'exact' | 'icloud' | 'phash';
      reason: string;
    }> = [];
    const pairedSet = new Set<number>();
    let exactCount = 0;
    let icloudCount = 0;
    let phashCount = 0;

    // 安全にペアを追加する共通ガード関数（タグ付与は全ステップ完了後に必要ファイル分のみ一括取得）
    const tryAddPair = (
      fileA: DuplicateCandidateRow,
      fileB: DuplicateCandidateRow,
      distance: number,
      type: 'exact' | 'icloud' | 'phash',
      reason: string
    ): boolean => {
      const idA = Number(fileA.id);
      const idB = Number(fileB.id);
      if (idA === idB) return false;
      if (pairedSet.has(idA) || pairedSet.has(idB)) return false;

      const pairKey = `${Math.min(idA, idB)}_${Math.max(idA, idB)}`;
      if (ignoredPairSet.has(pairKey)) {
        return false;
      }

      rawPairs.push({ fileA, fileB, distance, type, reason });
      pairedSet.add(idA);
      pairedSet.add(idB);
      return true;
    };

    // 全アクティブ画像を1回のインデックス走査で一括取得し、Step A/B/C の N+1 クエリと全表走査を完全排除
    const allActiveImages = db
      .prepare(`
        SELECT id, filename, original_name, width, height, file_size, phash, thumbnail_path, file_hash, content_hash, taken_at, created_at, folder_id, relative_path, aspect_ratio
        FROM files
        WHERE is_deleted = 0 AND media_type = 'image'
        ORDER BY id DESC
      `)
      .all() as DuplicateCandidateRow[];

    let remainingUnhashed = 0;
    let totalHashed = 0;
    for (let i = 0; i < allActiveImages.length; i++) {
      const p = allActiveImages[i].phash;
      if (p && p.length > 0) {
        totalHashed++;
      } else {
        remainingUnhashed++;
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 【Step A】完全ハッシュ一致（content_hash 同一: O(N) メモリバケット集計）
    // ─────────────────────────────────────────────────────────────
    if (runHashDetection) {
      const exactLimit = mode === 'hash' ? 100 : 50;
      const hashBuckets = new Map<string, DuplicateCandidateRow[]>();
      for (const img of allActiveImages) {
        if (!img.content_hash) continue;
        let list = hashBuckets.get(img.content_hash);
        if (!list) {
          list = [];
          hashBuckets.set(img.content_hash, list);
        }
        if (list.length < 2) {
          list.push(img);
        }
      }

      for (const matching of hashBuckets.values()) {
        if (exactCount >= exactLimit) break;
        if (matching.length >= 2) {
          if (
            tryAddPair(
              matching[0],
              matching[1],
              0,
              'exact',
              pickLocale(locale, '完全同一ハッシュ', 'Exact hash match')
            )
          ) {
            exactCount++;
          }
        }
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 【Step B】日時 / 容量重複照合（O(N) インメモリ・バケット照合で全表走査ゼロ化）
    // 1. 同一分に撮影・記録されたペア（taken_at 一致）
    // 2. ファイルサイズが完全一致するペア
    // ─────────────────────────────────────────────────────────────
    if (runDateTimeDetection) {
      const MAX_ICLOUD_QUOTA = mode === 'datetime' ? 200 : 60;
      const bucketQueryLimit = mode === 'datetime' ? 200 : 80;

      // B-1: 同一分に撮影されたペア（taken_at が存在し、かつアスペクト比が近いもの）
      const timeBuckets = new Map<string, DuplicateCandidateRow[]>();
      for (const img of allActiveImages) {
        if (!img.taken_at) continue;
        const cleanBucket = img.taken_at.replace(/[-:T ]/g, '').slice(0, 12);
        if (cleanBucket.length < 12) continue;
        let list = timeBuckets.get(cleanBucket);
        if (!list) {
          list = [];
          timeBuckets.set(cleanBucket, list);
        }
        list.push(img);
      }

      const sortedTimeKeys = Array.from(timeBuckets.entries())
        .filter(([, list]) => list.length >= 2 && list.length <= 10)
        .sort((a, b) => (b[0] !== a[0] ? (b[0] > a[0] ? 1 : -1) : b[1].length - a[1].length))
        .slice(0, bucketQueryLimit);

      for (const [, rawCandidates] of sortedTimeKeys) {
        if (icloudCount >= MAX_ICLOUD_QUOTA) break;
        const candidates = rawCandidates
          .slice()
          .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
          .slice(0, 6);

        for (let i = 0; i < candidates.length; i++) {
          for (let j = i + 1; j < candidates.length; j++) {
            const arDiff = Math.abs(
              (candidates[i].aspect_ratio || 1) - (candidates[j].aspect_ratio || 1)
            );
            if (arDiff <= 0.08) {
              if (
                tryAddPair(
                  candidates[i],
                  candidates[j],
                  0,
                  'icloud',
                  pickLocale(
                    locale,
                    `撮影日時一致 (${candidates[i].taken_at})`,
                    `Matching capture time (${candidates[i].taken_at})`
                  )
                )
              ) {
                icloudCount++;
                break;
              }
            }
          }
          if (icloudCount >= MAX_ICLOUD_QUOTA) break;
        }
      }

      // B-2: ファイルサイズ完全一致（容量が1バイト単位で同じもの）
      if (icloudCount < MAX_ICLOUD_QUOTA) {
        const sizeBuckets = new Map<number, DuplicateCandidateRow[]>();
        for (const img of allActiveImages) {
          if (!img.file_size || img.file_size <= 10240) continue;
          let list = sizeBuckets.get(img.file_size);
          if (!list) {
            list = [];
            sizeBuckets.set(img.file_size, list);
          }
          if (list.length < 2) {
            list.push(img);
          }
        }

        let checkedSizeGroups = 0;
        for (const [fileSize, matching] of sizeBuckets.entries()) {
          if (icloudCount >= MAX_ICLOUD_QUOTA || checkedSizeGroups >= bucketQueryLimit) break;
          if (matching.length < 2) continue;
          checkedSizeGroups++;
          if (
            tryAddPair(
              matching[0],
              matching[1],
              0,
              'icloud',
              pickLocale(
                locale,
                `ファイル容量完全一致 (${(fileSize / 1024).toFixed(1)} KB)`,
                `Exact file size match (${(fileSize / 1024).toFixed(1)} KB)`
              )
            )
          ) {
            icloudCount++;
          }
        }
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 【Step C】pHash 類似照合（全件4万〜10万枚規模対応: O(N) 0-bit抽出 ＋ 32bit高速SWARビットカウント）
    // ─────────────────────────────────────────────────────────────
    if (runHashDetection) {
      const MAX_PHASH_QUOTA = mode === 'hash' ? 200 : 120;

      const hashedFiles = allActiveImages.filter(
        (img): img is DuplicateCandidateRow & { phash: string } =>
          Boolean(img.phash && img.phash.length === 16)
      );

      // C-1: ハミング距離 0 bit（pHash完全一致）を O(N) Map で最優先抽出
      const phashBuckets = new Map<string, Array<DuplicateCandidateRow & { phash: string }>>();
      for (const img of hashedFiles) {
        let list = phashBuckets.get(img.phash);
        if (!list) {
          list = [];
          phashBuckets.set(img.phash, list);
        }
        list.push(img);
      }

      let exactPhashGroupsChecked = 0;
      for (const rawGroup of phashBuckets.values()) {
        if (phashCount >= MAX_PHASH_QUOTA || exactPhashGroupsChecked >= 150) break;
        if (rawGroup.length < 2) continue;
        exactPhashGroupsChecked++;
        const matching = rawGroup
          .slice()
          .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
          .slice(0, 4);

        for (let i = 0; i < matching.length; i++) {
          for (let j = i + 1; j < matching.length; j++) {
            if (
              tryAddPair(
                matching[i],
                matching[j],
                0,
                'phash',
                pickLocale(locale, 'pHash完全一致 (差異: 0 bit)', 'Exact pHash match (0 bit diff)')
              )
            ) {
              phashCount++;
              break;
            }
          }
          if (phashCount >= MAX_PHASH_QUOTA) break;
        }
      }

      // C-2: ハミング距離 1 〜 maxThreshold bit の類似画像を 4x16bit MIH / TypedArray で高速走査
      if (maxThreshold > 0 && phashCount < MAX_PHASH_QUOTA) {
        const remainingQuota = MAX_PHASH_QUOTA - phashCount;
        findSimilarPhashPairs(
          hashedFiles.map((f) => ({
            phash: f.phash,
            aspectRatio: f.aspect_ratio || 1,
            initiallyPaired: pairedSet.has(f.id),
          })),
          maxThreshold,
          0.08,
          remainingQuota,
          (indexA, indexB, dist) => {
            const added = tryAddPair(
              hashedFiles[indexA],
              hashedFiles[indexB],
              dist,
              'phash',
              pickLocale(
                locale,
                `pHash類似 (差異: ${dist} bit)`,
                `Similar pHash (${dist} bit diff)`
              )
            );
            if (added) {
              phashCount++;
            }
            return added;
          }
        );
      }
    }

    // 抽出されたペアのみタグを遅延ロードしてキープ推奨順を決定
    const matchedIds: number[] = [];
    for (const rp of rawPairs) {
      matchedIds.push(rp.fileA.id, rp.fileB.id);
    }
    const matchedTagMap = loadTagsMapForFileIds(matchedIds);
    const pairs: Array<{
      fileA: EnrichedDuplicateFile;
      fileB: EnrichedDuplicateFile;
      distance: number;
      type: 'exact' | 'icloud' | 'phash';
      reason?: string;
    }> = rawPairs.map((rp) => {
      const idA = Number(rp.fileA.id);
      const idB = Number(rp.fileB.id);
      const enrichedA: EnrichedDuplicateFile = { ...rp.fileA, tags: matchedTagMap.get(idA) || [] };
      const enrichedB: EnrichedDuplicateFile = { ...rp.fileB, tags: matchedTagMap.get(idB) || [] };

      const resA = (Number(enrichedA.width) || 0) * (Number(enrichedA.height) || 0);
      const resB = (Number(enrichedB.width) || 0) * (Number(enrichedB.height) || 0);
      const sizeA = Number(enrichedA.file_size) || 0;
      const sizeB = Number(enrichedB.file_size) || 0;
      const tagsA = enrichedA.tags.length;
      const tagsB = enrichedB.tags.length;

      const shouldSwap =
        resB > resA ||
        (resB === resA && sizeB > sizeA) ||
        (resB === resA && sizeB === sizeA && tagsB > tagsA) ||
        (resB === resA && sizeB === sizeA && tagsB === tagsA && idB < idA);

      return {
        fileA: shouldSwap ? enrichedB : enrichedA,
        fileB: shouldSwap ? enrichedA : enrichedB,
        distance: rp.distance,
        type: rp.type,
        reason: rp.reason,
      };
    });

    res.json({
      success: true,
      mode,
      pairsCount: pairs.length,
      remainingUnhashed,
      totalHashed,
      stats: { exactCount, icloudCount, phashCount },
      pairs,
    });
  } catch (err: unknown) {
    console.error('[Duplicate API] Error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '重複スキャンに失敗しました',
        'Failed to scan duplicates'
      ),
    });
  }
});

// ─────────────────────────────────────────────────────────────
// 【新設】特定画像IDからの「1対全件類似画像逆引き」API
// ─────────────────────────────────────────────────────────────
router.get('/system/find-similar-to-file/:id', async (req, res) => {
  try {
    const locale = resolveRequestLocale(req);
    const fileId = parsePositiveInt(req.params.id);
    if (fileId === null) {
      return res.status(400).json({
        error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
      });
    }
    interface TargetFileRow {
      id: number;
      filename: string;
      original_name: string | null;
      width: number;
      height: number;
      file_size: number;
      phash: string | null;
      thumbnail_path: string | null;
      file_hash: string;
      content_hash: string | null;
      taken_at: string | null;
      created_at: string;
      folder_id: number | null;
      relative_path: string;
      aspect_ratio?: number | null;
    }

    const target = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) as
      | TargetFileRow
      | undefined;
    if (!target) {
      return res.status(404).json({
        error: pickLocale(locale, '対象ファイルが見つかりません', 'Target file not found'),
      });
    }

    // もしターゲットの phash が無ければ即時計算
    let targetPhash = target.phash;
    if (!targetPhash) {
      const hashName = target.content_hash || target.file_hash;
      const thumbFile = target.thumbnail_path || (hashName ? `${hashName}.webp` : null);
      if (thumbFile) {
        targetPhash = await computeImagePHash(path.join(THUMBNAILS_DIR, thumbFile));
        if (targetPhash) {
          db.prepare('UPDATE files SET phash = ? WHERE id = ?').run(targetPhash, target.id);
        }
      }
    }

    const targetDatePrefix = target.taken_at ? target.taken_at.substring(0, 16) : null;
    const hasHexPhash = Boolean(targetPhash && targetPhash.length === 16);
    const targetHi = hasHexPhash ? parseInt(targetPhash!.slice(0, 8), 16) >>> 0 : 0;
    const targetLo = hasHexPhash ? parseInt(targetPhash!.slice(8, 16), 16) >>> 0 : 0;

    // 全アクティブ画像から逆引き
    const candidates = db
      .prepare(`
        SELECT id, filename, original_name, width, height, file_size, phash, thumbnail_path, file_hash, content_hash, taken_at, created_at, folder_id, relative_path, aspect_ratio
        FROM files
        WHERE is_deleted = 0 AND media_type = 'image' AND id != ?
        ORDER BY id DESC
      `)
      .all(fileId) as TargetFileRow[];

    const rawMatches: Array<{ row: TargetFileRow; distance: number; reason: string }> = [];
    for (const c of candidates) {
      let isMatch = false;
      let matchReason = '';
      let dist = 64;

      // 1. 完全一致
      if (target.content_hash && target.content_hash === c.content_hash) {
        isMatch = true;
        matchReason = pickLocale(locale, '完全同一ハッシュ', 'Exact hash match');
        dist = 0;
      }
      // 2. 近接日時
      else if (
        targetDatePrefix &&
        c.taken_at &&
        c.taken_at.startsWith(targetDatePrefix)
      ) {
        isMatch = true;
        matchReason = pickLocale(locale, '撮影日時近接', 'Close capture time');
        dist = 0;
      }
      // 3. pHash (pre-parsed 64bit SWAR popcnt32)
      else if (hasHexPhash && c.phash && c.phash.length === 16) {
        const cHi = parseInt(c.phash.slice(0, 8), 16) >>> 0;
        const dHi = popcnt32(targetHi ^ cHi);
        if (dHi <= 16) {
          const cLo = parseInt(c.phash.slice(8, 16), 16) >>> 0;
          dist = dHi + popcnt32(targetLo ^ cLo);
          if (dist <= 16) {
            isMatch = true;
            matchReason = pickLocale(locale, `pHash類似 (${dist} bit)`, `Similar pHash (${dist} bit)`);
          }
        }
      } else if (targetPhash && c.phash) {
        dist = getHammingDistance(targetPhash, c.phash);
        if (dist <= 16) {
          isMatch = true;
          matchReason = pickLocale(locale, `pHash類似 (${dist} bit)`, `Similar pHash (${dist} bit)`);
        }
      }

      if (isMatch) {
        rawMatches.push({ row: c, distance: dist, reason: matchReason });
      }
    }

    const matchTagMap = loadTagsMapForFileIds([
      target.id,
      ...rawMatches.map((m) => m.row.id),
    ]);
    const matches = rawMatches.map((m) => ({
      ...m.row,
      tags: matchTagMap.get(m.row.id) || [],
      distance: m.distance,
      reason: m.reason,
    }));

    const enrichedTarget = {
      ...target,
      phash: targetPhash,
      tags: matchTagMap.get(target.id) || [],
    };

    res.json({ success: true, target: enrichedTarget, matches });
  } catch (err: unknown) {
    console.error('[Find Similar Error]:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '類似ファイルの検索に失敗しました',
        'Failed to find similar files'
      ),
    });
  }
});

// 重複ペアを「無視（非重複）」として登録するAPI
router.post('/system/ignore-duplicate', (req, res) => {
  const locale = resolveRequestLocale(req);
  const body = (req.body || {}) as { fileIdA?: unknown; fileIdB?: unknown };
  const idA = parsePositiveInt(body.fileIdA);
  const idB = parsePositiveInt(body.fileIdB);
  if (idA === null || idB === null || idA === idB) {
    return res.status(400).json({
      error: pickLocale(
        locale,
        '有効で異なる fileIdA と fileIdB を指定してください',
        'Valid, distinct fileIdA and fileIdB are required'
      ),
    });
  }

  try {
    const minId = Math.min(idA, idB);
    const maxId = Math.max(idA, idB);

    db.prepare(`
      INSERT OR IGNORE INTO ignored_duplicates (file_id_a, file_id_b, created_at)
      VALUES (?, ?, datetime('now'))
    `).run(minId, maxId);

    console.log(`[Ignore Duplicate] Registered ignored pair: (${minId}, ${maxId})`);
    res.json({ success: true, ignored: { minId, maxId } });
  } catch (err: unknown) {
    console.error('[Ignore Duplicate Error]:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        '重複除外の登録に失敗しました',
        'Failed to ignore duplicate'
      ),
    });
  }
});

// 重複ペアの整理アクション（タグ統合＆低画質ゴミ箱退避、または個別削除）
router.post('/system/resolve-duplicate', (req, res) => {
  const locale = resolveRequestLocale(req);
  const body = (req.body || {}) as {
    keepId?: unknown;
    removeId?: unknown;
    action?: unknown;
  };
  const action = typeof body.action === 'string' ? body.action : '';

  if (
    action !== 'merge_tags_and_trash' &&
    action !== 'trash_remove_only' &&
    action !== 'keep_both'
  ) {
    return res.status(400).json({
      error: pickLocale(locale, '不正なアクションです', 'Invalid action'),
    });
  }

  const parsedKeepId = parsePositiveInt(body.keepId);
  const parsedRemoveId = parsePositiveInt(body.removeId);

  if (action === 'merge_tags_and_trash') {
    if (parsedKeepId === null || parsedRemoveId === null || parsedKeepId === parsedRemoveId) {
      return res.status(400).json({
        error: pickLocale(
          locale,
          '有効で異なる keepId と removeId を指定してください',
          'Valid, distinct keepId and removeId are required'
        ),
      });
    }
  } else if (action === 'trash_remove_only') {
    if (parsedRemoveId === null || (parsedKeepId !== null && parsedKeepId === parsedRemoveId)) {
      return res.status(400).json({
        error: pickLocale(
          locale,
          '有効な removeId を指定してください',
          'Valid removeId is required'
        ),
      });
    }
  }

  try {
    if (action === 'merge_tags_and_trash' || action === 'trash_remove_only') {
      const removeId = parsedRemoveId!;
      const keepId = parsedKeepId;

      const targetRow = db
        .prepare('SELECT id, stack_id FROM files WHERE id = ?')
        .get(removeId) as { id: number; stack_id: number | null } | undefined;
      if (!targetRow) {
        return res.status(404).json({
          error: pickLocale(locale, '削除対象ファイルが見つかりません', 'File to remove not found'),
        });
      }

      if (action === 'merge_tags_and_trash') {
        const keepRow = db.prepare('SELECT id FROM files WHERE id = ?').get(keepId!) as
          | { id: number }
          | undefined;
        if (!keepRow) {
          return res.status(404).json({
            error: pickLocale(locale, '保持対象ファイルが見つかりません', 'File to keep not found'),
          });
        }
      }

      const tx = db.transaction(() => {
        if (action === 'merge_tags_and_trash' && keepId !== null) {
          const removeTagRows = db
            .prepare('SELECT tag_id FROM file_tags WHERE file_id = ?')
            .all(removeId) as Array<{ tag_id: number }>;
          const removeTagIds = removeTagRows.map((r) => Number(r.tag_id));
          if (removeTagIds.length > 0) {
            attachTagsWithHierarchy([keepId], removeTagIds);
          }
        }

        // 削除側を論理削除（ゴミ箱へ移動）
        db.prepare("UPDATE files SET is_deleted = 1, deleted_at = datetime('now') WHERE id = ?").run(
          removeId
        );

        if (targetRow.stack_id) {
          repairStacksIntegrity([targetRow.stack_id], { dissolveSingleMember: false });
        }
      });
      tx();

      if (action === 'merge_tags_and_trash') {
        invalidateTagPrototypeCache();
        invalidateDomainCenteringCache();
        invalidateWdCorrelationCache();
      }
    }

    res.json({ success: true });
  } catch (err: unknown) {
    console.error('[Resolve Duplicate] Error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        '重複の解決に失敗しました',
        'Failed to resolve duplicate'
      ),
    });
  }
});

export default router;
