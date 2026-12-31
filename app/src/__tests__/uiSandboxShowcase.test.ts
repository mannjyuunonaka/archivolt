import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildBookshelfSections } from '../utils/bookshelf.ts';
import { getFacetRoleLabel, VALID_FACET_ROLES } from '../utils/tagTaxonomy.ts';
import { SANDBOX_COPY, sandboxText, type SandboxCopyKey } from '../pages/sandbox/sandboxCopy.ts';
import {
  DUMMY_TAGS,
  MUTED_PALETTES,
  SANDBOX_BASE_EPOCH_MS,
  SANDBOX_FACET_ROLES,
  SANDBOX_TOKEN_GROUPS,
  createGentlePlaceholder,
  generateDummyItems,
  generateMockAiReviewItems,
} from '../pages/sandbox/sandboxMockData.ts';

const SRC_ROOT = path.resolve(__dirname, '..');
const SANDBOX_DIR = path.join(SRC_ROOT, 'pages', 'sandbox');
const UI_SANDBOX_PATH = path.join(SRC_ROOT, 'pages', 'UiSandbox.tsx');
const INDEX_CSS_PATH = path.join(SRC_ROOT, 'index.css');

const JP_CHAR_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

function listSandboxSourceFiles(): Array<{ relPath: string; content: string }> {
  const files: Array<{ relPath: string; content: string }> = [
    {
      relPath: 'pages/UiSandbox.tsx',
      content: fs.readFileSync(UI_SANDBOX_PATH, 'utf8'),
    },
  ];
  const entries = fs.readdirSync(SANDBOX_DIR).filter((name) => /\.(ts|tsx)$/.test(name));
  for (const name of entries.sort()) {
    files.push({
      relPath: `pages/sandbox/${name}`,
      content: fs.readFileSync(path.join(SANDBOX_DIR, name), 'utf8'),
    });
  }
  return files;
}

describe('UiSandbox Showcase & Design System', () => {
  it('contains zero legacy zinc-* classes and zero legacy raw charcoal hex chrome classes', () => {
    const files = listSandboxSourceFiles();
    expect(files.length).toBeGreaterThanOrEqual(5);

    const legacyHexRe = /\b(?:bg|border|text)-\[#(?:121214|18181b|202024|2e2e34)\]/i;

    for (const file of files) {
      expect(file.content, `found zinc- class in ${file.relPath}`).not.toMatch(/\bzinc-\d{2,3}\b/);
      expect(file.content, `found legacy hex chrome class in ${file.relPath}`).not.toMatch(
        legacyHexRe
      );
    }
  });

  it('is 100% offline/mock-only with zero /api/ calls, fetch calls, or real drive paths', () => {
    const files = listSandboxSourceFiles();
    for (const file of files) {
      expect(file.content, `found /api/ path in ${file.relPath}`).not.toContain('/api/');
      expect(file.content, `found fetch( call in ${file.relPath}`).not.toMatch(/\bfetch\s*\(/);
      expect(file.content, `found real drive path in ${file.relPath}`).not.toMatch(
        /[A-Z]:\\(?:MediaVault|MediaManager)/i
      );
    }
  });

  it('has complete bilingual sandboxCopy with non-empty EN/JA, matching placeholders, and zero JP leaked in EN', () => {
    const keys = Object.keys(SANDBOX_COPY) as SandboxCopyKey[];
    expect(keys.length).toBeGreaterThan(40);

    for (const key of keys) {
      const entry = SANDBOX_COPY[key];
      expect(entry.en.trim().length, `empty en copy for ${key}`).toBeGreaterThan(0);
      expect(entry.ja.trim().length, `empty ja copy for ${key}`).toBeGreaterThan(0);
      expect(JP_CHAR_RE.test(entry.en), `JP chars leaked in en for ${key}: ${entry.en}`).toBe(
        false
      );
      expect(extractPlaceholders(entry.en), `placeholder mismatch for ${key}`).toEqual(
        extractPlaceholders(entry.ja)
      );
    }

    expect(sandboxText('gridStatsItems', 'en', { count: 40 })).toBe('40 items');
    expect(sandboxText('gridStatsItems', 'ja', { count: 40 })).toBe('40 件');
    expect(sandboxText('aiQueueSummary', 'en', { pending: 2, reviewed: 1, gold: 1 })).toBe(
      '2 pending · 1 reviewed · 1 gold'
    );
  });

  it('generates deterministic, valid SVG placeholder URIs and mock MediaFileItem fixtures', () => {
    expect(MUTED_PALETTES.length).toBeGreaterThanOrEqual(7);
    expect(DUMMY_TAGS.length).toBeGreaterThanOrEqual(5);

    const uriA = createGentlePlaceholder(7, 600, 800, '3:4 Portrait');
    const uriB = createGentlePlaceholder(7, 600, 800, '3:4 Portrait');
    expect(uriA).toBe(uriB);
    expect(uriA.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(uriA)).toContain('#7 3:4 Portrait');

    const run1 = generateDummyItems(24);
    const run2 = generateDummyItems(24);
    expect(run1).toEqual(run2);
    expect(run1).toHaveLength(24);
    expect(generateDummyItems(0)).toEqual([]);

    for (const item of run1) {
      expect(item.id).toBeGreaterThan(0);
      expect(item.relative_path).toMatch(/^mock:\/\/sandbox\/\d+$/);
      expect(item.thumbnail_path?.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
      expect(item._mockThumbUrl).toBe(item.thumbnail_path);
      expect(item.mtime).toBeLessThanOrEqual(SANDBOX_BASE_EPOCH_MS);
      expect(item.tags.length).toBeGreaterThanOrEqual(1);
    }

    // Bookshelf preview integration works deterministically across all axes
    const seriesShelves = buildBookshelfSections(run1, 'series', 'count_desc', false, 'en');
    const authorShelves = buildBookshelfSections(run1, 'author', 'count_desc', false, 'ja');
    expect(seriesShelves.sections.length).toBeGreaterThanOrEqual(3);
    expect(seriesShelves.orderedFiles).toHaveLength(24);
    expect(authorShelves.sections.length).toBeGreaterThanOrEqual(3);
  });

  it('generates deterministic AI review queue & facet fixtures with valid localized roles', () => {
    const first = generateMockAiReviewItems();
    const second = generateMockAiReviewItems();
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThanOrEqual(4);

    const statuses = new Set(first.map((card) => card.status));
    expect(statuses.has('pending')).toBe(true);
    expect(statuses.has('reviewed')).toBe(true);
    expect(statuses.has('gold')).toBe(true);

    for (const card of first) {
      expect(card.thumbUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
      expect(card.suggestions.length).toBeGreaterThanOrEqual(1);
      for (const role of [...card.missingFacets, ...card.satisfiedFacets]) {
        expect(VALID_FACET_ROLES.has(role)).toBe(true);
        const enLabel = getFacetRoleLabel(role, 'en');
        const jaLabel = getFacetRoleLabel(role, 'ja');
        expect(enLabel.trim().length).toBeGreaterThan(0);
        expect(jaLabel.trim().length).toBeGreaterThan(0);
        expect(JP_CHAR_RE.test(enLabel)).toBe(false);
      }
      for (const sug of card.suggestions) {
        expect(sug.confidence).toBeGreaterThan(0);
        expect(sug.confidence).toBeLessThanOrEqual(1);
        expect(VALID_FACET_ROLES.has(sug.facetRole)).toBe(true);
      }
    }

    expect(SANDBOX_FACET_ROLES).toHaveLength(VALID_FACET_ROLES.size);
  });

  it('documents real @theme CSS variables and preserves WCAG 2.2 ARIA & legacy sandbox i18n keys', () => {
    const indexCss = fs.readFileSync(INDEX_CSS_PATH, 'utf8');
    const uiSandbox = fs.readFileSync(UI_SANDBOX_PATH, 'utf8');

    expect(SANDBOX_TOKEN_GROUPS.map((g) => g.id)).toEqual([
      'surfaces',
      'borders',
      'text',
      'accent',
    ]);
    for (const group of SANDBOX_TOKEN_GROUPS) {
      for (const swatch of group.swatches) {
        expect(indexCss, `missing ${swatch.cssVar} in index.css`).toContain(`${swatch.cssVar}:`);
      }
    }

    // WCAG 2.2 tablist, dialog, Escape close, tabular-nums-ui
    expect(uiSandbox).toContain('role="tablist"');
    expect(uiSandbox).toContain('role="tab"');
    expect(uiSandbox).toContain('aria-selected={selected}');
    expect(uiSandbox).toContain('role="dialog"');
    expect(uiSandbox).toContain('aria-modal="true"');
    expect(uiSandbox).toContain("e.key === 'Escape'");
    expect(uiSandbox).toContain('tabular-nums-ui');

    // Keep all 11 pre-existing sandbox.* i18n keys used
    const requiredSandboxKeys = [
      'sandbox.backToApp',
      'sandbox.badge',
      'sandbox.subtitle',
      'sandbox.aspect',
      'sandbox.square',
      'sandbox.colsOption',
      'sandbox.reordering',
      'sandbox.reorder',
      'sandbox.selectCount',
      'sandbox.regenerateTitle',
      'sandbox.closeEsc',
    ];
    for (const key of requiredSandboxKeys) {
      expect(uiSandbox, `missing existing i18n key ${key}`).toContain(`'${key}'`);
    }
  });
});
