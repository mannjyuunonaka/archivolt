import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

const OWNED_FILES = [
  'components/TagManagerView.tsx',
  'components/tag-manager/TagManagerDeleteModal.tsx',
  'components/tag-manager/TagManagerHeaderAndControls.tsx',
  'components/tag-manager/TagManagerNodeRow.tsx',
  'components/tag-manager/TagPreviewDrawer.tsx',
  'components/SmartListManagerView.tsx',
  'components/TagDuplicateMergeModal.tsx',
  'components/TagMergeModal.tsx',
  'components/TagAvatarCropModal.tsx',
  'components/HierarchicalTagPicker.tsx',
  'components/TagColorPicker.tsx',
] as const;

const OWNED_MODALS = [
  'components/TagMergeModal.tsx',
  'components/TagDuplicateMergeModal.tsx',
  'components/tag-manager/TagManagerDeleteModal.tsx',
  'components/TagAvatarCropModal.tsx',
] as const;

describe('Batch C: Managers & Tag Modals DESIGN.md & WCAG 2.2 compliance', () => {
  it('eliminates all legacy zinc-* classes and raw charcoal hex UI chrome classes across all owned files', () => {
    for (const relPath of OWNED_FILES) {
      const content = readSrc(relPath);
      expect(content, `${relPath} should have zero zinc-* classes`).not.toMatch(/\bzinc-\d+/);
      expect(
        content,
        `${relPath} should have zero raw charcoal hex utility classes`
      ).not.toMatch(/(?:bg|border|from|to|via|text|placeholder|ring|divide)-\[#[0-9a-fA-F]{3,8}\]/);
    }
  });

  it('adopts DESIGN.md 60-30-10 semantic tokens across owned views, controls, and pickers', () => {
    for (const relPath of OWNED_FILES) {
      const content = readSrc(relPath);
      expect(content, `${relPath} should use bg-bg-* semantic surface tokens`).toMatch(
        /\bbg-bg-(?:canvas|sunken|surface|raised)\b/
      );
      expect(content, `${relPath} should use border-border-* semantic border tokens`).toMatch(
        /\bborder-border-(?:subtle|default|strong|input)\b/
      );
      expect(content, `${relPath} should use text-text-muted for WCAG AA muted text`).toContain(
        'text-text-muted'
      );
    }
  });

  it('enforces role="dialog", aria-modal="true", aria-labelledby, and Escape-key close on all 4 owned modals', () => {
    for (const relPath of OWNED_MODALS) {
      const content = readSrc(relPath);
      expect(content, `${relPath} must declare role="dialog"`).toContain('role="dialog"');
      expect(content, `${relPath} must declare aria-modal="true"`).toContain('aria-modal="true"');
      expect(content, `${relPath} must declare aria-labelledby`).toContain('aria-labelledby=');
      expect(content, `${relPath} must handle Escape key close`).toContain("e.key === 'Escape'");
    }

    // SmartListManagerView inline modal and TagPreviewDrawer zoom modal also expose dialog semantics & Escape close
    const smartList = readSrc('components/SmartListManagerView.tsx');
    expect(smartList).toContain('role="dialog"');
    expect(smartList).toContain('aria-modal="true"');
    expect(smartList).toContain("e.key === 'Escape'");

    const previewDrawer = readSrc('components/tag-manager/TagPreviewDrawer.tsx');
    expect(previewDrawer).toContain('role="dialog"');
    expect(previewDrawer).toContain('aria-modal="true"');
    expect(previewDrawer).toContain("e.key === 'Escape'");
  });

  it('exposes aria-expanded on collapsible tree toggles in TagManagerNodeRow, HierarchicalTagPicker, and TagDuplicateMergeModal', () => {
    const nodeRow = readSrc('components/tag-manager/TagManagerNodeRow.tsx');
    expect(nodeRow).toContain('aria-expanded={isExpanded}');

    const picker = readSrc('components/HierarchicalTagPicker.tsx');
    expect(picker).toContain('aria-expanded={isExpanded}');

    const dupMerge = readSrc('components/TagDuplicateMergeModal.tsx');
    expect(dupMerge).toContain('aria-expanded={isExpanded}');
  });

  it('exposes aria-pressed on color picker swatch buttons and preserves preset tag colors', () => {
    const colorPicker = readSrc('components/TagColorPicker.tsx');
    expect(colorPicker).toContain('aria-pressed={isSelected}');
    expect(colorPicker).toContain('PRESET_TAG_COLORS');
    expect(colorPicker).toContain("aria-label={t('common.close')}");
    expect(colorPicker).toContain("aria-label={t('colorPicker.customColorTitle')}");

    const headerControls = readSrc('components/tag-manager/TagManagerHeaderAndControls.tsx');
    expect(headerControls).toContain('aria-pressed={isSelected}');
    expect(headerControls).toContain('PRESET_TAG_COLORS');
    expect(headerControls).toContain("aria-label={t('tagMgr.searchPlaceholder')}");
  });

  it('exposes localized aria-label attributes without hardcoded Japanese text and applies tabular-nums-ui to dynamic counts', () => {
    const japaneseRegex = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;

    for (const relPath of OWNED_FILES) {
      const content = readSrc(relPath);
      const ariaLabels = content.match(/aria-label="[^"]*"/g) ?? [];
      for (const attr of ariaLabels) {
        expect(attr, `${relPath} must not hardcode Japanese in ${attr}`).not.toMatch(japaneseRegex);
      }
    }

    // Key aria-label coverage on icon-only buttons & search inputs
    const nodeRow = readSrc('components/tag-manager/TagManagerNodeRow.tsx');
    expect(nodeRow).toContain("aria-label={t('tagRow.selectTitle')}");
    expect(nodeRow).toContain("aria-label={t('tagRow.openGalleryTitle')}");
    expect(nodeRow).toContain("aria-label={t('tagRow.moveUpTitle')}");
    expect(nodeRow).toContain("aria-label={t('tagRow.moveDownTitle')}");
    expect(nodeRow).toContain("aria-label={t('tagRow.deleteTitle')}");
    expect(nodeRow).toContain("aria-label={t('tagRow.searchParentPlaceholder')}");

    const picker = readSrc('components/HierarchicalTagPicker.tsx');
    expect(picker).toContain("aria-label={t('picker.searchPlaceholder')}");
    expect(picker).toContain("aria-label={t('tagPreview.close')}");

    const smartList = readSrc('components/SmartListManagerView.tsx');
    expect(smartList).toContain("aria-label={t('smartMgr.moveUp')}");
    expect(smartList).toContain("aria-label={t('smartMgr.moveDown')}");
    expect(smartList).toContain("aria-label={t('smartMgr.editTitle')}");
    expect(smartList).toContain("aria-label={t('smartMgr.deleteTitle')}");
    expect(smartList).toContain("aria-label={t('smartMgr.tagSearchPlaceholder')}");

    const tagMerge = readSrc('components/TagMergeModal.tsx');
    expect(tagMerge).toContain("aria-label={t('common.close')}");
    expect(tagMerge).toContain("aria-label={t('tagMerge.sourceSearch')}");
    expect(tagMerge).toContain("aria-label={t('tagMerge.targetSearch')}");

    const dupMerge = readSrc('components/TagDuplicateMergeModal.tsx');
    expect(dupMerge).toContain("aria-label={t('common.close')}");
    expect(dupMerge).toContain("aria-label={t('dupMerge.groupSearch')}");
    expect(dupMerge).toContain("aria-label={t('dupMerge.targetSearch')}");

    // tabular-nums-ui on dynamic counts
    const filesWithCounts = [
      'components/tag-manager/TagManagerHeaderAndControls.tsx',
      'components/tag-manager/TagManagerNodeRow.tsx',
      'components/tag-manager/TagPreviewDrawer.tsx',
      'components/tag-manager/TagManagerDeleteModal.tsx',
      'components/SmartListManagerView.tsx',
      'components/TagDuplicateMergeModal.tsx',
      'components/TagMergeModal.tsx',
      'components/TagAvatarCropModal.tsx',
      'components/HierarchicalTagPicker.tsx',
    ];
    for (const relPath of filesWithCounts) {
      expect(readSrc(relPath), `${relPath} must use tabular-nums-ui on dynamic counts`).toContain(
        'tabular-nums-ui'
      );
    }
  });
});
