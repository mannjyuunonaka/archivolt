export const aiMessages = {
  // AiAnalysisSettingsPanel
  'aiPanel.statusFetchError': {
    ja: 'AI ステータスの取得に失敗しました',
    en: 'Failed to load AI status',
  },
  'aiPanel.corrRebuildError': {
    ja: '共起学習の更新に失敗しました',
    en: 'Failed to rebuild co-occurrence data',
  },
  'aiPanel.corrRebuildDone': {
    ja: 'WD-EVA02 自動共起学習を更新しました（{pairs} ペア / {tags} タグ）',
    en: 'Updated WD-EVA02 co-occurrence learning ({pairs} pairs / {tags} tags)',
  },
  'aiPanel.taxFetchError': {
    ja: '推奨設定の取得に失敗しました',
    en: 'Failed to load taxonomy suggestions',
  },
  'aiPanel.taxNoneFound': {
    ja: '新規に設定推奨のカテゴリは見つかりませんでした',
    en: 'No new recommended categories were found',
  },
  'aiPanel.taxApplyError': {
    ja: '一括適用に失敗しました',
    en: 'Failed to apply updates in batch',
  },
  'aiPanel.taxApplied': {
    ja: '{count} 件のタグへ軸・媒体設定を適用しました',
    en: 'Applied facet/scope settings to {count} tag(s)',
  },
  'aiPanel.taxUpdateError': {
    ja: '「#{name}」の軸・媒体設定の更新に失敗しました',
    en: 'Failed to update facet/scope settings for "#{name}"',
  },
  'aiPanel.exclusiveToggled': {
    ja: '「#{name}」の排他カテゴリを {state} にしました',
    en: 'Set exclusive category for "#{name}" to {state}',
  },
  'aiPanel.categoryToggled': {
    ja: '「#{name}」の見出しフォルダ設定を {state} にしました',
    en: 'Set category header for "#{name}" to {state}',
  },
  'aiPanel.tagUpdateError': {
    ja: '「#{name}」の更新に失敗しました',
    en: 'Failed to update "#{name}"',
  },
  'aiPanel.metaSaved': {
    ja: '「#{name}」の別名・説明を保存しました',
    en: 'Saved aliases and description for "#{name}"',
  },
  'aiPanel.metaSaveError': {
    ja: '「#{name}」の別名・説明の保存に失敗しました',
    en: 'Failed to save aliases and description for "#{name}"',
  },
  'aiPanel.switchModelError': {
    ja: 'モデル切替に失敗しました',
    en: 'Failed to switch model',
  },
  'aiPanel.switchedModel': {
    ja: '検索・分析モデルを「{name}」に切り替えました',
    en: 'Switched search & analysis model to "{name}"',
  },
  'aiPanel.siglipJobError': {
    ja: 'SigLIP 2 ジョブ操作に失敗しました',
    en: 'SigLIP 2 job action failed',
  },
  'aiPanel.siglipStarted': {
    ja: 'SigLIP 2 多言語ベクトルの事前計算を開始しました',
    en: 'Started SigLIP 2 multilingual vector precomputation',
  },
  'aiPanel.siglipStopRequested': {
    ja: 'SigLIP 2 事前計算の停止をリクエストしました',
    en: 'Requested stop for SigLIP 2 precomputation',
  },
  'aiPanel.wdJobError': {
    ja: 'WD-EVA02 ジョブ操作に失敗しました',
    en: 'WD-EVA02 job action failed',
  },
  'aiPanel.wdStarted': {
    ja: 'WD-EVA02 AIタグ事前計算を開始しました',
    en: 'Started WD-EVA02 AI tag precomputation',
  },
  'aiPanel.wdStopRequested': {
    ja: 'WD-EVA02 事前計算の停止をリクエストしました',
    en: 'Requested stop for WD-EVA02 precomputation',
  },
  'aiPanel.collapseTagAria': {
    ja: '{name}を折りたたむ',
    en: 'Collapse {name}',
  },
  'aiPanel.expandTagAria': {
    ja: '{name}を展開',
    en: 'Expand {name}',
  },
  'aiPanel.facetSelectAria': {
    ja: '{name} のタグ軸',
    en: 'Facet role for {name}',
  },
  'aiPanel.facetInheritedTitle': {
    ja: '親から継承中: {role}',
    en: 'Inherited from parent: {role}',
  },
  'aiPanel.facetSelectTitle': {
    ja: 'このタグ（および配下の子タグ）の役割軸を設定',
    en: 'Set the facet role for this tag and its descendants',
  },
  'aiPanel.inheritPrefix': {
    ja: '継承:{label}',
    en: 'Inherit: {label}',
  },
  'aiPanel.scopeSelectAria': {
    ja: '{name} の適用媒体',
    en: 'Media scope for {name}',
  },
  'aiPanel.scopeSelectTitle': {
    ja: 'このタグをAI提案・ガイドに適用する媒体範囲',
    en: 'Media scope where this tag applies in AI suggestions and guides',
  },
  'aiPanel.domainSelectAria': {
    ja: '{name} の媒体種別',
    en: 'Media domain for {name}',
  },
  'aiPanel.domainSelectTitle': {
    ja: '写真/絵/3Dドメイン識別タグに設定（クロスドメイン学習の基準）',
    en: 'Assign as photo / illustration / 3D domain anchor for cross-domain learning',
  },
  'aiPanel.metaBtnTitle': {
    ja: 'AI用の別名（WD対応語）・説明メモを編集',
    en: 'Edit AI aliases (WD terms) and description notes',
  },
  'aiPanel.metaBtnFilled': {
    ja: '別名・説明 ●',
    en: 'Aliases / Notes ●',
  },
  'aiPanel.metaBtnEmpty': {
    ja: '別名・説明',
    en: 'Aliases / Notes',
  },
  'aiPanel.exclusiveBtnTitle': {
    ja: '配下の子タグを互いに排他（同時付与されない対比グループ）として AI 分析に活用します',
    en: 'Treat child tags as mutually exclusive contrast groups during AI analysis',
  },
  'aiPanel.exclusiveOn': {
    ja: '排他 ON',
    en: 'Exclusive ON',
  },
  'aiPanel.exclusiveOff': {
    ja: '排他',
    en: 'Exclusive',
  },
  'aiPanel.categoryBtnTitle': {
    ja: '分類用の見出しフォルダとして扱い、AI タグ予測候補から除外します',
    en: 'Treat as a structural category header and exclude from AI tag suggestions',
  },
  'aiPanel.categoryOn': {
    ja: '見出し ON',
    en: 'Header ON',
  },
  'aiPanel.categoryOff': {
    ja: '見出し',
    en: 'Header',
  },
  'aiPanel.metaAliasesLabel': {
    ja: '別名・WD対応語（カンマ区切り）',
    en: 'Aliases & WD Tag Terms (comma-separated)',
  },
  'aiPanel.metaAliasesPlaceholder': {
    ja: '例: black_hair, 黒い髪, くろかみ',
    en: 'e.g. black_hair, dark hair, raven hair',
  },
  'aiPanel.metaDescLabel': {
    ja: 'AI用説明メモ（使い分けルール）',
    en: 'AI Description Notes (usage guidelines)',
  },
  'aiPanel.metaDescPlaceholder': {
    ja: '例: 屋外の夕景シーンや逆光のときのみ付与',
    en: 'e.g. Apply only for outdoor sunset or backlit scenes',
  },
  'aiPanel.modelsHeading': {
    ja: '埋め込みモデル・多言語対応 (SigLIP 2 / CLIP)',
    en: 'Embedding Models & Multilingual Search (SigLIP 2 / CLIP)',
  },
  'aiPanel.modelsDescStrong': {
    ja: 'SigLIP 2 Base-384 多言語',
    en: 'SigLIP 2 Base-384 Multilingual',
  },
  'aiPanel.modelsDescRest': {
    ja: 'に切り替えると日本語・英語などの多言語検索や近傍タグ予測の精度が向上します。事前計算が完了してから切り替えると無停止で移行できます。',
    en: ' improves multilingual search (English, Japanese, etc.) and nearest-neighbor tag suggestions. Precompute embeddings before switching for a zero-downtime migration.',
  },
  'aiPanel.multilingualBadge': {
    ja: '多言語対応',
    en: 'Multilingual',
  },
  'aiPanel.activeBadge': {
    ja: '使用中',
    en: 'Active',
  },
  'aiPanel.missingBadge': {
    ja: '未配置',
    en: 'Missing',
  },
  'aiPanel.precomputeProgress': {
    ja: '事前計算: {done} / {total} 件 ({percent}%)',
    en: 'Precomputed: {done} / {total} ({percent}%)',
  },
  'aiPanel.speedImgPerSec': {
    ja: '{speed} 枚/秒',
    en: '{speed} img/s',
  },
  'aiPanel.stopping': {
    ja: '停止中…',
    en: 'Stopping…',
  },
  'aiPanel.stopPrecompute': {
    ja: '事前計算を停止',
    en: 'Stop Precomputation',
  },
  'aiPanel.startPrecomputeCount': {
    ja: '事前計算を開始 ({count}件)',
    en: 'Start Precomputation ({count})',
  },
  'aiPanel.switchToModel': {
    ja: 'このモデルに切替',
    en: 'Switch to This Model',
  },
  'aiPanel.precomputeRecommendNote': {
    ja: '※ まず事前計算を進めてから切り替えることを推奨します',
    en: 'Precomputing embeddings before switching is recommended',
  },
  'aiPanel.wdHeading': {
    ja: 'WD-EVA02-Large-Tagger-v3 事前計算',
    en: 'WD-EVA02-Large-Tagger-v3 Precomputation',
  },
  'aiPanel.wdDesc': {
    ja: '画像の事前タグ推論結果をキャッシュすることで、タグ予測の精度と応答速度を大幅に引き上げます。',
    en: 'Caches tagger inference results to boost tag suggestion accuracy and response speed.',
  },
  'aiPanel.wdProgress': {
    ja: '解析済み: {done} / {total} 件 ({percent}%)',
    en: 'Analyzed: {done} / {total} ({percent}%)',
  },
  'aiPanel.wdAllDone': {
    ja: 'すべての画像が解析済みです',
    en: 'All images have been analyzed',
  },
  'aiPanel.pmiLabel': {
    ja: '自動共起（PMI）学習:',
    en: 'Co-occurrence (PMI) learning:',
  },
  'aiPanel.pmiUnit': {
    ja: 'ペア / {tags} タグ',
    en: 'pairs / {tags} tags',
  },
  'aiPanel.pmiRebuilding': {
    ja: '再学習中…',
    en: 'Rebuilding…',
  },
  'aiPanel.pmiRebuild': {
    ja: '自動共起を再学習',
    en: 'Rebuild Co-occurrence',
  },
  'aiPanel.statusLoading': {
    ja: 'ステータスを取得中…',
    en: 'Loading status…',
  },
  'aiPanel.taxHeading': {
    ja: 'タグ軸・適用媒体・排他・見出し設定',
    en: 'Tag Facets, Media Scope, Exclusivity & Headers',
  },
  'aiPanel.taxDetecting': {
    ja: '検出中…',
    en: 'Detecting…',
  },
  'aiPanel.taxDetectBtn': {
    ja: 'おすすめ軸設定を自動検出（プレビュー）',
    en: 'Auto-Detect Suggested Facets (Preview)',
  },
  'aiPanel.taxExclusiveCount': {
    ja: '排他 ON: {count} 件',
    en: 'Exclusive ON: {count}',
  },
  'aiPanel.taxDescPre': {
    ja: '親カテゴリに ',
    en: 'Assign a ',
  },
  'aiPanel.taxDescFacet': {
    ja: '軸',
    en: 'facet',
  },
  'aiPanel.taxDescMid1': {
    ja: ' と ',
    en: ' and ',
  },
  'aiPanel.taxDescScope': {
    ja: '適用媒体',
    en: 'media scope',
  },
  'aiPanel.taxDescMid2': {
    ja: '、媒体配下に ',
    en: ' on parent categories and a ',
  },
  'aiPanel.taxDescDomain': {
    ja: '媒体種別',
    en: 'media domain',
  },
  'aiPanel.taxDescPost': {
    ja: ' を設定すると子タグへ自動継承され、写真・絵・3Dを跨いだ高精度 AI 提案とライトボックスの軸別ガイドが有効になります。',
    en: ' on media tags to inherit automatically across child tags, enabling cross-domain AI suggestions and facet guides in the lightbox.',
  },
  'aiPanel.taxDetectedTitle': {
    ja: '検出された推奨設定 ({selected} / {total} 件選択中)',
    en: 'Detected suggestions ({selected} / {total} selected)',
  },
  'aiPanel.taxApplying': {
    ja: '適用中…',
    en: 'Applying…',
  },
  'aiPanel.taxApplySelected': {
    ja: '選択した設定を一括適用',
    en: 'Apply Selected',
  },
  'aiPanel.taxBadgeFacet': {
    ja: '軸:{label}',
    en: 'Facet: {label}',
  },
  'aiPanel.taxBadgeScope': {
    ja: '媒体範囲:{label}',
    en: 'Scope: {label}',
  },
  'aiPanel.taxBadgeDomain': {
    ja: '種別:{label}',
    en: 'Domain: {label}',
  },
  'aiPanel.taxBadgeExclusive': {
    ja: '排他ON',
    en: 'Exclusive ON',
  },
  'aiPanel.taxBadgeCategory': {
    ja: '見出しON',
    en: 'Header ON',
  },
  'aiPanel.searchPlaceholder': {
    ja: 'タグ名を検索…',
    en: 'Search tags…',
  },
  'aiPanel.parentOnly': {
    ja: '親タグのみ',
    en: 'Parents only',
  },
  'aiPanel.showAll': {
    ja: 'すべて表示',
    en: 'Show all',
  },
  'aiPanel.expandAll': {
    ja: '全展開',
    en: 'Expand all',
  },
  'aiPanel.collapseAll': {
    ja: '折りたたむ',
    en: 'Collapse all',
  },
  'aiPanel.noMatchingTags': {
    ja: '該当するタグがありません',
    en: 'No matching tags',
  },

  // AiHubModal
  'aiHub.dialogTitle': {
    ja: 'AIシステム管理センター',
    en: 'AI System Center',
  },
  'aiHub.dialogSubtitle': {
    ja: 'モデル切替・事前計算・排他タグ構成・要確認リスト・付け漏れ整理を一元管理',
    en: 'Manage models, precomputation, exclusive tag taxonomy, review queue, and missing-tag audits',
  },
  'aiHub.duplicatesBtn': {
    ja: '重複・類似整理',
    en: 'Duplicates & Similar',
  },
  'aiHub.summaryUnreviewed': {
    ja: '未確認:',
    en: 'Unreviewed:',
  },
  'aiHub.summaryReviewed': {
    ja: '確認済み:',
    en: 'Reviewed:',
  },
  'aiHub.summaryGold': {
    ja: '★重要:',
    en: '★ Gold:',
  },
  'aiHub.summaryStale': {
    ja: '新タグ未対応:',
    en: 'Stale for new tags:',
  },
  'aiHub.tabModels': {
    ja: 'モデル・計算・排他タグ',
    en: 'Models, Jobs & Taxonomy',
  },
  'aiHub.tabMissing': {
    ja: '付け漏れリスト化',
    en: 'Missing-Tag Audit',
  },
  'aiHub.tabReview': {
    ja: '要確認・確認済み管理',
    en: 'Review Queue',
  },
  'aiHub.missingDescPre': {
    ja: 'サイドバーと同じタグリスト構成から、整理したいタグを選んで ',
    en: 'Pick a tag from the sidebar tree and click ',
  },
  'aiHub.missingDescBtn': {
    ja: '「未付与候補」',
    en: '"Untagged Candidates"',
  },
  'aiHub.missingDescPost': {
    ja: ' を押すと、そのタグが付いていないのに該当しそうな画像だけをギャラリーにリスト化します（不採用履歴・WD-EVA02・排他カテゴリ学習を自動反映）。',
    en: ' to list likely matching images that do not yet have that tag (using rejected history, WD-EVA02, and exclusive categories).',
  },
  'aiHub.missingSearchPlaceholder': {
    ja: 'タグ名を検索…',
    en: 'Search tags…',
  },
  'aiHub.missingCandidateBtn': {
    ja: '未付与候補',
    en: 'Untagged Candidates',
  },
  'aiHub.missingCandidateTitle': {
    ja: '「#{name}」が付いていないのに該当しそうな画像をリスト化',
    en: 'Find images likely matching "#{name}" that do not yet have this tag',
  },
  'aiHub.missingAllBtn': {
    ja: '全件',
    en: 'All',
  },
  'aiHub.missingAllTitle': {
    ja: '「#{name}」の付与済みを含めて AI 検索',
    en: 'Run AI search for "#{name}" including already tagged items',
  },
  'aiHub.reviewFetchError': {
    ja: '要確認リストの取得に失敗しました',
    en: 'Failed to load review queue',
  },
  'aiHub.markUpdateError': {
    ja: '確認状態の更新に失敗しました',
    en: 'Failed to update review status',
  },
  'aiHub.markedGold': {
    ja: '重要サンプル（ゴールドセット）としてマークしました',
    en: 'Marked as gold sample',
  },
  'aiHub.markedReviewed': {
    ja: '確認済みとしてマークしました',
    en: 'Marked as reviewed',
  },
  'aiHub.markedCleared': {
    ja: '確認済みマークを解除しました',
    en: 'Cleared review mark',
  },
  'aiHub.tagUpdateError': {
    ja: 'タグ更新に失敗しました',
    en: 'Failed to update tag',
  },
  'aiHub.tagRemoved': {
    ja: '「#{name}」を外しました',
    en: 'Removed "#{name}"',
  },
  'aiHub.tagAdded': {
    ja: '「#{name}」を付与しました',
    en: 'Added "#{name}"',
  },
  'aiHub.tagRemoveTitle': {
    ja: '「#{name}」を外す',
    en: 'Remove "#{name}"',
  },
  'aiHub.tagAddTitle': {
    ja: '「#{name}」を付ける',
    en: 'Add "#{name}"',
  },
  'aiHub.tagAddScoreTitle': {
    ja: '「#{name}」を付与 ({score})',
    en: 'Add "#{name}" ({score})',
  },
  'aiHub.tagQuickAddTitle': {
    ja: '「#{name}」をワンクリック付与 ({score})',
    en: 'Quick-add "#{name}" ({score})',
  },
  'aiHub.reviewModeConflict': {
    ja: '要確認（矛盾・拮抗順）',
    en: 'Needs Review (conflicts first)',
  },
  'aiHub.reviewModeStale': {
    ja: '新規タグ未対応',
    en: 'Stale for New Tags',
  },
  'aiHub.reviewModeReviewed': {
    ja: '確認済み一覧',
    en: 'Reviewed',
  },
  'aiHub.goldOnly': {
    ja: '重要のみ',
    en: 'Gold only',
  },
  'aiHub.reloadTitle': {
    ja: '再読み込み',
    en: 'Reload',
  },
  'aiHub.countItems': {
    ja: '{count} 件',
    en: '{count} items',
  },
  'aiHub.backToList': {
    ja: '一覧に戻る',
    en: 'Back to list',
  },
  'aiHub.prev': {
    ja: '前へ',
    en: 'Prev',
  },
  'aiHub.next': {
    ja: '次へ',
    en: 'Next',
  },
  'aiHub.openLightboxTitle': {
    ja: 'メインのライトボックスで拡大表示',
    en: 'Open in main lightbox',
  },
  'aiHub.expand': {
    ja: '拡大',
    en: 'Open',
  },
  'aiHub.goldBadge': {
    ja: '重要',
    en: 'Gold',
  },
  'aiHub.priorityLabel': {
    ja: '優先度 {score}',
    en: 'Priority {score}',
  },
  'aiHub.attachedTags': {
    ja: '付与済みタグ ({count})',
    en: 'Attached tags ({count})',
  },
  'aiHub.noTagsYet': {
    ja: 'まだタグが付いていません',
    en: 'No tags attached yet',
  },
  'aiHub.suggestedTags': {
    ja: 'AI 候補タグ（クリックで付与）',
    en: 'AI Suggested Tags (click to attach)',
  },
  'aiHub.markReviewedNext': {
    ja: '確認済みにして次へ',
    en: 'Mark Reviewed & Next',
  },
  'aiHub.markGoldNext': {
    ja: '★重要にして次へ',
    en: '★ Mark Gold & Next',
  },
  'aiHub.unmarkTitle': {
    ja: '確認済みマークを解除',
    en: 'Clear review mark',
  },
  'aiHub.unmark': {
    ja: '解除',
    en: 'Clear',
  },
  'aiHub.allTagsHeading': {
    ja: '全タグリスト（サイドパネル表示）',
    en: 'All Tags (tree view)',
  },
  'aiHub.collapseShort': {
    ja: '畳む',
    en: 'Collapse',
  },
  'aiHub.detailTagSearchPlaceholder': {
    ja: 'タグ名を検索して付与・解除…',
    en: 'Search tags to attach or remove…',
  },
  'aiHub.emptyStale': {
    ja: '新規タグ群に対して未再確認のアイテムはありません',
    en: 'No items are stale for newly added tags',
  },
  'aiHub.emptyReviewed': {
    ja: '確認済みアイテムがまだありません',
    en: 'No reviewed items yet',
  },
  'aiHub.emptyReview': {
    ja: '現在、優先して確認すべきアイテムはありません',
    en: 'No items currently need review',
  },
  'aiHub.openInModalTitle': {
    ja: 'このウィンドウ内で開いてタグ編集',
    en: 'Open here to review and edit tags',
  },
  'aiHub.openBadge': {
    ja: '開く',
    en: 'Open',
  },
  'aiHub.detailTagBtn': {
    ja: '詳細・タグ付け',
    en: 'Review & Tag',
  },
  'aiHub.reviewedBtn': {
    ja: '確認済み',
    en: 'Reviewed',
  },
  'aiHub.goldBtn': {
    ja: '重要',
    en: 'Gold',
  },
  'aiHub.exclusiveChip': {
    ja: '排他',
    en: 'Exclusive',
  },

  // AiSearchInputBox
  'aiSearch.srLabel': {
    ja: 'AI概念・タグ検索キーワード',
    en: 'AI concept & tag search query',
  },
  'aiSearch.placeholder': {
    ja: 'タグ名・構図・特徴でAI検索 (例: #タグ名 / 笑顔 -モノクロ / #大 -小)…',
    en: 'AI search by tag, pose, or scene (e.g. #tag / smiling -monochrome)…',
  },
  'aiSearch.clearAria': {
    ja: 'AI検索キーワードをクリア',
    en: 'Clear AI search query',
  },
  'aiSearch.listboxAria': {
    ja: 'AI検索 入力候補',
    en: 'AI search suggestions',
  },
  'aiSearch.dropdownHeader': {
    ja: '入力候補（クリックで検索 / ＋で複数語連結）',
    en: 'Suggestions (click to search / + to combine)',
  },
  'aiSearch.dropdownKeys': {
    ja: '↑↓ 選択 ・ Tab 連結 ・ Enter 検索',
    en: '↑↓ Select · Tab Append · Enter Search',
  },
  'aiSearch.tagCount': {
    ja: '{count}件',
    en: '{count}',
  },
  'aiSearch.appendTitle': {
    ja: '検索欄に追加して他のキーワード・タグと組み合わせる (Tab)',
    en: 'Append to query to combine with other keywords or tags (Tab)',
  },
  'aiSearch.appendBtn': {
    ja: '連結',
    en: 'Add',
  },
  'aiSearch.submitAria': {
    ja: 'AI検索を実行',
    en: 'Run AI search',
  },
  'aiSearch.submitBtn': {
    ja: '検索',
    en: 'Search',
  },
  'aiSearch.preset.0.text': { ja: '夕焼けの海', en: 'sunset ocean' },
  'aiSearch.preset.0.desc': { ja: '風景・夕方・海', en: 'landscape, dusk, sea' },
  'aiSearch.preset.1.text': { ja: '青空 背景', en: 'blue sky background' },
  'aiSearch.preset.1.desc': { ja: '晴れ・風景', en: 'clear sky, scenery' },
  'aiSearch.preset.2.text': { ja: '夜景 街', en: 'night cityscape' },
  'aiSearch.preset.2.desc': { ja: '夜・ネオン・街並み', en: 'night, neon, city' },
  'aiSearch.preset.3.text': { ja: '青髪 笑顔', en: 'blue hair smiling' },
  'aiSearch.preset.3.desc': { ja: '人物・表情', en: 'character, expression' },
  'aiSearch.preset.4.text': { ja: '黒髪 ロングヘア', en: 'black long hair' },
  'aiSearch.preset.4.desc': { ja: '人物・髪型', en: 'character, hairstyle' },
  'aiSearch.preset.5.text': { ja: 'モノクロ 線画', en: 'monochrome lineart' },
  'aiSearch.preset.5.desc': { ja: '画風・ラフ', en: 'style, sketch' },
  'aiSearch.preset.6.text': { ja: '教室 窓辺', en: 'classroom window' },
  'aiSearch.preset.6.desc': { ja: '室内・学校', en: 'indoor, school' },
  'aiSearch.preset.7.text': { ja: '桜 春', en: 'cherry blossoms spring' },
  'aiSearch.preset.7.desc': { ja: '季節・花', en: 'season, flowers' },
  'aiSearch.preset.8.text': { ja: '猫', en: 'cat' },
  'aiSearch.preset.8.desc': { ja: '動物', en: 'animal' },
  'aiSearch.preset.9.text': { ja: '料理 スイーツ', en: 'food dessert' },
  'aiSearch.preset.9.desc': { ja: '食べ物', en: 'food' },

  // AiSearchStatusBar
  'aiBar.heading': {
    ja: 'AI概念検索: 「{query}」',
    en: 'AI Search: "{query}"',
  },
  'aiBar.matchedTagTitle': {
    ja: 'タグ統合AIモデル ({indexed}/{total}件の視覚特徴を学習済)',
    en: 'Integrated tag AI model ({indexed}/{total} visual samples learned)',
  },
  'aiBar.notLearningTitle': {
    ja: '排他カテゴリやマイナス検索から負例(NOT)として視覚特徴を学習し、競合候補を抑制しています',
    en: 'Uses exclusive categories and excluded terms as negative (NOT) examples to suppress conflicting matches',
  },
  'aiBar.notLearningLabel': {
    ja: 'NOT学習:',
    en: 'Negative:',
  },
  'aiBar.negReasonExplicit': {
    ja: 'マイナス検索 / NOT指定',
    en: 'Excluded term / NOT filter',
  },
  'aiBar.negReasonExclusive': {
    ja: '排他カテゴリの兄弟タグ',
    en: 'Exclusive sibling tag',
  },
  'aiBar.negReasonLowCooc': {
    ja: '低共起から自動推定された非共存タグ',
    en: 'Auto-inferred non-co-occurring tag',
  },
  'aiBar.negTagTitle': {
    ja: '{reason} ({count}件を負例学習)',
    en: '{reason} ({count} negative samples)',
  },
  'aiBar.exclusiveExcludedTitle': {
    ja: '排他カテゴリの別タグが既に付与されているため結果から除外した件数',
    en: 'Excluded because a conflicting sibling tag in an exclusive category is already attached',
  },
  'aiBar.exclusiveExcluded': {
    ja: '排他除外 {count}件',
    en: 'Conflict excl. {count}',
  },
  'aiBar.autoEmbedded': {
    ja: 'GPU即時解析 +{count}件',
    en: 'Embedded +{count}',
  },
  'aiBar.clipInterpreted': {
    ja: '(CLIP解釈: {prompt})',
    en: '(CLIP prompt: {prompt})',
  },
  'aiBar.hitCount': {
    ja: '{count} 件ヒット',
    en: '{count} matches',
  },
  'aiBar.alreadyTaggedExcluded': {
    ja: '既タグ {count}件除外',
    en: 'Tagged excl. {count}',
  },
  'aiBar.includeTaggedTitle': {
    ja: '検索したタグが既に付与されている画像を結果に含めるか切り替えます（OFFで未タグ候補のみ表示）',
    en: 'Include items that already have the matched tag (turn OFF to show untagged candidates only)',
  },
  'aiBar.includeTaggedLabel': {
    ja: 'すでにタグ該当を表示',
    en: 'Show already tagged',
  },
  'aiBar.untaggedOnly': {
    ja: '未タグ画像のみ',
    en: 'Untagged only',
  },
  'aiBar.sensitivityLabel': {
    ja: '感度:',
    en: 'Sensitivity:',
  },
  'aiBar.thresholdStrict': { ja: '厳密 (30%+)', en: 'Strict (30%+)' },
  'aiBar.thresholdHigh': { ja: '高精度 (25%+)', en: 'High (25%+)' },
  'aiBar.thresholdStandard': { ja: '標準 (21%+)', en: 'Standard (21%+)' },
  'aiBar.thresholdWide': { ja: '広め (18%+)', en: 'Wide (18%+)' },
  'aiBar.thresholdTop120': { ja: '上位120件 (12%+)', en: 'Top 120 (12%+)' },
  'aiBar.autoAiTitle': {
    ja: 'スキャン・アップロード・回転後や10分おきに省負荷モード（待機180ms・上限400件/回）で未解析画像を自動解析します',
    en: 'Automatically embeds new images in low-load mode after scans, uploads, rotations, or every 10 minutes',
  },
  'aiBar.autoAiLabel': {
    ja: '自動AI維持',
    en: 'Auto AI Index',
  },
  'aiBar.gpuIndexTitle': {
    ja: '未解析画像を安全な負荷でGPUバックグラウンド解析します（タグ付き画像優先）',
    en: 'Embeds unindexed images safely on GPU in the background (tagged images first)',
  },
  'aiBar.autoIndexing': {
    ja: '自動解析中 {percent}%',
    en: 'Auto indexing {percent}%',
  },
  'aiBar.gpuIndexing': {
    ja: 'GPU解析中 {percent}%',
    en: 'GPU indexing {percent}%',
  },
  'aiBar.gpuIndexRemain': {
    ja: 'GPU解析 (残{count}件)',
    en: 'GPU Index ({count} left)',
  },
  'aiBar.clearBtn': {
    ja: '通常一覧に戻す',
    en: 'Exit AI Search',
  },
  'aiBar.smartFiltersLabel': {
    ja: '併用スマート条件:',
    en: 'Combined filters:',
  },
  'aiBar.toggleModeTitle': {
    ja: 'クリックで AND / OR 条件を切り替え',
    en: 'Click to toggle AND / OR matching',
  },
  'aiBar.removeIncludeAria': {
    ja: 'AND/OR条件から {name} を外す',
    en: 'Remove {name} from include filter',
  },
  'aiBar.removeExcludeAria': {
    ja: 'NOT除外から {name} を外す',
    en: 'Remove {name} from exclude filter',
  },
  'aiBar.favoriteOnly': {
    ja: 'お気に入りのみ',
    en: 'Favorites only',
  },
  'aiBar.clearSmartFiltersBtn': {
    ja: 'スマート条件のみ解除',
    en: 'Clear extra filters',
  },

  // AiSimilarModal
  'aiSimilar.searchError': {
    ja: 'AI類似画像の検索に失敗しました',
    en: 'Failed to search for similar images',
  },
  'aiSimilar.batchControlError': {
    ja: 'AIベクトル一括計算の制御に失敗しました',
    en: 'Failed to control AI embedding batch job',
  },
  'aiSimilar.autoConfigError': {
    ja: '自動AI解析設定の更新に失敗しました',
    en: 'Failed to update automatic AI indexing setting',
  },
  'aiSimilar.heading': {
    ja: 'AI類似画像検索（構図・絵柄・雰囲気）',
    en: 'AI Similar Images (composition, style, mood)',
  },
  'aiSimilar.searchElapsed': {
    ja: '検索 {ms} ms',
    en: 'Search {ms} ms',
  },
  'aiSimilar.detectedCount': {
    ja: '検出: {count} 件',
    en: 'Found: {count}',
  },
  'aiSimilar.pivotBack': {
    ja: '前の基準画像に戻る ({count})',
    en: 'Previous pivot ({count})',
  },
  'aiSimilar.thresholdLabel': {
    ja: '類似度閾値:',
    en: 'Similarity:',
  },
  'aiSimilar.thHigh': { ja: '高精度 (78%以上)', en: 'High (78%+)' },
  'aiSimilar.thMedHigh': { ja: 'やや高め (68%以上)', en: 'Med-High (68%+)' },
  'aiSimilar.thStandard': { ja: '標準 (62%以上)', en: 'Standard (62%+)' },
  'aiSimilar.thWide': { ja: '広め (55%以上)', en: 'Wide (55%+)' },
  'aiSimilar.thBroad': { ja: '広域探索 (45%以上)', en: 'Broad (45%+)' },
  'aiSimilar.limitLabel': {
    ja: '表示上限:',
    en: 'Limit:',
  },
  'aiSimilar.topN': {
    ja: 'Top {n}',
    en: 'Top {n}',
  },
  'aiSimilar.reSearch': {
    ja: '再検索',
    en: 'Re-search',
  },
  'aiSimilar.closeAria': {
    ja: 'モーダルを閉じる',
    en: 'Close modal',
  },
  'aiSimilar.pivotBadge': {
    ja: '検索基準',
    en: 'Pivot',
  },
  'aiSimilar.indexLabel': {
    ja: 'AIインデックス:',
    en: 'AI Index:',
  },
  'aiSimilar.indexUnit': {
    ja: '/ {total} 枚 ({percent}%)',
    en: '/ {total} ({percent}%)',
  },
  'aiSimilar.speedImgPerSec': {
    ja: '{speed} 枚/秒',
    en: '{speed} img/s',
  },
  'aiSimilar.indexProgressAria': {
    ja: 'AIベクトルインデックス構築進捗',
    en: 'AI vector index progress',
  },
  'aiSimilar.autoMaintainTitle': {
    ja: 'スキャン・アップロード・回転後や定期（10分おき）に省負荷GPU設定（待機180ms・上限400件/回）で自動解析します',
    en: 'Automatically embeds new images in low-load GPU mode after scans, uploads, rotations, or every 10 minutes',
  },
  'aiSimilar.autoMaintain': {
    ja: '自動維持',
    en: 'Auto',
  },
  'aiSimilar.pauseTitle': {
    ja: 'サーバー側でGPU解析がバックグラウンド実行中です。クリックで安全に一時停止できます（ウィンドウを閉じても継続します）',
    en: 'GPU embedding is running in the background. Click to pause safely (continues even if you close this modal).',
  },
  'aiSimilar.startTitle': {
    ja: 'SSD上のWebPサムネイルのみを使用して未解析画像のCLIPベクトルを一括計算します（HDD非アクセス・ウィンドウを閉じても継続）',
    en: 'Computes embeddings for unindexed images from cached WebP thumbnails only (never touches HDD; continues in background).',
  },
  'aiSimilar.stopping': {
    ja: '停止中…',
    en: 'Stopping…',
  },
  'aiSimilar.pauseRemain': {
    ja: '解析中・一時停止 (残り {count})',
    en: 'Pause ({count} left)',
  },
  'aiSimilar.computeRemain': {
    ja: '未解析を一括計算 ({count}件)',
    en: 'Index Remaining ({count})',
  },
  'aiSimilar.searching': {
    ja: 'CLIP ベクトル空間から構図・絵柄の類似画像を探索中…',
    en: 'Searching vector space for similar images…',
  },
  'aiSimilar.emptyHeading': {
    ja: '類似度 {percent}% 以上の画像は見つかりませんでした',
    en: 'No images found with similarity ≥ {percent}%',
  },
  'aiSimilar.emptyHintUnembedded': {
    ja: '現在未解析の画像が {count} 枚あります。右上の「未解析を一括計算」を実行すると検索対象が広がります。',
    en: '{count} images are not indexed yet. Click "Index Remaining" above to expand search coverage.',
  },
  'aiSimilar.emptyHintThreshold': {
    ja: '上部の「類似度閾値」を「広め (55%以上)」または「広域探索 (45%以上)」に下げてお試しください。',
    en: 'Try lowering Similarity to Wide (55%+) or Broad (45%+).',
  },
  'aiSimilar.openLightboxTitle': {
    ja: 'クリックしてライトボックスで開く',
    en: 'Click to open in lightbox',
  },
  'aiSimilar.openBadge': {
    ja: '開く',
    en: 'Open',
  },
  'aiSimilar.noTags': {
    ja: 'タグ未設定',
    en: 'No tags',
  },
  'aiSimilar.pivotBtnTitle': {
    ja: 'この画像を新しい基準にしてさらにAI類似検索を実行',
    en: 'Use this image as the new pivot for similar search',
  },
  'aiSimilar.pivotBtn': {
    ja: 'この画像で再検索',
    en: 'Search Similar',
  },
} as const satisfies Record<string, { ja: string; en: string }>;
