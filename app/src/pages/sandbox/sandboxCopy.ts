import { formatMessage, type AppLocale } from '../../i18n/index.ts';

export const SANDBOX_COPY = {
  // Header & Navigation
  localeSwitcherAria: {
    en: 'Switch UI language',
    ja: '表示言語を切り替え',
  },
  tabsAria: {
    en: 'UI Sandbox showcase tabs',
    ja: 'UIサンドボックス表示タブ',
  },
  tabGrid: {
    en: 'Virtual Grid',
    ja: '仮想グリッド',
  },
  tabAi: {
    en: 'AI UX Preview',
    ja: 'AI UX プレビュー',
  },
  tabTokens: {
    en: 'Design Tokens & A11y',
    ja: 'デザイントークン & A11y',
  },
  offlineNotice: {
    en: '100% Offline Mock',
    ja: '完全オフラインモック',
  },

  // Tab 1: Virtual Grid & Bookshelf Playground
  gridToolbarAria: {
    en: 'Virtual grid controls',
    ja: '仮想グリッド操作ツールバー',
  },
  columnsSelectAria: {
    en: 'Grid column count',
    ja: 'グリッド列数',
  },
  bookshelfOn: {
    en: 'Bookshelf On',
    ja: '本棚表示 ON',
  },
  bookshelfOff: {
    en: 'Bookshelf',
    ja: '本棚表示',
  },
  bookshelfAxisAria: {
    en: 'Bookshelf grouping axis',
    ja: '本棚グループ軸',
  },
  axisSeries: {
    en: 'Series',
    ja: 'シリーズ別',
  },
  axisAuthor: {
    en: 'Author',
    ja: '作者別',
  },
  axisSourceWork: {
    en: 'Source Work',
    ja: '原作別',
  },
  gridStatsItems: {
    en: '{count} items',
    ja: '{count} 件',
  },
  gridStatsShelves: {
    en: '{count} shelves',
    ja: '{count} 棚',
  },
  gridStatsSelected: {
    en: '{count} selected',
    ja: '{count} 件選択',
  },
  previewDialogAria: {
    en: 'Mock item preview',
    ja: 'モックアイテムプレビュー',
  },
  previewVolumeMeta: {
    en: 'Vol. {volume}',
    ja: '第{volume}巻',
  },

  // Tab 2: AI UX Preview (Mock Review Queue, Missing Facets, Tag Suggestions)
  aiHeaderTitle: {
    en: 'AI Curation & Review Showcase (Local Mock)',
    ja: 'AI キュレーション & レビュー検証（ローカルモック）',
  },
  aiHeaderSubtitle: {
    en: 'Interactive state transitions for Review Queue, Missing-Facet guidance, and AI tag confidence pills with zero API calls.',
    ja: 'API通信なしで、レビューキュー・未入力ファセット案内・AIタグ候補の信頼度ピルをローカル状態で操作できます。',
  },
  aiResetQueue: {
    en: 'Reset Mock Queue',
    ja: 'モックキューをリセット',
  },
  aiFilterAll: {
    en: 'All ({count})',
    ja: 'すべて ({count})',
  },
  aiFilterPending: {
    en: 'Pending ({count})',
    ja: '未レビュー ({count})',
  },
  aiFilterReviewed: {
    en: 'Reviewed ({count})',
    ja: 'レビュー済 ({count})',
  },
  aiFilterGold: {
    en: 'Gold ({count})',
    ja: 'ゴールド ({count})',
  },
  aiFilterAria: {
    en: 'Filter mock review queue by status',
    ja: 'モックレビューキューの状態絞り込み',
  },
  aiStatusPending: {
    en: 'Pending',
    ja: '未レビュー',
  },
  aiStatusReviewed: {
    en: 'Reviewed',
    ja: 'レビュー済',
  },
  aiStatusGold: {
    en: 'Gold Standard',
    ja: 'ゴールド基準',
  },
  aiActionPending: {
    en: 'Pending',
    ja: '未レビューへ',
  },
  aiActionReviewed: {
    en: 'Mark Reviewed',
    ja: 'レビュー済にする',
  },
  aiActionGold: {
    en: 'Promote Gold',
    ja: 'ゴールド昇格',
  },
  aiMissingFacetsLabel: {
    en: 'Missing-Facet Guidance (click chip to toggle mock completion)',
    ja: '未入力ファセット案内（クリックでモック入力を切替）',
  },
  aiAllFacetsComplete: {
    en: 'All core facets covered',
    ja: '主要ファセット入力済み',
  },
  aiAppliedTagsLabel: {
    en: 'Applied Tags',
    ja: '付与済みタグ',
  },
  aiSuggestionsLabel: {
    en: 'AI Tag Suggestions & Confidence',
    ja: 'AI おすすめタグ候補と信頼度',
  },
  aiNoPendingSuggestions: {
    en: 'All suggestions triaged for this mock item.',
    ja: 'このモックアイテムの候補はすべて処理済みです。',
  },
  aiAcceptSuggestionAria: {
    en: 'Accept suggested tag {tag}',
    ja: 'おすすめタグ「{tag}」を採用',
  },
  aiRejectSuggestionAria: {
    en: 'Reject suggested tag {tag}',
    ja: 'おすすめタグ「{tag}」を不採用',
  },
  aiFacetMatrixTitle: {
    en: 'Localized Taxonomy Facet Overview',
    ja: 'タクソノミーファセット一覧（日英ライブ切替）',
  },
  aiFacetMatrixHint: {
    en: 'Powered by getFacetRoleLabel() from tagTaxonomy.ts. Missing count reflects live card state.',
    ja: 'tagTaxonomy.ts の getFacetRoleLabel() を使用。未入力件数は上のモック操作とリアルタイム連動します。',
  },
  aiFacetMissingBadge: {
    en: '{count} missing',
    ja: '未入力 {count}',
  },
  aiFacetCompleteBadge: {
    en: 'Complete',
    ja: '充足',
  },
  aiEmptyFiltered: {
    en: 'No mock review cards match the selected filter.',
    ja: '選択中のフィルタに一致するモックカードはありません。',
  },
  aiQueueSummary: {
    en: '{pending} pending · {reviewed} reviewed · {gold} gold',
    ja: '未レビュー {pending} · レビュー済 {reviewed} · ゴールド {gold}',
  },

  // Tab 3: Design System & WCAG 2.2 A11y Matrix
  tokensHeaderTitle: {
    en: '60-30-10 Dark Neutral Design System & WCAG 2.2 A11y',
    ja: '60-30-10 ダークニュートラル設計 & WCAG 2.2 アクセシビリティ',
  },
  tokensHeaderSubtitle: {
    en: 'Live semantic tokens from src/index.css (@theme), tabular-nums stability, keyboard focus-visible rings, and ARIA widget patterns.',
    ja: 'src/index.css (@theme) のセマンティックトークン、tabular-nums 安定性、キーボード focus-visible リング、ARIA パターンの実機確認。',
  },
  tokenGroupSurfaces: {
    en: '60% / 30% Neutral Surfaces',
    ja: '60% / 30% ニュートラルサーフェス',
  },
  tokenGroupBorders: {
    en: 'Structural & Input Borders',
    ja: '構造・入力ボーダー',
  },
  tokenGroupText: {
    en: 'WCAG AA Text Hierarchy',
    ja: 'WCAG AA テキスト階層',
  },
  tokenGroupAccent: {
    en: '10% Brand Accent & Focus Ring',
    ja: '10% ブランドアクセント & フォーカスリング',
  },
  tabularDemoTitle: {
    en: '.tabular-nums-ui Stability Demo',
    ja: '.tabular-nums-ui 等幅数字デモ',
  },
  tabularDemoDesc: {
    en: 'Step counters to verify numeric alignment without horizontal layout jitter during playback or bulk tagging.',
    ja: 'カウンターを増減させて、再生時間や大量タグ付け時に横ブレしない等幅数字の挙動を確認できます。',
  },
  tabularEnabledLabel: {
    en: 'With .tabular-nums-ui',
    ja: '.tabular-nums-ui あり',
  },
  tabularDisabledLabel: {
    en: 'Proportional default',
    ja: 'プロポーショナル（比較用）',
  },
  tabularStepOne: {
    en: '+1',
    ja: '+1',
  },
  tabularStepBurst: {
    en: '+137',
    ja: '+137',
  },
  tabularReset: {
    en: 'Reset',
    ja: 'リセット',
  },
  focusDemoTitle: {
    en: 'Keyboard :focus-visible Ring Matrix',
    ja: 'キーボード :focus-visible リング検証',
  },
  focusDemoDesc: {
    en: 'Press Tab / Shift+Tab across controls below to verify the global 2px solid --color-focus-ring outline with 2px offset.',
    ja: 'Tab / Shift+Tab で下の要素を移動し、グローバル設定の 2px solid --color-focus-ring（offset 2px）を確認できます。',
  },
  focusPrimaryBtn: {
    en: 'Primary Accent CTA',
    ja: 'プライマリ CTA',
  },
  focusSurfaceBtn: {
    en: 'Surface Secondary',
    ja: 'サーフェス補助ボタン',
  },
  focusSubtleChip: {
    en: 'Accent Subtle Chip',
    ja: 'アクセントチップ',
  },
  focusInputLabel: {
    en: 'Filter input',
    ja: 'フィルタ入力',
  },
  focusInputPlaceholder: {
    en: 'Type to test border-input focus...',
    ja: '入力して border-input フォーカスを確認...',
  },
  a11yWidgetsTitle: {
    en: 'Accessible Widget Patterns (WCAG 2.2)',
    ja: 'アクセシブル UI パターン（WCAG 2.2）',
  },
  a11yToggleLabel: {
    en: 'Pressed State Toggle',
    ja: '押下状態トグル (aria-pressed)',
  },
  a11yToggleOn: {
    en: 'Favorite Filter: ON',
    ja: 'お気に入り絞り込み: ON',
  },
  a11yToggleOff: {
    en: 'Favorite Filter: OFF',
    ja: 'お気に入り絞り込み: OFF',
  },
  a11yMiniTabsLabel: {
    en: 'Segmented Tablist Example',
    ja: 'セグメント Tablist サンプル',
  },
  a11yMiniTabAll: {
    en: 'All Media',
    ja: 'すべて',
  },
  a11yMiniTabImages: {
    en: 'Images',
    ja: '画像',
  },
  a11yMiniTabVideos: {
    en: 'Videos',
    ja: '動画',
  },
  a11yDialogLabel: {
    en: 'Accessible Modal Dialog',
    ja: 'アクセシブルモーダルダイアログ',
  },
  a11yOpenDialogBtn: {
    en: 'Open Sample Dialog',
    ja: 'サンプルダイアログを開く',
  },
  a11yDialogTitle: {
    en: 'WCAG 2.2 Modal Dialog Example',
    ja: 'WCAG 2.2 モーダルダイアログ例',
  },
  a11yDialogBody: {
    en: 'Uses role="dialog", aria-modal="true", aria-labelledby, semantic surface tokens, and Escape key dismissal without any network requests.',
    ja: 'role="dialog"・aria-modal="true"・aria-labelledby・セマンティックトークン・Escape キー終了を備えたオフラインダイアログ例です。',
  },
  a11yDialogConfirm: {
    en: 'Confirm Mock Action',
    ja: 'モック操作を確定',
  },
  a11yDialogClose: {
    en: 'Close (ESC)',
    ja: '閉じる (ESC)',
  },
  a11yLiveStatusIdle: {
    en: 'Interact with any A11y demo control to test aria-live="polite" announcements.',
    ja: 'いずれかのコントロールを操作すると aria-live="polite" の読み上げ状態がここに更新されます。',
  },
  a11yLiveStatusUpdated: {
    en: 'Last action: {action}',
    ja: '直前の操作: {action}',
  },
} as const;

export type SandboxCopyKey = keyof typeof SANDBOX_COPY;

export function sandboxText(
  key: SandboxCopyKey,
  locale: AppLocale,
  params?: Record<string, string | number>
): string {
  const entry = SANDBOX_COPY[key];
  return formatMessage(entry[locale], params);
}
