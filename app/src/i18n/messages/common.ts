export const commonMessages = {
  'common.loading': { ja: '読み込み中…', en: 'Loading…' },
  'common.close': { ja: '閉じる', en: 'Close' },
  'common.cancel': { ja: 'キャンセル', en: 'Cancel' },
  'common.save': { ja: '保存', en: 'Save' },
  'common.saving': { ja: '保存中…', en: 'Saving…' },
  'common.add': { ja: '追加', en: 'Add' },
  'common.create': { ja: '作成', en: 'Create' },
  'common.retry': { ja: '再試行', en: 'Retry' },
  'common.refresh': { ja: '更新', en: 'Refresh' },
  'common.clear': { ja: 'クリア', en: 'Clear' },
  'common.done': { ja: '完了', en: 'Done' },
  'common.undo': { ja: '元に戻す', en: 'Undo' },
  'common.copied': { ja: 'コピーしました', en: 'Copied' },
  'common.download': { ja: 'ダウンロード', en: 'Download' },
  'common.unknownError': { ja: '不明なエラーが発生しました', en: 'An unknown error occurred' },
  'common.language': { ja: '表示言語', en: 'Display Language' },
  'common.languageDescription': {
    ja: '初回起動時はブラウザの言語設定から自動判定されます（選択内容は端末に保存されます）。',
    en: 'Auto-detected from your browser language on first launch (saved on this device).',
  },
  'common.languageNativeEn': { ja: 'English', en: 'English' },
  'common.languageNativeJa': { ja: '日本語', en: '日本語' },
  'common.languageShortEn': { ja: 'EN', en: 'EN' },
  'common.languageShortJa': { ja: '日本語', en: '日本語' },
  'common.switchLanguage': { ja: '表示言語を切替', en: 'Switch language' },
  'common.unset': { ja: '未設定', en: 'Unset' },
  'common.itemsCount': { ja: '{count} 件', en: '{count} items' },
  'common.selectedCount': { ja: '{count} 件選択中', en: '{count} selected' },

  // Error Boundary & Global Crash Fallback
  'error.runtimeTitle': { ja: '⚠️ 実行時エラーが発生しました', en: '⚠️ A runtime error occurred' },
  'error.copyDetails': { ja: '📋 エラー内容をコピー', en: '📋 Copy Error Details' },
  'error.clearAndReload': { ja: '設定をクリアして再起動', en: 'Clear Settings & Reload' },
  'error.boundaryTitle': { ja: '描画エラーが発生しました', en: 'Something went wrong while rendering' },
  'error.chunkUpdateTitle': {
    ja: 'アプリが更新されました',
    en: 'App has been updated',
  },
  'error.reloadPage': { ja: 'ページを再読み込み', en: 'Reload Page' },
  'error.resetSettings': { ja: '設定をリセットして再起動', en: 'Reset settings & reload' },

  // Auth Gate Screen
  'auth.setupTitle': { ja: 'Archivolt 初回セットアップ', en: 'Archivolt Initial Setup' },
  'auth.setupDescription': {
    ja: 'LAN / iPad からのアクセス保護用に初期パスワードを設定してください（ローカルPC本体からのみ設定可能）。',
    en: 'Set an initial password to protect LAN / iPad access (can only be configured from localhost).',
  },
  'auth.setupPasswordLabel': { ja: '新しいパスワード（4文字以上）', en: 'New Password (min 4 chars)' },
  'auth.setupPasswordPlaceholder': { ja: '任意のパスワード', en: 'Enter a password' },
  'auth.setupConfirmLabel': { ja: 'パスワード確認', en: 'Confirm Password' },
  'auth.setupConfirmPlaceholder': { ja: 'もう一度入力', en: 'Re-enter password' },
  'auth.setupHintLabel': {
    ja: 'ヒント（任意・パスワード本体は書かないでください）',
    en: 'Hint (optional — do not include the password itself)',
  },
  'auth.setupHintPlaceholder': { ja: '例: いつものPIN', en: 'e.g. Usual PIN' },
  'auth.setupPasswordTooShort': {
    ja: 'パスワードは4文字以上で入力してください',
    en: 'Password must be at least 4 characters long',
  },
  'auth.setupPasswordMismatch': {
    ja: '確認用パスワードが一致しません',
    en: 'Passwords do not match',
  },
  'auth.setupSubmit': { ja: 'パスワードを設定して開始', en: 'Set Password & Start' },
  'auth.setupSkip': {
    ja: '認証なしで開始（自宅ローカル専用・あとで変更可）',
    en: 'Start without auth (local-only; changeable later)',
  },
  'auth.tagline': {
    ja: 'ローカル完結型メディア・資料アーカイブ',
    en: 'Local-first media & document archive',
  },
  'auth.passwordLabel': { ja: 'アクセスパスワード', en: 'Access Password' },
  'auth.passwordPlaceholder': { ja: 'パスワードを入力…', en: 'Enter password…' },
  'auth.unlock': { ja: 'ロック解除して開く', en: 'Unlock & Open' },

  // Tag Colors
  'color.offWhite': { ja: 'オフホワイト', en: 'Off White' },
  'color.lightSlate': { ja: 'ライトスレート', en: 'Light Slate' },
  'color.coolGray': { ja: 'クールグレー', en: 'Cool Gray' },
  'color.darkGray': { ja: 'ダークグレー', en: 'Dark Gray' },
  'color.charcoal': { ja: 'チャコール黒', en: 'Charcoal' },
  'color.jetBlack': { ja: 'ジェットブラック', en: 'Jet Black' },
  'color.red': { ja: 'レッド', en: 'Red' },
  'color.rose': { ja: 'ローズ', en: 'Rose' },
  'color.pink': { ja: 'ピンク', en: 'Pink' },
  'color.orange': { ja: 'オレンジ', en: 'Orange' },
  'color.amber': { ja: 'アンバー', en: 'Amber' },
  'color.yellow': { ja: 'イエロー', en: 'Yellow' },
  'color.lime': { ja: 'ライム', en: 'Lime' },
  'color.emerald': { ja: 'エメラルド', en: 'Emerald' },
  'color.teal': { ja: 'ティール', en: 'Teal' },
  'color.cyan': { ja: 'シアン', en: 'Cyan' },
  'color.skyBlue': { ja: 'スカイブルー', en: 'Sky Blue' },
  'color.blue': { ja: 'ブルー', en: 'Blue' },
  'color.indigo': { ja: 'インディゴ', en: 'Indigo' },
  'color.purple': { ja: 'パープル', en: 'Purple' },
  'color.violet': { ja: 'バイオレット', en: 'Violet' },

  // Taxonomy Facets & Domains
  'taxonomy.facet.inherit': { ja: '継承 / 未設定', en: 'Inherit / Unset' },
  'taxonomy.facet.medium': { ja: '媒体 (写真/絵/3D)', en: 'Medium (Photo/Illust/3D)' },
  'taxonomy.facet.ai_flag': { ja: 'AI生成区分', en: 'AI Generated' },
  'taxonomy.facet.subject_scale': { ja: '被写体大中小', en: 'Subject Scale' },
  'taxonomy.facet.work_character': { ja: '作品・キャラ', en: 'Work / Character' },
  'taxonomy.facet.person_name': { ja: '被写体名 (写真)', en: 'Model / Subject (Photo)' },
  'taxonomy.facet.creator': { ja: '作者 (通常)', en: 'Creator' },
  'taxonomy.facet.ai_creator': { ja: '作者 (AI)', en: 'AI Creator' },
  'taxonomy.facet.camera': { ja: 'カメラ視点', en: 'Camera Angle' },
  'taxonomy.facet.pose': { ja: 'ポージング', en: 'Pose' },
  'taxonomy.facet.costume': { ja: '衣装', en: 'Costume' },
  'taxonomy.facet.attribute': { ja: 'その他属性', en: 'Attribute' },

  'taxonomy.short.medium': { ja: '媒体', en: 'Medium' },
  'taxonomy.short.ai_flag': { ja: 'AI生成', en: 'AI Flag' },
  'taxonomy.short.subject_scale': { ja: '大中小', en: 'Scale' },
  'taxonomy.short.work_character': { ja: '作品・キャラ', en: 'Work/Char' },
  'taxonomy.short.person_name': { ja: '被写体名', en: 'Subject' },
  'taxonomy.short.creator': { ja: '作者', en: 'Creator' },
  'taxonomy.short.ai_creator': { ja: 'AI作者', en: 'AI Creator' },
  'taxonomy.short.camera': { ja: 'カメラ視点', en: 'Camera' },
  'taxonomy.short.pose': { ja: 'ポーズ', en: 'Pose' },
  'taxonomy.short.costume': { ja: '衣装', en: 'Costume' },
  'taxonomy.short.attribute': { ja: '属性', en: 'Attribute' },

  'taxonomy.domain.inherit': { ja: '継承 / なし', en: 'Inherit / None' },
  'taxonomy.domain.photoOpt': { ja: '写真 (photo)', en: 'Photo' },
  'taxonomy.domain.illustOpt': { ja: '絵 (illust)', en: 'Illustration' },
  'taxonomy.domain.3dOpt': { ja: '3D (3d)', en: '3D' },
  'taxonomy.domain.photo': { ja: '写真', en: 'Photo' },
  'taxonomy.domain.illust': { ja: '絵', en: 'Illust' },
  'taxonomy.domain.3d': { ja: '3D', en: '3D' },

  'taxonomy.scope.inherit': { ja: '継承', en: 'Inherit' },
  'taxonomy.scope.all': { ja: '全媒体共通', en: 'All media' },
  'taxonomy.scope.photo': { ja: '写真のみ', en: 'Photo only' },
  'taxonomy.scope.illust': { ja: '絵のみ', en: 'Illust only' },
  'taxonomy.scope.3d': { ja: '3Dのみ', en: '3D only' },
  'taxonomy.scope.illust3d': { ja: '絵・3D', en: 'Illust & 3D' },
  'taxonomy.scope.photo3d': { ja: '写真・3D', en: 'Photo & 3D' },
  'taxonomy.scope.photoIllust': { ja: '写真・絵', en: 'Photo & Illust' },
  'taxonomy.scope.common': { ja: '共通', en: 'Shared' },

  // Bookshelf
  'bookshelf.unassignedSeries': { ja: 'シリーズ未設定 / 単発', en: 'Unassigned / Standalone' },
  'bookshelf.unassignedAuthor': { ja: '作者未設定', en: 'Unknown Author' },
  'bookshelf.unassignedSource': { ja: '原作未設定', en: 'Unknown Source' },
  'bookshelf.metaAuthor': { ja: '作者: {names}', en: 'Author: {names}' },
  'bookshelf.metaSource': { ja: '原作: {names}', en: 'Source: {names}' },
  'bookshelf.etAl': { ja: ' 他', en: ' et al.' },
  'bookshelf.seriesCount': { ja: '{count}シリーズ', en: '{count} series' },

  // Download helper
  'download.noFilesSelected': {
    ja: 'ダウンロードするファイルが選択されていません',
    en: 'No files selected for download',
  },
  'download.prepareFailed': {
    ja: 'ダウンロード準備に失敗しました ({status})',
    en: 'Failed to prepare download ({status})',
  },

  // Viewer Shortcuts
  'shortcut.prevMedia.label': { ja: '前のメディア', en: 'Previous Media' },
  'shortcut.prevMedia.desc': { ja: '画像・動画の前の項目へ移動', en: 'Go to previous image or video' },
  'shortcut.nextMedia.label': { ja: '次のメディア', en: 'Next Media' },
  'shortcut.nextMedia.desc': { ja: '画像・動画の次の項目へ移動', en: 'Go to next image or video' },
  'shortcut.toggleFavorite.label': { ja: 'お気に入り切替', en: 'Toggle Favorite' },
  'shortcut.toggleFavorite.desc': { ja: '表示中アイテムのお気に入り登録/解除', en: 'Star or unstar current item' },
  'shortcut.rotate.label': { ja: '90°右回転', en: 'Rotate 90° CW' },
  'shortcut.rotate.desc': { ja: '画像を時計回りに90°回転', en: 'Rotate image 90° clockwise' },
  'shortcut.togglePlay.label': { ja: '再生 / 一時停止', en: 'Play / Pause' },
  'shortcut.togglePlay.desc': { ja: '動画・アニメ再生中の再生トグル', en: 'Toggle video or animation playback' },
  'shortcut.toggleMute.label': { ja: 'ミュート切替', en: 'Toggle Mute' },
  'shortcut.toggleMute.desc': { ja: '動画音声の消音オン/オフ', en: 'Mute or unmute video audio' },
  'shortcut.videoSeekBack.label': { ja: '動画を巻き戻し', en: 'Seek Backward' },
  'shortcut.videoSeekBack.desc': { ja: '指定秒数ぶん戻る（動画再生時）', en: 'Jump backward by configured seconds' },
  'shortcut.videoSeekForward.label': { ja: '動画を早送り', en: 'Seek Forward' },
  'shortcut.videoSeekForward.desc': { ja: '指定秒数ぶん進む（動画再生時）', en: 'Jump forward by configured seconds' },
  'shortcut.toggleInspector.label': { ja: '詳細パネル切替', en: 'Toggle Inspector' },
  'shortcut.toggleInspector.desc': { ja: '右サイド/下シートの開閉', en: 'Open or close the inspector panel' },
  'shortcut.focusTagSearch.label': { ja: 'タグ検索にフォーカス', en: 'Focus Tag Search' },
  'shortcut.focusTagSearch.desc': {
    ja: 'タグインスペクタを開いて検索入力へ移動',
    en: 'Open inspector and focus tag search input',
  },

  // Detailed hook messages
  'hook.folderAddFailed': { ja: 'フォルダの追加に失敗しました', en: 'Failed to add folder' },
  'hook.aiSearchErrorWithMsg': { ja: '⚠️ AI検索エラー: {msg}', en: '⚠️ AI search error: {msg}' },
  'hook.aiAutoEnabledLong': {
    ja: '⚡ AI自動維持（省負荷・トリガー/定期）をONにしました',
    en: '⚡ Auto AI indexing (low-load / scheduled) enabled',
  },
  'hook.aiAutoDisabledLong': {
    ja: '⏸️ AI自動維持をOFFにしました',
    en: '⏸️ Auto AI indexing disabled',
  },
  'hook.settingsUpdateErrorWithMsg': {
    ja: '⚠️ 設定更新エラー: {msg}',
    en: '⚠️ Settings update error: {msg}',
  },
  'hook.aiBatchStartedWithProvider': {
    ja: '⚡ GPUタグ優先AI解析を開始しました ({provider})',
    en: '⚡ Started GPU tag-priority AI indexing ({provider})',
  },
  'hook.aiBatchStartErrorWithMsg': {
    ja: '⚠️ AI解析開始エラー: {msg}',
    en: '⚠️ AI start error: {msg}',
  },
  'hook.uploadAmbiguousUntagged': {
    ja: '現在「未タグ付け (Untagged)」一覧を表示中です。タグなしで追加するか、初期タグを選択するか確認してください。',
    en: 'You are viewing Untagged items. Choose whether to upload without tags or assign initial tags.',
  },
  'hook.uploadAmbiguousAll': {
    ja: '現在タグが選択されていない一覧（「すべてのメディア」等）を表示中です。未タグのまま追加するか、付与するタグを選択してください。',
    en: 'No tag filter is active (e.g., All Media). Choose whether to upload untagged or select tags to assign.',
  },
  'hook.uploadAmbiguousOr': {
    ja: '現在「OR（いずれかを含む）」モードで複数のタグ（{names}）を表示中です。すべてのタグを付与するか、特定のタグのみを付与するか確認してください。',
    en: 'Viewing multiple tags in OR mode ({names}). Confirm whether to apply all of them or select specific ones.',
  },
  'hook.uploadAmbiguousChildren': {
    ja: 'タグ「{parent}」には子タグ（{children}{more}）が存在します。親タグ自体に紐付けるか、特定の子タグに紐付けるか選択できます。',
    en: 'Tag "{parent}" has child tags ({children}{more}). Choose whether to assign the parent or specific child tags.',
  },
  'hook.uploadAmbiguousMore': { ja: ' ほか', en: ' etc.' },
  'hook.uploadUntaggedLabel': { ja: '未タグ (Untagged)', en: 'Untagged' },
  'hook.uploadIssueFailed': { ja: '（{count}件失敗）', en: ' ({count} failed)' },
  'hook.uploadIssueCanceled': { ja: '（{count}件中止）', en: ' ({count} canceled)' },
  'hook.uploadDoneWithPdf': {
    ja: '✅ {count}件を「{label}」へ追加しました（PDF {pdfCount}件はPDF本棚で確認できます）{suffix}',
    en: '✅ Added {count} items to "{label}" ({pdfCount} PDFs available in PDF Bookshelf){suffix}',
  },
  'hook.uploadDone': {
    ja: '✅ {count}件のアップロードが完了しました（{label}）{suffix}',
    en: '✅ Uploaded {count} items ({label}){suffix}',
  },
  'hook.uploadFailedWithRetry': {
    ja: '❌ {count}件のアップロードに失敗しました（進捗パネルから再試行できます）',
    en: '❌ {count} uploads failed (retry from the progress panel)',
  },
  'hook.authInvalidPassword': { ja: 'パスワードが正しくありません', en: 'Incorrect password' },
  'hook.authLoginError': {
    ja: 'ログイン処理中にエラーが発生しました',
    en: 'An error occurred during sign-in',
  },
  'hook.authSetupFailed': { ja: '初期セットアップに失敗しました', en: 'Initial setup failed' },
  'hook.authSetupError': {
    ja: '初期セットアップ中にエラーが発生しました',
    en: 'An error occurred during initial setup',
  },
  'hook.triageComplete': { ja: '✨ 仕分けが完了しました', en: '✨ All caught up!' },
  'hook.specifiedTag': { ja: '指定タグ', en: 'Selected tag' },
  'hook.batchTagAddedWithSkipped': {
    ja: '✨ {added}件に「{label}」を追加しました（{skipped}件は既に配下の子タグが付与済みのためスキップ）',
    en: '✨ Added "{label}" to {added} items ({skipped} skipped: child tag already assigned)',
  },
  'hook.batchTagSkippedAll': {
    ja: 'ℹ️ {skipped}件の「{label}」付与をスキップしました（既に配下の子タグが付与済み）',
    en: 'ℹ️ Skipped "{label}" on {skipped} items (child tag already assigned)',
  },
  'hook.batchTagAdded': {
    ja: '✨ {count}件のメディアに「{label}」を追加しました',
    en: '✨ Added "{label}" to {count} items',
  },
  'hook.batchTagUpdateFailed': { ja: '⚠️ タグの更新に失敗しました', en: '⚠️ Failed to update tags' },
  'hook.batchTagAddFailed': { ja: '⚠️ タグの追加に失敗しました', en: '⚠️ Failed to add tag' },
  'hook.clearedAllTagsToUntagged': {
    ja: '{count}件のメディアのタグをすべて解除し「未タグ付け」へ移動しました',
    en: 'Cleared all tags from {count} items (moved to Untagged)',
  },
  'hook.movedCountToTrash': {
    ja: '{count}件のメディアを「ゴミ箱」へ移動しました',
    en: 'Moved {count} items to Trash',
  },
  'hook.singleTagSkipped': {
    ja: 'ℹ️ 「{label}」の付与をスキップしました（既に配下の子タグが付与済み）',
    en: 'ℹ️ Skipped "{label}" (child tag already assigned)',
  },
  'hook.batchFavAdded': {
    ja: '⭐ {count}件のメディアをお気に入りに登録しました',
    en: '⭐ Added {count} items to Favorites',
  },
  'hook.specifiedPreset': { ja: '指定プリセット', en: 'Selected preset' },
  'hook.presetApplied': {
    ja: '⚡ プリセット「{name}」を適用しました',
    en: '⚡ Applied preset "{name}"',
  },
  'hook.presetApplyFailed': { ja: 'プリセットの適用に失敗しました', en: 'Failed to apply preset' },
  'hook.presetApplyError': {
    ja: 'プリセット適用中にエラーが発生しました',
    en: 'Error while applying preset',
  },
  'hook.presetSaved': {
    ja: '⚡ プリセット「{name}」を保存しました',
    en: '⚡ Saved preset "{name}"',
  },
  'hook.presetSaveFailed': { ja: 'プリセットの保存に失敗しました', en: 'Failed to save preset' },
  'hook.presetSaveError': {
    ja: 'プリセット保存中にエラーが発生しました',
    en: 'Error while saving preset',
  },
  'hook.presetUpdated': {
    ja: '⚡ プリセット「{name}」を上書き保存しました',
    en: '⚡ Updated preset "{name}"',
  },
  'hook.presetUpdateFailed': { ja: 'プリセットの更新に失敗しました', en: 'Failed to update preset' },
  'hook.presetUpdateError': {
    ja: 'プリセット更新中にエラーが発生しました',
    en: 'Error while updating preset',
  },
  'hook.presetDeleted': { ja: 'プリセットを削除しました', en: 'Deleted preset' },
  'hook.presetDeleteFailed': { ja: 'プリセットの削除に失敗しました', en: 'Failed to delete preset' },
  'hook.presetDeleteError': {
    ja: 'プリセット削除中にエラーが発生しました',
    en: 'Error while deleting preset',
  },
  'hook.allPinsCleared': { ja: 'ピン留めをすべて解除しました', en: 'Unpinned all tags' },
  'hook.clearPinsFailed': { ja: 'ピン留め解除に失敗しました', en: 'Failed to clear pins' },
  'hook.clearPinsError': {
    ja: 'ピン留め解除中にエラーが発生しました',
    en: 'Error while clearing pins',
  },
  'hook.mediaReordered': {
    ja: '⇄ {count}件のメディアの並び順を更新しました',
    en: '⇄ Reordered {count} items',
  },
  'hook.mediaReorderFailed': {
    ja: '⚠️ 並び順の保存に失敗しました。元の位置に戻しました。',
    en: '⚠️ Failed to save order. Reverted to previous positions.',
  },
  'hook.thumbRegenFailed': {
    ja: '❌ サムネイル再生成に失敗しました: {error}',
    en: '❌ Failed to regenerate thumbnail: {error}',
  },
  'hook.thumbRegenSuccess': { ja: '🔄 サムネイルを再生成しました', en: '🔄 Regenerated thumbnail' },
  'hook.thumbRegenError': {
    ja: '❌ サムネイル再生成中にエラーが発生しました',
    en: '❌ Error regenerating thumbnail',
  },
  'hook.downloadMissingNote': {
    ja: ' ※ディスク未検出 {count} 件を除外',
    en: ' ({count} missing on disk skipped)',
  },
  'hook.downloadSingleStarted': {
    ja: '「{filename}」{size} のダウンロードを開始しました{missing}',
    en: 'Started downloading "{filename}"{size}{missing}',
  },
  'hook.downloadZipStartedAdmin': {
    ja: '{count} 件{size} の ZIP ダウンロードを開始しました{missing}',
    en: 'Started ZIP download ({count} items{size}){missing}',
  },
  'hook.downloadStartFailed': {
    ja: 'ダウンロードの開始に失敗しました',
    en: 'Failed to start download',
  },
  'hook.confirmEmptyTrash': {
    ja: 'ゴミ箱内の {count} 件のメディアを完全に削除しますか？\n（実ファイルおよびサムネイルキャッシュがディスクから物理削除されます）',
    en: 'Permanently delete {count} items in Trash?\n(Original files and cached thumbnails will be removed from disk.)',
  },
  'hook.uploadDefaultsSaveFailed': {
    ja: '保存先設定の保存に失敗しました',
    en: 'Failed to save upload destination settings',
  },
  'hook.stackCreateErrMsg': { ja: 'スタックの作成に失敗しました', en: 'Failed to create stack' },
  'hook.stackCreatedCount': {
    ja: '⧉ {count}件のメディアを差分スタックに束ねました',
    en: '⧉ Grouped {count} items into a stack',
  },
  'hook.stackCreateErrToast': {
    ja: '⚠️ スタックの作成に失敗しました',
    en: '⚠️ Failed to create stack',
  },
  'hook.stackDissolvedCount': {
    ja: '⧉ {count}件のスタックを解散しました',
    en: '⧉ Dissolved {count} stack(s)',
  },
  'hook.stackDissolveErrToast': {
    ja: '⚠️ スタックの解散に失敗しました',
    en: '⚠️ Failed to dissolve stacks',
  },
  'hook.stackSwapped': {
    ja: '⇄ #{from} と #{to} の順番を入れ替えました',
    en: '⇄ Swapped #{from} and #{to}',
  },
  'hook.stackReversed': {
    ja: '⇅ スタックの並び順を反転しました',
    en: '⇅ Reversed stack order',
  },
  'hook.stackCoverFailed': { ja: '代表カバーの設定に失敗しました', en: 'Failed to set cover image' },
  'hook.stackCoverSetEmoji': { ja: '👑 代表カバー画像を設定しました', en: '👑 Updated stack cover' },
  'hook.stackConfirmRemoveDissolve': {
    ja: 'この画像をスタックから外すと残り1枚になるため、スタックは自動解散されます。よろしいですか？',
    en: 'Removing this item leaves 1 file and dissolves the stack automatically. Continue?',
  },
  'hook.stackConfirmRemove': {
    ja: 'この画像をスタックから外して、単独のメディアに戻しますか？',
    en: 'Remove this item from the stack and restore it as a standalone item?',
  },
  'hook.stackRemoveFailed': { ja: 'スタックからの除外に失敗しました', en: 'Failed to remove from stack' },
  'hook.stackRemovedDissolved': {
    ja: '⧉ 残り1枚になったため、スタックを解散しました',
    en: '⧉ Stack dissolved because only 1 item remained',
  },
  'hook.stackRemovedOne': {
    ja: '⧉ 画像をスタックから外しました',
    en: '⧉ Removed item from stack',
  },
  'hook.stackRemoveErrToast': {
    ja: '⚠️ スタックからの除外に失敗しました',
    en: '⚠️ Failed to remove from stack',
  },
  'hook.offlineBanner': {
    ja: '📡 オフラインになりました — 通信復帰後に自動同期します',
    en: '📡 You are offline — will sync automatically when back online',
  },
  'hook.onlineBanner': { ja: '✅ 通信が復帰しました', en: '✅ Back online' },
  'hook.tagUndoMove': { ja: 'タグの移動を元に戻しました', en: 'Undid tag move' },
  'hook.tagUndoRename': { ja: 'タグ名の変更を元に戻しました', en: 'Undid tag rename' },
  'hook.tagUndoReorder': { ja: '並び替えを元に戻しました', en: 'Undid tag reorder' },
  'hook.tagRestored': {
    ja: '削除したタグ「#{name}」を復元しました',
    en: 'Restored deleted tag "#{name}"',
  },
  'hook.tagUndoBatchColor': {
    ja: 'タグカラーの変更を元に戻しました',
    en: 'Undid tag color change',
  },
  'hook.tagMoved': { ja: 'タグ「#{name}」を移動しました', en: 'Moved tag "#{name}"' },
  'hook.tagMoveRollback': {
    ja: 'タグの移動に失敗したため元に戻しました',
    en: 'Failed to move tag; reverted',
  },
  'hook.tagOrderUpdated': { ja: '並び順を更新しました', en: 'Updated order' },
  'hook.tagReorderRollback': {
    ja: '並び替えに失敗したため元に戻しました',
    en: 'Failed to reorder; reverted',
  },
  'hook.tagRenamed': {
    ja: 'タグ名を「#{name}」に変更しました',
    en: 'Renamed tag to "#{name}"',
  },
  'hook.tagRenameRollback': {
    ja: '名前変更に失敗したため元に戻しました',
    en: 'Failed to rename tag; reverted',
  },
  'hook.tagDeletedHash': { ja: 'タグ「#{name}」を削除しました', en: 'Deleted tag "#{name}"' },
  'hook.tagDeleteFailed': { ja: 'タグの削除に失敗しました', en: 'Failed to delete tag' },
  'hook.tagBatchColorChanged': {
    ja: '{count}件のタグカラーを変更しました',
    en: 'Updated color for {count} tags',
  },
  'hook.tagBatchColorRollback': {
    ja: 'タグカラーの一括変更に失敗したため元に戻しました',
    en: 'Failed to update tag colors; reverted',
  },
  'hook.uploadAuthExpired': {
    ja: '認証が切れています（再ログインしてください）',
    en: 'Session expired (please sign in again)',
  },
  'hook.uploadSizeExceeded': {
    ja: 'ファイルサイズ上限を超えています',
    en: 'File size exceeds the limit',
  },
  'hook.uploadHttpFailed': {
    ja: 'アップロード失敗 (HTTP {status})',
    en: 'Upload failed (HTTP {status})',
  },
  'hook.uploadNetworkLost': {
    ja: 'ネットワーク接続が中断されました',
    en: 'Network connection interrupted',
  },
  'hook.uploadNetworkError': {
    ja: 'ネットワークエラーにより中断されました',
    en: 'Interrupted by a network error',
  },
  'hook.uploadCanceledMsg': { ja: 'キャンセルされました', en: 'Canceled' },
} as const satisfies Record<string, { ja: string; en: string }>;
