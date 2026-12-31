import type { MediaFileItem, TagTreeNode } from '../../../types.ts';
import type { BookshelfSection } from '../../../utils/bookshelf.ts';

export function shouldTreatContextMenuAsTouchLongPress(params: {
  fileId: number;
  lastPointerType: string | null;
  activeTouchFileId: number | null;
  lastTouchFileId: number | null;
  lastTouchStartAt: number;
  now: number;
}): boolean {
  if (params.lastPointerType === 'touch' || params.lastPointerType === 'pen') {
    return true;
  }
  if (params.activeTouchFileId !== null && params.activeTouchFileId === params.fileId) {
    return true;
  }
  if (
    params.lastTouchFileId !== null &&
    params.lastTouchFileId === params.fileId &&
    params.now - params.lastTouchStartAt < 1500
  ) {
    return true;
  }
  return false;
}

export type VirtualRowSearchEntry =
  | { type: 'header' }
  | { type: 'items'; items: ReadonlyArray<Pick<MediaFileItem, 'id' | 'stack_id'>> };

export function findVirtualRowIndexForMedia(
  rows: ReadonlyArray<VirtualRowSearchEntry>,
  target: { id: number; stackId?: number | null } | null | undefined
): number {
  if (!target || rows.length === 0) return -1;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (row.type === 'items' && row.items.some((item) => item.id === target.id)) {
      return r;
    }
  }
  if (target.stackId != null) {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (row.type === 'items' && row.items.some((item) => item.stack_id === target.stackId)) {
        return r;
      }
    }
  }
  return -1;
}

export function isVirtualRowVisibleInViewport(options: {
  rowStart: number;
  rowEnd: number;
  scrollTop: number;
  viewportHeight: number;
  paddingPx?: number;
}): boolean {
  const { rowStart, rowEnd, scrollTop, viewportHeight, paddingPx = 0 } = options;
  if (viewportHeight <= 0) return false;
  const viewTop = scrollTop + paddingPx;
  const viewBottom = scrollTop + viewportHeight - paddingPx;
  const rowHeight = rowEnd - rowStart;
  if (rowHeight >= viewBottom - viewTop) {
    const viewCenter = scrollTop + viewportHeight / 2;
    return rowStart <= viewCenter && rowEnd >= viewCenter;
  }
  return rowStart >= viewTop && rowEnd <= viewBottom;
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))));
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

export type VirtualGridRow =
  | { type: 'header'; section: BookshelfSection }
  | { type: 'items'; items: MediaFileItem[]; keyPrefix: string; itemStartIndex: number };

export function buildVirtualGridRows(
  files: MediaFileItem[],
  columns: number,
  bookshelfSections?: BookshelfSection[] | null
): VirtualGridRow[] {
  const safeColumns = Math.max(1, Math.floor(columns));
  if (bookshelfSections && bookshelfSections.length > 0) {
    const result: VirtualGridRow[] = [];
    let itemOffset = 0;
    for (const sec of bookshelfSections) {
      result.push({ type: 'header', section: sec });
      for (let i = 0; i < sec.items.length; i += safeColumns) {
        const slice = sec.items.slice(i, i + safeColumns);
        result.push({
          type: 'items',
          items: slice,
          keyPrefix: `${sec.key}-r${i}`,
          itemStartIndex: itemOffset,
        });
        itemOffset += slice.length;
      }
    }
    return result;
  }

  const result: VirtualGridRow[] = [];
  for (let i = 0; i < files.length; i += safeColumns) {
    const slice = files.slice(i, i + safeColumns);
    result.push({
      type: 'items',
      items: slice,
      keyPrefix: `flat-${i}`,
      itemStartIndex: i,
    });
  }
  return result;
}

export interface GridLayoutMetrics {
  gap: number;
  padding: number;
  usableWidth: number;
  cellWidth: number;
}

export function computeGridMetrics(
  gridMode: 'square' | 'aspect',
  containerWidth: number,
  columns: number
): GridLayoutMetrics {
  const safeColumns = Math.max(1, Math.floor(columns));
  const gap =
    gridMode === 'square' ? (containerWidth < 640 ? 3 : 4) : containerWidth < 640 ? 8 : 12;
  const padding =
    gridMode === 'square' ? (containerWidth < 640 ? 4 : 8) : containerWidth < 640 ? 8 : 16;
  const usableWidth = Math.max(120, containerWidth - padding * 2 - gap * (safeColumns - 1));
  const cellWidth = Math.max(40, Math.floor(usableWidth / safeColumns));
  return { gap, padding, usableWidth, cellWidth };
}

export function computeAspectImageHeight(cellWidth: number, aspectRatio: number): number {
  const ratio = aspectRatio > 0 ? aspectRatio : 1;
  const clampedRatio = Math.max(0.55, Math.min(2.0, ratio));
  return Math.round(cellWidth / clampedRatio);
}

export function getMediaItemAspectRatio(
  file: Pick<MediaFileItem, 'aspect_ratio' | 'width' | 'height'>,
  gridMode: 'square' | 'aspect'
): string {
  if (gridMode === 'square') return '1 / 1';
  return `${file.aspect_ratio || (file.width && file.height ? file.width / file.height : 1)}`;
}

export function estimateVirtualRowHeight(
  row: VirtualGridRow | undefined,
  rowIndex: number,
  gridMode: 'square' | 'aspect',
  cellWidth: number,
  gap: number
): number {
  if (row?.type === 'header') {
    return rowIndex === 0 ? 44 : 52;
  }
  if (gridMode === 'square') {
    return cellWidth + gap;
  }
  const rowItems = row?.items || [];
  if (rowItems.length === 0) return Math.round(cellWidth * 0.75) + 52 + gap;
  let maxItemHeight = Math.round(cellWidth * 0.75);
  for (const item of rowItems) {
    const itemImgHeight = computeAspectImageHeight(cellWidth, item.aspect_ratio);
    if (itemImgHeight > maxItemHeight) {
      maxItemHeight = itemImgHeight;
    }
  }
  return maxItemHeight + 52 + gap;
}

const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;

export function isVideoMediaFile(
  file: Pick<MediaFileItem, 'media_type' | 'filename'>
): boolean {
  return file.media_type === 'video' || VIDEO_EXT_RE.test(file.filename || '');
}

export function resolveMediaThumbUrl(
  file: Pick<
    MediaFileItem,
    'id' | 'thumb_version' | '_thumbTimestamp' | 'rotation' | '_mockThumbUrl' | 'thumbnail_path' | 'content_hash'
  >
): string {
  const version = file.thumb_version || file._thumbTimestamp || 0;
  const rot = file.rotation || 0;
  const queryStr = version || rot ? `?v=${version}&r=${rot}` : '';
  if (file._mockThumbUrl) return file._mockThumbUrl;
  if (file.thumbnail_path) return `/thumbnails/${file.thumbnail_path}${queryStr}`;
  if (file.content_hash) return `/thumbnails/${file.content_hash}.webp${queryStr}`;
  return `/api/media/${file.id}/thumbnail${queryStr}`;
}

export function buildTagWeightMap(tagTree: ReadonlyArray<TagTreeNode>): Map<number, number> {
  const map = new Map<number, number>();
  const assignWeight = (tagList: ReadonlyArray<TagTreeNode>, depth: number = 0) => {
    tagList.forEach((tag, idx) => {
      const pinBonus = tag.is_pinned ? -1000000 : 0;
      const weight = pinBonus + depth * 10000 + (tag.sort_order ?? idx * 10);
      map.set(tag.id, weight);
      if (tag.children && tag.children.length > 0) {
        assignWeight(tag.children, depth + 1);
      }
    });
  };
  assignWeight(tagTree);
  return map;
}

export function computeVisibleItemRange(
  firstRenderedIndex: number,
  lastRenderedIndex: number,
  rows: ReadonlyArray<VirtualGridRow>,
  columns: number,
  filesLength: number
): { start: number; end: number } {
  if (filesLength <= 0 || firstRenderedIndex < 0 || lastRenderedIndex < firstRenderedIndex) {
    return { start: 0, end: 0 };
  }
  let minIdx = Infinity;
  let maxIdx = 0;
  for (let idx = firstRenderedIndex; idx <= lastRenderedIndex; idx++) {
    const r = rows[idx];
    if (r?.type === 'items' && r.items.length > 0) {
      if (r.itemStartIndex + 1 < minIdx) minIdx = r.itemStartIndex + 1;
      if (r.itemStartIndex + r.items.length > maxIdx) maxIdx = r.itemStartIndex + r.items.length;
    }
  }
  if (minIdx === Infinity) {
    return { start: 1, end: Math.min(filesLength, columns) };
  }
  return { start: minIdx, end: Math.min(filesLength, maxIdx) };
}

export function collectPreloadThumbUrls(
  firstRenderedIndex: number,
  lastRenderedIndex: number,
  rows: ReadonlyArray<VirtualGridRow>,
  maxPreload: number = 30
): string[] {
  if (firstRenderedIndex < 0 || lastRenderedIndex < firstRenderedIndex || rows.length === 0) {
    return [];
  }
  const preloadStartRow = Math.max(0, firstRenderedIndex - 3);
  const preloadEndRow = Math.min(rows.length - 1, lastRenderedIndex + 4);
  const urls: string[] = [];

  for (let r = preloadStartRow; r <= preloadEndRow; r++) {
    if (r >= firstRenderedIndex && r <= lastRenderedIndex) continue;
    const row = rows[r];
    if (!row || row.type !== 'items') continue;
    for (const item of row.items) {
      urls.push(resolveMediaThumbUrl(item));
      if (urls.length >= maxPreload) return urls;
    }
  }
  return urls;
}

export function computeReorderDropPosition(
  clientX: number,
  rectLeft: number,
  rectWidth: number
): 'before' | 'after' {
  return clientX - rectLeft < rectWidth / 2 ? 'before' : 'after';
}
