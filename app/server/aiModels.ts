import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR } from './paths.ts';
import { db, CLIP_EMBEDDING_DIM, CLIP_MODEL_VERSION } from './db.ts';
import { pickLocale, type ServerLocale } from './i18n.ts';

export const SIGLIP2_MODEL_VERSION = 'google/siglip2-base-patch16-384';
export const SIGLIP2_EMBEDDING_DIM = 768;

export interface EmbeddingModelSpec {
  id: string;
  displayName: string;
  dim: number;
  subdir: string;
  inputSize: number;
  multilingual: boolean;
  minVisionBytes: number;
}

export const EMBEDDING_MODELS: Record<string, EmbeddingModelSpec> = {
  [CLIP_MODEL_VERSION]: {
    id: CLIP_MODEL_VERSION,
    displayName: 'CLIP ViT-B/32 (512d)',
    dim: CLIP_EMBEDDING_DIM,
    subdir: 'clip-vit-base-patch32',
    inputSize: 224,
    multilingual: false,
    minVisionBytes: 100 * 1024 * 1024,
  },
  [SIGLIP2_MODEL_VERSION]: {
    id: SIGLIP2_MODEL_VERSION,
    displayName: 'SigLIP 2 Base-384 Multilingual (768d)',
    dim: SIGLIP2_EMBEDDING_DIM,
    subdir: 'siglip2-base-patch16-384',
    inputSize: 384,
    multilingual: true,
    minVisionBytes: 150 * 1024 * 1024,
  },
};

export function getModelSpec(modelId: string): EmbeddingModelSpec {
  return EMBEDDING_MODELS[modelId] || EMBEDDING_MODELS[CLIP_MODEL_VERSION];
}

export function isEmbeddingModelFilesReady(modelId: string): boolean {
  const spec = EMBEDDING_MODELS[modelId];
  if (!spec) return false;
  try {
    const dir = path.join(MODELS_DIR, spec.subdir);
    const visionAbs = path.join(dir, 'vision_model.onnx');
    const textAbs = path.join(dir, 'text_model.onnx');
    const tokAbs = path.join(dir, 'tokenizer.json');
    if (!fs.existsSync(visionAbs) || fs.statSync(visionAbs).size < spec.minVisionBytes) {
      return false;
    }
    if (modelId === SIGLIP2_MODEL_VERSION) {
      return fs.existsSync(textAbs) && fs.existsSync(tokAbs);
    }
    return true;
  } catch {
    return false;
  }
}

export function getActiveEmbeddingModelId(): string {
  try {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'active_embedding_model'")
      .get() as { value?: string } | undefined;
    if (row?.value && EMBEDDING_MODELS[row.value]) {
      return row.value;
    }
  } catch {
    // fallback
  }
  return CLIP_MODEL_VERSION;
}

export function setActiveEmbeddingModelId(modelId: string): string {
  if (!EMBEDDING_MODELS[modelId]) {
    throw new Error(`Unsupported embedding model: ${modelId}`);
  }
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES ('active_embedding_model', ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now')
  `).run(modelId);
  return modelId;
}

export function getModelEmbeddingCounts(modelId: string): {
  totalImages: number;
  embeddedCount: number;
  unembeddedCount: number;
  progressPercent: number;
} {
  const totalImages =
    (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM files WHERE is_deleted = 0 AND media_type = 'image'")
        .get() as { cnt: number }
    )?.cnt ?? 0;

  const embeddedCount =
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM file_embeddings fe
           INNER JOIN files f ON f.id = fe.file_id
           WHERE f.is_deleted = 0 AND f.media_type = 'image' AND fe.model_version = ?`
        )
        .get(modelId) as { cnt: number }
    )?.cnt ?? 0;

  const unembeddedCount = Math.max(0, totalImages - embeddedCount);
  const progressPercent =
    totalImages > 0 ? +((embeddedCount / totalImages) * 100).toFixed(1) : 100;

  return { totalImages, embeddedCount, unembeddedCount, progressPercent };
}

export function purgeModelEmbeddings(modelId: string, locale: ServerLocale = 'en'): number {
  const active = getActiveEmbeddingModelId();
  if (modelId === active) {
    throw new Error(
      pickLocale(
        locale,
        '現在アクティブなモデルのベクトルは削除できません',
        'Cannot delete embeddings for the currently active model'
      )
    );
  }
  const res = db.prepare('DELETE FROM file_embeddings WHERE model_version = ?').run(modelId);
  return res.changes;
}
