import type express from 'express';
import { db, CLIP_MODEL_VERSION, type DbTagBadge } from '../../db.ts';
import { getClipProviderSummary } from '../../aiEngine.ts';
import {
  EMBEDDING_MODELS,
  SIGLIP2_MODEL_VERSION,
  getActiveEmbeddingModelId,
  isEmbeddingModelFilesReady,
} from '../../aiModels.ts';
import { getEmbeddingCounts, isAiBatchJobRunning } from '../../aiAutoScheduler.ts';
import { pickLocale, resolveRequestLocale, type ServerLocale } from '../../i18n.ts';
import { chunkArray } from '../utils.ts';

export const SQLITE_IN_CHUNK_SIZE = 400;

export interface CandidateFileRow {
  id: number;
  thumbnail_path: string | null;
  file_hash: string;
  content_hash: string | null;
}

export interface AiFileDetailRow {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  filename: string;
  original_name: string | null;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  content_hash: string | null;
  width: number;
  height: number;
  aspect_ratio: number;
  duration: number;
  page_count: number;
  thumbnail_path: string | null;
  preview_path: string | null;
  taken_at: string | null;
  mtime: number;
  is_deleted: number;
  rating: number;
  is_favorite: number;
  thumb_version: number;
  notes: string;
  rotation: number;
  stack_id: number | null;
  stack_order: number;
  is_stack_cover: number;
  is_animated: number;
  created_at: string;
}

export interface Siglip2BackfillJobState {
  isRunning: boolean;
  stopRequested: boolean;
  processedInRun: number;
  speedImgPerSec: number | null;
  lastError: string | null;
}

export interface WdTaggerJobState {
  isRunning: boolean;
  stopRequested: boolean;
  processedInRun: number;
  speedImgPerSec: number | null;
  lastError: string | null;
}

// Single shared mutable state holders across all AI sub-routers
export const sessionSkippedMissingThumbIds = new Set<number>();

export const siglip2BackfillJobState: Siglip2BackfillJobState = {
  isRunning: false,
  stopRequested: false,
  processedInRun: 0,
  speedImgPerSec: null,
  lastError: null,
};

export const wdTaggerJobState: WdTaggerJobState = {
  isRunning: false,
  stopRequested: false,
  processedInRun: 0,
  speedImgPerSec: null,
  lastError: null,
};

// 409 busy check helpers
export function isEmbedBatchBusy(): boolean {
  return isAiBatchJobRunning();
}

export function isAnyEmbeddingJobRunning(): boolean {
  return siglip2BackfillJobState.isRunning || isAiBatchJobRunning();
}

export function buildEmbedBatchBusyPayload(req: express.Request) {
  const counts = getEmbeddingCounts(CLIP_MODEL_VERSION);
  const providerInfo = getClipProviderSummary();
  return {
    ok: false,
    busy: true,
    error: pickLocale(
      resolveRequestLocale(req),
      '現在別のAIベクトル一括計算バッチが実行中です',
      'Another AI embedding batch job is currently running'
    ),
    remaining: counts.unembeddedCount,
    embeddedCount: counts.embeddedCount,
    totalImages: counts.totalImages,
    provider: providerInfo.provider,
  };
}

export function buildPurgeEmbeddingsBusyPayload(locale: ServerLocale) {
  return {
    ok: false,
    busy: true,
    error: pickLocale(
      locale,
      'AIベクトル構築ジョブの実行中は埋め込みデータを削除できません。先にジョブを停止してください。',
      'Cannot purge embeddings while an AI embedding job is running. Stop the job first.'
    ),
  };
}

// Shared model, chunking, validation & tag badge helpers
export function isKnownEmbeddingModelId(modelId: string): boolean {
  return Object.prototype.hasOwnProperty.call(EMBEDDING_MODELS, modelId);
}

export function resolveEffectiveEmbeddingModelId(): string {
  const activeModelId = getActiveEmbeddingModelId();
  return activeModelId === SIGLIP2_MODEL_VERSION &&
    isEmbeddingModelFilesReady(SIGLIP2_MODEL_VERSION)
    ? SIGLIP2_MODEL_VERSION
    : CLIP_MODEL_VERSION;
}

export function chunkForSqliteIn<T>(
  items: readonly T[],
  chunkSize = SQLITE_IN_CHUNK_SIZE
): T[][] {
  return chunkArray(items, chunkSize);
}

export function parsePositiveFileIdParam(raw: unknown): number | null {
  const fileId = Number(raw);
  if (!Number.isFinite(fileId) || fileId <= 0) {
    return null;
  }
  return fileId;
}

export function sendInvalidFileIdResponse(
  req: express.Request,
  res: express.Response
): void {
  res.status(400).json({
    error: pickLocale(
      resolveRequestLocale(req),
      '無効なファイルIDです',
      'Invalid fileId'
    ),
  });
}

export function fetchTagBadgesByFileIds(
  fileIds: readonly number[]
): Map<number, DbTagBadge[]> {
  const tagsByFileId = new Map<number, DbTagBadge[]>();
  if (fileIds.length === 0) return tagsByFileId;

  for (const chunk of chunkForSqliteIn(fileIds)) {
    const placeholders = chunk.map(() => '?').join(',');
    const tagLinks = db
      .prepare(
        `SELECT ft.file_id, t.id, t.name, t.color, t.parent_id
         FROM file_tags ft
         INNER JOIN tags t ON t.id = ft.tag_id
         WHERE ft.file_id IN (${placeholders})
         ORDER BY t.sort_order ASC, t.id ASC`
      )
      .all(...chunk) as Array<{
      file_id: number;
      id: number;
      name: string;
      color: string;
      parent_id: number | null;
    }>;

    for (const link of tagLinks) {
      let list = tagsByFileId.get(link.file_id);
      if (!list) {
        list = [];
        tagsByFileId.set(link.file_id, list);
      }
      list.push({
        id: link.id,
        name: link.name,
        color: link.color,
        parent_id: link.parent_id,
      });
    }
  }

  return tagsByFileId;
}
