import { describe, expect, it, afterEach } from 'vitest';
import {
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  detectInitialLocale,
  formatMessage,
  getCurrentLocale,
  setLocale,
  t,
} from '../i18n/index.ts';
import { ALL_MESSAGES } from '../i18n/messages/index.ts';
import { formatMediaScopeLabel } from '../utils/tagTaxonomy.ts';
import { buildBookshelfSections } from '../utils/bookshelf.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import type { MediaFileItem, TagItem } from '../types.ts';

const JP_CHAR_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;

const ALLOW_JP_IN_EN = new Set<string>([
  'common.languageNativeJa',
  'common.languageShortJa',
]);

const ALLOW_EMPTY_EN_SUFFIX = new Set<string>([
  'overlay.dropConfirmSuffix',
  'lightbox.volSuffix',
  'upload.pdfRouteHintPost',
  'dup.itemsShort',
]);

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

describe('frontend i18n message catalog and runtime', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    setLocale('en');
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true });
    Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true });
  });

  it('has complete ja/en entries with matching placeholders and no leaked JP in en', () => {
    const keys = Object.keys(ALL_MESSAGES) as Array<keyof typeof ALL_MESSAGES>;
    expect(keys.length).toBeGreaterThan(1500);

    for (const key of keys) {
      const entry = ALL_MESSAGES[key];
      expect(typeof entry.ja).toBe('string');
      expect(typeof entry.en).toBe('string');
      expect(entry.ja.trim().length, `empty ja for ${key}`).toBeGreaterThan(0);

      if (!ALLOW_EMPTY_EN_SUFFIX.has(key)) {
        expect(entry.en.trim().length, `empty en for ${key}`).toBeGreaterThan(0);
      }

      if (!ALLOW_JP_IN_EN.has(key)) {
        expect(JP_CHAR_RE.test(entry.en), `JP chars in en for ${key}: ${entry.en}`).toBe(false);
      }

      expect(extractPlaceholders(entry.en), `placeholder mismatch for ${key}`).toEqual(
        extractPlaceholders(entry.ja)
      );
    }
  });

  it('formats parameterized templates cleanly', () => {
    expect(formatMessage('Hello {name} ({count})', { name: 'Archivolt', count: 3 })).toBe(
      'Hello Archivolt (3)'
    );
    expect(formatMessage('Keep {missing}', { other: 1 })).toBe('Keep {missing}');
    expect(t('common.itemsCount', { count: 42 }, 'en')).toBe('42 items');
    expect(t('common.itemsCount', { count: 42 }, 'ja')).toBe('42 件');
  });

  it('detects initial locale from storage or navigator and syncs cookie/lang on setLocale', () => {
    const store = new Map<string, string>();
    const doc = { documentElement: { lang: '' }, cookie: '' };
    const win = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
      dispatchEvent: () => true,
    };

    Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: { languages: ['ja-JP'], language: 'ja-JP' },
      configurable: true,
    });

    expect(detectInitialLocale()).toBe('ja');

    store.set(LOCALE_STORAGE_KEY, 'en');
    expect(detectInitialLocale()).toBe('en');

    setLocale('ja');
    expect(getCurrentLocale()).toBe('ja');
    expect(store.get(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(doc.documentElement.lang).toBe('ja');
    expect(doc.cookie).toContain(`${LOCALE_COOKIE_NAME}=ja`);

    setLocale('en');
    expect(getCurrentLocale()).toBe('en');
    expect(doc.documentElement.lang).toBe('en');
    expect(doc.cookie).toContain(`${LOCALE_COOKIE_NAME}=en`);
  });

  it('formats media scopes, bookshelf labels, and tag tree ordering in EN and JA', () => {
    expect(formatMediaScopeLabel('illust,3d', 'en')).not.toMatch(JP_CHAR_RE);
    expect(formatMediaScopeLabel('illust,3d', 'ja')).toContain('・');

    const samplePdf = {
      id: 1,
      filename: 'doc.pdf',
      media_type: 'pdf',
      series_name: '',
      author: '',
      source_work: '',
      is_favorite: 0,
    } as unknown as MediaFileItem;

    const shelfEn = buildBookshelfSections([samplePdf], 'series', 'name_asc', false, 'en');
    const shelfJa = buildBookshelfSections([samplePdf], 'series', 'name_asc', false, 'ja');
    expect(shelfEn.sections[0].title).not.toMatch(JP_CHAR_RE);
    expect(shelfJa.sections[0].title).toMatch(JP_CHAR_RE);

    const tags = [
      { id: 1, name: 'Parent', parent_id: null, color: '#3b82f6', sort_rule: 'name-asc', sort_order: 0 },
      { id: 2, name: 'Item 10', parent_id: 1, color: '#3b82f6', sort_order: 0 },
      { id: 3, name: 'Item 2', parent_id: 1, color: '#3b82f6', sort_order: 0 },
    ] as TagItem[];

    const treeEn = buildTagTree(tags, { locale: 'en' });
    const treeJa = buildTagTree(tags, { locale: 'ja' });
    expect(treeEn[0].children.map((c) => c.name)).toEqual(['Item 2', 'Item 10']);
    expect(treeJa[0].children.map((c) => c.name)).toEqual(['Item 2', 'Item 10']);
  });
});
