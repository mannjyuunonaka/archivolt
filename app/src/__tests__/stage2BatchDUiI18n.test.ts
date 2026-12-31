import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildBookshelfSections, getAxisTopCounts } from '../utils/bookshelf.ts';
import { computeOptimisticNextTags } from '../utils/galleryFilterMatch.ts';
import { getFacetRoleLabel } from '../utils/tagTaxonomy.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import { t } from '../i18n/index.ts';
import type { MediaFileItem, TagFacetRole, TagItem } from '../types.ts';

const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

describe('Stage 2 Batch D: UI/UX & i18n regression tests', () => {
  it('localizes all facet roles in English and Japanese without leaked Japanese in EN', () => {
    const roles: TagFacetRole[] = [
      'medium',
      'ai_flag',
      'subject_scale',
      'work_character',
      'person_name',
      'creator',
      'ai_creator',
      'camera',
      'pose',
      'costume',
      'attribute',
    ];
    for (const role of roles) {
      const en = getFacetRoleLabel(role, 'en');
      const ja = getFacetRoleLabel(role, 'ja');
      expect(en.length).toBeGreaterThan(0);
      expect(ja.length).toBeGreaterThan(0);
      expect(en).not.toMatch(/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/);
    }
  });

  it('forwards explicit locale in bookshelf sorting and axis top counts', () => {
    const files = [
      { id: 1, filename: 'b.pdf', series_name: 'Series 10', author: 'Author B', source_work: 'Work 10', is_favorite: 0 },
      { id: 2, filename: 'a.pdf', series_name: 'Series 2', author: 'Author A', source_work: 'Work 2', is_favorite: 0 },
    ] as unknown as MediaFileItem[];

    const enSections = buildBookshelfSections(files, 'series', 'name_asc', false, 'en');
    expect(enSections.sections.map((s) => s.title)).toEqual(['Series 2', 'Series 10']);

    const topEn = getAxisTopCounts(files, 'series', 12, 'en');
    const topJa = getAxisTopCounts(files, 'series', 12, 'ja');
    expect(topEn.map((x) => x.name)).toEqual(['Series 2', 'Series 10']);
    expect(topJa.map((x) => x.name)).toEqual(['Series 2', 'Series 10']);
  });

  it('respects hierarchical descendant-skip and ancestor-removal in optimistic tag updates', () => {
    const parent = { id: 1, name: 'Parent', color: '#3b82f6', parent_id: null } as TagItem;
    const child = { id: 2, name: 'Child', color: '#22c55e', parent_id: 1 } as TagItem;

    // Adding parent when child is already attached -> skipped
    const skipped = computeOptimisticNextTags({
      currentTags: [{ id: 2, name: 'Child', color: '#22c55e', parent_id: 1 }],
      tagId: 1,
      tagObj: parent,
      action: 'add',
      ancestorSet: new Set(),
      descendantSet: new Set([2]),
    });
    expect(skipped.skipped).toBe(true);
    expect(skipped.nextTags.map((x) => x.id)).toEqual([2]);

    // Adding child when parent is attached -> auto-removes parent
    const promoted = computeOptimisticNextTags({
      currentTags: [{ id: 1, name: 'Parent', color: '#3b82f6', parent_id: null }],
      tagId: 2,
      tagObj: child,
      action: 'add',
      ancestorSet: new Set([1]),
      descendantSet: new Set(),
    });
    expect(promoted.skipped).toBe(false);
    expect(promoted.removedAncestorIds).toEqual([1]);
    expect(promoted.nextTags.map((x) => x.id)).toEqual([2]);
  });

  it('sorts tag trees with explicit locale option', () => {
    const tags = [
      { id: 1, name: 'Root', parent_id: null, color: '#3b82f6', sort_rule: 'name-asc', sort_order: 0 },
      { id: 2, name: 'Tag 12', parent_id: 1, color: '#3b82f6', sort_order: 0 },
      { id: 3, name: 'Tag 3', parent_id: 1, color: '#3b82f6', sort_order: 0 },
    ] as TagItem[];

    const enTree = buildTagTree(tags, { locale: 'en' });
    const jaTree = buildTagTree(tags, { locale: 'ja' });
    expect(enTree[0].children.map((c) => c.name)).toEqual(['Tag 3', 'Tag 12']);
    expect(jaTree[0].children.map((c) => c.name)).toEqual(['Tag 3', 'Tag 12']);
  });

  it('produces natural EN restore step 1 copy and localized fallback strings', () => {
    const step1En = `${t('backup.restoreStep1Prefix', undefined, 'en')}stop-server.bat${t('backup.restoreStep1', undefined, 'en')}`;
    expect(step1En).toBe('Run stop-server.bat (or equivalent) to stop the server completely');
    expect(t('hook.folderAddFailed', undefined, 'ja')).toMatch(/フォルダ/);
    expect(t('hook.folderAddFailed', undefined, 'en')).toBe('Failed to add folder');
    expect(t('cropModal.canvasError', undefined, 'ja')).toMatch(/キャンバス/);
    expect(t('cropModal.cropTargetAlt', undefined, 'en')).toBe('Crop target image');
  });

  it('verifies High #19-#24 and Medium #4/#6/#7/#8/#9 structural invariants', () => {
    // High #19 & #20: Separate abort refs + onRefreshTags + per-key rollback
    const aiPanel = readSrc('components/modals/AiAnalysisSettingsPanel.tsx');
    expect(aiPanel).not.toContain('activeAbortRef');
    expect(aiPanel).toContain('corrAbortRef');
    expect(aiPanel).toContain('taxSugAbortRef');
    expect(aiPanel).toContain('corrAbortRef.current === ac');
    expect(aiPanel).toContain('taxSugAbortRef.current === ac');
    expect(aiPanel).toContain('onRefreshTags?.()');

    // High #21: ActionToast z-[1100] rendered after AppModalsLayer
    const toast = readSrc('components/ActionToast.tsx');
    const app = readSrc('App.tsx');
    expect(toast).toContain('z-[1100]');
    expect(app.indexOf('<ActionToast')).toBeGreaterThan(app.indexOf('<AppModalsLayer'));

    // High #22: SidebarTagModals raised above MediaLightbox with ARIA dialog + Escape
    const tagModals = readSrc('components/sidebar/SidebarTagModals.tsx');
    expect(tagModals).toContain('z-[75]');
    expect(tagModals).toContain('role="dialog"');
    expect(tagModals).toContain('aria-modal="true"');
    expect(tagModals).toContain("e.key === 'Escape'");

    // High #23: No duplicate previewFile F branch in useGridSelectionAndShortcuts; modal guards intact
    const shortcuts = readSrc('hooks/useGridSelectionAndShortcuts.ts');
    const lightbox = readSrc('components/MediaLightbox.tsx');
    expect(shortcuts).not.toContain('handleToggleFavorite(previewFile.id)');
    expect(shortcuts).toContain('hasAnyModalOpen');
    expect(lightbox).toContain('[role="dialog"][aria-modal="true"]');

    // High #24: LightboxInspectorPanel settles EMPTY_SUGGEST_PAYLOAD on error + locale in cacheKey; MediaLightbox viewport-gates inspectors
    const inspector = readSrc('components/lightbox/LightboxInspectorPanel.tsx');
    expect(inspector).toContain('`${locale}:${file.id}:${attachedTagKey}`');
    expect(inspector).toContain('setSuggestState({ fileId: file.id, locale, data: EMPTY_SUGGEST_PAYLOAD })');
    expect(lightbox).toContain('isDesktopViewport');

    // Medium #1 (frontend): LightboxFacetGuideSection prefers getFacetRoleLabel
    const facetGuide = readSrc('components/lightbox/LightboxFacetGuideSection.tsx');
    expect(facetGuide).toContain('getFacetRoleLabel(mf.facetRole, locale)');

    // Medium #4: useAuthSession re-checks auth status on locale change
    const authHook = readSrc('hooks/useAuthSession.ts');
    expect(authHook).toContain('useI18n');
    expect(authHook).toContain('if (authChecked && !authenticated)');

    // Medium #6: VirtualMediaGrid uses locale-aware parentheses
    const grid = readSrc('components/VirtualMediaGrid.tsx');
    expect(grid).not.toContain('（{sec.subtitle}）');
    expect(grid).toContain("locale === 'ja' ? `（${sec.subtitle}）` : `(${sec.subtitle})`");

    // Medium #7 & #8: AiHubModal abort/seq guard, goldOnly removal, explicit toggle result
    const aiHub = readSrc('components/modals/AiHubModal.tsx');
    expect(aiHub).toContain('reviewAbortRef');
    expect(aiHub).toContain('reviewRequestSeqRef');
    expect(aiHub).toContain('goldOnly && level < 2');
    expect(aiHub).toContain('computeOptimisticNextTags');

    // Medium #9: Compact header AI button wired to onOpenAiHub
    const header = readSrc('components/gallery/GalleryTopHeader.tsx');
    expect(header).toContain('onOpenAiHub');
    expect(app).toContain('onOpenAiHub={() => setIsAiHubOpen(true)}');

    // Low: useTagManager filters deletedChildren when !keepChildren
    const tagMgrHook = readSrc('hooks/useTagManager.ts');
    expect(tagMgrHook).toContain('!deletedChildIds?.has(t.id)');
  });
});
