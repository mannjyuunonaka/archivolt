export const tagManagerMessages = {
  // TagManagerView
  'tagMgr.reorderFailed': {
    ja: '並び替え・階層移動に失敗しました',
    en: 'Failed to reorder or move tag',
  },
  'tagMgr.sortPresetAlpha': {
    ja: '五十音順',
    en: 'alphabetical order',
  },
  'tagMgr.sortPresetCountDesc': {
    ja: '登録件数（多い順）',
    en: 'count (high to low)',
  },
  'tagMgr.sortPresetCountAsc': {
    ja: '登録件数（少ない順）',
    en: 'count (low to high)',
  },
  'tagMgr.sortPresetPinned': {
    ja: 'ピン優先＋五十音順',
    en: 'pinned first + alphabetical',
  },
  'tagMgr.sortedChildrenFeedback': {
    ja: '「#{name}」配下の子タグを{preset}に整列しました（Ctrl+Zで元に戻せます）',
    en: 'Sorted child tags under "#{name}" by {preset} (Ctrl+Z to undo)',
  },
  'tagMgr.dirUp': { ja: '上', en: 'up' },
  'tagMgr.dirDown': { ja: '下', en: 'down' },
  'tagMgr.movedUpDown': {
    ja: '「#{name}」の位置を{dir}へ移動しました',
    en: 'Moved "#{name}" {dir}',
  },
  'tagMgr.rootHierarchy': {
    ja: 'ルート階層',
    en: 'root level',
  },
  'tagMgr.outdented': {
    ja: '「#{name}」を1階層上（{parent}）へ移動しました',
    en: 'Promoted "#{name}" up to {parent}',
  },
  'tagMgr.indented': {
    ja: '「#{name}」を「#{parent}」の子タグへ移動しました',
    en: 'Moved "#{name}" under "#{parent}"',
  },
  'tagMgr.cannotMoveIntoDescendant': {
    ja: '自身の子孫タグの中には移動できません',
    en: 'Cannot move a tag inside its own descendant',
  },
  'tagMgr.cannotMoveUnderDescendant': {
    ja: '自身の子孫タグの配下には移動できません',
    en: 'Cannot move a tag under its own descendant',
  },
  'tagMgr.droppedInside': {
    ja: '「#{dragged}」を「#{target}」の子タグへ階層移動しました',
    en: 'Moved "#{dragged}" inside "#{target}"',
  },
  'tagMgr.droppedBeforeAfter': {
    ja: '「#{dragged}」を「#{target}」の{dir}へ移動しました',
    en: 'Moved "#{dragged}" {dir} "#{target}"',
  },
  'tagMgr.posAbove': { ja: '上', en: 'above' },
  'tagMgr.posBelow': { ja: '下', en: 'below' },
  'tagMgr.createdTag': {
    ja: 'タグ「#{name}」を作成しました',
    en: 'Created tag "#{name}"',
  },
  'tagMgr.createdChildTag': {
    ja: '子タグ「#{name}」を追加しました',
    en: 'Added child tag "#{name}"',
  },
  'tagMgr.updateFailed': {
    ja: '更新に失敗しました',
    en: 'Failed to update tag',
  },
  'tagMgr.deletedTag': {
    ja: 'タグ「#{name}」を削除しました',
    en: 'Deleted tag "#{name}"',
  },
  'tagMgr.bulkDeleted': {
    ja: '{count}件のタグを一括削除しました',
    en: 'Deleted {count} tags',
  },
  'tagMgr.noMovableTags': {
    ja: '移動可能なタグがありません（循環参照防止）',
    en: 'No tags can be moved (circular reference prevented)',
  },
  'tagMgr.bulkMoved': {
    ja: '{count}件のタグの階層を一括移動しました',
    en: 'Moved {count} tags',
  },
  'tagMgr.withDescendants': {
    ja: '（＋配下）',
    en: ' (+ descendants)',
  },
  'tagMgr.bulkColorChangedUndo': {
    ja: '{count}件{extra}のタグカラーを変更しました（Ctrl+Zで元に戻せます）',
    en: 'Updated color for {count} tags{extra} (Ctrl+Z to undo)',
  },
  'tagMgr.bulkColorFailed': {
    ja: 'タグカラーの一括変更に失敗しました',
    en: 'Failed to batch update tag colors',
  },
  'tagMgr.bulkColorChanged': {
    ja: '{count}件のタグカラーを変更しました',
    en: 'Updated color for {count} tags',
  },
  'tagMgr.movedToRoot': {
    ja: '「#{name}」をルート（最上位）階層へ移動しました',
    en: 'Moved "#{name}" to root level',
  },
  'tagMgr.noTagsYet': {
    ja: 'まだタグが登録されていません',
    en: 'No tags yet',
  },
  'tagMgr.createFromFormHint': {
    ja: '上の「新規タグを作成」フォームから作成してください。',
    en: 'Create your first tag using the form above.',
  },
  'tagMgr.noMatchingTags': {
    ja: '該当するタグが見つかりませんでした',
    en: 'No matching tags found',
  },

  // TagManagerHeaderAndControls
  'tagMgr.title': {
    ja: 'タグ管理リスト ＆ 階層エディタ',
    en: 'Tag Manager & Hierarchy Editor',
  },
  'tagMgr.subtitle': {
    ja: 'タグ行をドラッグして他のタグへドロップ（同階層並び替えや子タグ化）、または矢印ボタンで直感的に整理できます',
    en: 'Drag and drop tags to reorder or nest them, or use the arrow buttons to organize your hierarchy',
  },
  'tagMgr.undoTitle': {
    ja: '直前のタグ操作を元に戻す (Ctrl + Z)',
    en: 'Undo last tag action (Ctrl+Z)',
  },
  'tagMgr.undo': { ja: '元に戻す', en: 'Undo' },
  'tagMgr.backToGallery': { ja: 'メディア一覧へ戻る', en: 'Back to Gallery' },
  'tagMgr.statTotal': { ja: '総タグ数', en: 'Total Tags' },
  'tagMgr.statRoot': { ja: 'ルート(親)タグ', en: 'Root Tags' },
  'tagMgr.statPinned': { ja: 'ピン留めタグ', en: 'Pinned Tags' },
  'tagMgr.statUnused': { ja: '未使用タグ (0件)', en: 'Unused Tags (0)' },
  'tagMgr.cleanUp': { ja: '一括整理', en: 'Clean up' },
  'tagMgr.createHeading': {
    ja: '新規タグを作成（ルートまたは指定親タグの配下に追加）',
    en: 'Create New Tag (root or under a parent)',
  },
  'tagMgr.newNamePlaceholder': {
    ja: '新しいタグ名を入力…',
    en: 'Enter new tag name…',
  },
  'tagMgr.noParentRoot': {
    ja: '親タグなし (ルート最上位)',
    en: 'No parent (root level)',
  },
  'tagMgr.parentOptionPrefix': {
    ja: '親: {path}',
    en: 'Parent: {path}',
  },
  'tagMgr.addTagButton': { ja: '＋ タグ追加', en: '+ Add Tag' },
  'tagMgr.colorLabel': { ja: '色:', en: 'Color:' },
  'tagMgr.customColorTitle': {
    ja: '自由なカラーを選択 (RGB/HEX)',
    en: 'Pick custom color (RGB/HEX)',
  },
  'tagMgr.pinToSidebar': {
    ja: 'ピン留めタグに登録',
    en: 'Pin to sidebar',
  },
  'tagMgr.selectedCount': {
    ja: '{count} 件のタグを選択中',
    en: '{count} tags selected',
  },
  'tagMgr.selectAllVisible': { ja: '表示中を全選択', en: 'Select visible' },
  'tagMgr.clearSelection': { ja: '選択解除', en: 'Clear' },
  'tagMgr.bulkColorBtn': { ja: '色を一括変更', en: 'Batch Color' },
  'tagMgr.bulkColorTitle': {
    ja: '選択タグの色を一括変更',
    en: 'Change color for selected tags',
  },
  'tagMgr.includeDescendants': {
    ja: '子孫（配下）タグにも同じ色を適用',
    en: 'Also apply to descendant tags',
  },
  'tagMgr.cancel': { ja: 'キャンセル', en: 'Cancel' },
  'tagMgr.applyColorCount': {
    ja: 'この色を適用 ({count}件)',
    en: 'Apply ({count})',
  },
  'tagMgr.bulkMoveLabel': { ja: '一括移動:', en: 'Move:' },
  'tagMgr.selectTargetParent': {
    ja: '移動先の親を選択…',
    en: 'Select destination parent…',
  },
  'tagMgr.moveToRootOption': {
    ja: '⬆️ ルート（最上位）へ移動',
    en: '⬆️ Move to root level',
  },
  'tagMgr.moveUnderOption': {
    ja: '📂 {path} の下へ',
    en: '📂 Under {path}',
  },
  'tagMgr.execute': { ja: '実行', en: 'Apply' },
  'tagMgr.mergeSelected': { ja: '選択タグを統合', en: 'Merge Selected' },
  'tagMgr.bulkDelete': { ja: '一括削除', en: 'Delete Selected' },
  'tagMgr.searchPlaceholder': {
    ja: 'タグ名や階層パスでインクリメンタル検索…',
    en: 'Search tags by name or path…',
  },
  'tagMgr.filterAll': { ja: 'すべて', en: 'All' },
  'tagMgr.filterRoot': { ja: 'ルートのみ', en: 'Root' },
  'tagMgr.filterPinned': { ja: 'ピン留め', en: 'Pinned' },
  'tagMgr.filterCategory': { ja: '分類フォルダ', en: 'Categories' },
  'tagMgr.filterUnused': { ja: '未使用 ({count})', en: 'Unused ({count})' },
  'tagMgr.keepChildrenTitle': {
    ja: 'ONの場合、親タグを削除しても子タグは消さずに上の階層へ自動で引き上げます',
    en: 'When ON, deleting a parent promotes its children instead of deleting them',
  },
  'tagMgr.keepChildren': {
    ja: '親削除時に子を残す',
    en: 'Keep children on delete',
  },
  'tagMgr.expandAll': { ja: 'すべて展開', en: 'Expand All' },
  'tagMgr.collapseAll': { ja: 'すべて折りたたむ', en: 'Collapse All' },
  'tagMgr.dupMergeTitle': {
    ja: '散在している同名タグを自動検出し、一括でマスタータグへ合流マージします',
    en: 'Detect duplicate tag names and merge them into a master tag',
  },
  'tagMgr.dupMergeBtn': {
    ja: '同名タグ一括整理 / マージ',
    en: 'Merge Duplicates',
  },
  'tagMgr.ghostTitle': {
    ja: '実体ファイルが存在しないゴーストレコードを検出し、実体ファイルへタグを引き継いで統合・削除します',
    en: 'Find missing files and transfer their tags to matching existing files',
  },
  'tagMgr.ghostBtn': {
    ja: 'ゴースト修復 / タグ統合',
    en: 'Repair Missing',
  },
  'tagMgr.rootDropHint': {
    ja: '子タグをここにドラッグ＆ドロップすると「ルート階層（親なし・最上位）」へ引き上げます',
    en: 'Drag and drop a child tag here to promote it to the root level',
  },

  // TagManagerNodeRow
  'tagRow.dropBefore': {
    ja: '↑「#{name}」のすぐ上へ移動',
    en: '↑ Move above "#{name}"',
  },
  'tagRow.dropAfter': {
    ja: '↓「#{name}」のすぐ下へ移動',
    en: '↓ Move below "#{name}"',
  },
  'tagRow.dropInside': {
    ja: '📂「#{name}」の子タグへ入れる',
    en: '📂 Nest inside "#{name}"',
  },
  'tagRow.depthTitle': {
    ja: '第{level}階層タグ',
    en: 'Level {level} tag',
  },
  'tagRow.dragTitle': {
    ja: 'ここを掴んでドラッグして階層・並び順を変更',
    en: 'Drag to reorder or change parent',
  },
  'tagRow.selectTitle': {
    ja: '一括操作用に選択（Shift+クリックで範囲選択）',
    en: 'Select for batch actions (Shift+click for range)',
  },
  'tagRow.collapseChildren': { ja: '子タグを折りたたむ', en: 'Collapse children' },
  'tagRow.expandChildren': { ja: '子タグを展開', en: 'Expand children' },
  'tagRow.changeColorIcon': {
    ja: 'カラー / アイコンを変更',
    en: 'Change color / icon',
  },
  'tagRow.changeColor': { ja: 'カラーを変更', en: 'Change color' },
  'tagRow.pickColorTitle': { ja: 'タグカラーを選択', en: 'Choose tag color' },
  'tagRow.doubleClickRename': {
    ja: 'ダブルクリックでタグ名を編集',
    en: 'Double-click to rename',
  },
  'tagRow.childCount': { ja: '子 {count}', en: '{count} ch.' },
  'tagRow.pinBadge': { ja: 'ピン', en: 'Pin' },
  'tagRow.pinnedTopBadge': { ja: '最上部固定', en: 'Pinned Top' },
  'tagRow.pinnedBottomBadge': { ja: '最下部固定', en: 'Pinned Bottom' },
  'tagRow.autoSortTitle': {
    ja: '配下の自動整列: {rule}',
    en: 'Auto-sort children: {rule}',
  },
  'tagRow.ruleNameAsc': { ja: '五十音順 (あ→ん)', en: 'Name (A→Z)' },
  'tagRow.ruleNameDesc': { ja: '五十音順 (ん→あ)', en: 'Name (Z→A)' },
  'tagRow.ruleCountDesc': { ja: '登録件数順 (多い順)', en: 'Count (High→Low)' },
  'tagRow.ruleCountAsc': { ja: '登録件数順 (少ない順)', en: 'Count (Low→High)' },
  'tagRow.autoAlphaShort': { ja: '五十音自動', en: 'Auto A-Z' },
  'tagRow.autoCountShort': { ja: '件数自動', en: 'Auto #' },
  'tagRow.categoryBadge': { ja: '見出し', en: 'Header' },
  'tagRow.exclusiveTitle': {
    ja: '排他カテゴリ（子タグ同士をAI検索・提案でNOT負例学習・除外）',
    en: 'Exclusive category (child tags treated as mutually exclusive in AI search/suggestions)',
  },
  'tagRow.exclusiveBadge': { ja: '排他', en: 'Exclusive' },
  'tagRow.facetTitle': { ja: 'タグ軸: {label}', en: 'Facet: {label}' },
  'tagRow.scopeTitle': { ja: '適用媒体: {label}', en: 'Scope: {label}' },
  'tagRow.domainTitle': { ja: '媒体ドメイン: {label}', en: 'Media domain: {label}' },
  'tagRow.domainBadge': { ja: '媒体:{label}', en: 'Domain: {label}' },
  'tagRow.previewTitle': {
    ja: '「#{name}」の画像を右サイドパネルでクイックプレビュー',
    en: 'Quick-preview media tagged "#{name}" in side drawer',
  },
  'tagRow.itemCount': { ja: '{count}件', en: '{count}' },
  'tagRow.openGalleryTitle': {
    ja: 'ギャラリー画面へ移動して全件表示',
    en: 'Open all items in gallery',
  },
  'tagRow.sortChildrenTitle': {
    ja: '「#{name}」配下の子タグ({count}件)を自動整列',
    en: 'Sort {count} child tags under "#{name}"',
  },
  'tagRow.sortShort': { ja: '整列', en: 'Sort' },
  'tagRow.dynamicSortHeading': {
    ja: '配下の自動整列ルール（動的）',
    en: 'Auto-sort rule (dynamic)',
  },
  'tagRow.dynamicSortDesc': {
    ja: '件数変動や新規タグ追加時も常に自動で再ソートされます',
    en: 'Always stays sorted as counts change or new tags are added',
  },
  'tagRow.optManual': { ja: '🖐️ 手動（ドラッグ配置順）', en: '🖐️ Manual (drag order)' },
  'tagRow.optNameAsc': { ja: '🔤 五十音順（あ→ん / A→Z）', en: '🔤 Name (A→Z)' },
  'tagRow.optNameDesc': { ja: '🔤 五十音順（ん→あ / Z→A）', en: '🔤 Name (Z→A)' },
  'tagRow.optCountDesc': { ja: '📊 登録件数順（多い順）', en: '📊 Count (high to low)' },
  'tagRow.optCountAsc': { ja: '📉 登録件数順（少ない順）', en: '📉 Count (low to high)' },
  'tagRow.oneTimeSortHeading': {
    ja: '手動ワンタイム整列（固定採番）',
    en: 'One-time manual sort (fixed order)',
  },
  'tagRow.oneTimeAlpha': {
    ja: '五十音順で1回並び替え',
    en: 'Sort once alphabetically',
  },
  'tagRow.oneTimeCount': {
    ja: '件数順（多い順）で1回並び替え',
    en: 'Sort once by count (high→low)',
  },
  'tagRow.moveUpTitle': {
    ja: '同じ階層内で位置を1つ上へ移動',
    en: 'Move up within same level',
  },
  'tagRow.moveDownTitle': {
    ja: '同じ階層内で位置を1つ下へ移動',
    en: 'Move down within same level',
  },
  'tagRow.outdentTitle': {
    ja: '階層を1つ上げる（親タグと同じ階層へ出す）',
    en: 'Promote one level up',
  },
  'tagRow.indentTitle': {
    ja: '階層を1つ下げる（すぐ上のタグの子タグにする）',
    en: 'Indent under previous sibling',
  },
  'tagRow.reparentTitle': {
    ja: '親タグ（所属階層）を検索して変更',
    en: 'Search and change parent tag',
  },
  'tagRow.reparentLabel': { ja: '親変更', en: 'Parent' },
  'tagRow.rootLabel': { ja: 'ルート', en: 'Root' },
  'tagRow.selectParentHeading': { ja: '親タグを選択', en: 'Select Parent Tag' },
  'tagRow.searchParentPlaceholder': { ja: '親タグを検索…', en: 'Search parent tag…' },
  'tagRow.makeRoot': {
    ja: 'ルート最上位（親なし）にする',
    en: 'Make root (no parent)',
  },
  'tagRow.noMatchingParent': {
    ja: '該当する親タグがありません',
    en: 'No matching parent tags',
  },
  'tagRow.addChildTitle': {
    ja: 'このタグの下に子タグを追加',
    en: 'Add child tag under this tag',
  },
  'tagRow.renameTitle': { ja: 'タグ名を変更', en: 'Rename tag' },
  'tagRow.unpinTitle': { ja: 'ピン留め解除', en: 'Unpin from sidebar' },
  'tagRow.pinTitle': {
    ja: 'サイドバー上部にピン留め',
    en: 'Pin to top of sidebar',
  },
  'tagRow.unpinTopTitle': { ja: '最上部固定を解除', en: 'Unpin from top' },
  'tagRow.pinTopTitle': {
    ja: 'このタグを階層の最上部に固定（自動ソートより優先）',
    en: 'Pin to top of this level (overrides auto-sort)',
  },
  'tagRow.unpinBottomTitle': { ja: '最下部固定を解除', en: 'Unpin from bottom' },
  'tagRow.pinBottomTitle': {
    ja: 'このタグを階層の最下部に固定（自動ソートより優先）',
    en: 'Pin to bottom of this level (overrides auto-sort)',
  },
  'tagRow.unsetCategoryTitle': {
    ja: '見出し解除（通常タグに戻す）',
    en: 'Convert back to normal tag',
  },
  'tagRow.setCategoryTitle': {
    ja: '目次・分類見出しに設定',
    en: 'Mark as category header',
  },
  'tagRow.unsetExclusiveTitle': {
    ja: '排他カテゴリを解除（子タグ共存可）',
    en: 'Disable exclusive category (allow sibling co-occurrence)',
  },
  'tagRow.setExclusiveTitle': {
    ja: '排他カテゴリに設定（子タグ同士は共存しない・AI検索でNOT学習）',
    en: 'Mark as exclusive category (siblings mutually exclusive for AI)',
  },
  'tagRow.mergeTitle': { ja: '他のタグと統合…', en: 'Merge with other tags…' },
  'tagRow.deleteTitle': { ja: 'このタグを削除…', en: 'Delete this tag…' },
  'tagRow.addChildPrefix': {
    ja: '「#{name}」の子タグ追加:',
    en: 'Add child to "#{name}":',
  },
  'tagRow.newChildPlaceholder': {
    ja: '新しい子タグ名…',
    en: 'New child tag name…',
  },
  'tagRow.addBtn': { ja: '追加', en: 'Add' },

  // TagPreviewDrawer
  'tagPreview.loading': { ja: '読込中…', en: 'Loading…' },
  'tagPreview.mediaCount': {
    ja: '{count} 件のメディア',
    en: '{count} items',
  },
  'tagPreview.cropTitle': {
    ja: '顔・範囲をトリミング調整',
    en: 'Adjust icon crop region',
  },
  'tagPreview.crop': { ja: 'トリミング', en: 'Crop' },
  'tagPreview.removeIconTitle': {
    ja: 'サムネイルアイコンを解除してカラードットに戻す',
    en: 'Remove thumbnail icon and revert to color dot',
  },
  'tagPreview.removeIcon': { ja: 'アイコン解除', en: 'Clear Icon' },
  'tagPreview.openGalleryTitle': {
    ja: 'ギャラリー画面で開く',
    en: 'Open in gallery',
  },
  'tagPreview.gallery': { ja: 'ギャラリー', en: 'Gallery' },
  'tagPreview.close': { ja: '閉じる', en: 'Close' },
  'tagPreview.loadingThumbs': {
    ja: 'サムネイル取得中…',
    en: 'Loading thumbnails…',
  },
  'tagPreview.empty': {
    ja: 'メディアが見つかりませんでした',
    en: 'No media found',
  },
  'tagPreview.cropIconTitle': {
    ja: '顔などの範囲を四角くトリミングしてアイコンに設定',
    en: 'Crop a square region to use as tag icon',
  },
  'tagPreview.currentIconTitle': {
    ja: '現在アイコンに設定中（クリックで解除）',
    en: 'Current tag icon (click to clear)',
  },
  'tagPreview.setIconTitle': {
    ja: 'この画像をタグアイコンに設定',
    en: 'Set this image as tag icon',
  },

  // TagManagerDeleteModal
  'tagDelete.singleTitle': {
    ja: 'タグを削除しますか？',
    en: 'Delete this tag?',
  },
  'tagDelete.bulkTitle': {
    ja: '{count}件のタグを一括削除しますか？',
    en: 'Delete {count} selected tags?',
  },
  'tagDelete.singleBody': {
    ja: 'このタグの割り当て情報がメディアから解除されます。',
    en: 'This tag will be unassigned from all media.',
  },
  'tagDelete.bulkBody': {
    ja: '選択されたタグの割り当て情報がメディアから解除されます。',
    en: 'Selected tags will be unassigned from all media.',
  },
  'tagDelete.note': {
    ja: '※ メディア画像ファイル自体は削除されません。',
    en: 'Note: Original media files will not be deleted.',
  },
  'tagDelete.confirm': { ja: '削除する', en: 'Delete' },

  // TagColorPicker
  'colorPicker.title': { ja: 'カラーを選択', en: 'Choose color' },
  'colorPicker.customColorTitle': {
    ja: '自由なカラーを選択 (RGB/HEX)',
    en: 'Pick custom color (RGB/HEX)',
  },
  'colorPicker.customLabel': { ja: 'カスタム色', en: 'Custom color' },

  // TagAvatarCropModal
  'cropModal.canvasError': {
    ja: 'キャンバスコンテキストを作成できませんでした',
    en: 'Could not create canvas context',
  },
  'cropModal.cropTargetAlt': {
    ja: '切り抜き対象の画像',
    en: 'Crop target image',
  },
  'cropModal.zoomPreviewAlt': {
    ja: '拡大プレビュー',
    en: 'Zoomed preview',
  },
  'cropModal.serverError': {
    ja: 'サーバーエラー (HTTP {status})',
    en: 'Server error (HTTP {status})',
  },
  'cropModal.saveError': {
    ja: 'アイコンの保存中にエラーが発生しました',
    en: 'Failed to save tag icon',
  },
  'cropModal.title': {
    ja: 'タグアイコンの範囲切り抜き',
    en: 'Crop Tag Icon',
  },
  'cropModal.subtitle': {
    ja: '四角い枠をドラッグして顔などの位置を合わせ、右側で枠・タグのカラーを選んでください',
    en: 'Drag the square frame to position the subject, then pick a border/tag color on the right',
  },
  'cropModal.dragHint': { ja: 'ドラッグで移動', en: 'Drag to move' },
  'cropModal.previewTitle': { ja: '完成プレビュー', en: 'Preview' },
  'cropModal.previewDesc': {
    ja: 'サイドバーやタグ画面でこのように円形に表示されます。',
    en: 'Shown as a circular avatar in the sidebar and tag manager.',
  },
  'cropModal.managerDisplay': { ja: '管理画面表示', en: 'Manager view' },
  'cropModal.colorTitle': {
    ja: '枠線・タグのカラー',
    en: 'Ring & Tag Color',
  },
  'cropModal.colorDesc': {
    ja: '選択枠の色とタグのカラーが同時に決まります。',
    en: 'Sets both the ring border and tag color together.',
  },
  'cropModal.sizeTitle': { ja: '選択枠のサイズ調整', en: 'Frame Size' },
  'cropModal.zoomInTitle': {
    ja: '枠を小さく（顔をクローズアップ）',
    en: 'Shrink frame (zoom in)',
  },
  'cropModal.zoomIn': { ja: '拡大 (狭める)', en: 'Tighter' },
  'cropModal.zoomOutTitle': {
    ja: '枠を大きく（全体を含める）',
    en: 'Expand frame (zoom out)',
  },
  'cropModal.zoomOut': { ja: '縮小 (広げる)', en: 'Wider' },
  'cropModal.saving': { ja: '保存中…', en: 'Saving…' },
  'cropModal.confirm': {
    ja: 'この範囲でアイコン決定',
    en: 'Save Icon',
  },

  // TagMergeModal
  'tagMerge.missingSelection': {
    ja: '統合元タグと統合先タグの両方を指定してください',
    en: 'Select both source tags and a destination tag',
  },
  'tagMerge.failed': {
    ja: 'タグの統合に失敗しました',
    en: 'Failed to merge tags',
  },
  'tagMerge.title': {
    ja: 'タグの統合 (Tag Merge)',
    en: 'Merge Tags',
  },
  'tagMerge.subtitle': {
    ja: '重複・類似したタグを1つにまとめ、メディアの紐付けを安全に引き継ぎます',
    en: 'Combine duplicate or similar tags while safely transferring all media assignments',
  },
  'tagMerge.sourceLabel': {
    ja: '統合元タグ (合流して削除されるタグ - 複数選択可)',
    en: 'Source tags (merged & deleted — multi-select)',
  },
  'tagMerge.sourceCount': {
    ja: '({count}件選択中)',
    en: '({count} selected)',
  },
  'tagMerge.clear': { ja: '選択解除', en: 'Clear' },
  'tagMerge.sourceEmpty': {
    ja: '下のリストから統合元にするタグをクリックして選択してください',
    en: 'Click tags below to add them as merge sources',
  },
  'tagMerge.sourceSearch': {
    ja: '統合元タグを検索…',
    en: 'Search source tags…',
  },
  'tagMerge.noMatch': {
    ja: '該当するタグがありません',
    en: 'No matching tags',
  },
  'tagMerge.targetLabel': {
    ja: '統合先タグ (残るタグ - 1つ選択)',
    en: 'Target tag (kept — select one)',
  },
  'tagMerge.targetSearch': {
    ja: '統合先タグを検索・選択…',
    en: 'Search target tag…',
  },
  'tagMerge.infoTitle': {
    ja: '統合時の処理内容',
    en: 'What happens during merge',
  },
  'tagMerge.info1': {
    ja: '統合元タグがついた全メディアへ、統合先タグが安全に引き継がれます（重複は自動防止）。',
    en: 'All media with source tags will receive the target tag (duplicates prevented automatically).',
  },
  'tagMerge.info2': {
    ja: '統合元のタグはDBから削除され、元に戻せません。',
    en: 'Source tags are deleted from the database and cannot be undone.',
  },
  'tagMerge.info3': {
    ja: '統合元に子タグが存在する場合、親タグは統合先タグへと自動的に引き継がれます。',
    en: 'Any child tags under source tags are reparented under the target tag.',
  },
  'tagMerge.confirmHeading': {
    ja: 'タグの統合を実行しますか？',
    en: 'Confirm Tag Merge',
  },
  'tagMerge.confirmBody': {
    ja: '選択した {count}個 のタグを『#{target}』へ統合します。',
    en: 'Merge {count} selected tag(s) into "#{target}".',
  },
  'tagMerge.sourcesSummary': {
    ja: '統合元 ({count}件)',
    en: 'Sources ({count})',
  },
  'tagMerge.moreCount': { ja: '+{count}件', en: '+{count}' },
  'tagMerge.targetSummary': {
    ja: '統合先 (残るタグ)',
    en: 'Target (kept)',
  },
  'tagMerge.irreversible': {
    ja: '⚠️ 統合元のタグは完全に削除され、この操作は取り消せません。',
    en: '⚠️ Source tags will be permanently deleted. This cannot be undone.',
  },
  'tagMerge.reviewBtn': { ja: '統合を確認する', en: 'Review Merge' },
  'tagMerge.back': { ja: '戻る', en: 'Back' },
  'tagMerge.merging': { ja: '統合を実行中…', en: 'Merging…' },
  'tagMerge.confirmBtn': { ja: '同意して統合を実行する', en: 'Confirm & Merge' },

  // TagDuplicateMergeModal
  'dupMerge.cannotPickSource': {
    ja: 'マージ元として選択中のため合流先に指定できません',
    en: 'Cannot target a tag selected as merge source',
  },
  'dupMerge.sourceBadge': { ja: 'マージ元', en: 'Source' },
  'dupMerge.errNoSource': {
    ja: 'マージ元のタグを少なくとも1つ選択してください',
    en: 'Select at least one source tag to merge',
  },
  'dupMerge.errNoTarget': {
    ja: '統合先のタグを選択してください',
    en: 'Select a destination master tag',
  },
  'dupMerge.confirmDialog': {
    ja: '【確認】\n選択された {count} 個の「#{group}」タグを\n統合先「#{target}」へ合流マージします。\n\n・紐づくメディア（約{media}件）は統合先タグへ引き継がれます。\n・元の重複タグは削除されます。\n・子タグは{childAction}されます。\n\n実行してよろしいですか？',
    en: 'Confirm Merge\nMerge {count} selected "#{group}" tags into "#{target}".\n\n• Linked media (~{media} items) transfer to the target tag.\n• Duplicate source tags are removed.\n• Child tags will be {childAction}.\n\nProceed?',
  },
  'dupMerge.childPromote': {
    ja: '元の祖父階層へ安全に昇格',
    en: 'promoted to their grandparent level',
  },
  'dupMerge.childMove': {
    ja: '統合先タグ配下へ移動',
    en: 'moved under the target tag',
  },
  'dupMerge.failed': { ja: 'マージ処理に失敗しました', en: 'Merge failed' },
  'dupMerge.successToast': {
    ja: '✨ {count}個の重複タグを「#{target}」へ統合しました（{media}件のメディアを合流）',
    en: '✨ Merged {count} duplicate tags into "#{target}" ({media} items updated)',
  },
  'dupMerge.errorGeneric': {
    ja: '統合処理中にエラーが発生しました',
    en: 'An error occurred while merging tags',
  },
  'dupMerge.title': {
    ja: '同名タグ一括整理 ＆ マージ専用エディタ',
    en: 'Duplicate Tag Merger',
  },
  'dupMerge.detectedBadge': {
    ja: '{count} 組の重複を検出',
    en: '{count} duplicate groups',
  },
  'dupMerge.subtitle': {
    ja: '各作品やフォルダ配下に散在する同名タグ（「大」「中」「スーツ」等）を検出し、共通のマスタータグへ一撃で合流整理します',
    en: 'Find identically named tags scattered across folders and merge them into a single master tag',
  },
  'dupMerge.groupsHeading': {
    ja: '重複タググループ ({count}組)',
    en: 'Duplicate Groups ({count})',
  },
  'dupMerge.excludeCategories': {
    ja: '見出しフォルダを除外',
    en: 'Exclude category headers',
  },
  'dupMerge.groupSearch': {
    ja: '同名グループを検索…',
    en: 'Search duplicate group…',
  },
  'dupMerge.noDuplicates': {
    ja: '重複している同名タグはありません',
    en: 'No duplicate tag names found',
  },
  'dupMerge.dupCountChip': { ja: '{count}個', en: '{count}' },
  'dupMerge.groupDetailPrefix': {
    ja: '「#{name}」を含むタグ一覧（{count}箇所に散在）',
    en: 'Occurrences of "#{name}" ({count} found)',
  },
  'dupMerge.selectAll': { ja: '全選択', en: 'Select All' },
  'dupMerge.deselectAll': { ja: '全解除', en: 'Clear' },
  'dupMerge.targetHeading': {
    ja: '合流先の統合タグ（マスタータグ）を選択',
    en: 'Choose Master Target Tag',
  },
  'dupMerge.selectedBadge': { ja: '選択中', en: 'Selected' },
  'dupMerge.changeTitle': { ja: '変更する', en: 'Change' },
  'dupMerge.targetEmpty': {
    ja: '下のリストまたは検索から合流先のタグを1つ選択してください',
    en: 'Pick a master tag from the tree or search below',
  },
  'dupMerge.targetSearch': {
    ja: '合流先タグを検索…',
    en: 'Search target tag…',
  },
  'dupMerge.expandAllTitle': { ja: 'ツリーをすべて展開', en: 'Expand all' },
  'dupMerge.expandAll': { ja: '全展開', en: 'Expand' },
  'dupMerge.collapseAllTitle': { ja: 'ツリーをすべて折りたたむ', en: 'Collapse all' },
  'dupMerge.collapseAll': { ja: '全折畳', en: 'Collapse' },
  'dupMerge.noTargetMatch': {
    ja: '一致するタグが見つかりません',
    en: 'No matching tags found',
  },
  'dupMerge.noTags': { ja: 'タグが存在しません', en: 'No tags available' },
  'dupMerge.confirmedPath': {
    ja: '合流先の確定パス:',
    en: 'Destination path:',
  },
  'dupMerge.promoteTitle': {
    ja: '子タグを親の親（祖父タグ）へ安全に自動昇格',
    en: 'Safely promote child tags to grandparent',
  },
  'dupMerge.promoteDesc': {
    ja: 'マージ対象のタグにキャラクター名等の子タグがある場合、体格等の別ジャンルへ巻き込まれないよう、1階層上の親へ引き上げます',
    en: 'Prevents unrelated child tags from being dragged under the target category',
  },
  'dupMerge.summarySources': { ja: 'マージ対象タグ数:', en: 'Source tags:' },
  'dupMerge.summarySourcesVal': { ja: '{count} 個', en: '{count}' },
  'dupMerge.summaryMedia': { ja: '合流するメディア件数:', en: 'Affected media:' },
  'dupMerge.summaryMediaVal': { ja: '約 {count} 件', en: '~{count} items' },
  'dupMerge.summaryTarget': { ja: '合流先タグ:', en: 'Target tag:' },
  'dupMerge.unselected': { ja: '未選択', en: 'Not selected' },
  'dupMerge.running': { ja: '一括マージ実行中…', en: 'Merging…' },
  'dupMerge.executeBtn': {
    ja: '同名タグを一撃で合流マージ',
    en: 'Merge Selected Duplicates',
  },

  // HierarchicalTagPicker
  'picker.defaultTitle': { ja: 'タグを追加・選択', en: 'Add / Select Tags' },
  'picker.categoryTitle': {
    ja: '分類見出し: {name}（クリックで開閉）',
    en: 'Category: {name} (click to toggle)',
  },
  'picker.tapToggleTitle': {
    ja: '{name}（タップでON/OFF）',
    en: '{name} (tap to toggle)',
  },
  'picker.assignedBadge': {
    ja: '{count} 件付与中',
    en: '{count} active',
  },
  'picker.searchPlaceholder': {
    ja: '階層タグをインクリメンタル検索…',
    en: 'Search hierarchical tags…',
  },
  'picker.pinnedQuick': {
    ja: 'ピン留めクイック付与',
    en: 'Pinned Quick Assign',
  },
  'picker.noTags': {
    ja: '登録されているタグがありません',
    en: 'No tags registered yet',
  },
  'picker.noSearchMatch': {
    ja: '「{query}」に一致するタグは見つかりませんでした',
    en: 'No tags matched "{query}"',
  },
  'picker.totalTags': { ja: '全 {count} タグ', en: '{count} tags total' },
  'picker.matchCount': { ja: '{count} 件ヒット', en: '{count} matches' },

  // SmartListManagerView
  'smartMgr.deleteConfirm': {
    ja: 'このスマートリストを削除しますか？',
    en: 'Delete this smart list?',
  },
  'smartMgr.title': {
    ja: 'スマートリスト管理 ＆ ルール設定',
    en: 'Smart Lists & Rules',
  },
  'smartMgr.subtitle': {
    ja: 'タグ条件、お気に入り、未分類、動画/画像を自由に組み合わせた動的アルバムを作成・並び替え整理できます',
    en: 'Create and reorder dynamic albums combining tags, favorites, untagged items, and media types',
  },
  'smartMgr.createNew': { ja: '空から新規作成', en: 'New Smart List' },
  'smartMgr.emptyTitle': {
    ja: 'スマートリストがありません',
    en: 'No smart lists yet',
  },
  'smartMgr.emptyDesc': {
    ja: '右上の「空から新規作成」ボタンから独自の抽出ルールを作成してください。',
    en: 'Click "New Smart List" above to create your first dynamic filter.',
  },
  'smartMgr.dragTitle': { ja: 'ドラッグして並び替え', en: 'Drag to reorder' },
  'smartMgr.moveUp': { ja: '上へ移動', en: 'Move up' },
  'smartMgr.moveDown': { ja: '下へ移動', en: 'Move down' },
  'smartMgr.matchingCount': { ja: '{count} 件', en: '{count} items' },
  'smartMgr.badgeFavorite': { ja: 'お気に入り', en: 'Favorites' },
  'smartMgr.badgeUntagged': { ja: '未分類のみ', en: 'Untagged' },
  'smartMgr.badgeVideo': { ja: '🎬 動画のみ', en: '🎬 Videos' },
  'smartMgr.badgeAnimation': { ja: '✨ GIF・アニメ', en: '✨ Animated' },
  'smartMgr.badgePdf': { ja: '📖 PDF本棚', en: '📖 PDF Bookshelf' },
  'smartMgr.badgeImage': { ja: '🖼️ 画像のみ', en: '🖼️ Images' },
  'smartMgr.badgeDaysWithin': {
    ja: '直近 {days} 日以内',
    en: 'Last {days} days',
  },
  'smartMgr.badgeRandom': { ja: '🔀 ランダム順', en: '🔀 Random' },
  'smartMgr.badgeTags': {
    ja: 'タグ {mode} ({count}件)',
    en: 'Tags {mode} ({count})',
  },
  'smartMgr.badgeExclude': {
    ja: '除外 ({count}件)',
    en: 'Exclude ({count})',
  },
  'smartMgr.openTitle': {
    ja: 'このスマートリストをギャラリーで開く',
    en: 'Open in gallery',
  },
  'smartMgr.open': { ja: '開く', en: 'Open' },
  'smartMgr.editTitle': { ja: 'ルールや設定を変更', en: 'Edit rules' },
  'smartMgr.deleteTitle': { ja: '削除', en: 'Delete' },
  'smartMgr.modalCreateTitle': {
    ja: '新しいスマートリストを作成',
    en: 'Create Smart List',
  },
  'smartMgr.modalEditTitle': {
    ja: '「{name}」のルール編集',
    en: 'Edit "{name}" Rules',
  },
  'smartMgr.nameLabel': { ja: 'リスト名', en: 'List Name' },
  'smartMgr.namePlaceholder': {
    ja: '例: ★夜景イラスト、未整理動画…',
    en: 'e.g., ★ Night Scenes, Unsorted Videos…',
  },
  'smartMgr.colorLabel': {
    ja: 'カラー（20色プリセット ＆ 自由色）',
    en: 'Color (20 presets & custom)',
  },
  'smartMgr.basicFilters': { ja: '基本フィルター条件:', en: 'Basic Filters:' },
  'smartMgr.favoritesOnly': { ja: '★ お気に入りのみ', en: '★ Favorites only' },
  'smartMgr.untaggedOnly': { ja: '未分類（タグなし）のみ', en: 'Untagged only' },
  'smartMgr.mediaLabel': { ja: 'メディア:', en: 'Media:' },
  'smartMgr.mediaAll': { ja: 'すべて (画像・動画)', en: 'All media' },
  'smartMgr.mediaImage': { ja: '画像のみ', en: 'Images only' },
  'smartMgr.mediaVideo': { ja: '動画のみ', en: 'Videos only' },
  'smartMgr.mediaAnimation': { ja: 'GIF・WebPアニメ', en: 'GIF & WebP Animation' },
  'smartMgr.mediaPdf': { ja: 'PDF本棚 (PDFのみ)', en: 'PDF Bookshelf (PDF only)' },
  'smartMgr.periodLabel': { ja: '期間:', en: 'Period:' },
  'smartMgr.periodAll': { ja: '全期間', en: 'All time' },
  'smartMgr.period7': { ja: '直近7日以内', en: 'Last 7 days' },
  'smartMgr.period14': { ja: '直近14日以内', en: 'Last 14 days' },
  'smartMgr.period30': { ja: '直近30日以内', en: 'Last 30 days' },
  'smartMgr.period90': { ja: '直近90日以内', en: 'Last 90 days' },
  'smartMgr.period180': { ja: '直近180日以内', en: 'Last 180 days' },
  'smartMgr.period365': { ja: '直近1年以内', en: 'Last year' },
  'smartMgr.sortLabel': { ja: '並び順:', en: 'Sort:' },
  'smartMgr.sortTakenDesc': { ja: '📅 撮影日 (新しい順)', en: '📅 Date taken (newest)' },
  'smartMgr.sortTakenAsc': { ja: '📅 撮影日 (古い順)', en: '📅 Date taken (oldest)' },
  'smartMgr.sortRandom': { ja: '🔀 ランダム (シャッフル)', en: '🔀 Random (shuffle)' },
  'smartMgr.sortCustom': { ja: 'カスタム手動順', en: 'Custom manual order' },
  'smartMgr.sortSizeDesc': { ja: '💾 サイズ (大きい順)', en: '💾 File size (largest)' },
  'smartMgr.sortNameAsc': { ja: '🔤 ファイル名 (A→Z)', en: '🔤 Filename (A→Z)' },
  'smartMgr.searchLabel': { ja: 'フリーワード検索:', en: 'Search text:' },
  'smartMgr.searchPlaceholder': {
    ja: 'ファイル名・メモ等に含まれる語句…',
    en: 'Words in filename or notes…',
  },
  'smartMgr.tagFilterHeading': { ja: 'タグ絞り込み条件:', en: 'Tag Filters:' },
  'smartMgr.tagMatchMode': { ja: 'タグの一致方式:', en: 'Match mode:' },
  'smartMgr.modeAnd': { ja: 'すべてのタグを含む (AND)', en: 'All tags (AND)' },
  'smartMgr.modeOr': { ja: 'いずれかのタグを含む (OR)', en: 'Any tag (OR)' },
  'smartMgr.tagFilterEmpty': {
    ja: '下のリストから含めるタグ（#名）または除外タグ（NOT）を選択してください',
    en: 'Select tags to include (#name) or exclude (NOT) below',
  },
  'smartMgr.tagSearchPlaceholder': {
    ja: 'タグを検索して追加…',
    en: 'Search tags to add…',
  },
  'smartMgr.excludeNotTitle': {
    ja: 'このタグを除外(NOT)に設定',
    en: 'Exclude this tag (NOT)',
  },
  'smartMgr.saveCreateBtn': { ja: 'スマートリストを作成', en: 'Create Smart List' },
  'smartMgr.saveEditBtn': { ja: '変更を保存', en: 'Save Changes' },

  // SaveSmartListModal
  'saveSmart.defaultFavUntagged': {
    ja: '★ お気に入り × 未分類',
    en: '★ Favorite × Untagged',
  },
  'saveSmart.defaultFav': {
    ja: '★ お気に入りコレクション',
    en: '★ Favorites Collection',
  },
  'saveSmart.defaultUntagged': {
    ja: '未整理インボックス',
    en: 'Untagged Inbox',
  },
  'saveSmart.defaultVideo': { ja: 'ビデオクリップ', en: 'Video Clips' },
  'saveSmart.defaultRecent': {
    ja: '直近{days}日間の追加',
    en: 'Added Last {days} Days',
  },
  'saveSmart.defaultSearch': {
    ja: '検索: {query}',
    en: 'Search: {query}',
  },
  'saveSmart.iconSparkles': { ja: 'キラキラ', en: 'Sparkles' },
  'saveSmart.iconStar': { ja: 'スター', en: 'Star' },
  'saveSmart.iconFilm': { ja: '動画', en: 'Video' },
  'saveSmart.iconClock': { ja: '時計', en: 'Clock' },
  'saveSmart.iconFlame': { ja: '人気', en: 'Popular' },
  'saveSmart.iconTree': { ja: 'ツリー', en: 'Tree' },
  'saveSmart.iconBookmark': { ja: '保存', en: 'Bookmark' },
  'saveSmart.presetFavUntagged': { ja: '★ お気に入り未整理', en: '★ Fav Untagged' },
  'saveSmart.presetRecent14': { ja: '直近14日間の追加', en: 'Added Last 14 Days' },
  'saveSmart.presetVideos': { ja: '動画コレクション', en: 'Video Collection' },
  'saveSmart.presetInbox': { ja: '未整理インボックス', en: 'Untagged Inbox' },
  'saveSmart.presetFeatured': { ja: '注目コレクション', en: 'Featured Collection' },
  'saveSmart.title': {
    ja: '検索条件をスマートリストに保存',
    en: 'Save Search as Smart List',
  },
  'saveSmart.summaryHeading': {
    ja: '保存される絞り込み条件:',
    en: 'Filters to save:',
  },
  'saveSmart.badgeFav': { ja: '★ お気に入り', en: '★ Favorite' },
  'saveSmart.badgeUntagged': { ja: '未分類 (タグなし)', en: 'Untagged' },
  'saveSmart.badgeAnimOnly': { ja: '✨ GIF・アニメのみ', en: '✨ Animated only' },
  'saveSmart.badgeRecent': { ja: '⏱️ 直近{days}日以内', en: '⏱️ Last {days} days' },
  'saveSmart.badgeInclude': {
    ja: 'タグ{mode}一致: {count}件',
    en: 'Tags ({mode}): {count}',
  },
  'saveSmart.badgeExclude': { ja: '除外タグ: {count}件', en: 'Excluded: {count}' },
  'saveSmart.badgeSearch': { ja: '検索語: "{query}"', en: 'Query: "{query}"' },
  'saveSmart.presetsLabel': {
    ja: 'プリセット提案 (クリックで適用)',
    en: 'Suggested presets (click to apply)',
  },
  'saveSmart.nameLabel': { ja: 'スマートリスト名', en: 'Smart list name' },
  'saveSmart.namePlaceholder': {
    ja: '例: ★未整理素材、夜景動画…',
    en: 'e.g., ★ Unsorted, Night Videos…',
  },
  'saveSmart.iconLabel': { ja: 'アイコン', en: 'Icon' },
  'saveSmart.colorLabel': {
    ja: 'アイコンカラー（20色 ＆ 自由色）',
    en: 'Icon color (20 presets & custom)',
  },
  'saveSmart.saveBtn': { ja: '左サイドバーに保存', en: 'Save to Sidebar' },
} as const satisfies Record<string, { ja: string; en: string }>;
