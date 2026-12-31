import express from 'express';
import { db } from '../../db.ts';
import {
  getClipProviderSummary,
  getOrComputeSingleFileEmbedding,
  searchSimilarByCosine,
} from '../../aiEngine.ts';
import { executeHybridTagAiSearch } from '../../tagAiSearch.ts';
import { SIGLIP2_MODEL_VERSION } from '../../aiModels.ts';
import { getSiglip2ProviderSummary } from '../../siglip2Client.ts';
import { getEmbeddingCounts } from '../../aiAutoScheduler.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { getErrorMessage } from '../utils.ts';
import {
  resolveEffectiveEmbeddingModelId,
  parsePositiveFileIdParam,
  sendInvalidFileIdResponse,
  fetchTagBadgesByFileIds,
  type AiFileDetailRow,
} from './aiSharedState.ts';

const router = express.Router();

// 3. Fast Cosine Similarity Search API (Inner product over L2-normalized Float32Array)
router.get('/ai/similar/:fileId', async (req, res) => {
  try {
    const fileId = parsePositiveFileIdParam(req.params.fileId);
    if (fileId === null) {
      sendInvalidFileIdResponse(req, res);
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(120, Math.floor(rawLimit)))
      : 40;

    const rawThreshold =
      req.query.threshold !== undefined ? Number(req.query.threshold) : Number(req.query.minScore);
    const threshold = Number.isFinite(rawThreshold)
      ? Math.max(0.1, Math.min(0.99, rawThreshold))
      : 0.58;

    const targetRow = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE f.id = ?`
      )
      .get(fileId) as AiFileDetailRow | undefined;

    if (!targetRow) {
      res.status(404).json({
        error: pickLocale(
          resolveRequestLocale(req),
          '指定されたファイルが見つかりません',
          'Requested file not found'
        ),
      });
      return;
    }

    const effectiveModelId = resolveEffectiveEmbeddingModelId();
    const queryEmbedding = await getOrComputeSingleFileEmbedding(targetRow, effectiveModelId);
    if (!queryEmbedding) {
      res.status(422).json({
        error: pickLocale(
          resolveRequestLocale(req),
          'SSD上のサムネイル（WebP）が存在しないため、原本HDD保護ルールによりAIベクトルを生成できません。先にサムネイル生成を行ってください。',
          'No cached WebP thumbnail exists on SSD. To protect original files on HDD, generate thumbnails before computing AI embeddings.'
        ),
      });
      return;
    }

    const searchResult = searchSimilarByCosine(
      queryEmbedding,
      fileId,
      limit,
      threshold,
      effectiveModelId
    );
    const providerInfo =
      effectiveModelId === SIGLIP2_MODEL_VERSION
        ? getSiglip2ProviderSummary()
        : getClipProviderSummary();
    const counts = getEmbeddingCounts(effectiveModelId);

    if (searchResult.matches.length === 0) {
      res.json({
        ok: true,
        success: true,
        targetId: fileId,
        provider: providerInfo.provider,
        isGpu: providerInfo.isGpu,
        indexedCount: searchResult.indexedCount,
        totalImages: counts.totalImages,
        unembeddedCount: counts.unembeddedCount,
        searchElapsedMs: searchResult.elapsedMs,
        threshold,
        matches: [],
      });
      return;
    }

    const candidateIds = searchResult.matches.map((m) => m.fileId);
    const placeholders = candidateIds.map(() => '?').join(',');

    const matchedRows = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE f.is_deleted = 0 AND f.id IN (${placeholders})`
      )
      .all(...candidateIds) as AiFileDetailRow[];

    const rowMap = new Map<number, AiFileDetailRow>(matchedRows.map((r) => [r.id, r]));

    // Attach tag badges for matched files + target file
    const allLookupIds = [fileId, ...matchedRows.map((r) => r.id)];
    const tagsByFileId = fetchTagBadgesByFileIds(allLookupIds);

    const enrichedMatches = [];
    for (const hit of searchResult.matches) {
      const row = rowMap.get(hit.fileId);
      if (!row) continue;
      enrichedMatches.push({
        ...row,
        similarity: +hit.similarity.toFixed(4),
        tags: tagsByFileId.get(row.id) || [],
      });
      if (enrichedMatches.length >= limit) break;
    }

    res.json({
      ok: true,
      success: true,
      targetId: fileId,
      target: {
        ...targetRow,
        tags: tagsByFileId.get(fileId) || [],
      },
      provider: providerInfo.provider,
      isGpu: providerInfo.isGpu,
      indexedCount: searchResult.indexedCount,
      totalImages: counts.totalImages,
      unembeddedCount: counts.unembeddedCount,
      searchElapsedMs: searchResult.elapsedMs,
      threshold,
      matches: enrichedMatches,
    });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/similar/:fileId error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 4. Natural Language / Tag-Integrated Hybrid CLIP Search API
router.get('/ai/search-text', async (req, res) => {
  const tStart = performance.now();
  try {
    const rawQuery = String(req.query.q || req.query.query || '').trim();
    if (!rawQuery) {
      res.status(400).json({
        error: pickLocale(
          resolveRequestLocale(req),
          '検索テキストまたはタグ名（q）を入力してください',
          'Enter a search query or tag name (q)'
        ),
      });
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(240, Math.floor(rawLimit)))
      : 120;

    const rawThreshold = Number(req.query.threshold);
    // CLIP & calibrated prototype similarity typically ranges 0.16 - 0.45
    const threshold = Number.isFinite(rawThreshold)
      ? Math.max(0.05, Math.min(0.6, rawThreshold))
      : 0.21;

    const untaggedOnly = req.query.untaggedOnly === '1' || req.query.untaggedOnly === 'true';
    const favoriteOnly = req.query.favoriteOnly === '1' || req.query.favoriteOnly === 'true';
    const includeAlreadyTagged =
      req.query.includeAlreadyTagged !== '0' && req.query.includeAlreadyTagged !== 'false';

    const parseTagIdList = (val: unknown): number[] => {
      if (!val) return [];
      return String(val)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    };
    const includeTagIds = parseTagIdList(req.query.includeTagIds);
    const excludeTagIds = parseTagIdList(req.query.excludeTagIds);
    const includeMode: 'AND' | 'OR' =
      String(req.query.includeMode || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
    const recursive = req.query.recursive !== '0' && req.query.recursive !== 'false';
    const rawFolderId = req.query.folderId !== undefined ? Number(req.query.folderId) : NaN;
    const folderId = Number.isInteger(rawFolderId) && rawFolderId > 0 ? rawFolderId : null;

    const searchResult = await executeHybridTagAiSearch({
      rawQuery,
      limit,
      threshold,
      untaggedOnly,
      favoriteOnly,
      includeAlreadyTagged,
      includeTagIds,
      excludeTagIds,
      includeMode,
      recursive,
      folderId,
    });
    const counts = getEmbeddingCounts();

    if (searchResult.matches.length === 0) {
      res.json({
        ok: true,
        success: true,
        query: rawQuery,
        translatedPrompt: searchResult.translatedPrompt,
        wasTranslated: searchResult.wasTranslated,
        provider: searchResult.provider,
        indexedCount: searchResult.indexedCount,
        totalImages: counts.totalImages,
        unembeddedCount: counts.unembeddedCount,
        searchElapsedMs: searchResult.searchElapsedMs,
        totalElapsedMs: +(performance.now() - tStart).toFixed(1),
        threshold,
        matchedTags: searchResult.matchedTags,
        includeAlreadyTagged: searchResult.includeAlreadyTagged,
        alreadyTaggedExcludedCount: searchResult.alreadyTaggedExcludedCount,
        autoEmbeddedCount: searchResult.autoEmbeddedCount,
        usedTagPrototypes: searchResult.usedTagPrototypes,
        usedClipText: searchResult.usedClipText,
        negativeTags: searchResult.negativeTags,
        exclusiveSiblingExcludedCount: searchResult.exclusiveSiblingExcludedCount,
        rejectedExcludedCount: searchResult.rejectedExcludedCount,
        reviewedNegativeSampleCount: searchResult.reviewedNegativeSampleCount,
        usedNegativeLearning: searchResult.usedNegativeLearning,
        usedWdTagger: searchResult.usedWdTagger,
        wdMatchedCount: searchResult.wdMatchedCount,
        matches: [],
      });
      return;
    }

    const candidateIds = searchResult.matches.map((m) => m.fileId);
    const placeholders = candidateIds.map(() => '?').join(',');

    let filterSql = '';
    const sqlFilterParams: (number | string)[] = [];
    if (favoriteOnly) {
      filterSql += ' AND f.is_favorite = 1';
    }
    if (untaggedOnly) {
      filterSql += ' AND NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)';
    }
    if (folderId !== null) {
      filterSql += ' AND f.folder_id = ?';
      sqlFilterParams.push(folderId);
    }

    const matchedRows = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE f.is_deleted = 0 AND f.media_type = 'image' AND f.id IN (${placeholders})${filterSql}`
      )
      .all(...candidateIds, ...sqlFilterParams) as AiFileDetailRow[];

    const rowMap = new Map<number, AiFileDetailRow>(matchedRows.map((r) => [r.id, r]));

    const tagsByFileId = fetchTagBadgesByFileIds(matchedRows.map((r) => r.id));

    const enrichedMatches = [];
    for (const hit of searchResult.matches) {
      const row = rowMap.get(hit.fileId);
      if (!row) continue;
      enrichedMatches.push({
        ...row,
        similarity: +hit.similarity.toFixed(4),
        alreadyMatchedTag: hit.alreadyMatchedTag,
        matchSource: hit.matchSource,
        tags: tagsByFileId.get(row.id) || [],
      });
      if (enrichedMatches.length >= limit) break;
    }

    res.json({
      ok: true,
      success: true,
      query: rawQuery,
      translatedPrompt: searchResult.translatedPrompt,
      wasTranslated: searchResult.wasTranslated,
      provider: searchResult.provider,
      indexedCount: searchResult.indexedCount,
      totalImages: counts.totalImages,
      unembeddedCount: counts.unembeddedCount,
      searchElapsedMs: searchResult.searchElapsedMs,
      totalElapsedMs: +(performance.now() - tStart).toFixed(1),
      threshold,
      matchedTags: searchResult.matchedTags,
      includeAlreadyTagged: searchResult.includeAlreadyTagged,
      alreadyTaggedExcludedCount: searchResult.alreadyTaggedExcludedCount,
      autoEmbeddedCount: searchResult.autoEmbeddedCount,
      usedTagPrototypes: searchResult.usedTagPrototypes,
      usedClipText: searchResult.usedClipText,
      negativeTags: searchResult.negativeTags,
      exclusiveSiblingExcludedCount: searchResult.exclusiveSiblingExcludedCount,
      rejectedExcludedCount: searchResult.rejectedExcludedCount,
      reviewedNegativeSampleCount: searchResult.reviewedNegativeSampleCount,
      usedNegativeLearning: searchResult.usedNegativeLearning,
      usedWdTagger: searchResult.usedWdTagger,
      wdMatchedCount: searchResult.wdMatchedCount,
      matches: enrichedMatches,
    });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/search-text error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

export default router;
