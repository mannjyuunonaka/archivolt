import type { FileTagBadge, MediaDomain, MediaFileItem, TagFacetRole } from '../../types.ts';

// Deterministic reference timestamp (2026-04-01T12:00:00Z) so pure mock generators are 100% reproducible.
export const SANDBOX_BASE_EPOCH_MS = Date.UTC(2026, 3, 1, 12, 0, 0);

// Gentle muted pastel palettes for generated SVG data-URI placeholders (friendly on dark neutral canvas).
export const MUTED_PALETTES = [
  { bg: '#2d3748', text: '#cbd5e1', name: 'Slate Gray' },
  { bg: '#2b3945', text: '#93c5fd', name: 'Muted Blue' },
  { bg: '#2a3d36', text: '#86efac', name: 'Sage Green' },
  { bg: '#3e3444', text: '#f472b6', name: 'Dusty Rose' },
  { bg: '#40382c', text: '#fde047', name: 'Warm Ochre' },
  { bg: '#363445', text: '#c4b5fd', name: 'Lavender Gray' },
  { bg: '#263b38', text: '#5eead4', name: 'Teal Shadow' },
] as const;

export const DUMMY_TAGS: readonly FileTagBadge[] = [
  { id: 1, name: 'Landscape', color: '#10b981', parent_id: null },
  { id: 2, name: 'Portrait', color: '#3b82f6', parent_id: null },
  { id: 3, name: 'Concept Art', color: '#8b5cf6', parent_id: null },
  { id: 4, name: 'UI / Wireframe', color: '#ec4899', parent_id: null },
  { id: 5, name: '4K Footage', color: '#f59e0b', parent_id: null },
] as const;

const MOCK_SHELF_SERIES = [
  { series: 'Starlight Chronicles', author: 'A. Takahashi', source: 'Original Anthology' },
  { series: 'Cobalt Horizon', author: 'M. Sato', source: 'Orbital Atlas' },
  { series: 'Paper & Ink Studies', author: 'K. Lin', source: 'Studio Sketchbook' },
  { series: null, author: 'A. Takahashi', source: null },
] as const;

/**
 * Generates an offline-safe SVG data URI placeholder (zero network fetches).
 */
export function createGentlePlaceholder(
  id: number,
  width: number,
  height: number,
  label: string
): string {
  const palette = MUTED_PALETTES[Math.abs(id) % MUTED_PALETTES.length];
  const aspectText = `${width} × ${height}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="${palette.bg}"/>
    <circle cx="${width / 2}" cy="${height / 2 - 16}" r="32" fill="none" stroke="${palette.text}" stroke-width="2" opacity="0.3"/>
    <text x="50%" y="${height / 2 + 16}" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600" fill="${palette.text}" opacity="0.85" text-anchor="middle" dominant-baseline="middle">#${id} ${label}</text>
    <text x="50%" y="${height / 2 + 38}" font-family="monospace" font-size="11" fill="${palette.text}" opacity="0.5" text-anchor="middle" dominant-baseline="middle">${aspectText}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Deterministic mock MediaFileItem generator for VirtualMediaGrid & Bookshelf preview.
 */
export function generateDummyItems(count = 40): MediaFileItem[] {
  const safeCount = Math.max(0, Math.floor(count));
  const aspectPresets = [
    { w: 600, h: 800, type: 'image' as const, label: '3:4 Portrait' },
    { w: 800, h: 450, type: 'video' as const, label: '16:9 Video' },
    { w: 600, h: 600, type: 'image' as const, label: '1:1 Square' },
    { w: 900, h: 600, type: 'image' as const, label: '3:2 Photo' },
    { w: 500, h: 750, type: 'image' as const, label: '2:3 Vertical' },
    { w: 800, h: 500, type: 'video' as const, label: '16:10 Clip' },
  ];

  return Array.from({ length: safeCount }, (_, i) => {
    const id = i + 1;
    const preset = aspectPresets[i % aspectPresets.length];
    const shelfMeta = MOCK_SHELF_SERIES[i % MOCK_SHELF_SERIES.length];
    const volumeNumber = shelfMeta.series ? Math.floor(i / MOCK_SHELF_SERIES.length) + 1 : null;
    const dataUri = createGentlePlaceholder(id, preset.w, preset.h, preset.label);
    const assignedTags: FileTagBadge[] = [DUMMY_TAGS[i % DUMMY_TAGS.length]];
    if (i % 3 === 0) assignedTags.push(DUMMY_TAGS[(i + 2) % DUMMY_TAGS.length]);

    const itemEpoch = SANDBOX_BASE_EPOCH_MS - i * 3_600_000;
    const isFav = i % 5 === 0 ? 1 : 0;

    return {
      id,
      folder_id: null,
      folder_name: 'UI Sandbox (Mock)',
      relative_path: `mock://sandbox/${id}`,
      filename: `sandbox_mock_${String(id).padStart(3, '0')}${preset.type === 'video' ? '.mp4' : '.webp'}`,
      original_name: `Sandbox Item #${id} (${preset.label})`,
      ext: preset.type === 'video' ? '.mp4' : '.webp',
      media_type: preset.type,
      file_size: Math.round(1024 * 1024 * (1.5 + (i % 5))),
      file_hash: `mock_hash_${id}`,
      content_hash: `mock_${id}`,
      width: preset.w,
      height: preset.h,
      aspect_ratio: Number((preset.w / preset.h).toFixed(2)),
      duration: preset.type === 'video' ? 12 + i * 7 : 0,
      thumbnail_path: dataUri,
      preview_path: dataUri,
      taken_at: new Date(itemEpoch).toISOString(),
      mtime: itemEpoch,
      is_deleted: 0,
      deleted_at: null,
      rating: isFav ? 1 : 0,
      is_favorite: isFav,
      notes: 'Sandbox Mock File',
      rotation: 0,
      custom_order: id * 1000.0,
      series_name: shelfMeta.series,
      author: shelfMeta.author,
      source_work: shelfMeta.source,
      volume_number: volumeNumber,
      tags: assignedTags,
      _mockThumbUrl: dataUri,
    };
  });
}

export type SandboxReviewStatus = 'pending' | 'reviewed' | 'gold';
export type SandboxSuggestionSource = 'SigLIP 2' | 'WD-EVA02' | 'Prototype';

export interface SandboxTagSuggestion {
  id: string;
  tagName: string;
  color: string;
  confidence: number;
  source: SandboxSuggestionSource;
  facetRole: TagFacetRole;
}

export interface SandboxAiReviewCard {
  id: number;
  title: string;
  domain: MediaDomain;
  dimensions: string;
  thumbUrl: string;
  status: SandboxReviewStatus;
  missingFacets: TagFacetRole[];
  satisfiedFacets: TagFacetRole[];
  appliedTags: Array<{ name: string; color: string }>;
  suggestions: SandboxTagSuggestion[];
  conflictNote?: { en: string; ja: string };
}

export const SANDBOX_FACET_ROLES: readonly TagFacetRole[] = [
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
] as const;

/**
 * Deterministic synthetic AI Review Queue cards for Tab 2 (100% offline/mock).
 */
export function generateMockAiReviewItems(): SandboxAiReviewCard[] {
  return [
    {
      id: 101,
      title: 'Mock Study #101 — Sunset Silhouette',
      domain: 'photo',
      dimensions: '2400 × 3200',
      thumbUrl: createGentlePlaceholder(101, 400, 300, 'Photo Mock'),
      status: 'pending',
      missingFacets: ['camera', 'pose', 'costume'],
      satisfiedFacets: ['medium', 'ai_flag', 'subject_scale'],
      appliedTags: [
        { name: 'Photo', color: '#3b82f6' },
        { name: 'Portrait', color: '#0ea5e9' },
      ],
      suggestions: [
        {
          id: '101-s1',
          tagName: 'Backlit',
          color: '#f59e0b',
          confidence: 0.94,
          source: 'SigLIP 2',
          facetRole: 'attribute',
        },
        {
          id: '101-s2',
          tagName: 'Low Angle',
          color: '#8b5cf6',
          confidence: 0.86,
          source: 'Prototype',
          facetRole: 'camera',
        },
        {
          id: '101-s3',
          tagName: 'Standing',
          color: '#10b981',
          confidence: 0.78,
          source: 'WD-EVA02',
          facetRole: 'pose',
        },
      ],
      conflictNote: {
        en: 'Exclusive group check: Indoor vs Outdoor (margin +0.18)',
        ja: '排他グループ候補: 屋内 vs 屋外（マージン +0.18）',
      },
    },
    {
      id: 102,
      title: 'Mock Concept #102 — Cel-Shaded Mech',
      domain: 'illust',
      dimensions: '1920 × 1080',
      thumbUrl: createGentlePlaceholder(102, 400, 300, 'Illust Mock'),
      status: 'pending',
      missingFacets: ['work_character', 'creator', 'ai_flag'],
      satisfiedFacets: ['medium', 'subject_scale', 'attribute'],
      appliedTags: [
        { name: 'Illustration', color: '#8b5cf6' },
        { name: 'Concept Art', color: '#ec4899' },
      ],
      suggestions: [
        {
          id: '102-s1',
          tagName: 'Mecha',
          color: '#6366f1',
          confidence: 0.96,
          source: 'WD-EVA02',
          facetRole: 'attribute',
        },
        {
          id: '102-s2',
          tagName: 'Wide Shot',
          color: '#14b8a6',
          confidence: 0.82,
          source: 'SigLIP 2',
          facetRole: 'camera',
        },
        {
          id: '102-s3',
          tagName: 'Human-Drawn',
          color: '#22c55e',
          confidence: 0.71,
          source: 'Prototype',
          facetRole: 'ai_flag',
        },
      ],
    },
    {
      id: 103,
      title: 'Mock Turntable #103 — Clay Sculpt',
      domain: '3d',
      dimensions: '2048 × 2048',
      thumbUrl: createGentlePlaceholder(103, 400, 300, '3D Render'),
      status: 'reviewed',
      missingFacets: ['ai_creator', 'costume'],
      satisfiedFacets: ['medium', 'ai_flag', 'subject_scale', 'camera', 'pose'],
      appliedTags: [
        { name: '3D Render', color: '#06b6d4' },
        { name: 'Studio Light', color: '#f59e0b' },
        { name: 'Bust Shot', color: '#3b82f6' },
      ],
      suggestions: [
        {
          id: '103-s1',
          tagName: 'Monochrome',
          color: '#64748b',
          confidence: 0.89,
          source: 'SigLIP 2',
          facetRole: 'attribute',
        },
        {
          id: '103-s2',
          tagName: 'Armor Trim',
          color: '#ec4899',
          confidence: 0.67,
          source: 'WD-EVA02',
          facetRole: 'costume',
        },
      ],
    },
    {
      id: 104,
      title: 'Mock Reference #104 — Botanical Macro',
      domain: 'photo',
      dimensions: '3000 × 2000',
      thumbUrl: createGentlePlaceholder(104, 400, 300, 'Gold Ref'),
      status: 'gold',
      missingFacets: [],
      satisfiedFacets: ['medium', 'ai_flag', 'subject_scale', 'camera', 'attribute', 'person_name'],
      appliedTags: [
        { name: 'Photo', color: '#3b82f6' },
        { name: 'Macro', color: '#10b981' },
        { name: 'Natural Light', color: '#eab308' },
      ],
      suggestions: [
        {
          id: '104-s1',
          tagName: 'Shallow DOF',
          color: '#0ea5e9',
          confidence: 0.92,
          source: 'Prototype',
          facetRole: 'camera',
        },
      ],
    },
  ];
}

export interface SandboxTokenSwatch {
  name: string;
  cssVar: string;
  utilityClass: string;
  hex: string;
  role: { en: string; ja: string };
  contrastNote?: string;
}

export interface SandboxTokenGroup {
  id: 'surfaces' | 'borders' | 'text' | 'accent';
  titleKey: 'tokenGroupSurfaces' | 'tokenGroupBorders' | 'tokenGroupText' | 'tokenGroupAccent';
  swatches: readonly SandboxTokenSwatch[];
}

export const SANDBOX_TOKEN_GROUPS: readonly SandboxTokenGroup[] = [
  {
    id: 'surfaces',
    titleKey: 'tokenGroupSurfaces',
    swatches: [
      {
        name: 'bg-canvas',
        cssVar: '--color-bg-canvas',
        utilityClass: 'bg-bg-canvas',
        hex: '#0f1014',
        role: { en: '60% main backdrop', ja: '60% メイン背景' },
      },
      {
        name: 'bg-sunken',
        cssVar: '--color-bg-sunken',
        utilityClass: 'bg-bg-sunken',
        hex: '#14151a',
        role: { en: 'Recessed filter / input wells', ja: '凹み入力・フィルタ枠' },
      },
      {
        name: 'bg-surface',
        cssVar: '--color-bg-surface',
        utilityClass: 'bg-bg-surface',
        hex: '#181920',
        role: { en: '30% header, sidebar, cards', ja: '30% ヘッダー・カード・モーダル' },
      },
      {
        name: 'bg-surface-hover',
        cssVar: '--color-bg-surface-hover',
        utilityClass: 'bg-bg-surface-hover',
        hex: '#21222c',
        role: { en: 'Interactive surface hover', ja: 'サーフェスホバー状態' },
      },
      {
        name: 'bg-raised',
        cssVar: '--color-bg-raised',
        utilityClass: 'bg-bg-raised',
        hex: '#232530',
        role: { en: 'Elevated pills & tracks', ja: '浮き出しピル・トラック' },
      },
      {
        name: 'bg-raised-hover',
        cssVar: '--color-bg-raised-hover',
        utilityClass: 'bg-bg-raised-hover',
        hex: '#2d303e',
        role: { en: 'Raised hover state', ja: '浮き出しホバー状態' },
      },
    ],
  },
  {
    id: 'borders',
    titleKey: 'tokenGroupBorders',
    swatches: [
      {
        name: 'border-subtle',
        cssVar: '--color-border-subtle',
        utilityClass: 'border-border-subtle',
        hex: '#252732',
        role: { en: 'Hairline section dividers', ja: '繊細な区切り線' },
      },
      {
        name: 'border-default',
        cssVar: '--color-border-default',
        utilityClass: 'border-border-default',
        hex: '#333645',
        role: { en: 'Standard card & panel edge', ja: '標準カード・パネル枠' },
      },
      {
        name: 'border-strong',
        cssVar: '--color-border-strong',
        utilityClass: 'border-border-strong',
        hex: '#434759',
        role: { en: 'Emphasized active borders', ja: '強調ボーダー' },
      },
      {
        name: 'border-input',
        cssVar: '--color-border-input',
        utilityClass: 'border-border-input',
        hex: '#626880',
        role: { en: 'High-contrast form boundary', ja: '高コントラスト入力枠' },
        contrastNote: 'UI >= 3:1',
      },
    ],
  },
  {
    id: 'text',
    titleKey: 'tokenGroupText',
    swatches: [
      {
        name: 'text-primary',
        cssVar: '--color-text-primary',
        utilityClass: 'text-text-primary',
        hex: '#f4f4f6',
        role: { en: 'Headings & primary labels', ja: '見出し・主要テキスト' },
        contrastNote: '16.5:1 AAA',
      },
      {
        name: 'text-secondary',
        cssVar: '--color-text-secondary',
        utilityClass: 'text-text-secondary',
        hex: '#b4b8c5',
        role: { en: 'Body copy & control text', ja: '本文・コントロール表記' },
        contrastNote: '9.1:1 AAA',
      },
      {
        name: 'text-muted',
        cssVar: '--color-text-muted',
        utilityClass: 'text-text-muted',
        hex: '#9499aa',
        role: { en: 'Metadata & timestamps', ja: 'メタ情報・日時' },
        contrastNote: '6.1:1 AA+',
      },
    ],
  },
  {
    id: 'accent',
    titleKey: 'tokenGroupAccent',
    swatches: [
      {
        name: 'accent-solid',
        cssVar: '--color-accent-solid',
        utilityClass: 'bg-accent-solid',
        hex: '#2563eb',
        role: { en: '10% primary CTA & active tab', ja: '10% 主要CTA・アクティブ状態' },
        contrastNote: '5.1:1 AA',
      },
      {
        name: 'accent-solid-hover',
        cssVar: '--color-accent-solid-hover',
        utilityClass: 'bg-accent-solid-hover',
        hex: '#3b82f6',
        role: { en: 'Primary CTA hover', ja: '主要CTAホバー' },
      },
      {
        name: 'accent-subtle',
        cssVar: '--color-accent-subtle',
        utilityClass: 'bg-accent-subtle',
        hex: 'rgba(37, 99, 235, 0.16)',
        role: { en: 'Selected pill fill', ja: '選択ピル背景' },
      },
      {
        name: 'accent-border',
        cssVar: '--color-accent-border',
        utilityClass: 'border-accent-border',
        hex: 'rgba(59, 130, 246, 0.48)',
        role: { en: 'Selected pill border', ja: '選択ピル枠線' },
      },
      {
        name: 'accent-text',
        cssVar: '--color-accent-text',
        utilityClass: 'text-accent-text',
        hex: '#93c5fd',
        role: { en: 'Accent link / badge text', ja: 'アクセント文字・リンク' },
        contrastNote: '9.4:1 AAA',
      },
      {
        name: 'focus-ring',
        cssVar: '--color-focus-ring',
        utilityClass: 'ring-focus-ring',
        hex: '#60a5fa',
        role: { en: 'WCAG 2.2 keyboard focus ring', ja: 'WCAG 2.2 フォーカスリング' },
        contrastNote: '7.1:1 AA+',
      },
    ],
  },
] as const;
