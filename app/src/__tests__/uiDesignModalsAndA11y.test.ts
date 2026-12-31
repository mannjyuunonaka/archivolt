import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

function listTsxFiles(relDir: string): string[] {
  const fullDir = path.join(SRC_ROOT, relDir);
  return fs
    .readdirSync(fullDir)
    .filter((name) => name.endsWith('.tsx'))
    .sort()
    .map((name) => path.posix.join(relDir, name));
}

const OWNED_MODAL_FILES: string[] = [
  'components/DuplicateResolverModal.tsx',
  'components/GhostRecordResolverModal.tsx',
  'components/AiSimilarModal.tsx',
  'components/StackManagerModal.tsx',
  'components/BookMetaModal.tsx',
  'components/UploadProgressPanel.tsx',
  'components/AuthGateScreen.tsx',
  'components/modals/UploadModal.tsx',
  'components/modals/SaveSmartListModal.tsx',
  'components/modals/FolderManagerModal.tsx',
  'components/modals/ViewerSettingsModal.tsx',
  ...listTsxFiles('components/modals/folderManager'),
  ...listTsxFiles('components/modals/aiHub'),
  ...listTsxFiles('components/modals/aiSettings'),
];

const DIALOG_OVERLAY_MODALS: Array<{ file: string; kind: 'aria' | 'native' }> = [
  { file: 'components/DuplicateResolverModal.tsx', kind: 'aria' },
  { file: 'components/GhostRecordResolverModal.tsx', kind: 'aria' },
  { file: 'components/AiSimilarModal.tsx', kind: 'native' },
  { file: 'components/StackManagerModal.tsx', kind: 'aria' },
  { file: 'components/BookMetaModal.tsx', kind: 'aria' },
  { file: 'components/modals/UploadModal.tsx', kind: 'native' },
  { file: 'components/modals/SaveSmartListModal.tsx', kind: 'aria' },
  { file: 'components/modals/FolderManagerModal.tsx', kind: 'aria' },
  { file: 'components/modals/ViewerSettingsModal.tsx', kind: 'aria' },
];

const TABBED_MODAL_FILES: string[] = [
  'components/modals/FolderManagerModal.tsx',
  'components/modals/ViewerSettingsModal.tsx',
  'components/DuplicateResolverModal.tsx',
  'components/modals/aiHub/AiHubHeaderAndTabs.tsx',
  'components/modals/aiHub/AiHubReviewTab.tsx',
  'components/modals/UploadModal.tsx',
];

describe('Batch B: Modal DESIGN.md token migration & WCAG 2.2 A11y invariants', () => {
  it('eliminates all legacy zinc-* utility classes across every owned modal file', () => {
    const violations: Array<{ file: string; matches: string[] }> = [];
    for (const relPath of OWNED_MODAL_FILES) {
      const src = readSrc(relPath);
      const matches = src.match(/\bzinc-\d+\b/g) ?? [];
      if (matches.length > 0) {
        violations.push({ file: relPath, matches });
      }
    }
    expect(violations).toEqual([]);
  });

  it('eliminates raw charcoal hex utility classes ([#000..#3f3f46]) across owned modal files', () => {
    const violations: Array<{ file: string; matches: string[] }> = [];
    for (const relPath of OWNED_MODAL_FILES) {
      const src = readSrc(relPath);
      const matches = src.match(/(?:bg|border|text|divide|ring)-\[#[0-3][0-9a-fA-F]{5}\]/g) ?? [];
      if (matches.length > 0) {
        violations.push({ file: relPath, matches });
      }
    }
    expect(violations).toEqual([]);
  });

  it('ensures every owned modal overlay exposes dialog semantics and Escape-key close support', () => {
    for (const { file, kind } of DIALOG_OVERLAY_MODALS) {
      const src = readSrc(file);
      if (kind === 'native') {
        expect(src, `${file} should use native <dialog>`).toMatch(/<dialog\b/);
        expect(src, `${file} should provide accessible label via aria-labelledby`).toContain(
          'aria-labelledby'
        );
      } else {
        expect(src, `${file} should expose role="dialog"`).toContain('role="dialog"');
        expect(src, `${file} should expose aria-modal="true"`).toContain('aria-modal="true"');
        expect(src, `${file} should handle Escape key closing`).toMatch(/\.key\s*===\s*['"]Escape['"]/);
      }
    }
  });

  it('ensures tabbed modals expose role="tablist", role="tab", and aria-selected', () => {
    for (const relPath of TABBED_MODAL_FILES) {
      const src = readSrc(relPath);
      expect(src, `${relPath} should expose role="tablist"`).toContain('role="tablist"');
      expect(src, `${relPath} should expose role="tab"`).toContain('role="tab"');
      expect(src, `${relPath} should expose aria-selected`).toContain('aria-selected=');
    }
  });

  it('ensures no hardcoded Japanese strings appear in ARIA labels across owned modal files', () => {
    const violations: string[] = [];
    const ariaLiteralRe = /aria-label=["']([^"']*[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF][^"']*)["']/g;
    for (const relPath of OWNED_MODAL_FILES) {
      const src = readSrc(relPath);
      const found = src.match(ariaLiteralRe);
      if (found && found.length > 0) {
        violations.push(`${relPath}: ${found.join(', ')}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
