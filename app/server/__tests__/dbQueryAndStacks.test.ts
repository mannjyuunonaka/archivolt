import { describe, it, expect, beforeAll } from 'vitest';
import {
  db,
  initDatabase,
  expandDescendantTagIds,
  queryFiles,
  countFiles,
  getMediaFileById,
  createMediaStack,
  addToMediaStack,
  updateStackOrder,
  setStackCover,
  removeFromStack,
  dissolveStack,
  getStackFiles,
  updateFileBookMeta,
  batchUpdateFileBookMeta,
  getBookMetaSuggestions,
  createDatabaseBackup,
  listDatabaseBackups,
  rotateDatabaseBackups,
  ensureFilesFtsIndex,
} from '../db.ts';
import { DATA_DIR } from '../paths.ts';

describe('db query, hierarchy, stacks, bookMeta, and backups characterization', () => {
  let folderId = 0;
  let parentTagId = 0;
  let childTagAId = 0;
  let childTagBId = 0;
  let excludeTagId = 0;
  let file1Id = 0;
  let file2Id = 0;
  let file3Id = 0;
  let pdfFileId = 0;

  beforeAll(() => {
    // Verify we are running in isolated temp directory, never touching production data
    expect(DATA_DIR.toLowerCase()).toContain('archivolt-vitest-');
    initDatabase();

    const fInfo = db
      .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)')
      .run('Test Inbox', 'media/inbox');
    folderId = Number(fInfo.lastInsertRowid);

    // Hierarchy: Parent -> ChildA, ChildB; plus ExcludeTag
    parentTagId = Number(
      db.prepare('INSERT INTO tags (name, color, parent_id) VALUES (?, ?, NULL)').run('キャラ', '#ff0000').lastInsertRowid
    );
    childTagAId = Number(
      db.prepare('INSERT INTO tags (name, color, parent_id) VALUES (?, ?, ?)').run('アリス', '#00ff00', parentTagId).lastInsertRowid
    );
    childTagBId = Number(
      db.prepare('INSERT INTO tags (name, color, parent_id) VALUES (?, ?, ?)').run('ボブ', '#0000ff', parentTagId).lastInsertRowid
    );
    excludeTagId = Number(
      db.prepare('INSERT INTO tags (name, color, parent_id) VALUES (?, ?, NULL)').run('除外対象', '#999999').lastInsertRowid
    );

    const insertFile = db.prepare(`
      INSERT INTO files (
        folder_id, relative_path, filename, original_name, ext, media_type, file_size,
        file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime, is_favorite, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 800, 600, 1.3333, ?, ?, ?, ?)
    `);

    file1Id = Number(
      insertFile.run(
        folderId,
        'alice_01.png',
        'alice_01.png',
        'alice_01.png',
        '.png',
        'image',
        1000,
        'hash1',
        'hash1',
        '2025-01-10T10:00:00.000Z',
        1736503200000,
        1,
        '青空の風景メモ'
      ).lastInsertRowid
    );
    file2Id = Number(
      insertFile.run(
        folderId,
        'bob_02.png',
        'bob_02.png',
        'bob_02.png',
        '.png',
        'image',
        2000,
        'hash2',
        'hash2',
        '2025-02-10T10:00:00.000Z',
        1739181600000,
        0,
        ''
      ).lastInsertRowid
    );
    file3Id = Number(
      insertFile.run(
        folderId,
        'untagged_03.png',
        'untagged_03.png',
        'untagged_03.png',
        '.png',
        'image',
        3000,
        'hash3',
        'hash3',
        '2025-03-10T10:00:00.000Z',
        1741600800000,
        0,
        ''
      ).lastInsertRowid
    );
    pdfFileId = Number(
      insertFile.run(
        folderId,
        'book_vol1.pdf',
        'book_vol1.pdf',
        'book_vol1.pdf',
        '.pdf',
        'pdf',
        5000,
        'hash4',
        'hash4',
        '2025-04-10T10:00:00.000Z',
        1744279200000,
        0,
        ''
      ).lastInsertRowid
    );

    // Attach tags: file1 -> childTagA; file2 -> childTagB + excludeTag
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(file1Id, childTagAId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(file2Id, childTagBId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(file2Id, excludeTagId);

    ensureFilesFtsIndex();
  });

  it('expands descendant tag IDs recursively', () => {
    const expanded = expandDescendantTagIds([parentTagId]);
    expect(new Set(expanded)).toEqual(new Set([parentTagId, childTagAId, childTagBId]));
  });

  it('queries files with recursive parent tag, AND/OR/NOT, favorites, untagged, and FTS search', () => {
    // Parent recursive includes both file1 and file2
    const parentRes = queryFiles({ includeTagIds: [parentTagId], recursive: true });
    expect(parentRes.files.map((f) => f.id).sort()).toEqual([file1Id, file2Id].sort());

    // Parent direct-only (recursive: false) excludes all descendants even if a file also carries parentTagId
    db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(file3Id, parentTagId);
    db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(file1Id, parentTagId);
    const directOnlyRes = queryFiles({ includeTagIds: [parentTagId], recursive: false });
    expect(directOnlyRes.files.map((f) => f.id)).toEqual([file3Id]);
    db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?').run(file3Id, parentTagId);
    db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?').run(file1Id, parentTagId);

    // Parent recursive + NOT excludeTag leaves only file1
    const notRes = queryFiles({
      includeTagIds: [parentTagId],
      excludeTagIds: [excludeTagId],
      recursive: true,
    });
    expect(notRes.files.map((f) => f.id)).toEqual([file1Id]);

    // Favorite only
    const favRes = queryFiles({ favoriteOnly: true });
    expect(favRes.files.map((f) => f.id)).toEqual([file1Id]);

    // Untagged only (mediaType 'all' excludes pdf by default unless mediaType === 'pdf')
    const untaggedRes = queryFiles({ untaggedOnly: true, mediaType: 'all' });
    expect(untaggedRes.files.map((f) => f.id)).toEqual([file3Id]);

    // FTS5 trigram / notes search
    const ftsRes = queryFiles({ searchText: '青空の風景' });
    expect(ftsRes.files.map((f) => f.id)).toEqual([file1Id]);

    // Keyset cursor pagination
    const page1 = queryFiles({ mediaType: 'all', sortBy: 'taken_at', sortOrder: 'desc', limit: 2 });
    expect(page1.files.map((f) => f.id)).toEqual([file3Id, file2Id]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = queryFiles({
      mediaType: 'all',
      sortBy: 'taken_at',
      sortOrder: 'desc',
      limit: 2,
      cursor: page1.nextCursor ?? undefined,
    });
    expect(page2.files.map((f) => f.id)).toEqual([file1Id]);
    expect(page2.hasMore).toBe(false);
    expect(countFiles({ mediaType: 'all' })).toBe(3);
  });

  it('manages media stacks monotonically and cleanly', () => {
    const stackId = createMediaStack([file1Id, file2Id], file1Id);
    expect(stackId).toBeGreaterThan(0);

    addToMediaStack(stackId, [file3Id]);
    let members = getStackFiles(stackId);
    expect(members.map((m) => m.id)).toEqual([file1Id, file2Id, file3Id]);

    updateStackOrder(stackId, [file3Id, file1Id, file2Id]);
    setStackCover(stackId, file3Id);
    members = getStackFiles(stackId);
    expect(members[0].id).toBe(file3Id);
    expect(members[0].is_stack_cover).toBe(1);

    removeFromStack(file2Id);
    expect(getStackFiles(stackId).map((m) => m.id)).toEqual([file3Id, file1Id]);

    dissolveStack(stackId);
    expect(getMediaFileById(file1Id)?.stack_id).toBeNull();

    // Monotonic stack sequence never reuses dissolved stackId
    const nextStackId = createMediaStack([file1Id, file2Id]);
    expect(nextStackId).toBeGreaterThan(stackId);
    dissolveStack(nextStackId);
  });

  it('updates and suggests PDF book metadata', () => {
    const ok = updateFileBookMeta(pdfFileId, {
      author: 'テスト著者',
      source_work: 'テスト原作',
      series_name: 'テストシリーズ',
      volume_number: 1,
    });
    expect(ok).toBe(true);
    expect(getMediaFileById(pdfFileId)?.author).toBe('テスト著者');

    const updatedCount = batchUpdateFileBookMeta([
      { id: pdfFileId, series_name: '改訂シリーズ', volume_number: 5 },
    ]);
    expect(updatedCount).toBe(1);
    expect(getMediaFileById(pdfFileId)?.volume_number).toBe(5);

    const suggestions = getBookMetaSuggestions();
    expect(suggestions.authors.map((a) => a.name)).toContain('テスト著者');
    expect(suggestions.seriesNames.map((s) => s.name)).toContain('改訂シリーズ');
  });

  it('creates and rotates SQLite backups safely', () => {
    const b1 = createDatabaseBackup();
    expect(b1.filename).toContain('library-');
    expect(listDatabaseBackups().length).toBeGreaterThanOrEqual(1);
    const removed = rotateDatabaseBackups(5);
    expect(Array.isArray(removed)).toBe(true);
  });

  it('initializes all 10 core tables and fresh columns idempotently', () => {
    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    const expectedTables = [
      'watched_folders',
      'files',
      'stack_sequences',
      'tags',
      'file_tags',
      'smart_lists',
      'ignored_duplicates',
      'tag_presets',
      'app_settings',
      'file_embeddings',
    ];
    for (const tableName of expectedTables) {
      expect(tables).toContain(tableName);
    }

    const fileCols = (
      db.prepare('PRAGMA table_info(files)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(fileCols).toContain('phash');

    const tagCols = (
      db.prepare('PRAGMA table_info(tags)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(tagCols).toContain('custom_avatar_path');
    expect(tagCols).toContain('avatar_updated_at');
    expect(tagCols).toContain('hide_unclassified_badge');

    // Re-running initDatabase() must remain safe and idempotent
    expect(() => initDatabase()).not.toThrow();
  });
});
