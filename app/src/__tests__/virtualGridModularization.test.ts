import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  shouldTreatContextMenuAsTouchLongPress,
  findVirtualRowIndexForMedia,
  isVirtualRowVisibleInViewport,
  formatDuration,
  formatBytes,
  VirtualMediaGrid,
  type VirtualRowSearchEntry,
} from '../components/VirtualMediaGrid.tsx';
import * as gridUtils from '../components/gallery/virtualGrid/gridUtils.ts';
import type { MediaFileItem, TagTreeNode } from '../types.ts';
import type { BookshelfSection } from '../utils/bookshelf.ts';

const SRC_ROOT = path.resolve(__dirname, '..');
const VIRTUAL_GRID_DIR = path.join(SRC_ROOT, 'components', 'gallery', 'virtualGrid');

function makeFile(
  id: number,
  overrides: Partial<MediaFileItem> = {}
): MediaFileItem {
  return {
    id,
    folder_id: 1,
    filename: `item_${id}.jpg`,
    relative_path: `item_${id}.jpg`,
    ext: '.jpg',
    media_type: 'image',
    file_size: 1024,
    file_hash: `hash_${id}`,
    width: 1200,
    height: 800,
    aspect_ratio: 1.5,
    duration: 0,
    thumbnail_path: null,
    preview_path: null,
    taken_at: '2026-01-01T00:00:00Z',
    mtime: 1700000000000,
    rating: 0,
    is_favorite: 0,
    notes: '',
    is_deleted: 0,
    deleted_at: null,
    created_at: '2026-01-01T00:00:00Z',
    tags: [],
    ...overrides,
  };
}

describe('VirtualMediaGrid modularization & pure helpers', () => {
  describe('shouldTreatContextMenuAsTouchLongPress', () => {
    it('returns true for touch and pen pointer types', () => {
      expect(
        shouldTreatContextMenuAsTouchLongPress({
          fileId: 10,
          lastPointerType: 'touch',
          activeTouchFileId: null,
          lastTouchFileId: null,
          lastTouchStartAt: 0,
          now: 5000,
        })
      ).toBe(true);
      expect(
        shouldTreatContextMenuAsTouchLongPress({
          fileId: 10,
          lastPointerType: 'pen',
          activeTouchFileId: null,
          lastTouchFileId: null,
          lastTouchStartAt: 0,
          now: 5000,
        })
      ).toBe(true);
    });

    it('detects active or recent matching touch even when lastPointerType is mouse or null', () => {
      expect(
        shouldTreatContextMenuAsTouchLongPress({
          fileId: 42,
          lastPointerType: 'mouse',
          activeTouchFileId: 42,
          lastTouchFileId: null,
          lastTouchStartAt: 0,
          now: 10000,
        })
      ).toBe(true);

      expect(
        shouldTreatContextMenuAsTouchLongPress({
          fileId: 42,
          lastPointerType: null,
          activeTouchFileId: null,
          lastTouchFileId: 42,
          lastTouchStartAt: 1000,
          now: 2499,
        })
      ).toBe(true);

      // Exactly 1500ms or later expires
      expect(
        shouldTreatContextMenuAsTouchLongPress({
          fileId: 42,
          lastPointerType: null,
          activeTouchFileId: null,
          lastTouchFileId: 42,
          lastTouchStartAt: 1000,
          now: 2500,
        })
      ).toBe(false);
    });

    it('returns false for desktop mouse context menu on a different or untouched card', () => {
      expect(
        shouldTreatContextMenuAsTouchLongPress({
          fileId: 99,
          lastPointerType: 'mouse',
          activeTouchFileId: 42,
          lastTouchFileId: 42,
          lastTouchStartAt: 2000,
          now: 2100,
        })
      ).toBe(false);
    });
  });

  describe('findVirtualRowIndexForMedia', () => {
    const rows: VirtualRowSearchEntry[] = [
      { type: 'header' },
      {
        type: 'items',
        items: [
          { id: 1, stack_id: 100 },
          { id: 2, stack_id: null },
        ],
      },
      { type: 'header' },
      {
        type: 'items',
        items: [
          { id: 3, stack_id: 200 },
          { id: 4, stack_id: 100 },
        ],
      },
    ];

    it('returns -1 for missing target or empty rows', () => {
      expect(findVirtualRowIndexForMedia(rows, null)).toBe(-1);
      expect(findVirtualRowIndexForMedia(rows, undefined)).toBe(-1);
      expect(findVirtualRowIndexForMedia([], { id: 1 })).toBe(-1);
    });

    it('prefers exact id match over earlier stackId match', () => {
      expect(findVirtualRowIndexForMedia(rows, { id: 4, stackId: 100 })).toBe(3);
    });

    it('falls back to stackId when exact id is collapsed inside a stack', () => {
      expect(findVirtualRowIndexForMedia(rows, { id: 999, stackId: 200 })).toBe(3);
      expect(findVirtualRowIndexForMedia(rows, { id: 999, stackId: 777 })).toBe(-1);
    });
  });

  describe('isVirtualRowVisibleInViewport', () => {
    it('handles invalid viewport height and standard containment with padding', () => {
      expect(
        isVirtualRowVisibleInViewport({
          rowStart: 0,
          rowEnd: 100,
          scrollTop: 0,
          viewportHeight: 0,
        })
      ).toBe(false);

      expect(
        isVirtualRowVisibleInViewport({
          rowStart: 120,
          rowEnd: 240,
          scrollTop: 100,
          viewportHeight: 500,
          paddingPx: 20,
        })
      ).toBe(true);

      // Clipped by top padding
      expect(
        isVirtualRowVisibleInViewport({
          rowStart: 110,
          rowEnd: 240,
          scrollTop: 100,
          viewportHeight: 500,
          paddingPx: 20,
        })
      ).toBe(false);
    });

    it('uses viewport center check when a row is taller than the visible viewport', () => {
      expect(
        isVirtualRowVisibleInViewport({
          rowStart: 50,
          rowEnd: 900,
          scrollTop: 200,
          viewportHeight: 400, // center = 400
        })
      ).toBe(true);

      expect(
        isVirtualRowVisibleInViewport({
          rowStart: 500,
          rowEnd: 1200,
          scrollTop: 200,
          viewportHeight: 400, // center = 400
        })
      ).toBe(false);
    });
  });

  describe('formatDuration & formatBytes', () => {
    it('formats durations across zero, seconds, minutes, and hours', () => {
      expect(formatDuration(0)).toBe('0:00');
      expect(formatDuration(-5)).toBe('0:00');
      expect(formatDuration(9.8)).toBe('0:09');
      expect(formatDuration(65)).toBe('1:05');
      expect(formatDuration(3661)).toBe('1:01:01');
    });

    it('formats byte sizes accurately and clamps extreme magnitudes safely', () => {
      expect(formatBytes(0)).toBe('0 B');
      expect(formatBytes(-100)).toBe('0 B');
      expect(formatBytes(512)).toBe('512 B');
      expect(formatBytes(2048)).toBe('2 KB');
      expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
      expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.5 GB');
      expect(formatBytes(3 * Math.pow(1024, 4))).toBe('3.0 TB');
      expect(formatBytes(2 * Math.pow(1024, 5))).toBe('2048.0 TB');
    });
  });

  describe('extracted pure grid layout, row building, tag weights, and preload helpers', () => {
    it('builds flat and bookshelf virtual rows with accurate itemStartIndex offsets', () => {
      const files = [makeFile(1), makeFile(2), makeFile(3), makeFile(4), makeFile(5)];
      const flatRows = gridUtils.buildVirtualGridRows(files, 2);
      expect(flatRows).toHaveLength(3);
      expect(flatRows[0]).toMatchObject({ type: 'items', keyPrefix: 'flat-0', itemStartIndex: 0 });
      expect(flatRows[2]).toMatchObject({ type: 'items', keyPrefix: 'flat-4', itemStartIndex: 4 });

      const sections: BookshelfSection[] = [
        {
          key: 'sec-a',
          title: 'Series A',
          subtitle: 'Author A',
          axis: 'series',
          filterValue: 'Series A',
          items: [files[0], files[1], files[2]],
          count: 3,
          favoriteCount: 1,
          hasFavorite: true,
          isUnassigned: false,
        },
        {
          key: 'sec-b',
          title: 'Series B',
          subtitle: '',
          axis: 'series',
          filterValue: 'Series B',
          items: [files[3], files[4]],
          count: 2,
          favoriteCount: 0,
          hasFavorite: false,
          isUnassigned: false,
        },
      ];
      const shelfRows = gridUtils.buildVirtualGridRows(files, 2, sections);
      expect(shelfRows.map((r) => r.type)).toEqual(['header', 'items', 'items', 'header', 'items']);
      expect(shelfRows[1].type === 'items' && shelfRows[1].itemStartIndex).toBe(0);
      expect(shelfRows[2].type === 'items' && shelfRows[2].itemStartIndex).toBe(2);
      expect(shelfRows[4].type === 'items' && shelfRows[4].itemStartIndex).toBe(3);
    });

    it('computes responsive grid metrics and clamps aspect row heights', () => {
      const mobileSquare = gridUtils.computeGridMetrics('square', 390, 3);
      expect(mobileSquare.gap).toBe(3);
      expect(mobileSquare.padding).toBe(4);
      expect(mobileSquare.cellWidth).toBeGreaterThan(100);

      const desktopAspect = gridUtils.computeGridMetrics('aspect', 1200, 4);
      expect(desktopAspect.gap).toBe(12);
      expect(desktopAspect.padding).toBe(16);

      // Extremely tall (0.2 -> clamped to 0.55) vs extremely wide (4.0 -> clamped to 2.0)
      expect(gridUtils.computeAspectImageHeight(200, 0.2)).toBe(Math.round(200 / 0.55));
      expect(gridUtils.computeAspectImageHeight(200, 4.0)).toBe(Math.round(200 / 2.0));

      const tallFile = makeFile(1, { aspect_ratio: 0.5 });
      const wideFile = makeFile(2, { aspect_ratio: 2.0 });
      const row: gridUtils.VirtualGridRow = {
        type: 'items',
        items: [tallFile, wideFile],
        keyPrefix: 'flat-0',
        itemStartIndex: 0,
      };
      expect(gridUtils.estimateVirtualRowHeight(row, 0, 'square', 200, 4)).toBe(204);
      expect(gridUtils.estimateVirtualRowHeight(row, 0, 'aspect', 200, 12)).toBe(
        Math.round(200 / 0.55) + 52 + 12
      );
      const dummySection: BookshelfSection = {
        key: 'k',
        title: 'T',
        subtitle: '',
        axis: 'series',
        filterValue: 'T',
        items: [],
        count: 0,
        favoriteCount: 0,
        hasFavorite: false,
        isUnassigned: false,
      };
      expect(
        gridUtils.estimateVirtualRowHeight(
          { type: 'header', section: dummySection },
          0,
          'aspect',
          200,
          12
        )
      ).toBe(44);
      expect(
        gridUtils.estimateVirtualRowHeight(
          { type: 'header', section: dummySection },
          2,
          'aspect',
          200,
          12
        )
      ).toBe(52);
    });

    it('resolves thumbnail URLs with cache-busting query and identifies videos', () => {
      expect(gridUtils.isVideoMediaFile({ media_type: 'video', filename: 'clip.bin' })).toBe(true);
      expect(gridUtils.isVideoMediaFile({ media_type: 'image', filename: 'clip.MP4' })).toBe(true);
      expect(gridUtils.isVideoMediaFile({ media_type: 'image', filename: 'pic.webp' })).toBe(false);

      expect(
        gridUtils.resolveMediaThumbUrl({
          id: 1,
          _mockThumbUrl: 'data:image/png;base64,abc',
          thumbnail_path: 'ignored.webp',
          content_hash: 'h1',
        })
      ).toBe('data:image/png;base64,abc');

      expect(
        gridUtils.resolveMediaThumbUrl({
          id: 2,
          thumbnail_path: 'sub/a.webp',
          content_hash: 'h2',
          thumb_version: 3,
          rotation: 90,
        })
      ).toBe('/thumbnails/sub/a.webp?v=3&r=90');

      expect(
        gridUtils.resolveMediaThumbUrl({
          id: 3,
          thumbnail_path: null,
          content_hash: 'abc123',
        })
      ).toBe('/thumbnails/abc123.webp');

      expect(
        gridUtils.resolveMediaThumbUrl({
          id: 4,
          thumbnail_path: null,
          content_hash: undefined,
        })
      ).toBe('/api/media/4/thumbnail');
    });

    it('ranks tag weights by pinned status, depth, and sort_order', () => {
      const tree: TagTreeNode[] = [
        {
          id: 1,
          name: 'Root',
          parent_id: null,
          color: '#fff',
          is_pinned: 0,
          sort_order: 20,
          created_at: '',
          depth: 0,
          children: [
            {
              id: 2,
              name: 'ChildPinned',
              parent_id: 1,
              color: '#fff',
              is_pinned: 1,
              sort_order: 50,
              created_at: '',
              depth: 1,
              children: [],
            },
            {
              id: 3,
              name: 'ChildNormal',
              parent_id: 1,
              color: '#fff',
              is_pinned: 0,
              sort_order: 10,
              created_at: '',
              depth: 1,
              children: [],
            },
          ],
        },
      ];
      const weights = gridUtils.buildTagWeightMap(tree);
      expect(weights.get(2)!).toBeLessThan(weights.get(1)!);
      expect(weights.get(1)!).toBeLessThan(weights.get(3)!);
    });

    it('computes visible item ranges, preload URLs outside viewport, and reorder drop side', () => {
      const files = Array.from({ length: 12 }, (_, idx) =>
        makeFile(idx + 1, { content_hash: `h${idx + 1}` })
      );
      const rows = gridUtils.buildVirtualGridRows(files, 2); // 6 rows

      expect(gridUtils.computeVisibleItemRange(1, 3, rows, 2, files.length)).toEqual({
        start: 3,
        end: 8,
      });
      expect(gridUtils.computeVisibleItemRange(-1, -1, rows, 2, files.length)).toEqual({
        start: 0,
        end: 0,
      });

      const preloadUrls = gridUtils.collectPreloadThumbUrls(2, 3, rows, 30);
      // Rows 0, 1 (before) and 4, 5 (after) should be preloaded; rows 2, 3 skipped
      expect(preloadUrls).toEqual([
        '/thumbnails/h1.webp',
        '/thumbnails/h2.webp',
        '/thumbnails/h3.webp',
        '/thumbnails/h4.webp',
        '/thumbnails/h9.webp',
        '/thumbnails/h10.webp',
        '/thumbnails/h11.webp',
        '/thumbnails/h12.webp',
      ]);

      expect(gridUtils.collectPreloadThumbUrls(2, 3, rows, 3)).toHaveLength(3);
      expect(gridUtils.computeReorderDropPosition(149, 100, 100)).toBe('before');
      expect(gridUtils.computeReorderDropPosition(150, 100, 100)).toBe('after');
    });
  });

  describe('modularization invariants & DESIGN.md compliance', () => {
    it('re-exports all 7 public symbols identically from VirtualMediaGrid.tsx', () => {
      expect(shouldTreatContextMenuAsTouchLongPress).toBe(
        gridUtils.shouldTreatContextMenuAsTouchLongPress
      );
      expect(findVirtualRowIndexForMedia).toBe(gridUtils.findVirtualRowIndexForMedia);
      expect(isVirtualRowVisibleInViewport).toBe(gridUtils.isVirtualRowVisibleInViewport);
      expect(formatDuration).toBe(gridUtils.formatDuration);
      expect(formatBytes).toBe(gridUtils.formatBytes);
      expect(VirtualMediaGrid).toBeDefined();
    });

    it('enforces zero backdrop-blur inside MediaGridCard.tsx (DESIGN.md virtual grid rule)', () => {
      const cardSrc = fs.readFileSync(path.join(VIRTUAL_GRID_DIR, 'MediaGridCard.tsx'), 'utf8');
      expect(cardSrc).not.toMatch(/backdrop-blur/i);
    });

    it('keeps VirtualMediaGrid.tsx concise and free of circular imports across virtualGrid/*', () => {
      const gridFile = path.join(SRC_ROOT, 'components', 'VirtualMediaGrid.tsx');
      const gridSrc = fs.readFileSync(gridFile, 'utf8');
      const gridLineCount = gridSrc.split(/\r?\n/).length;
      expect(gridLineCount).toBeLessThanOrEqual(750);

      // Verify zero circular imports among VirtualMediaGrid.tsx and virtualGrid/*.ts(x)
      const moduleFiles = [
        gridFile,
        ...fs
          .readdirSync(VIRTUAL_GRID_DIR)
          .filter((name) => /\.(ts|tsx)$/.test(name))
          .map((name) => path.join(VIRTUAL_GRID_DIR, name)),
      ];
      const trackedSet = new Set(moduleFiles.map((f) => path.normalize(f)));
      const importRe = /(?:import|export)\s+(?:type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/g;

      const graph = new Map<string, string[]>();
      for (const filePath of moduleFiles) {
        const normalized = path.normalize(filePath);
        const content = fs.readFileSync(filePath, 'utf8');
        const deps: string[] = [];
        let match: RegExpExecArray | null;
        while ((match = importRe.exec(content)) !== null) {
          const spec = match[1];
          if (!spec.startsWith('.')) continue;
          const resolved = path.normalize(path.resolve(path.dirname(filePath), spec));
          if (trackedSet.has(resolved)) {
            deps.push(resolved);
          }
        }
        graph.set(normalized, deps);
      }

      const visiting = new Set<string>();
      const visited = new Set<string>();
      const hasCycle = (node: string): boolean => {
        if (visiting.has(node)) return true;
        if (visited.has(node)) return false;
        visiting.add(node);
        for (const dep of graph.get(node) || []) {
          if (hasCycle(dep)) return true;
        }
        visiting.delete(node);
        visited.add(node);
        return false;
      };

      for (const node of graph.keys()) {
        expect(hasCycle(node)).toBe(false);
      }
    });
  });
});
