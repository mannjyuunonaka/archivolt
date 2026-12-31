import React from 'react';
import {
  PRESET_TAG_COLORS,
  getColorVisibilityClass,
  getTagColorName,
  isLightColor,
} from '../constants/tagColors.ts';
import { Palette, Check, X } from 'lucide-react';
import { useI18n } from '../i18n/index.ts';

interface TagColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  size?: 'sm' | 'md';
  className?: string;
  title?: string;
  onClose?: () => void;
  hideFooter?: boolean;
}

export const TagColorPicker: React.FC<TagColorPickerProps> = ({
  value,
  onChange,
  size = 'md',
  className = '',
  title,
  onClose,
  hideFooter = false,
}) => {
  const { t, locale } = useI18n();
  const isCompact = size === 'sm';
  const swatchSizeClass = isCompact ? 'w-5 h-5' : 'w-6 h-6';
  const normalizedValue = value ? value.toLowerCase() : '#3b82f6';
  const selectedPreset = PRESET_TAG_COLORS.find(
    (c) => c.hex.toLowerCase() === normalizedValue
  );
  const isCustomColor = !selectedPreset;

  return (
    <div
      className={`${isCompact ? 'p-2 w-52' : 'p-2.5 w-60'} rounded-xl bg-bg-surface border border-border-default shadow-2xl select-none ${className}`}
    >
      {/* オプションヘッダー（タイトルまたは閉じるボタンがある場合） */}
      {(title || onClose) && (
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-border-subtle text-[11px] font-semibold text-text-secondary">
          <span>{title || t('colorPicker.title')}</span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="text-text-muted hover:text-text-primary p-0.5 rounded hover:bg-bg-raised transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* 20色 + 自由ピッカーのグリッド配置 (7列 × 3行 = 21マス) */}
      <div className="grid grid-cols-7 gap-1.5 place-items-center">
        {PRESET_TAG_COLORS.map((c) => {
          const isSelected = normalizedValue === c.hex.toLowerCase();
          const light = isLightColor(c.hex);
          const colorLabel = `${getTagColorName(c, locale)} (${c.hex})`;

          return (
            <button
              key={c.hex}
              type="button"
              onClick={() => onChange(c.hex)}
              title={colorLabel}
              aria-label={colorLabel}
              aria-pressed={isSelected}
              className={`relative ${swatchSizeClass} rounded-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center justify-center shrink-0 cursor-pointer ${getColorVisibilityClass(
                c.hex
              )} ${
                isSelected
                  ? 'ring-2 ring-blue-400 scale-110 z-10 shadow-md'
                  : 'hover:scale-110 opacity-90 hover:opacity-100'
              }`}
              style={{ backgroundColor: c.hex }}
            >
              {isSelected && (
                <Check
                  className={`${isCompact ? 'w-3 h-3' : 'w-3.5 h-3.5'} stroke-[3] ${
                    light ? 'text-black' : 'text-white'
                  }`}
                />
              )}
            </button>
          );
        })}

        {/* 21番目: 自由色ピッカー (🎨 Palette) */}
        <label
          title={t('colorPicker.customColorTitle')}
          className={`relative ${swatchSizeClass} rounded-full border border-dashed border-border-input hover:border-text-secondary flex items-center justify-center cursor-pointer transition-transform hover:scale-110 bg-bg-raised shrink-0 ${
            isCustomColor
              ? 'ring-2 ring-purple-400 border-purple-400 shadow-md'
              : ''
          }`}
        >
          <Palette
            className={`${isCompact ? 'w-3 h-3' : 'w-3.5 h-3.5'} ${
              isCustomColor ? 'text-purple-300' : 'text-text-muted'
            }`}
          />
          <input
            type="color"
            value={normalizedValue}
            onChange={(e) => onChange(e.target.value)}
            aria-label={t('colorPicker.customColorTitle')}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          />
          {isCustomColor && (
            <span
              className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-black shadow-xs"
              style={{ backgroundColor: normalizedValue }}
            />
          )}
        </label>
      </div>

      {/* 現在選択中のHEX値と名称プレビュー（下部ミニフッター） */}
      {!hideFooter && (
        <div className="mt-2.5 pt-2 border-t border-border-subtle flex items-center justify-between text-[10px] text-text-muted font-sans">
          <span className="truncate max-w-[110px]">
            {selectedPreset ? getTagColorName(selectedPreset, locale) : t('colorPicker.customLabel')}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className="w-2.5 h-2.5 rounded-full inline-block border border-white/20 shadow-xs"
              style={{ backgroundColor: normalizedValue }}
            />
            <span className="font-mono text-text-primary uppercase font-semibold tabular-nums-ui">
              {normalizedValue}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
