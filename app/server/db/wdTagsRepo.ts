import type Database from 'better-sqlite3';
import type { WdPredictedTag } from '../wdTaggerWorker.ts';

// High-frequency Danbooru/WD14 English -> Japanese synonym mapping for FTS5 search & user tag matching
const WD_EN_TO_JP_SYNONYMS: Record<string, string[]> = {
  // Subject count / scale
  '1girl': ['少女', '女の子', '女性'],
  '1boy': ['少年', '男の子', '男性'],
  '2girls': ['二人', '少女'],
  '2boys': ['二人', '少年'],
  'multiple girls': ['集合', '複数'],
  'multiple boys': ['集合', '複数'],
  'solo': ['ソロ', '単体'],
  'couple': ['カップル', '二人'],
  'group': ['集合', '複数'],
  'petite': ['小柄', '小'],
  'tall': ['長身', '大'],
  'curvy': ['グラマー', '大'],
  'muscular': ['筋肉'],
  'slender': ['スレンダー', '細身'],
  'mature female': ['大人の女性', 'お姉さん'],
  'loli': ['小柄', '小'],
  // Expression / face
  'smile': ['笑顔'],
  'grin': ['笑顔', 'ニヤリ'],
  'light smile': ['微笑み', '笑顔'],
  'open mouth': ['笑顔', '口開き'],
  'closed mouth': ['口閉じ'],
  'blush': ['赤面', '照れ'],
  'cry': ['泣き顔'],
  'crying': ['泣き顔'],
  'tears': ['涙', '泣き顔'],
  'angry': ['怒り'],
  'surprised': ['驚き'],
  'serious': ['真剣'],
  'wink': ['ウインク'],
  'one eye closed': ['ウインク'],
  'half-closed eyes': ['ジト目'],
  'expressionless': ['無表情'],
  // Hair & eyes
  'long hair': ['ロングヘア', '長髪'],
  'short hair': ['ショートヘア', '短髪'],
  'medium hair': ['セミロング', 'ミディアム'],
  'very long hair': ['ロングヘア', '超ロング'],
  'twintails': ['ツインテール'],
  'ponytail': ['ポニーテール'],
  'side ponytail': ['サイドテール', 'ポニーテール'],
  'braid': ['三つ編み'],
  'twin braids': ['三つ編み', 'おさげ'],
  'hair bun': ['お団子頭'],
  'bob cut': ['ボブ'],
  'hime cut': ['姫カット'],
  'bangs': ['前髪'],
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
  'grey hair': ['グレー髪', '銀髪'],
  'blue eyes': ['青い瞳', '青目'],
  'red eyes': ['赤い瞳', '赤目'],
  'green eyes': ['緑の瞳', '緑目'],
  'yellow eyes': ['金色の瞳', '金目'],
  'brown eyes': ['茶目'],
  'purple eyes': ['紫目'],
  'heterochromia': ['オッドアイ'],
  // Camera viewpoint / angle / framing
  'portrait': ['ポートレート', '顔アップ'],
  'close-up': ['クローズアップ', 'アップ', '顔アップ'],
  'upper body': ['上半身', 'バストアップ'],
  'cowboy shot': ['ニーショット', '膝上'],
  'full body': ['全身', '立ち絵'],
  'wide shot': ['引き', 'ロングショット'],
  'from below': ['アオリ', 'ローアングル'],
  'from above': ['俯瞰', 'ハイアングル'],
  'from behind': ['後ろ姿', '背面'],
  'from side': ['横向き', '横アングル'],
  'straight-on': ['正面'],
  'dutch angle': ['ダッチアングル', '斜め構図'],
  'fisheye': ['魚眼'],
  'pov': ['主観', '一人称視点'],
  'foreshortening': ['パース', '遠近感'],
  'profile': ['横顔'],
  'looking at viewer': ['カメラ目線', '視線'],
  'looking back': ['見返り', '振り返り'],
  'looking up': ['見上げ'],
  'looking down': ['見下ろし'],
  'looking away': ['目線外し', '横目'],
  'looking to the side': ['横目'],
  'dynamic angle': ['ダイナミックアングル', '俯瞰'],
  // Pose / posture / gestures
  'sitting': ['座り', '座っている'],
  'standing': ['立ち', '立ち絵'],
  'lying': ['寝転び', '寝そべる'],
  'on back': ['仰向け'],
  'on stomach': ['うつ伏せ'],
  'on side': ['横向き寝', '横向き'],
  'squatting': ['しゃがみ', 'しゃがむ'],
  'crouching': ['しゃがみ', '中腰'],
  'kneeling': ['膝立ち', '跪き'],
  'seiza': ['正座'],
  'wariza': ['女の子座り', 'ぺたん座り'],
  'indian style': ['あぐら'],
  'all fours': ['四つん這い'],
  'leaning forward': ['前傾', '前かがみ'],
  'leaning back': ['のけぞり', '背もたれ'],
  'stretching': ['伸び', 'ストレッチ'],
  'jumping': ['ジャンプ', '跳躍'],
  'running': ['走る', 'ランニング'],
  'walking': ['歩く', '歩行'],
  'arms up': ['腕上げ', '万歳'],
  'arm up': ['片腕上げ', '腕上げ'],
  'arms behind back': ['後ろ手'],
  'arms behind head': ['頭の後ろで手'],
  'crossed arms': ['腕組み'],
  'hand on hip': ['腰に手'],
  'hands on hips': ['両手を腰に', '腰に手'],
  'hand on own face': ['顔に手'],
  'hand on own cheek': ['頬に手'],
  'v': ['ピース', 'ブイサイン'],
  'peace sign': ['ピース'],
  'double v': ['ダブルピース'],
  'crossed legs': ['足組み'],
  'knees up': ['体育座り', '膝立て'],
  'arched back': ['反り', '背中'],
  'contrapposto': ['コントラポスト', '重心'],
  'turning around': ['振り返り', '見返り'],
  'looking over shoulder': ['見返り', '振り返り'],
  'spread arms': ['腕広げ'],
  'outstretched arm': ['手を伸ばす'],
  'reaching towards viewer': ['手を伸ばす'],
  'hugging': ['抱きつく', 'ハグ'],
  'holding': ['持ち'],
  'salute': ['敬礼'],
  'pointing': ['指差し'],
  'head tilt': ['首かしげ'],
  'ass visible through thighs': ['振り返り'],
  // Costumes / tops / bottoms / footwear / accessories
  'school uniform': ['制服', '学生服'],
  'serafuku': ['セーラー服', '制服'],
  'sailor collar': ['セーラー服'],
  'blazer': ['ブレザー', '制服'],
  'necktie': ['ネクタイ'],
  'bowtie': ['蝶ネクタイ'],
  'swimsuit': ['水着'],
  'bikini': ['ビキニ', '水着'],
  'one-piece swimsuit': ['ワンピース水着', '水着'],
  'school swimsuit': ['スクール水着', '水着'],
  'competition swimsuit': ['競泳水着', '水着'],
  'dress': ['ドレス', 'ワンピース'],
  'sundress': ['サマードレス', 'ワンピース'],
  'wedding dress': ['ウェディングドレス', 'ドレス'],
  'china dress': ['チャイナドレス'],
  'kimono': ['着物', '和服'],
  'yukata': ['浴衣', '和服'],
  'miko': ['巫女', '和服'],
  'maid': ['メイド', 'メイド服'],
  'apron': ['エプロン'],
  'hoodie': ['パーカー'],
  'jacket': ['ジャケット'],
  'coat': ['コート'],
  'cardigan': ['カーディガン'],
  'sweater': ['セーター', 'ニット'],
  'turtleneck': ['タートルネック', 'ニット'],
  'white shirt': ['ワイシャツ', '白シャツ'],
  'collared shirt': ['シャツ', 'ワイシャツ'],
  't-shirt': ['Tシャツ', 'シャツ'],
  'tank top': ['タンクトップ'],
  'camisole': ['キャミソール'],
  'crop top': ['クロップトップ', 'へそ出し'],
  'off shoulder': ['オフショルダー'],
  'business suit': ['スーツ'],
  'suit': ['スーツ'],
  'shorts': ['ショートパンツ', '短パン'],
  'denim shorts': ['デニムショート', 'ショートパンツ'],
  'miniskirt': ['ミニスカート', 'スカート'],
  'pleated skirt': ['プリーツスカート', 'スカート'],
  'long skirt': ['ロングスカート', 'スカート'],
  'skirt': ['スカート'],
  'jeans': ['ジーンズ', 'デニム'],
  'pants': ['パンツ', 'ズボン'],
  'leggings': ['レギンス'],
  'tights': ['タイツ'],
  'pantyhose': ['パンスト', 'タイツ'],
  'thighhighs': ['ニーソ', 'ニーハイ'],
  'knee-high socks': ['ニーソ', '靴下'],
  'socks': ['靴下'],
  'garter straps': ['ガーターベルト'],
  'boots': ['ブーツ'],
  'high heels': ['ハイヒール', 'ヒール'],
  'sneakers': ['スニーカー'],
  'loafers': ['ローファー'],
  'barefoot': ['素足', '裸足'],
  'gym uniform': ['体操服'],
  'track jacket': ['ジャージ'],
  'sportswear': ['スポーツウェア', 'ジャージ'],
  'leotard': ['レオタード'],
  'bodysuit': ['ボディスーツ'],
  'bunny girl': ['バニーガール', 'バニー'],
  'playboy bunny': ['バニーガール', 'バニー'],
  'santa costume': ['サンタ服', 'サンタ'],
  'armor': ['鎧', '甲冑'],
  'military uniform': ['軍服'],
  'nurse': ['ナース', '看護師'],
  'idol': ['アイドル衣装', 'アイドル'],
  'pajamas': ['パジャマ', '部屋着'],
  'lingerie': ['ランジェリー', '下着'],
  'gloves': ['手袋'],
  'fingerless gloves': ['指なし手袋', '手袋'],
  'scarf': ['マフラー', 'スカーフ'],
  'ribbon': ['リボン'],
  'glasses': ['眼鏡', 'メガネ'],
  'sunglasses': ['サングラス'],
  'hat': ['帽子'],
  'beret': ['ベレー帽', '帽子'],
  'cap': ['キャップ', '帽子'],
  'choker': ['チョーカー'],
  'necklace': ['ネックレス'],
  'earrings': ['イヤリング', 'ピアス'],
  'headphones': ['ヘッドホン'],
  'cat ears': ['猫耳', 'ケモミミ'],
  'rabbit ears': ['兎耳', 'うさ耳', 'ケモミミ'],
  'fox ears': ['狐耳', 'ケモミミ'],
  'animal ears': ['獣耳', 'ケモミミ'],
  'wings': ['翼', '羽'],
  'halo': ['ヘイロー', '光輪'],
  'horns': ['角', 'ツノ'],
  'tail': ['尻尾'],
  // Media / style / rendering
  'photo (medium)': ['人物写真', '写真', '実写'],
  'photorealistic': ['人物写真', '実写', 'リアル'],
  'realistic': ['実写', 'リアル'],
  'cosplay': ['コスプレ', '人物写真'],
  '3d': ['3Dキャラ', '3D', 'CG'],
  'cg': ['3D', 'CG'],
  'monochrome': ['モノクロ', '白黒'],
  'greyscale': ['モノクロ', '白黒'],
  'lineart': ['線画'],
  'sketch': ['ラフ', 'スケッチ'],
  'watercolor (medium)': ['水彩'],
  'traditional media': ['アナログ'],
  'pixel art': ['ドット絵'],
  'chibi': ['ちびキャラ', 'デフォルメ'],
  'anime coloring': ['アニメ塗り'],
  'cel rendering': ['セル塗り'],
  // Background / lighting / props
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
  'backlighting': ['逆光'],
  'simple background': ['単色背景', '白背景'],
  'white background': ['白背景'],
  'outdoors': ['屋外'],
  'indoors': ['室内', '屋内'],
  'cat': ['猫'],
  'dog': ['犬'],
  'food': ['料理', '食べ物'],
  'cake': ['ケーキ', 'スイーツ'],
  'sword': ['剣'],
  'umbrella': ['傘'],
  'book': ['本'],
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
