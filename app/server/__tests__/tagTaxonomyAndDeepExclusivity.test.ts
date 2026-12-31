import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, initDatabase } from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import {
  buildTagTaxonomyIndex,
  detectFileTaxonomyGuidance,
  isTagApplicableToDomains,
  normalizeFacetRole,
  normalizeMediaDomain,
  normalizeMediaScope,
  suggestInitialTaxonomyMappings,
} from '../tagTaxonomy.ts';
import { applyExclusiveCategoryCompetition } from '../aiTagSuggestScoring.ts';
import tagsRouter from '../routes/tags.ts';

describe('Tag Taxonomy Inheritance, Deep Exclusivity, Non-Destructive Guidance & APIs', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    const fRes = db
      .prepare(
        'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)'
      )
      .run('TaxonomyTestFolder', INBOX_DIR);
    folderId = Number(fRes.lastInsertRowid);

    const app = express();
    app.use(express.json());
    app.use('/api', tagsRouter);
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    db.prepare('DELETE FROM watched_folders WHERE id = ?').run(folderId);
  });

  it('normalizes facet roles, media scopes, and domains safely', () => {
    expect(normalizeFacetRole(' Pose ')).toBe('pose');
    expect(normalizeFacetRole('invalid_role')).toBe('');
    expect(normalizeMediaDomain('3D')).toBe('3d');
    expect(normalizeMediaDomain('video')).toBe('');
    expect(normalizeMediaScope('3d, illust')).toBe('illust,3d');
    expect(normalizeMediaScope('photo,illust,3d')).toBe('all');
    expect(normalizeMediaScope('')).toBe('');
  });

  it('inherits facet_role, media_scope, media_domain across intermediate groups with sub-branch override', () => {
    const taxonomy = buildTagTaxonomyIndex([
      { id: 1, name: '媒体区分', parent_id: null, is_category: 1, is_exclusive: 1, facet_role: 'medium', media_scope: 'all' },
      { id: 2, name: '人物絵', parent_id: 1, media_domain: 'illust' },
      { id: 3, name: '厚塗り', parent_id: 2 },
      { id: 4, name: '人物写真', parent_id: 1, media_domain: 'photo' },
      { id: 5, name: '作者', parent_id: null, is_category: 1, is_exclusive: 1, facet_role: 'creator', media_scope: 'illust,3d' },
      { id: 6, name: '通常絵師', parent_id: 5, is_category: 1 },
      { id: 7, name: '絵師A', parent_id: 6 },
      { id: 8, name: 'AI作者', parent_id: 5, is_category: 1, facet_role: 'ai_creator', media_scope: 'all' },
      { id: 9, name: 'AI投稿者X', parent_id: 8 },
      { id: 10, name: '被写体大中小', parent_id: null, is_category: 1, is_exclusive: 1, facet_role: 'subject_scale' },
      { id: 11, name: '大', parent_id: 10 },
      { id: 12, name: '作品群', parent_id: null, is_category: 1, facet_role: 'work_character' },
      { id: 13, name: '作品A', parent_id: 12, is_category: 1 },
      { id: 14, name: '大', parent_id: 13, is_category: 1 },
      { id: 15, name: 'キャラ1', parent_id: 14 },
      { id: 16, name: '写真被写体名', parent_id: null, is_category: 1, facet_role: 'person_name', media_scope: 'photo' },
      { id: 17, name: 'AI生成', parent_id: null, facet_role: 'ai_flag' },
    ]);

    expect(taxonomy.byId.get(3)?.effectiveFacetRole).toBe('medium');
    expect(taxonomy.byId.get(3)?.effectiveMediaDomain).toBe('illust');
    expect(taxonomy.byId.get(3)?.exclusiveAncestors).toEqual([
      { exclusiveRootId: 1, branchChildId: 2 },
    ]);

    // Sub-branch override under creator -> ai_creator
    expect(taxonomy.byId.get(7)?.effectiveFacetRole).toBe('creator');
    expect(taxonomy.byId.get(7)?.effectiveMediaScopeRaw).toBe('illust,3d');
    expect(taxonomy.byId.get(9)?.effectiveFacetRole).toBe('ai_creator');
    expect(taxonomy.byId.get(9)?.effectiveMediaScopeRaw).toBe('all');

    // Duplicate name detection separates 被写体 > 大 from 作品A > 大
    expect(taxonomy.byId.get(11)?.isDuplicateName).toBe(true);
    expect(taxonomy.byId.get(14)?.isDuplicateName).toBe(true);
    expect(taxonomy.byId.get(11)?.parentPath).toBe('被写体大中小');
    expect(taxonomy.byId.get(14)?.parentPath).toBe('作品群 > 作品A');

    // Domain applicability check
    expect(isTagApplicableToDomains(taxonomy.byId.get(7), new Set(['photo']))).toBe(false);
    expect(isTagApplicableToDomains(taxonomy.byId.get(9), new Set(['photo']))).toBe(true);
    expect(isTagApplicableToDomains(taxonomy.byId.get(16), new Set(['illust']))).toBe(false);
  });

  it('applies deep exclusive competition across intermediate group folders', () => {
    const taxonomy = buildTagTaxonomyIndex([
      { id: 1, name: '媒体区分', parent_id: null, is_category: 1, is_exclusive: 1 },
      { id: 2, name: '絵グループ', parent_id: 1, is_category: 1 },
      { id: 3, name: '厚塗り', parent_id: 2 },
      { id: 4, name: '写真グループ', parent_id: 1, is_category: 1 },
      { id: 5, name: '実写ポートレート', parent_id: 4 },
    ]);
    const tagDict = new Map([
      [1, { id: 1, parent_id: null, is_exclusive: 1 }],
      [2, { id: 2, parent_id: 1 }],
      [3, { id: 3, parent_id: 2 }],
      [4, { id: 4, parent_id: 1 }],
      [5, { id: 5, parent_id: 4 }],
    ]);
    const voteMap = new Map([
      [3, { weightSum: 3.5, knnWeightSum: 3.5, hitCount: 3, maxSim: 0.9 }],
      [5, { weightSum: 1.0, knnWeightSum: 1.0, hitCount: 2, maxSim: 0.68 }],
    ]);

    applyExclusiveCategoryCompetition(voteMap, tagDict, taxonomy);
    expect(voteMap.get(3)!.weightSum).toBeCloseTo(3.5 - 0.35 * 1.0, 4);
    expect(voteMap.get(5)!.weightSum).toBe(0);
  });

  it('generates non-destructive missing facets, deep exclusive conflicts, and soft hints', () => {
    const taxonomy = buildTagTaxonomyIndex([
      { id: 1, name: '媒体区分', parent_id: null, is_category: 1, is_exclusive: 1, facet_role: 'medium' },
      { id: 2, name: '人物絵', parent_id: 1, media_domain: 'illust' },
      { id: 3, name: '厚塗り', parent_id: 2 },
      { id: 4, name: '人物写真', parent_id: 1, media_domain: 'photo' },
      { id: 5, name: '被写体大中小', parent_id: null, is_category: 1, is_exclusive: 1, facet_role: 'subject_scale' },
      { id: 6, name: '大', parent_id: 5 },
      { id: 7, name: '作品群', parent_id: null, is_category: 1, facet_role: 'work_character' },
      { id: 8, name: 'キャラA', parent_id: 7 },
      { id: 9, name: 'AI作者', parent_id: null, is_category: 1, facet_role: 'ai_creator' },
      { id: 10, name: 'AI投稿者', parent_id: 9 },
      { id: 11, name: 'AI生成', parent_id: null, facet_role: 'ai_flag' },
      { id: 12, name: '被写体名', parent_id: null, is_category: 1, facet_role: 'person_name', media_scope: 'photo' },
      { id: 13, name: '衣装', parent_id: null, is_category: 1, facet_role: 'costume', media_scope: 'all' },
    ]);

    const guidance = detectFileTaxonomyGuidance({
      attachedTagIds: new Set([3, 4, 8, 10]),
      taxonomy,
      confirmedDomains: new Set(['illust']),
      inferredDomain: null,
      inferredConfidence: 0,
      aiVisualCandidatesByFacet: {
        subject_scale: [{ id: 6, name: '大', color: '#fff', parentPath: '被写体大中小' }],
      },
    });

    // Multi-level exclusive conflict detected (厚塗り under 人物絵 vs 人物写真)
    expect(guidance.exclusiveConflicts.length).toBe(1);
    expect(guidance.exclusiveConflicts[0].exclusiveRootId).toBe(1);
    expect(guidance.exclusiveConflicts[0].conflictingTags.map((t) => t.id).sort()).toEqual([3, 4]);

    // Missing facet hides photo-only person_name on illust, shows costume & subject_scale
    const missingRoles = guidance.missingFacets.map((m) => m.facetRole);
    expect(missingRoles).toContain('costume');
    expect(missingRoles).toContain('subject_scale');
    expect(missingRoles).not.toContain('person_name');

    // Soft hints: ai_creator -> ai_flag, work_character -> visual_subject_scale
    const hintKinds = guidance.softHints.map((h) => h.kind);
    expect(hintKinds).toContain('ai_creator_missing_flag');
    expect(hintKinds).toContain('visual_subject_scale');
  });

  it('suggests non-destructive initial taxonomy mappings including intermediate work scale headers', () => {
    const suggestions = suggestInitialTaxonomyMappings([
      { id: 1, name: '媒体区分', parent_id: null },
      { id: 2, name: '人物写真', parent_id: 1 },
      { id: 3, name: '人物絵', parent_id: 1 },
      { id: 4, name: '3Dキャラ', parent_id: 1 },
      { id: 5, name: '作品一覧', parent_id: null },
      { id: 6, name: '作品X', parent_id: 5 },
      { id: 7, name: '大', parent_id: 6 },
      { id: 8, name: 'キャラZ', parent_id: 7 },
    ]);

    const byId = new Map(suggestions.map((s) => [s.tagId, s]));
    expect(byId.get(1)?.recommended.facet_role).toBe('medium');
    expect(byId.get(2)?.recommended.media_domain).toBe('photo');
    expect(byId.get(3)?.recommended.media_domain).toBe('illust');
    expect(byId.get(4)?.recommended.media_domain).toBe('3d');
    expect(byId.get(7)?.recommended.is_category).toBe(true);
  });

  it('persists facet_role, media_scope, media_domain via tags API and supports batch taxonomy endpoints', async () => {
    const createRes = await fetch(`${baseUrl}/api/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'APIテスト衣装群',
        is_category: true,
        facet_role: 'costume',
        media_scope: '3d, photo',
      }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()).tag as {
      id: number;
      facet_role: string;
      media_scope: string;
      media_domain: string;
    };
    expect(created.facet_role).toBe('costume');
    expect(created.media_scope).toBe('photo,3d');

    const patchRes = await fetch(`${baseUrl}/api/tags/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_scope: 'all',
        media_domain: 'photo',
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()).tag as { media_scope: string; media_domain: string };
    expect(patched.media_scope).toBe('all');
    expect(patched.media_domain).toBe('photo');

    const sugRes = await fetch(`${baseUrl}/api/tags/taxonomy/suggestions`);
    expect(sugRes.status).toBe(200);
    const sugBody = (await sugRes.json()) as { ok: boolean; suggestions: unknown[] };
    expect(sugBody.ok).toBe(true);

    const batchRes = await fetch(`${baseUrl}/api/tags/taxonomy/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        updates: [{ id: created.id, facet_role: 'pose', media_domain: '' }],
      }),
    });
    expect(batchRes.status).toBe(200);
    const afterRow = db
      .prepare('SELECT facet_role, media_domain FROM tags WHERE id = ?')
      .get(created.id) as { facet_role: string; media_domain: string };
    expect(afterRow.facet_role).toBe('pose');
    expect(afterRow.media_domain).toBe('');

    db.prepare('DELETE FROM tags WHERE id = ?').run(created.id);
  });
});
