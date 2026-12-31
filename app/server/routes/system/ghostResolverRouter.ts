import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { resolvePortableFolderPath } from '../../paths.ts';
import { db, repairStacksIntegrity } from '../../db.ts';
import { parsePositiveInt } from '../utils.ts';
import { attachTagsWithHierarchy } from '../tags.ts';
import { invalidateTagPrototypeCache } from '../../tagAiSearch.ts';
import { invalidateDomainCenteringCache } from '../../aiDomainCentering.ts';
import { invalidateWdCorrelationCache } from '../../wdCorrelationLearner.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';

const router = express.Router();

interface GhostFileRecordRow {
  id: number;
  folder_id: number | null;
  relative_path: string;
  filename: string;
  original_name?: string | null;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string | null;
  file_size?: number;
  created_at?: string;
  folder_path?: string | null;
}

interface GhostTagBadgeRow {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
}

// 11.2 Ghost Candidates Detection & Tag Transfer Resolver APIs
router.get(['/system/ghost-pairs', '/maintenance/ghost-pairs'], (req, res) => {
  try {
    const allFiles = db
      .prepare(`
        SELECT f.*, wf.path as folder_path
        FROM files f
        LEFT JOIN watched_folders wf ON wf.id = f.folder_id
        ORDER BY f.id DESC
      `)
      .all() as GhostFileRecordRow[];

    const ghostList: GhostFileRecordRow[] = [];
    const validFiles: GhostFileRecordRow[] = [];

    // フォルダパス解決をキャッシュしてI/Oオーバーヘッドを削減
    const folderAbsCache = new Map<string, string>();
    const getResolvedFolder = (fp: string): string => {
      let cached = folderAbsCache.get(fp);
      if (!cached) {
        cached = resolvePortableFolderPath(fp);
        folderAbsCache.set(fp, cached);
      }
      return cached;
    };

    // ディスク上の実体ファイルの有無で分類
    for (const file of allFiles) {
      let fullPath: string | null = null;
      const isAbs =
        file.relative_path &&
        (path.isAbsolute(file.relative_path) || /^[a-zA-Z]:[/\\]/.test(file.relative_path));

      if (isAbs) {
        fullPath = path.normalize(file.relative_path);
      } else if (file.folder_path) {
        const folderAbs = getResolvedFolder(file.folder_path);
        fullPath = path.join(folderAbs, file.relative_path);
      } else if (file.relative_path) {
        fullPath = resolvePortableFolderPath(file.relative_path);
      }

      if (!fullPath || !fs.existsSync(fullPath)) {
        ghostList.push(file);
      } else {
        validFiles.push(file);
      }
    }

    // O(G * V) 線形探索を排除するための O(1) ルックアップインデックス構築
    const validByContentHash = new Map<string, GhostFileRecordRow>();
    const validByFileHash = new Map<string, GhostFileRecordRow>();
    const validByOriginalName = new Map<string, GhostFileRecordRow>();
    const validWithStems: Array<{ vf: GhostFileRecordRow; vfBase: string }> = [];

    for (const vf of validFiles) {
      if (vf.content_hash && !validByContentHash.has(vf.content_hash)) {
        validByContentHash.set(vf.content_hash, vf);
      }
      if (vf.file_hash && !validByFileHash.has(vf.file_hash)) {
        validByFileHash.set(vf.file_hash, vf);
      }
      if (vf.original_name && !validByOriginalName.has(vf.original_name)) {
        validByOriginalName.set(vf.original_name, vf);
      }
      const vfBase = path.basename(vf.filename, path.extname(vf.filename));
      validWithStems.push({ vf, vfBase });
    }

    // タグ情報を一括取得して N+1 クエリを完全排除
    const allTagRows = db
      .prepare('SELECT id, name, color, parent_id FROM tags ORDER BY sort_order ASC, name ASC')
      .all() as GhostTagBadgeRow[];
    const tagById = new Map<number, GhostTagBadgeRow>(allTagRows.map((t) => [t.id, t]));
    const allFileTagRows = db
      .prepare('SELECT file_id, tag_id FROM file_tags')
      .all() as Array<{ file_id: number; tag_id: number }>;
    const tagsByFileId = new Map<number, GhostTagBadgeRow[]>();
    for (const ft of allFileTagRows) {
      const t = tagById.get(ft.tag_id);
      if (!t) continue;
      let list = tagsByFileId.get(ft.file_id);
      if (!list) {
        list = [];
        tagsByFileId.set(ft.file_id, list);
      }
      list.push(t);
    }

    // ゴーストに紐づくタグを取得し、実体ペア候補（例: 1.png に対して 1_17400000_xxxx.png）を探索
    const pairs = ghostList.map((ghost) => {
      const ghostTags = tagsByFileId.get(ghost.id) || [];

      const rawName = ghost.original_name || ghost.filename || '';
      const ext = path.extname(rawName);
      const baseName = path.basename(rawName, ext);

      let candidate: GhostFileRecordRow | undefined;
      if (ghost.content_hash) {
        candidate = validByContentHash.get(ghost.content_hash);
      }
      if (!candidate && ghost.file_hash) {
        candidate = validByFileHash.get(ghost.file_hash);
      }
      if (!candidate && ghost.filename) {
        candidate = validByOriginalName.get(ghost.filename);
      }
      if (!candidate && ghost.original_name) {
        candidate = validByOriginalName.get(ghost.original_name);
      }
      if (!candidate && baseName) {
        const prefix = `${baseName}_`;
        const matched = validWithStems.find(
          ({ vf, vfBase }) => vf.filename.startsWith(prefix) || vfBase.startsWith(prefix)
        );
        if (matched) candidate = matched.vf;
      }

      const candidateTags = candidate ? tagsByFileId.get(candidate.id) || [] : [];

      const ghostThumb =
        ghost.thumbnail_path ||
        (ghost.content_hash || ghost.file_hash
          ? `${ghost.content_hash || ghost.file_hash}.webp`
          : null);
      const candidateThumb = candidate
        ? candidate.thumbnail_path ||
          (candidate.content_hash || candidate.file_hash
            ? `${candidate.content_hash || candidate.file_hash}.webp`
            : null)
        : null;

      return {
        ghost: {
          ...ghost,
          thumbnail_path: ghostThumb,
          tags: ghostTags,
        },
        candidate: candidate
          ? {
              ...candidate,
              thumbnail_path: candidateThumb,
              tags: candidateTags,
            }
          : null,
      };
    });

    res.json({ success: true, count: pairs.length, pairs });
  } catch (err: unknown) {
    console.error('[GhostResolver] Error fetching ghost pairs:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ゴースト候補の取得に失敗しました',
        'Failed to fetch ghost pairs'
      ),
    });
  }
});

function deleteGhostFileRecordInTx(fileId: number, affectedStackIds: Set<number>): void {
  const row = db.prepare('SELECT stack_id FROM files WHERE id = ?').get(fileId) as
    | { stack_id: number | null }
    | undefined;
  if (row?.stack_id) {
    affectedStackIds.add(row.stack_id);
  }
  db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(fileId);
  db.prepare('DELETE FROM ignored_duplicates WHERE file_id_a = ? OR file_id_b = ?').run(
    fileId,
    fileId
  );
  db.prepare('UPDATE tags SET thumbnail_file_id = NULL WHERE thumbnail_file_id = ?').run(fileId);
  db.prepare('DELETE FROM files WHERE id = ?').run(fileId);
}

router.post(['/system/resolve-ghost', '/maintenance/resolve-ghost'], (req, res) => {
  const locale = resolveRequestLocale(req);
  const body = (req.body || {}) as {
    action?: unknown;
    ghostId?: unknown;
    candidateId?: unknown;
    pairs?: unknown;
  };
  const action = typeof body.action === 'string' ? body.action : '';

  if (
    action !== 'batch_merge' &&
    action !== 'merge' &&
    action !== 'delete_ghost' &&
    action !== 'delete_both'
  ) {
    res.status(400).json({
      error: pickLocale(locale, '不正なアクションです', 'Invalid action'),
    });
    return;
  }

  let validatedPairs: Array<{ ghostId: number; candidateId: number }> = [];
  let parsedGhostId: number | null = null;
  let parsedCandidateId: number | null = null;

  if (action === 'batch_merge') {
    if (!Array.isArray(body.pairs) || body.pairs.length === 0) {
      res.status(400).json({
        error: pickLocale(locale, 'pairs 配列を指定してください', 'pairs array is required'),
      });
      return;
    }
    for (const rawPair of body.pairs) {
      const p = rawPair as { ghostId?: unknown; candidateId?: unknown } | null;
      const gId = parsePositiveInt(p?.ghostId);
      const cId = parsePositiveInt(p?.candidateId);
      if (gId === null || cId === null || gId === cId) {
        res.status(400).json({
          error: pickLocale(
            locale,
            '各ペアには有効で異なる ghostId と candidateId が必要です',
            'Each pair requires valid, distinct ghostId and candidateId'
          ),
        });
        return;
      }
      validatedPairs.push({ ghostId: gId, candidateId: cId });
    }
  } else {
    parsedGhostId = parsePositiveInt(body.ghostId);
    if (parsedGhostId === null) {
      res.status(400).json({
        error: pickLocale(locale, '有効な ghostId を指定してください', 'Valid ghostId is required'),
      });
      return;
    }
    if (action === 'merge') {
      parsedCandidateId = parsePositiveInt(body.candidateId);
      if (parsedCandidateId === null || parsedCandidateId === parsedGhostId) {
        res.status(400).json({
          error: pickLocale(
            locale,
            '有効で異なる ghostId と candidateId を指定してください',
            'Valid, distinct ghostId and candidateId are required'
          ),
        });
        return;
      }
      const candidateExists = db.prepare('SELECT id FROM files WHERE id = ?').get(parsedCandidateId);
      if (!candidateExists) {
        res.status(404).json({
          error: pickLocale(locale, '移行先ファイルが見つかりません', 'Candidate file not found'),
        });
        return;
      }
    } else if (action === 'delete_both' && body.candidateId !== undefined && body.candidateId !== null) {
      parsedCandidateId = parsePositiveInt(body.candidateId);
      if (parsedCandidateId === null || parsedCandidateId === parsedGhostId) {
        res.status(400).json({
          error: pickLocale(
            locale,
            '有効で異なる candidateId を指定してください',
            'Valid, distinct candidateId is required'
          ),
        });
        return;
      }
    }
  }

  try {
    const affectedStackIds = new Set<number>();
    const runTransaction = db.transaction(() => {
      // 一括統合（batch_merge）
      if (action === 'batch_merge') {
        const existsStmt = db.prepare('SELECT id FROM files WHERE id = ?');
        const getTagsStmt = db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?');
        for (const p of validatedPairs) {
          if (!existsStmt.get(p.candidateId)) continue;
          const ghostTags = (getTagsStmt.all(p.ghostId) as Array<{ tag_id: number }>).map((r) =>
            Number(r.tag_id)
          );
          if (ghostTags.length > 0) {
            attachTagsWithHierarchy([p.candidateId], ghostTags);
          }
          deleteGhostFileRecordInTx(p.ghostId, affectedStackIds);
        }
      } else if (action === 'merge' && parsedGhostId !== null && parsedCandidateId !== null) {
        const ghostTags = (
          db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(parsedGhostId) as Array<{
            tag_id: number;
          }>
        ).map((r) => Number(r.tag_id));
        if (ghostTags.length > 0) {
          attachTagsWithHierarchy([parsedCandidateId], ghostTags);
        }
        deleteGhostFileRecordInTx(parsedGhostId, affectedStackIds);
      } else if (action === 'delete_ghost' && parsedGhostId !== null) {
        deleteGhostFileRecordInTx(parsedGhostId, affectedStackIds);
      } else if (action === 'delete_both' && parsedGhostId !== null) {
        deleteGhostFileRecordInTx(parsedGhostId, affectedStackIds);
        if (parsedCandidateId !== null) {
          deleteGhostFileRecordInTx(parsedCandidateId, affectedStackIds);
        }
      }

      if (affectedStackIds.size > 0) {
        repairStacksIntegrity(Array.from(affectedStackIds), { dissolveSingleMember: true });
      }
    });

    runTransaction();
    invalidateTagPrototypeCache();
    invalidateDomainCenteringCache();
    invalidateWdCorrelationCache();
    res.json({
      success: true,
      action,
      ghostId: parsedGhostId ?? body.ghostId,
      candidateId: parsedCandidateId ?? body.candidateId,
    });
  } catch (err: unknown) {
    console.error('[GhostResolver] Error resolving ghost:', err);
    res.status(500).json({
      error: pickLocale(locale, 'ゴーストの解決に失敗しました', 'Failed to resolve ghost'),
    });
  }
});

// 11.3 Manual Ghost Resolver APIs (2-Column Picker & Direct Transfer)
router.get(['/system/ghost-manual-data', '/maintenance/ghost-manual-data'], (req, res) => {
  try {
    const folderRows = db.prepare('SELECT id, path FROM watched_folders').all() as Array<{ id: number; path: string }>;
    const folderAbsMap = new Map<number, string>();
    for (const wf of folderRows) {
      folderAbsMap.set(wf.id, resolvePortableFolderPath(wf.path));
    }

    const allFiles = db
      .prepare(`
        SELECT f.id, f.folder_id, f.filename, f.original_name, f.relative_path, f.thumbnail_path, f.content_hash, f.file_hash, f.file_size, f.created_at
        FROM files f
        WHERE f.is_deleted = 0
        ORDER BY f.id DESC
      `)
      .all() as GhostFileRecordRow[];

    const ghosts: Array<GhostFileRecordRow & { tags: GhostTagBadgeRow[] }> = [];
    const validFiles: GhostFileRecordRow[] = [];

    const tagStmt = db.prepare(`
      SELECT t.id, t.name, t.color, t.parent_id
      FROM tags t
      JOIN file_tags ft ON ft.tag_id = t.id
      WHERE ft.file_id = ?
      ORDER BY t.sort_order ASC, t.name ASC
    `);

    for (const f of allFiles) {
      let fullPath: string | null = null;
      if (
        f.relative_path &&
        (path.isAbsolute(f.relative_path) || /^[a-zA-Z]:[/\\]/.test(f.relative_path))
      ) {
        fullPath = path.normalize(f.relative_path);
      } else if (f.folder_id && folderAbsMap.has(f.folder_id)) {
        fullPath = path.join(folderAbsMap.get(f.folder_id)!, f.relative_path || f.filename);
      } else if (f.relative_path) {
        fullPath = resolvePortableFolderPath(f.relative_path);
      }

      if (!fullPath || !fs.existsSync(fullPath)) {
        // 実体なしゴースト（タグ情報付き）
        const tags = tagStmt.all(f.id) as GhostTagBadgeRow[];
        ghosts.push({ ...f, tags });
      } else {
        // 実体が存在する正常ファイル（初期表示用として最新150件）
        if (validFiles.length < 150) {
          validFiles.push(f);
        }
      }
    }

    res.json({ success: true, ghosts, validFiles });
  } catch (err: unknown) {
    console.error('[GhostManual] Error fetching ghost data:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ゴーストデータの取得に失敗しました',
        'Failed to fetch ghost data'
      ),
    });
  }
});

router.get(['/system/search-valid-files', '/maintenance/search-valid-files'], (req, res) => {
  try {
    const rawQ = String(req.query.q || '').trim();

    // 検索語が空の場合は最新の正常ファイルを最大150件取得して即返却
    if (!rawQ) {
      const files = db
        .prepare(`
          SELECT id, filename, original_name, thumbnail_path, content_hash, file_hash, file_size, created_at
          FROM files
          WHERE is_deleted = 0
          ORDER BY id DESC
          LIMIT 150
        `)
        .all();
      return res.json({ success: true, files });
    }

    const isNumeric = /^\d+$/.test(rawQ);
    const queryNum = isNumeric ? Number(rawQ) : -1;
    const wildCard = `%${rawQ}%`;

    const files = db
      .prepare(`
        SELECT id, filename, original_name, thumbnail_path, content_hash, file_hash, file_size, created_at
        FROM files
        WHERE is_deleted = 0
          AND (id = ? OR filename LIKE ? OR original_name LIKE ?)
        ORDER BY id DESC
        LIMIT 100
      `)
      .all(queryNum, wildCard, wildCard);

    res.json({ success: true, files });
  } catch (err: unknown) {
    console.error('[GhostManual] search-valid-files error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ファイル検索に失敗しました',
        'Failed to search valid files'
      ),
    });
  }
});

router.post(['/system/resolve-ghost-manual', '/maintenance/resolve-ghost-manual'], (req, res) => {
  const locale = resolveRequestLocale(req);
  const body = (req.body || {}) as {
    action?: unknown;
    ghostId?: unknown;
    targetFileId?: unknown;
  };
  const action = typeof body.action === 'string' ? body.action : '';

  if (action !== 'merge' && action !== 'delete_only') {
    res.status(400).json({
      error: pickLocale(locale, '不正なアクションです', 'Invalid action'),
    });
    return;
  }

  const parsedGhostId = parsePositiveInt(body.ghostId);
  if (parsedGhostId === null) {
    res.status(400).json({
      error: pickLocale(locale, '有効な ghostId を指定してください', 'Valid ghostId is required'),
    });
    return;
  }

  let parsedTargetId: number | null = null;
  if (action === 'merge') {
    parsedTargetId = parsePositiveInt(body.targetFileId);
    if (parsedTargetId === null || parsedTargetId === parsedGhostId) {
      res.status(400).json({
        error: pickLocale(
          locale,
          '有効で異なる ghostId と targetFileId を指定してください',
          'Valid, distinct ghostId and targetFileId are required'
        ),
      });
      return;
    }
    const targetExists = db.prepare('SELECT id FROM files WHERE id = ?').get(parsedTargetId);
    if (!targetExists) {
      res.status(404).json({
        error: pickLocale(locale, '移行先ファイルが見つかりません', 'Target file not found'),
      });
      return;
    }
  }

  const affectedStackIds = new Set<number>();
  const runTransaction = db.transaction(() => {
    if (action === 'merge' && parsedTargetId !== null) {
      const ghostTags = (
        db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(parsedGhostId) as Array<{
          tag_id: number;
        }>
      ).map((r) => Number(r.tag_id));
      if (ghostTags.length > 0) {
        attachTagsWithHierarchy([parsedTargetId], ghostTags);
      }
      deleteGhostFileRecordInTx(parsedGhostId, affectedStackIds);
    } else if (action === 'delete_only') {
      deleteGhostFileRecordInTx(parsedGhostId, affectedStackIds);
    }

    if (affectedStackIds.size > 0) {
      repairStacksIntegrity(Array.from(affectedStackIds), { dissolveSingleMember: true });
    }
  });

  try {
    runTransaction();
    invalidateTagPrototypeCache();
    invalidateDomainCenteringCache();
    invalidateWdCorrelationCache();
    res.json({
      success: true,
      action,
      ghostId: parsedGhostId,
      targetFileId: parsedTargetId ?? body.targetFileId,
    });
  } catch (err: unknown) {
    console.error('[GhostManual] Error resolving ghost manually:', err);
    res.status(500).json({
      error: pickLocale(locale, 'ゴーストの手動解決に失敗しました', 'Failed to resolve ghost manually'),
    });
  }
});

export default router;
