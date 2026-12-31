import { describe, expect, it, afterEach } from 'vitest';
import {
  formatServerUptime,
  getDefaultServerLocale,
  lText,
  pickLocale,
  resolveLocalizedText,
  resolveRequestLocale,
} from '../i18n.ts';
import {
  finishTrackedTask,
  getActiveTasks,
  startTrackedTask,
  updateTrackedTask,
} from '../statusTracker.ts';
import {
  detectFileTaxonomyGuidance,
  buildTagTaxonomyIndex,
  getFacetDisplayLabel,
  suggestInitialTaxonomyMappings,
  type TaxonomyTagInput,
} from '../tagTaxonomy.ts';
import { localizeAuthHint } from '../db/authStore.ts';

describe('server i18n helpers', () => {
  const originalLocaleEnv = process.env.ARCHIVOLT_LOCALE;

  afterEach(() => {
    if (originalLocaleEnv === undefined) {
      delete process.env.ARCHIVOLT_LOCALE;
    } else {
      process.env.ARCHIVOLT_LOCALE = originalLocaleEnv;
    }
    finishTrackedTask('test-i18n-task');
  });

  it('respects resolveRequestLocale header precedence', () => {
    expect(resolveRequestLocale(undefined)).toBe('en');
    expect(resolveRequestLocale({ headers: {} })).toBe('en');
    expect(
      resolveRequestLocale({
        headers: { 'accept-language': 'ja-JP,ja;q=0.9,en-US;q=0.8' },
      })
    ).toBe('ja');
    expect(
      resolveRequestLocale({
        headers: {
          cookie: 'other=1; archivolt_lang=en',
          'accept-language': 'ja-JP,ja;q=0.9',
        },
      })
    ).toBe('en');
    expect(
      resolveRequestLocale({
        headers: {
          'x-archivolt-lang': 'ja',
          cookie: 'archivolt_lang=en',
          'accept-language': 'en-US,en;q=0.9',
        },
      })
    ).toBe('ja');
  });

  it('respects ARCHIVOLT_LOCALE for getDefaultServerLocale and headerless resolveRequestLocale', () => {
    delete process.env.ARCHIVOLT_LOCALE;
    expect(getDefaultServerLocale()).toBe('en');
    expect(resolveRequestLocale(undefined)).toBe('en');
    expect(resolveRequestLocale({ headers: {} })).toBe('en');

    process.env.ARCHIVOLT_LOCALE = 'ja';
    expect(getDefaultServerLocale()).toBe('ja');
    expect(resolveRequestLocale(undefined)).toBe('ja');
    expect(resolveRequestLocale({ headers: {} })).toBe('ja');

    process.env.ARCHIVOLT_LOCALE = 'en';
    expect(getDefaultServerLocale()).toBe('en');
    expect(resolveRequestLocale({ headers: {} })).toBe('en');
  });

  it('safely handles malformed percent-encoding in archivolt_lang cookie without throwing URIError', () => {
    delete process.env.ARCHIVOLT_LOCALE;
    expect(() =>
      resolveRequestLocale({
        headers: { cookie: 'archivolt_lang=%E0%A4%A' },
      })
    ).not.toThrow();
    expect(
      resolveRequestLocale({
        headers: {
          cookie: 'archivolt_lang=%E0%A4%A',
          'accept-language': 'ja-JP,ja;q=0.9',
        },
      })
    ).toBe('ja');
    expect(
      resolveRequestLocale({
        headers: {
          cookie: 'archivolt_lang=%ZZ',
        },
      })
    ).toBe('en');
  });

  it('ignores Accept-Language entries with q=0 per RFC 9110 §12.4.2', () => {
    delete process.env.ARCHIVOLT_LOCALE;
    expect(
      resolveRequestLocale({
        headers: { 'accept-language': 'fr, ja;q=0' },
      })
    ).toBe('en');
    expect(
      resolveRequestLocale({
        headers: { 'accept-language': 'ja;q=0, en-US;q=0.5' },
      })
    ).toBe('en');
    expect(
      resolveRequestLocale({
        headers: { 'accept-language': 'en;q=0, ja;q=0.4' },
      })
    ).toBe('ja');

    process.env.ARCHIVOLT_LOCALE = 'ja';
    expect(
      resolveRequestLocale({
        headers: { 'accept-language': 'en;q=0, fr;q=0.8' },
      })
    ).toBe('ja');
  });

  it('formats uptime and resolves localized texts', () => {
    expect(formatServerUptime(90, 'en')).toBe('1m 30s');
    expect(formatServerUptime(90, 'ja')).toBe('1分 30秒');
    expect(pickLocale('en', '日本語', 'English')).toBe('English');
    expect(pickLocale('ja', '日本語', 'English')).toBe('日本語');
    expect(resolveLocalizedText(lText('処理中', 'Processing'), 'en')).toBe('Processing');
    expect(resolveLocalizedText(lText('処理中', 'Processing'), 'ja')).toBe('処理中');
  });

  it('resolves tracked background task labels dynamically per locale', () => {
    startTrackedTask({
      id: 'test-i18n-task',
      type: 'scan',
      label: lText('フォルダスキャン', 'Folder Scan'),
      processed: 0,
      total: 10,
      detail: lText('準備中', 'Preparing'),
    });
    updateTrackedTask('test-i18n-task', {
      processed: 5,
      detail: lText('5 / 10 件', '5 / 10 items'),
    });

    const enTask = getActiveTasks('en').find((t) => t.id === 'test-i18n-task');
    const jaTask = getActiveTasks('ja').find((t) => t.id === 'test-i18n-task');
    expect(enTask?.label).toBe('Folder Scan');
    expect(enTask?.detail).toBe('5 / 10 items');
    expect(jaTask?.label).toBe('フォルダスキャン');
    expect(jaTask?.detail).toBe('5 / 10 件');
  });

  it('localizes known system auth hints while preserving custom user hints', () => {
    expect(localizeAuthHint('カスタムパスワード設定済み', 'en')).toBe('Custom password configured');
    expect(localizeAuthHint('Custom password configured', 'ja')).toBe('カスタムパスワード設定済み');
    expect(localizeAuthHint('My custom reminder', 'en')).toBe('My custom reminder');
    expect(localizeAuthHint('My custom reminder', 'ja')).toBe('My custom reminder');
  });

  it('supports both English and Japanese taxonomy heuristics and localized labels/warnings', () => {
    expect(getFacetDisplayLabel('camera', 'en')).toBe('Camera Angle');
    expect(getFacetDisplayLabel('camera', 'ja')).toBe('カメラ視点');

    const tags: TaxonomyTagInput[] = [
      { id: 1, name: 'Medium', parent_id: null },
      { id: 2, name: 'Photo', parent_id: 1 },
      { id: 3, name: 'Illustration', parent_id: 1 },
      { id: 4, name: 'Camera', parent_id: null },
      { id: 5, name: 'ポージング', parent_id: null },
    ];

    const enSug = suggestInitialTaxonomyMappings(tags, 'en');
    const jaSug = suggestInitialTaxonomyMappings(tags, 'ja');

    expect(enSug.find((s) => s.tagId === 1)?.recommended.facet_role).toBe('medium');
    expect(enSug.find((s) => s.tagId === 2)?.recommended.media_domain).toBe('photo');
    expect(enSug.find((s) => s.tagId === 3)?.recommended.media_domain).toBe('illust');
    expect(enSug.find((s) => s.tagId === 4)?.recommended.facet_role).toBe('camera');
    expect(enSug.find((s) => s.tagId === 5)?.recommended.facet_role).toBe('pose');
    expect(enSug.find((s) => s.tagId === 1)?.reason).not.toMatch(/[\u3040-\u9FFF]/);
    expect(jaSug.find((s) => s.tagId === 1)?.reason).toMatch(/[\u3040-\u9FFF]/);

    const tax = buildTagTaxonomyIndex([
      { id: 10, name: 'AI Flag', parent_id: null, facet_role: 'ai_flag' },
      { id: 11, name: 'AI Generated', parent_id: 10 },
      { id: 12, name: 'AI Creator', parent_id: null, facet_role: 'ai_creator' },
      { id: 13, name: 'ModelA', parent_id: 12 },
      { id: 14, name: 'Creator', parent_id: null, facet_role: 'creator' },
      { id: 15, name: 'ArtistA', parent_id: 14 },
    ]);

    const guidanceEn = detectFileTaxonomyGuidance({
      attachedTagIds: new Set([13, 15]),
      taxonomy: tax,
      confirmedDomains: new Set(),
      inferredDomain: null,
      inferredConfidence: 0,
      locale: 'en',
    });
    const guidanceJa = detectFileTaxonomyGuidance({
      attachedTagIds: new Set([13, 15]),
      taxonomy: tax,
      confirmedDomains: new Set(),
      inferredDomain: null,
      inferredConfidence: 0,
      locale: 'ja',
    });
    expect(guidanceEn.softHints.some((h) => h.kind === 'ai_creator_missing_flag')).toBe(true);
    expect(guidanceEn.softHints.every((h) => !/[\u3040-\u9FFF]/.test(h.message))).toBe(true);
    expect(guidanceJa.softHints.every((h) => /[\u3040-\u9FFF]/.test(h.message))).toBe(true);
  });
});
