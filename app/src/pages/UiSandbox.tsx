import React, { useState, useMemo } from 'react';
import { VirtualMediaGrid } from '../components/VirtualMediaGrid.tsx';
import {
  ArrowLeft,
  Columns,
  LayoutGrid,
  CheckSquare,
  RotateCcw,
  ShieldCheck,
  Film,
  Image as ImageIcon,
} from 'lucide-react';
import type { MediaFileItem, FileTagBadge } from '../types.ts';
import { useI18n } from '../i18n/index.ts';

// 目に優しいパステル・くすみカラーパレット（Dark UIに馴染むトーン）
const MUTED_PALETTES = [
  { bg: '#2d3748', text: '#cbd5e1', name: 'Slate Gray' },
  { bg: '#2b3945', text: '#93c5fd', name: 'Muted Blue' },
  { bg: '#2a3d36', text: '#86efac', name: 'Sage Green' },
  { bg: '#3e3444', text: '#f472b6', name: 'Dusty Rose' },
  { bg: '#40382c', text: '#fde047', name: 'Warm Ochre' },
  { bg: '#363445', text: '#c4b5fd', name: 'Lavender Gray' },
  { bg: '#263b38', text: '#5eead4', name: 'Teal Shadow' },
];

// ネットワーク不要の軽量SVGプレースホルダー生成関数
function createGentlePlaceholder(id: number, width: number, height: number, label: string): string {
  const palette = MUTED_PALETTES[id % MUTED_PALETTES.length];
  const aspectText = `${width} × ${height}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="${palette.bg}"/>
    <circle cx="${width / 2}" cy="${height / 2 - 16}" r="32" fill="none" stroke="${palette.text}" stroke-width="2" opacity="0.3"/>
    <text x="50%" y="${height / 2 + 16}" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600" fill="${palette.text}" opacity="0.85" text-anchor="middle" dominant-baseline="middle">#${id} ${label}</text>
    <text x="50%" y="${height / 2 + 38}" font-family="monospace" font-size="11" fill="${palette.text}" opacity="0.5" text-anchor="middle" dominant-baseline="middle">${aspectText}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// サンプルタグ定義
const DUMMY_TAGS: FileTagBadge[] = [
  { id: 1, name: 'Landscape', color: '#10b981', parent_id: null },
  { id: 2, name: 'Portrait', color: '#3b82f6', parent_id: null },
  { id: 3, name: 'Concept Art', color: '#8b5cf6', parent_id: null },
  { id: 4, name: 'UI / Wireframe', color: '#ec4899', parent_id: null },
  { id: 5, name: '4K Footage', color: '#f59e0b', parent_id: null },
];

// 初期モックアイテム生成（縦長・横長・正方形・動画を混在）
function generateDummyItems(count: number = 36): MediaFileItem[] {
  const aspectPresets = [
    { w: 600, h: 800, type: 'image' as const, label: '3:4 Portrait' },
    { w: 800, h: 450, type: 'video' as const, label: '16:9 Video' },
    { w: 600, h: 600, type: 'image' as const, label: '1:1 Square' },
    { w: 900, h: 600, type: 'image' as const, label: '3:2 Photo' },
    { w: 500, h: 750, type: 'image' as const, label: '2:3 Vertical' },
    { w: 800, h: 500, type: 'video' as const, label: '16:10 Clip' },
  ];

  return Array.from({ length: count }, (_, i) => {
    const id = i + 1;
    const preset = aspectPresets[i % aspectPresets.length];
    const dataUri = createGentlePlaceholder(id, preset.w, preset.h, preset.label);
    const assignedTags: FileTagBadge[] = [DUMMY_TAGS[i % DUMMY_TAGS.length]];
    if (i % 3 === 0) assignedTags.push(DUMMY_TAGS[(i + 2) % DUMMY_TAGS.length]);

    return {
      id,
      folder_id: null,
      folder_name: 'UI Sandbox (Mock)',
      relative_path: `mock://sandbox/${id}`,
      filename: `sandbox_mock_${id}.webp`,
      original_name: `Sandbox Item #${id} (${preset.label})`,
      ext: preset.type === 'video' ? '.mp4' : '.webp',
      media_type: preset.type,
      file_size: Math.round(1024 * 1024 * (1.5 + (i % 5))),
      file_hash: `mock_hash_${id}`,
      content_hash: `mock_${id}`,
      width: preset.w,
      height: preset.h,
      aspect_ratio: Number((preset.w / preset.h).toFixed(2)),
      duration: preset.type === 'video' ? 12 + i * 7 : 0,
      thumbnail_path: dataUri,
      preview_path: dataUri,
      taken_at: new Date(Date.now() - i * 3600000).toISOString(),
      mtime: Date.now() - i * 3600000,
      is_deleted: 0,
      deleted_at: null,
      rating: i % 4 === 0 ? 5 : i % 3 === 0 ? 4 : 0,
      notes: 'Sandbox Mock File',
      rotation: 0,
      custom_order: id * 1000.0,
      tags: assignedTags,
      _mockThumbUrl: dataUri,
    };
  });
}

export const UiSandbox: React.FC<{ onBackToApp?: () => void }> = ({ onBackToApp }) => {
  const { t } = useI18n();
  const [items, setItems] = useState<MediaFileItem[]>(() => generateDummyItems(40));
  const [gridMode, setGridMode] = useState<'square' | 'aspect'>('aspect');
  const [columns, setColumns] = useState<number>(4);
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isCustomOrder, setIsCustomOrder] = useState<boolean>(false);
  const [previewItem, setPreviewItem] = useState<MediaFileItem | null>(null);

  // 選択切り替え
  const handleToggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // サンドボックス内での並び替えDnDのシミュレーション
  const handleReorder = (movedIds: number[], targetId: number, dropPos: 'before' | 'after') => {
    setItems((prev) => {
      const moving = prev.filter((item) => movedIds.includes(item.id));
      const remaining = prev.filter((item) => !movedIds.includes(item.id));
      const targetIdx = remaining.findIndex((item) => item.id === targetId);
      if (targetIdx === -1) return prev;
      const insertIdx = dropPos === 'before' ? targetIdx : targetIdx + 1;
      const result = [...remaining];
      result.splice(insertIdx, 0, ...moving);
      return result;
    });
  };

  // ダミー画像の表示用オーバライド（VirtualMediaGrid側がローカルプロパティを受け入れるように対応）
  const displayItems = useMemo(() => {
    return items.map((item) => ({
      ...item,
      thumbnail_path: item._mockThumbUrl || item.thumbnail_path,
    }));
  }, [items]);

  return (
    <div className="flex flex-col h-screen w-screen bg-[#121214] text-zinc-100 select-none overflow-hidden font-sans">
      {/* サンドボックス専用ヘッダー */}
      <header className="h-13 bg-[#18181b] border-b border-[#2e2e34] px-4 flex items-center justify-between shrink-0 z-20">
        <div className="flex items-center gap-3">
          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {t('sandbox.backToApp')}
            </button>
          )}
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-emerald-950/80 border border-emerald-600/50 text-emerald-400 text-[11px] font-bold flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {t('sandbox.badge')}
            </span>
            <span className="text-xs text-zinc-400 hidden sm:inline">
              {t('sandbox.subtitle')}
            </span>
          </div>
        </div>

        {/* コントロールツールバー */}
        <div className="flex items-center gap-2">
          {/* グリッドモード切替 */}
          <div className="flex items-center bg-[#202024] p-0.5 rounded-lg border border-[#2e2e34]">
            <button
              type="button"
              onClick={() => setGridMode('aspect')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                gridMode === 'aspect' ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t('sandbox.aspect')}
            </button>
            <button
              type="button"
              onClick={() => setGridMode('square')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                gridMode === 'square' ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t('sandbox.square')}
            </button>
          </div>

          {/* カラム数調整 */}
          <div className="flex items-center gap-1 bg-[#202024] px-2 py-1 rounded-lg border border-[#2e2e34] text-xs">
            <Columns className="w-3.5 h-3.5 text-zinc-400" />
            <select
              value={columns}
              onChange={(e) => setColumns(Number(e.target.value))}
              className="bg-transparent text-zinc-200 border-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer text-xs"
            >
              {[2, 3, 4, 5, 6, 8].map((c) => (
                <option key={c} value={c} className="bg-[#202024]">
                  {t('sandbox.colsOption', { count: c })}
                </option>
              ))}
            </select>
          </div>

          {/* 並び替えDnDトグル */}
          <button
            type="button"
            onClick={() => setIsCustomOrder(!isCustomOrder)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
              isCustomOrder
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            {isCustomOrder ? t('sandbox.reordering') : t('sandbox.reorder')}
          </button>

          {/* 選択モード */}
          <button
            type="button"
            onClick={() => {
              setSelectionMode(!selectionMode);
              if (selectionMode) setSelectedIds(new Set());
            }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
              selectionMode
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {t('sandbox.selectCount', { count: selectedIds.size })}
          </button>

          {/* リセット */}
          <button
            type="button"
            onClick={() => setItems(generateDummyItems(40))}
            title={t('sandbox.regenerateTitle')}
            className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* メイン検証領域 */}
      <main className="flex-1 flex overflow-hidden relative">
        <VirtualMediaGrid
          files={displayItems}
          gridMode={gridMode}
          columns={columns}
          onColumnsChange={setColumns}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onToggleSelect={handleToggleSelect}
          onSetSelectedIds={setSelectedIds}
          onOpenPreview={(file) => setPreviewItem(file)}
          isCustomOrder={isCustomOrder}
          onReorderMedia={handleReorder}
          totalCount={displayItems.length}
        />

        {/* サンプル詳細モーダル（iPad検証用） */}
        {previewItem && (
          <div className="absolute inset-0 z-50 bg-black/90 backdrop-blur-xs flex flex-col justify-between">
            <div className="p-3 flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/40">
              <span className="text-xs font-semibold text-zinc-300">{previewItem.original_name}</span>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="px-3 py-1 bg-zinc-800 hover:bg-zinc-700 text-xs rounded-md text-white font-medium cursor-pointer"
              >
                {t('sandbox.closeEsc')}
              </button>
            </div>
            <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
              <img
                src={previewItem._mockThumbUrl || previewItem.thumbnail_path || ''}
                alt="preview"
                className="max-h-full max-w-full object-contain rounded shadow-2xl border border-zinc-800"
              />
            </div>
            <div className="p-4 bg-zinc-900 border-t border-zinc-800 flex items-center justify-between text-xs text-zinc-400">
              <div className="flex items-center gap-2">
                {previewItem.media_type === 'video' ? (
                  <Film className="w-4 h-4 text-purple-400" />
                ) : (
                  <ImageIcon className="w-4 h-4 text-blue-400" />
                )}
                <span>
                  {previewItem.width} × {previewItem.height}
                </span>
                <span>•</span>
                <span>{previewItem.media_type.toUpperCase()}</span>
                {previewItem.duration > 0 && (
                  <>
                    <span>•</span>
                    <span>{Math.round(previewItem.duration)}s</span>
                  </>
                )}
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {previewItem.tags.map((t) => (
                  <span
                    key={t.id}
                    className="px-2 py-0.5 rounded text-[11px] text-white font-medium"
                    style={{ backgroundColor: t.color }}
                  >
                    #{t.name}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
