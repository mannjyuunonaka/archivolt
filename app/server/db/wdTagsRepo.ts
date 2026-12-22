import type Database from 'better-sqlite3';
import type { WdPredictedTag } from '../wdTaggerWorker.ts';

// High-frequency Danbooru/WD14 English -> Japanese synonym mapping for FTS5 search & user tag matching
const WD_EN_TO_JP_SYNONYMS: Record<string, string[]> = {
  '1girl': ['少女', '女の子', '女性'],
  '1boy': ['少年', '男の子', '男性'],
  '2girls': ['二人', '少女'],
  'multiple girls': ['集合', '複数'],
  'solo': ['ソロ', '単体'],
  'smile': ['笑顔'],
  'open mouth': ['笑顔', '口開き'],
  'blush': ['赤面', '照れ'],
  'cry': ['泣き顔'],
  'crying': ['泣き顔'],
  'long hair': ['ロングヘア', '長髪'],
  'short hair': ['ショートヘア', '短髪'],
  'twintails': ['ツインテール'],
  'ponytail': ['ポニーテール'],
  'blue hair': ['青髪'],
  'blonde hair': ['金髪'],
  'black hair': ['黒髪'],
  'white hair': ['白髪', '銀髪'],
  'silver hair': ['銀髪', '白髪'],
  'pink hair': ['ピンク髪'],
  'red hair': ['赤髪'],
  'brown hair': ['茶髪'],
  'purple hair': ['紫髪'],
  'green hair': ['緑髪'],
  'blue eyes': ['青い瞳', '青目'],
  'red eyes': ['赤い瞳', '赤目'],
  'green eyes': ['緑の瞳'],
  'yellow eyes': ['金色の瞳'],
  'glasses': ['眼鏡', 'メガネ'],
  'cat ears': ['猫耳', 'ケモミミ'],
  'animal ears': ['獣耳', 'ケモミミ'],
  'school uniform': ['制服', '学生服'],
  'sailor collar': ['セーラー服'],
  'swimsuit': ['水着'],
  'bikini': ['ビキニ', '水着'],
  'dress': ['ドレス', 'ワンピース'],
  'kimono': ['着物', '和服'],
  'maid': ['メイド', 'メイド服'],
  'hoodie': ['パーカー'],
  'sunset': ['夕焼け', '夕暮れ'],
  'night': ['夜', '夜景'],
  'night sky': ['夜空', '星空'],
  'starry sky': ['星空', '夜空'],
  'blue sky': ['青空'],
  'cloud': ['雲'],
  'ocean': ['海'],
  'beach': ['ビーチ', '海辺'],
  'rain': ['雨'],
  'snow': ['雪'],
  'cherry blossoms': ['桜', '春'],
  'flower': ['花'],
  'forest': ['森'],
  'city': ['街', '都市'],
  'bedroom': ['部屋', 'ベッド'],
  'classroom': ['教室', '学校'],
  'window': ['窓', '窓辺'],
  'monochrome': ['モノクロ', '白黒'],
  'greyscale': ['モノクロ', '白黒'],
  'lineart': ['線画'],
  'sketch': ['ラフ', 'スケッチ'],
  'chibi': ['ちびキャラ', 'デフォルメ'],
  'portrait': ['ポートレート', '顔アップ'],
  'upper body': ['上半身'],
  'full body': ['全身'],
  'sitting': ['座り'],
  'standing': ['立ち'],
  'lying': ['寝転び'],
  'looking at viewer': ['カメラ目線'],
  'cat': ['猫'],
  'dog': ['犬'],
  'food': ['料理', '食べ物'],
  'cake': ['ケーキ', 'スイーツ'],
  'sword': ['剣'],
  'wings': ['翼', '羽'],
  'angel': ['天使'],
  'witch': ['魔女'],
  'cyberpunk': ['サイバーパンク'],
  'mecha': ['メカ', 'ロボット'],
};

export function getJapaneseSynonymsForWdTag(tagName: string): string[] {
  return WD_EN_TO_JP_SYNONYMS[tagName.toLowerCase()] || [];
}

export function buildWdTagsSearchText(tags: WdPredictedTag[]): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    if (!seen.has(t.name)) {
      seen.add(t.name);
      parts.push(t.name);
    }
    const jpList = getJapaneseSynonymsForWdTag(t.name);
    for (const jp of jpList) {
      if (!seen.has(jp)) {
        seen.add(jp);
        parts.push(jp);
      }
    }
  }
  return parts.join(' ');
}

let isFileAiTagsFtsReady = false;

export function isWdTagsFtsReady(): boolean {
  return isFileAiTagsFtsReady;
}

export function ensureFileAiTagsSchemaWithDb(db: Database.Database): void {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS file_ai_tags (
        file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
        model_version TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        tags_text TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS file_ai_tags_fts USING fts5(
        tags_text,
        content='file_ai_tags',
        content_rowid='file_id',
        tokenize='trigram'
      );

      CREATE TRIGGER IF NOT EXISTS file_ai_tags_fts_ai AFTER INSERT ON file_ai_tags BEGIN
        INSERT INTO file_ai_tags_fts(rowid, tags_text) VALUES (new.file_id, COALESCE(new.tags_text, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS file_ai_tags_fts_ad AFTER DELETE ON file_ai_tags BEGIN
        INSERT INTO file_ai_tags_fts(file_ai_tags_fts, rowid, tags_text) VALUES ('delete', old.file_id, COALESCE(old.tags_text, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS file_ai_tags_fts_au AFTER UPDATE OF tags_text ON file_ai_tags BEGIN
        INSERT INTO file_ai_tags_fts(file_ai_tags_fts, rowid, tags_text) VALUES ('delete', old.file_id, COALESCE(old.tags_text, ''));
        INSERT INTO file_ai_tags_fts(rowid, tags_text) VALUES (new.file_id, COALESCE(new.tags_text, ''));
      END;
    `);
    isFileAiTagsFtsReady = true;
  } catch (err) {
    isFileAiTagsFtsReady = false;
    console.warn('[DB WD-Tags] Failed to ensure file_ai_tags / FTS5 schema:', err);
  }
}

export function upsertFileAiTagsBatchWithDb(
  db: Database.Database,
  modelVersion: string,
  items: Array<{ fileId: number; tags: WdPredictedTag[] }>
): number {
  if (items.length === 0) return 0;
  const stmt = db.prepare(`
    INSERT INTO file_ai_tags (file_id, model_version, tags_json, tags_text, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(file_id) DO UPDATE SET
      model_version = excluded.model_version,
      tags_json = excluded.tags_json,
      tags_text = excluded.tags_text,
      updated_at = excluded.updated_at
  `);

  const tx = db.transaction((batch: typeof items) => {
    let saved = 0;
    for (const item of batch) {
      stmt.run(
        item.fileId,
        modelVersion,
        JSON.stringify(item.tags),
        buildWdTagsSearchText(item.tags)
      );
      saved++;
    }
    return saved;
  });

  return tx(items);
}

export function getFileAiTagsWithDb(
  db: Database.Database,
  fileId: number,
  modelVersion?: string
): WdPredictedTag[] | null {
  try {
    const row = modelVersion
      ? (db
          .prepare('SELECT tags_json FROM file_ai_tags WHERE file_id = ? AND model_version = ?')
          .get(fileId, modelVersion) as { tags_json?: string } | undefined)
      : (db
          .prepare('SELECT tags_json FROM file_ai_tags WHERE file_id = ?')
          .get(fileId) as { tags_json?: string } | undefined);
    if (!row?.tags_json) return null;
    const parsed = JSON.parse(row.tags_json) as WdPredictedTag[];
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getFileAiTagsCountsWithDb(
  db: Database.Database,
  modelVersion: string
): { totalImages: number; taggedCount: number; untaggedCount: number } {
  const totalImages =
    (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM files WHERE is_deleted = 0 AND media_type = 'image'")
        .get() as { cnt: number }
    )?.cnt ?? 0;
  const taggedCount =
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM file_ai_tags fat
           INNER JOIN files f ON f.id = fat.file_id
           WHERE f.is_deleted = 0 AND f.media_type = 'image' AND fat.model_version = ?`
        )
        .get(modelVersion) as { cnt: number }
    )?.cnt ?? 0;
  return {
    totalImages,
    taggedCount,
    untaggedCount: Math.max(0, totalImages - taggedCount),
  };
}
