import { describe, it, expect, beforeAll } from 'vitest';
import { db, initDatabase, getDbChangeStamp, queryFiles } from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import {
  findSimilarPhashPairs,
  getHammingDistance,
  type PhashCandidateInput,
} from '../phash.ts';

function flipBitsInHex(hex: string, bitIndices: number[]): string {
  let hi = parseInt(hex.slice(0, 8), 16) >>> 0;
  let lo = parseInt(hex.slice(8, 16), 16) >>> 0;
  for (const bit of bitIndices) {
    if (bit >= 32) {
      hi = (hi ^ (1 << (bit - 32))) >>> 0;
    } else {
      lo = (lo ^ (1 << bit)) >>> 0;
    }
  }
  return `${hi.toString(16).padStart(8, '0')}${lo.toString(16).padStart(8, '0')}`;
}

function collectAllPairsWithinThresholdBruteForce(
  items: PhashCandidateInput[],
  threshold: number,
  arTol: number
): Set<string> {
  const keys = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (Math.abs(items[i].aspectRatio - items[j].aspectRatio) > arTol) continue;
      if (getHammingDistance(items[i].phash, items[j].phash) <= threshold) {
        keys.add(`${i}_${j}`);
      }
    }
  }
  return keys;
}

describe('Performance Optimizations: MIH pHash, DB Change Stamp & Query Indexes', () => {
  beforeAll(() => {
    ensureDirectories();
    initDatabase();
  });

  it('finds all valid pHash pairs identically via MIH (threshold=3,6) and TypedArray (threshold=10) including ignored callbacks', () => {
    // 10 synthetic base hashes well-separated from each other, plus perturbed near-duplicates
    const bases = [
      '0000000000000000',
      'ffffffffffffffff',
      '0f0f0f0f0f0f0f0f',
      'f0f0f0f0f0f0f0f0',
      'aaaaaaaaaaaaaaaa',
    ];
    const items: PhashCandidateInput[] = [
      // 0 & 1: 3-bit difference (within threshold 3)
      { phash: bases[0], aspectRatio: 1.0 },
      { phash: flipBitsInHex(bases[0], [1, 17, 48]), aspectRatio: 1.02 },
      // 2 & 3: 6-bit difference spanning all 4 16-bit chunks (<=1 bit in at least one chunk -> tested for MIH threshold=6)
      { phash: bases[1], aspectRatio: 1.5 },
      { phash: flipBitsInHex(bases[1], [0, 5, 16, 33, 49, 55]), aspectRatio: 1.52 },
      // 4 & 5: 10-bit difference (tested for wide TypedArray threshold=10)
      { phash: bases[2], aspectRatio: 0.75 },
      { phash: flipBitsInHex(bases[2], [0, 2, 10, 18, 22, 30, 34, 42, 50, 60]), aspectRatio: 0.77 },
      // 6 & 7: 0-bit match BUT aspect ratio outside tolerance (0.08) -> must NOT match
      { phash: bases[3], aspectRatio: 1.0 },
      { phash: bases[3], aspectRatio: 1.25 },
      // 8, 9, 10: pair (8,9) ignored via callback, (8,10) accepted (2-bit diff)
      { phash: bases[4], aspectRatio: 1.33 },
      { phash: flipBitsInHex(bases[4], [3]), aspectRatio: 1.33 },
      { phash: flipBitsInHex(bases[4], [3, 40]), aspectRatio: 1.34 },
    ];

    for (const threshold of [3, 6, 10]) {
      const expectedAll = collectAllPairsWithinThresholdBruteForce(items, threshold, 0.08);
      const discovered: Array<[number, number, number]> = [];

      findSimilarPhashPairs(items, threshold, 0.08, 100, (a, b, dist) => {
        expect(dist).toBe(getHammingDistance(items[a].phash, items[b].phash));
        expect(dist).toBeLessThanOrEqual(threshold);
        expect(expectedAll.has(`${Math.min(a, b)}_${Math.max(a, b)}`)).toBe(true);
        // Simulate ignored pair (8, 9) so (8, 10) still gets discovered cleanly
        if ((a === 8 && b === 9) || (a === 9 && b === 8)) {
          return false;
        }
        discovered.push([a, b, dist]);
        return true;
      });

      const foundPairs = new Set(discovered.map(([a, b]) => `${Math.min(a, b)}_${Math.max(a, b)}`));
      expect(foundPairs.has('0_1')).toBe(true);
      expect(foundPairs.has('6_7')).toBe(false);
      expect(foundPairs.has('8_9')).toBe(false);
      expect(foundPairs.has('8_10')).toBe(true);
      if (threshold >= 6) expect(foundPairs.has('2_3')).toBe(true);
      else expect(foundPairs.has('2_3')).toBe(false);
      if (threshold >= 10) expect(foundPairs.has('4_5')).toBe(true);
      else expect(foundPairs.has('4_5')).toBe(false);
    }
  });

  it('keeps getDbChangeStamp stable across reads and invalidates on write', () => {
    const stamp1 = getDbChangeStamp();
    db.prepare('SELECT COUNT(*) AS c FROM tags').get();
    const stamp2 = getDbChangeStamp();
    expect(stamp2).toBe(stamp1);

    const insertedId = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('StampCheckTag', '#ef4444')
        .lastInsertRowid
    );
    const stamp3 = getDbChangeStamp();
    expect(stamp3).not.toBe(stamp1);

    db.prepare('DELETE FROM tags WHERE id = ?').run(insertedId);
    const stamp4 = getDbChangeStamp();
    expect(stamp4).not.toBe(stamp3);
  });

  it('creates expression/covering indexes and emits lean referenced tagMap on cursor pagination', () => {
    const indexRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='files'")
      .all() as Array<{ name: string }>;
    const idxSet = new Set(indexRows.map((r) => r.name));
    expect(idxSet.has('idx_files_active_effective_taken_at')).toBe(true);
    expect(idxSet.has('idx_files_active_fav_effective_taken_at')).toBe(true);
    expect(idxSet.has('idx_files_gallery_visible')).toBe(true);

    const folderId = Number(
      db
        .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)')
        .run('PerfInbox', INBOX_DIR).lastInsertRowid
    );
    const usedTagId = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('PerfUsedTag', '#10b981')
        .lastInsertRowid
    );
    const unusedTagId = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('PerfUnusedTag', '#64748b')
        .lastInsertRowid
    );

    const insertFile = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio, taken_at)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, 100, 100, 1.0, ?)`
    );
    const f1 = Number(insertFile.run(folderId, 'p1.jpg', 'p1.jpg', 'ph1', '2026-01-03T00:00:00Z').lastInsertRowid);
    const f2 = Number(insertFile.run(folderId, 'p2.jpg', 'p2.jpg', 'ph2', '2026-01-02T00:00:00Z').lastInsertRowid);
    const f3 = Number(insertFile.run(folderId, 'p3.jpg', 'p3.jpg', 'ph3', '2026-01-01T00:00:00Z').lastInsertRowid);

    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f2, usedTagId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f3, usedTagId);

    // Page 1 (no cursor): returns full tagMap for metadata hydration
    const page1 = queryFiles({ folderId, sortBy: 'taken_at', sortOrder: 'desc', limit: 1 });
    expect(page1.items.map((x) => x.id)).toEqual([f1]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    expect(page1.tagMap?.[unusedTagId]).toBeDefined();

    // Page 2 (cursor active): returns lean tagMap containing only tags referenced by page 2 items
    const page2 = queryFiles({
      folderId,
      sortBy: 'taken_at',
      sortOrder: 'desc',
      limit: 2,
      cursor: page1.nextCursor,
    });
    expect(page2.items.map((x) => x.id)).toEqual([f2, f3]);
    expect(page2.tagMap?.[usedTagId]).toBeDefined();
    expect(page2.tagMap?.[unusedTagId]).toBeUndefined();
  });
});
