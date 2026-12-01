export interface TagColorOption {
  hex: string;
  name: string;
  isDark?: boolean;
  isLight?: boolean;
}

export const PRESET_TAG_COLORS: TagColorOption[] = [
  // モノトーン系（白・グレー・黒）
  { hex: '#f4f4f5', name: 'オフホワイト', isLight: true },
  { hex: '#cbd5e1', name: 'ライトスレート' },
  { hex: '#94a3b8', name: 'クールグレー' },
  { hex: '#64748b', name: 'ダークグレー' },
  { hex: '#27272a', name: 'チャコール黒', isDark: true },
  { hex: '#18181b', name: 'ジェットブラック', isDark: true },

  // レッド / ローズ / ピンク
  { hex: '#ef4444', name: 'レッド' },
  { hex: '#f43f5e', name: 'ローズ' },
  { hex: '#ec4899', name: 'ピンク' },

  // オレンジ / アンバー / イエロー
  { hex: '#f97316', name: 'オレンジ' },
  { hex: '#f59e0b', name: 'アンバー' },
  { hex: '#eab308', name: 'イエロー', isLight: true },

  // グリーン / エメラルド / ティール
  { hex: '#84cc16', name: 'ライム', isLight: true },
  { hex: '#10b981', name: 'エメラルド' },
  { hex: '#14b8a6', name: 'ティール' },
  { hex: '#06b6d4', name: 'シアン' },

  // ブルー / スカイ / インディゴ
  { hex: '#0ea5e9', name: 'スカイブルー' },
  { hex: '#3b82f6', name: 'ブルー' },
  { hex: '#6366f1', name: 'インディゴ' },

  // パープル / バイオレット
  { hex: '#8b5cf6', name: 'パープル' },
  { hex: '#a855f7', name: 'バイオレット' },
];

/**
 * 簡易HEX配列としての互換用エクスポート
 */
export const PRESET_COLOR_HEXES: string[] = PRESET_TAG_COLORS.map((c) => c.hex);

/**
 * カラーの相対輝度を計算し、明るい背景（白や明るい黄色・ライム等）であるかを判定
 */
export function isLightColor(hex: string): boolean {
  if (!hex) return false;
  let cleanHex = hex.replace('#', '').trim();
  if (cleanHex.length === 3) {
    cleanHex = cleanHex
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (cleanHex.length !== 6) return false;
  const r = parseInt(cleanHex.substring(0, 2), 16);
  const g = parseInt(cleanHex.substring(2, 4), 16);
  const b = parseInt(cleanHex.substring(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return false;
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness > 155;
}

/**
 * カラーの相対輝度を計算し、極端に暗い（黒やチャコール等ダークUI背景と同化する）かを判定
 */
export function isDarkColor(hex: string): boolean {
  if (!hex) return false;
  let cleanHex = hex.replace('#', '').trim();
  if (cleanHex.length === 3) {
    cleanHex = cleanHex
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (cleanHex.length !== 6) return false;
  const r = parseInt(cleanHex.substring(0, 2), 16);
  const g = parseInt(cleanHex.substring(2, 4), 16);
  const b = parseInt(cleanHex.substring(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return false;
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness < 55;
}

/**
 * ダークUI背景（#121214, #18181b等）で埋もれないための視認性クラスを算出
 */
export function getColorVisibilityClass(hex: string): string {
  if (isDarkColor(hex)) {
    return 'border border-zinc-600 ring-1 ring-white/20';
  }
  if (isLightColor(hex)) {
    return 'border border-zinc-400/80 shadow-xs';
  }
  return 'border border-black/20 ring-1 ring-white/10';
}

/**
 * タグバッジ用スタイルを生成（背景色と視認性の良いテキスト色）
 */
export function getTagBadgeStyle(colorHex?: string): {
  backgroundColor: string;
  color: string;
} {
  const bg = colorHex || '#3b82f6';
  return {
    backgroundColor: bg,
    color: isLightColor(bg) ? '#09090b' : '#ffffff',
  };
}
