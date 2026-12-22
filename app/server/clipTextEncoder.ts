import { embedTextTemplatesInWorker } from './aiWorkerClient.ts';

// Offline Japanese -> English Visual Concept Dictionary (sorted longest-first at runtime)
// Designed for zero-latency, 100% private local concept translation into CLIP's English space.
const RAW_JP_VISUAL_DICT: Array<[string, string]> = [
  ['ツインテール', 'twintails pigtails hair'],
  ['ポニーテール', 'ponytail hair'],
  ['ショートヘア', 'short hair'],
  ['ショートカット', 'short hair'],
  ['ロングヘア', 'long hair'],
  ['セミロング', 'medium long hair'],
  ['三つ編み', 'braided hair'],
  ['お団子頭', 'hair bun'],
  ['姫カット', 'hime cut hair'],
  ['オッドアイ', 'heterochromia eyes'],
  ['バストアップ', 'upper body portrait'],
  ['クローズアップ', 'close-up portrait'],
  ['顔アップ', 'close-up face portrait'],
  ['後ろ姿', 'from behind back view'],
  ['見返り', 'looking back over shoulder'],
  ['振り返る', 'looking back over shoulder'],
  ['振り返り', 'looking back over shoulder'],
  ['寝そべる', 'lying down'],
  ['寝転ぶ', 'lying down'],
  ['仰向け', 'lying on back'],
  ['うつ伏せ', 'lying on stomach'],
  ['しゃがむ', 'squatting crouching'],
  ['座っている', 'sitting'],
  ['立っている', 'standing'],
  ['ローアングル', 'low angle view from below'],
  ['ハイアングル', 'high angle view from above'],
  ['セーラー服', 'sailor school uniform'],
  ['スクール水着', 'one-piece school swimsuit'],
  ['ウェディングドレス', 'wedding dress'],
  ['チャイナドレス', 'cheongsam china dress'],
  ['メイド服', 'maid outfit apron'],
  ['バニーガール', 'bunny girl outfit'],
  ['サンタクロース', 'santa costume'],
  ['パーカー', 'hoodie jacket'],
  ['ワンピース', 'one-piece dress'],
  ['ワイシャツ', 'white dress shirt'],
  ['タンクトップ', 'tank top'],
  ['オーバーオール', 'overalls'],
  ['ヘッドホン', 'headphones'],
  ['イヤリング', 'earrings'],
  ['サングラス', 'sunglasses'],
  ['サイバーパンク', 'cyberpunk neon futuristic city'],
  ['スチームパンク', 'steampunk'],
  ['ファンタジー', 'fantasy magical'],
  ['モノクロ', 'monochrome black and white'],
  ['シルエット', 'silhouette backlit'],
  ['木漏れ日', 'sunlight filtering through trees'],
  ['入道雲', 'cumulonimbus summer clouds blue sky'],
  ['ひまわり', 'sunflower flowers'],
  ['街並み', 'cityscape town street'],
  ['路地裏', 'narrow backstreet alley'],
  ['男の娘', 'androgynous cute boy'],
  ['女の子', 'girl young woman'],
  ['男の子', 'boy young man'],
  ['ピンク髪', 'pink hair'],
  ['水色髪', 'light blue aqua hair'],
  ['黒髪', 'black hair'],
  ['金髪', 'blonde yellow hair'],
  ['銀髪', 'silver white hair'],
  ['白髪', 'white hair'],
  ['青髪', 'blue hair'],
  ['赤髪', 'red hair'],
  ['紫髪', 'purple hair'],
  ['緑髪', 'green hair'],
  ['茶髪', 'brown hair'],
  ['赤目', 'red eyes'],
  ['青目', 'blue eyes'],
  ['金目', 'golden yellow eyes'],
  ['緑目', 'green eyes'],
  ['紫目', 'purple eyes'],
  ['ジト目', 'half-closed eyes'],
  ['ウインク', 'winking one eye closed'],
  ['泣き顔', 'crying tears face'],
  ['笑顔', 'smiling happy face'],
  ['微笑み', 'gentle smile'],
  ['赤面', 'blushing embarrassed cheeks'],
  ['照れ', 'shy blushing'],
  ['怒り', 'angry expression'],
  ['驚き', 'surprised expression'],
  ['真剣', 'serious expression'],
  ['涙', 'tears crying'],
  ['全身', 'full body shot'],
  ['横顔', 'side profile face'],
  ['背中', 'bare back from behind'],
  ['座る', 'sitting'],
  ['立ち絵', 'standing full body character'],
  ['ジャンプ', 'jumping in midair'],
  ['走る', 'running'],
  ['歩く', 'walking'],
  ['抱きつく', 'hugging embrace'],
  ['ピース', 'peace sign v sign hand'],
  ['俯瞰', 'high angle bird eye view'],
  ['アオリ', 'low angle view'],
  ['アップ', 'close-up portrait'],
  ['制服', 'school uniform'],
  ['ブレザー', 'blazer uniform'],
  ['水着', 'swimsuit bikini'],
  ['ビキニ', 'bikini swimsuit'],
  ['ドレス', 'dress gown'],
  ['メイド', 'maid outfit'],
  ['和服', 'japanese kimono traditional clothes'],
  ['着物', 'japanese kimono'],
  ['浴衣', 'summer yukata kimono'],
  ['巫女', 'shrine maiden miko outfit'],
  ['私服', 'casual everyday clothes'],
  ['ニット', 'knitted sweater'],
  ['セーター', 'sweater'],
  ['コート', 'coat jacket'],
  ['スーツ', 'business suit'],
  ['体操服', 'gym uniform sportswear'],
  ['ジャージ', 'tracksuit jacket'],
  ['鎧', 'armor knight'],
  ['甲冑', 'armor'],
  ['眼鏡', 'eyeglasses glasses'],
  ['メガネ', 'eyeglasses glasses'],
  ['めがね', 'eyeglasses glasses'],
  ['帽子', 'hat cap'],
  ['リボン', 'ribbon bow'],
  ['マフラー', 'scarf muffler'],
  ['手袋', 'gloves'],
  ['靴下', 'socks stockings'],
  ['ニーソ', 'knee-high socks'],
  ['タイツ', 'tights pantyhose'],
  ['猫耳', 'cat ears nekomimi'],
  ['狐耳', 'fox ears'],
  ['兎耳', 'bunny rabbit ears'],
  ['ケモ耳', 'animal ears'],
  ['翼', 'wings'],
  ['羽', 'feathers wings'],
  ['剣', 'sword katana blade'],
  ['刀', 'katana japanese sword'],
  ['銃', 'gun firearm'],
  ['武器', 'weapon'],
  ['傘', 'umbrella'],
  ['本', 'book reading'],
  ['花束', 'flower bouquet'],
  ['花', 'flowers'],
  ['夕焼け', 'sunset orange sky dusk'],
  ['夕暮れ', 'sunset twilight evening'],
  ['夕日', 'setting sun golden hour'],
  ['朝日', 'sunrise morning light'],
  ['逆光', 'backlighting rim light silhouette'],
  ['夜景', 'night city lights night view'],
  ['夜空', 'night sky'],
  ['星空', 'starry night sky stars'],
  ['青空', 'clear blue sky'],
  ['満月', 'full moon night'],
  ['ネオン', 'neon lights glowing'],
  ['暗闇', 'dark shadows'],
  ['白黒', 'black and white monochrome'],
  ['線画', 'lineart monochrome sketch drawing'],
  ['ラフ', 'rough sketch drawing'],
  ['スケッチ', 'sketch drawing'],
  ['水彩', 'watercolor painting'],
  ['厚塗り', 'impasto digital painting'],
  ['ドット絵', 'pixel art'],
  ['和風', 'traditional japanese style'],
  ['中華', 'chinese style'],
  ['海辺', 'seaside beach coast'],
  ['砂浜', 'sandy beach ocean'],
  ['ビーチ', 'beach ocean summer'],
  ['水中', 'underwater bubbles'],
  ['プール', 'swimming pool water'],
  ['海', 'ocean sea water'],
  ['空', 'sky clouds'],
  ['雲', 'clouds sky'],
  ['月', 'moon night'],
  ['森', 'forest trees woods'],
  ['桜', 'cherry blossoms sakura pink petals'],
  ['紅葉', 'autumn leaves red foliage'],
  ['雪', 'snow winter white'],
  ['雨', 'rain rainy umbrella wet'],
  ['夏', 'summer bright sunlight'],
  ['冬', 'winter cold snow'],
  ['春', 'spring cherry blossoms'],
  ['秋', 'autumn fall leaves'],
  ['廃墟', 'abandoned ruins overgrown'],
  ['ビル', 'tall buildings skyscrapers'],
  ['電車', 'train railway interior'],
  ['駅', 'train station platform'],
  ['教室', 'school classroom desks window'],
  ['学校', 'school building'],
  ['屋上', 'rooftop fence sky'],
  ['部屋', 'indoor room interior'],
  ['室内', 'indoors room'],
  ['ベッド', 'bed bedroom sheets'],
  ['ソファ', 'sofa couch'],
  ['窓辺', 'by the window sunlight'],
  ['窓', 'window'],
  ['カフェ', 'cafe coffee shop table'],
  ['図書館', 'library bookshelves books'],
  ['神社', 'japanese torii shrine'],
  ['教会', 'church stained glass'],
  ['城', 'castle'],
  ['ステージ', 'concert stage spotlight'],
  ['ライブ', 'live concert stage'],
  ['料理', 'food meal dish'],
  ['ケーキ', 'cake dessert sweets'],
  ['スイーツ', 'sweets dessert'],
  ['コーヒー', 'coffee cup'],
  ['猫', 'cat'],
  ['犬', 'dog'],
  ['鳥', 'bird'],
  ['車', 'car automobile'],
  ['バイク', 'motorcycle'],
  ['風景', 'scenery landscape background'],
  ['背景', 'scenic background art'],
  ['少女', 'young girl'],
  ['女性', 'woman female'],
  ['少年', 'young boy'],
  ['男性', 'man male'],
  ['二人', 'two people couple pair'],
  ['カップル', 'couple two people together'],
  ['集合', 'multiple characters group'],
  ['可愛い', 'cute adorable'],
  ['かわいい', 'cute adorable'],
  ['美しい', 'beautiful gorgeous'],
  ['綺麗', 'beautiful pretty'],
  ['きれい', 'beautiful clean'],
  ['かっこいい', 'cool stylish'],
  ['明るい', 'bright sunny'],
  ['暗い', 'dark dim'],
  ['青い', 'blue'],
  ['赤い', 'red'],
  ['白い', 'white'],
  ['黒い', 'black'],
  ['黄色い', 'yellow'],
  ['黄色', 'yellow'],
  ['ピンク', 'pink'],
  ['オレンジ', 'orange'],
  ['水色', 'light blue cyan'],
  ['茶色', 'brown'],
  ['金色', 'golden'],
  ['銀色', 'silver'],
  ['紫色', 'purple'],
  ['緑色', 'green'],
  ['青', 'blue'],
  ['赤', 'red'],
  ['白', 'white'],
  ['黒', 'black'],
  ['紫', 'purple'],
  ['緑', 'green'],
];

const SORTED_JP_VISUAL_DICT = [...RAW_JP_VISUAL_DICT].sort((a, b) => b[0].length - a[0].length);

export function translateVisualQueryToClipEnglish(rawQuery: string): {
  englishPrompt: string;
  wasTranslated: boolean;
} {
  const trimmed = rawQuery.normalize('NFC').trim();
  if (!trimmed) return { englishPrompt: '', wasTranslated: false };

  const hasJapanese = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(trimmed);
  if (!hasJapanese) {
    return { englishPrompt: trimmed, wasTranslated: false };
  }

  let working = trimmed;
  let matchedAny = false;
  for (const [jp, en] of SORTED_JP_VISUAL_DICT) {
    if (working.includes(jp)) {
      working = working.split(jp).join(` ${en} `);
      matchedAny = true;
    }
  }

  working = working
    .replace(/[、。・「」『』（）()【】［］]/g, ' ')
    .replace(/(?:^|\s)[のとでにをがはへやもかだけなでたしてているあるなっ](?=\s|$)/g, ' ')
    .replace(/[\u3040-\u309f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!working) {
    return { englishPrompt: trimmed, wasTranslated: false };
  }

  return { englishPrompt: working, wasTranslated: matchedAny };
}

/**
 * Compute an L2-normalized 512-d CLIP text embedding inside the dedicated AI Worker thread.
 */
export async function computeClipTextQueryEmbedding(rawQuery: string): Promise<{
  embedding: Float32Array;
  englishPrompt: string;
  wasTranslated: boolean;
  provider: string;
}> {
  const { englishPrompt, wasTranslated } = translateVisualQueryToClipEnglish(rawQuery);
  if (!englishPrompt) {
    throw new Error('検索キーワードを入力してください');
  }

  const templates = [
    englishPrompt,
    `an illustration or anime artwork of ${englishPrompt}`,
    `a photo of ${englishPrompt}`,
  ];

  const { embedding, provider } = await embedTextTemplatesInWorker(templates);
  return {
    embedding,
    englishPrompt,
    wasTranslated,
    provider,
  };
}
