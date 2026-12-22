import type Database from 'better-sqlite3';

export const CLIP_EMBEDDING_DIM = 512;
export const CLIP_MODEL_VERSION = 'Xenova/clip-vit-base-patch32';

/**
 * Safely convert a Node.js SQLite BLOB Buffer into a 4-byte-aligned Float32Array.
 */
export function bufferToFloat32Embedding(buf: Buffer | Uint8Array): Float32Array | null {
  if (!buf || buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null;
  const floatLen = buf.byteLength / 4;
  if (buf.byteOffset % 4 === 0) {
    return new Float32Array(buf.buffer, buf.byteOffset, floatLen);
  }
  const aligned = new Uint8Array(buf.byteLength);
  aligned.set(buf);
  return new Float32Array(aligned.buffer, 0, floatLen);
}

export function float32EmbeddingToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

/**
 * Losslessly migrate legacy single-PK file_embeddings(file_id PRIMARY KEY)
 * to composite PRIMARY KEY (file_id, model_version) for multi-model coexistence.
 */
export function migrateFileEmbeddingsCompositePrimaryKeyWithDb(db: Database.Database): void {
  try {
    const row = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'file_embeddings'")
      .get() as { sql?: string } | undefined;
    if (!row?.sql) return;

    const hasCompositePk = /PRIMARY\s+KEY\s*\(\s*file_id\s*,\s*model_version\s*\)/i.test(row.sql);
    if (hasCompositePk) return;

    const tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE file_embeddings_new (
          file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
          model_version TEXT NOT NULL,
          embedding BLOB NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (file_id, model_version)
        );
        INSERT OR REPLACE INTO file_embeddings_new (file_id, model_version, embedding, updated_at)
          SELECT
            file_id,
            COALESCE(NULLIF(model_version, ''), 'Xenova/clip-vit-base-patch32'),
            embedding,
            COALESCE(updated_at, datetime('now'))
          FROM file_embeddings;
        DROP TABLE file_embeddings;
        ALTER TABLE file_embeddings_new RENAME TO file_embeddings;
        CREATE INDEX IF NOT EXISTS idx_file_embeddings_model ON file_embeddings(model_version);
      `);
    });
    tx();
    const preserved =
      (db.prepare('SELECT COUNT(*) AS cnt FROM file_embeddings').get() as { cnt: number })?.cnt ??
      0;
    console.log(
      `[DB Migration] Upgraded file_embeddings to composite PRIMARY KEY (file_id, model_version) (${preserved} vectors preserved)`
    );
  } catch (err) {
    console.warn('[DB Migration] file_embeddings composite PK check warning:', err);
  }
}

export function upsertFileEmbeddingsBatchWithDb(
  db: Database.Database,
  items: Array<{ fileId: number; embedding: Float32Array; modelVersion?: string }>
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  const stmt = db.prepare(`
    INSERT INTO file_embeddings (file_id, model_version, embedding, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(file_id, model_version) DO UPDATE SET
      embedding = excluded.embedding,
      updated_at = excluded.updated_at
  `);

  const tx = db.transaction((batch: typeof items) => {
    let saved = 0;
    for (const item of batch) {
      stmt.run(
        item.fileId,
        item.modelVersion || CLIP_MODEL_VERSION,
        float32EmbeddingToBuffer(item.embedding)
      );
      saved++;
    }
    return saved;
  });

  return tx(items);
}

export function getFileEmbeddingWithDb(
  db: Database.Database,
  fileId: number,
  modelVersion = CLIP_MODEL_VERSION
): Float32Array | null {
  const row = db
    .prepare('SELECT embedding FROM file_embeddings WHERE file_id = ? AND model_version = ?')
    .get(fileId, modelVersion) as { embedding: Buffer } | undefined;
  if (!row?.embedding) return null;
  const parsed = bufferToFloat32Embedding(row.embedding);
  if (!parsed || parsed.length < 64) return null;
  return new Float32Array(parsed);
}

export function deleteFileEmbeddingWithDb(
  db: Database.Database,
  fileId: number,
  modelVersion?: string
): void {
  try {
    if (modelVersion) {
      db.prepare('DELETE FROM file_embeddings WHERE file_id = ? AND model_version = ?').run(
        fileId,
        modelVersion
      );
    } else {
      db.prepare('DELETE FROM file_embeddings WHERE file_id = ?').run(fileId);
    }
  } catch {
    // ignore if table not ready
  }
}
