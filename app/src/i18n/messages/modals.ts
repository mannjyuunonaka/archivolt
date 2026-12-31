export const modalsMessages = {
  // ViewerSettingsModal
  'settings.title': {
    ja: '設定（操作・ショートカット・AI分析）',
    en: 'Settings (Controls, Shortcuts & AI)',
  },
  'settings.tab.gestures': { ja: 'ジェスチャー・iPad操作', en: 'General & Gestures' },
  'settings.tab.shortcuts': { ja: 'キーボードショートカット', en: 'Shortcuts' },
  'settings.tab.ai': { ja: 'AI分析・モデル', en: 'AI & Models' },
  'settings.conflictBadge': { ja: '重複あり', en: 'Conflicts' },
  'settings.conflictBadgeShort': { ja: '重複', en: 'Conflict' },
  'settings.swipeAxisTitle': {
    ja: 'ライトボックス スワイプ切替方向',
    en: 'Lightbox Swipe Navigation Axis',
  },
  'settings.swipeAxisDesc': {
    ja: '画像ビューアで前後のメディアに切り替えるスワイプ方向を選択します。',
    en: 'Choose the swipe direction to switch between previous and next items.',
  },
  'settings.swipeAxis.vertical': { ja: '縦スワイプ (上下)', en: 'Vertical (Up/Down)' },
  'settings.swipeAxis.horizontal': { ja: '横スワイプ (左右)', en: 'Horizontal (Left/Right)' },
  'settings.swipeAxis.both': { ja: '縦・横 どちらも', en: 'Both Axes' },
  'settings.swipeSensitivityTitle': { ja: 'スワイプ切替感度', en: 'Swipe Sensitivity' },
  'settings.swipeSensitivity.sensitive': { ja: '敏感 (軽い操作)', en: 'Sensitive' },
  'settings.swipeSensitivity.normal': { ja: '標準', en: 'Normal' },
  'settings.swipeSensitivity.firm': { ja: 'しっかり (誤操作防止)', en: 'Firm' },
  'settings.doubleTapZoomTitle': {
    ja: 'ダブルタップ / ダブルクリック拡大倍率',
    en: 'Double-Tap / Double-Click Zoom',
  },
  'settings.longPressTitle': {
    ja: 'iPad 長押しメニュー反応時間',
    en: 'Touch Long-Press Delay',
  },
  'settings.longPress.fast': { ja: '速め (350ms)', en: 'Fast (350ms)' },
  'settings.longPress.normal': { ja: '標準 (450ms)', en: 'Normal (450ms)' },
  'settings.longPress.slow': { ja: '長め (600ms)', en: 'Long (600ms)' },
  'settings.videoSkipTitle': {
    ja: '動画 早送り / 巻き戻し秒数',
    en: 'Video Seek Step',
  },
  'settings.videoSkipUnit': { ja: '±{sec}秒', en: '±{sec}s' },
  'settings.pdfDefaultModeTitle': {
    ja: 'PDF 初期ページ表示',
    en: 'Default PDF View Mode',
  },
  'settings.pdfDefaultMode.scroll': { ja: '連続スクロール', en: 'Continuous Scroll' },
  'settings.pdfDefaultMode.single': { ja: '単ページ送り', en: 'Single Page' },
  'settings.wheelDirTitle': { ja: 'ホイール送りの向き', en: 'Mouse Wheel Direction' },
  'settings.wheelDir.normal': { ja: '標準 (下=次)', en: 'Normal (Down = Next)' },
  'settings.wheelDir.inverted': { ja: '反転 (上=次)', en: 'Inverted (Up = Next)' },
  'settings.hoverPreviewTitle': {
    ja: 'リスト上のホバー拡大プレビュー',
    en: 'Grid Hover Preview',
  },
  'settings.hoverPreview.selectionOnly': { ja: '複数選択時のみ', en: 'Selection Mode Only' },
  'settings.hoverPreview.always': { ja: '常時 ON', en: 'Always On' },
  'settings.hoverPreview.off': { ja: 'OFF', en: 'Off' },
  'settings.hoverPreviewDesc': {
    ja: '複数選択モード中でもアイテムに一定時間カーソルを合わせると、選択を切り替えずに拡大プレビューとタグを確認できます。',
    en: 'Hover over an item in multi-select mode to preview it and inspect tags without altering selection.',
  },
  'settings.hoverDelayTitle': {
    ja: 'プレビュー表示までの待ち時間',
    en: 'Hover Preview Delay',
  },
  'settings.hoverDelay.fast': { ja: '速め (300ms)', en: 'Fast (300ms)' },
  'settings.hoverDelay.normal': { ja: '標準 (500ms)', en: 'Normal (500ms)' },
  'settings.hoverDelay.slow': { ja: '長め (800ms)', en: 'Long (800ms)' },
  'settings.shortcutsHelpPrefix': {
    ja: '「変更」を押して新しいキーを1つ入力すると即座に反映されます（入力中の ',
    en: 'Click "Change" and press a key to rebind (press ',
  },
  'settings.shortcutsHelpMid': {
    ja: ' でキャンセル）。固定キー：',
    en: ' to cancel). Fixed keys: ',
  },
  'settings.shortcutsHelpDigits': {
    ja: '（ピンタグ付与）、',
    en: ' (assign pinned tags), ',
  },
  'settings.shortcutsHelpEsc': {
    ja: '（閉じる/解除）。',
    en: ' (close / clear).',
  },
  'settings.shortcutsConflictWarning': {
    ja: '同じキーが複数の操作に割り当てられています。意図しない動作を防ぐため別キーへの変更をおすすめします。',
    en: 'The same key is assigned to multiple actions. Rebind duplicates to avoid conflicts.',
  },
  'settings.shortcutsPressKey': { ja: '入力待ち…', en: 'Press key…' },
  'settings.shortcutsChange': { ja: '変更', en: 'Change' },
  'settings.shortcutsCancel': { ja: '中止', en: 'Cancel' },
  'settings.resetDefaults': { ja: '初期設定に戻す', en: 'Reset to Defaults' },
  'settings.autoSaved': { ja: '変更は自動で保存されます', en: 'Changes are saved automatically' },

  // FolderManagerModal
  'folderMgr.title': {
    ja: 'Archivolt 設定・ストレージ保守・バックアップ管理',
    en: 'Storage, Maintenance & Backup Manager',
  },
  'folderMgr.tabFolders': { ja: '📁 監視フォルダ', en: '📁 Watched Folders' },
  'folderMgr.tabSystem': { ja: '⚡ システム状態・リソース', en: '⚡ System & Resources' },
  'folderMgr.tabMaintenance': { ja: '🩺 保守・健康診断', en: '🩺 Maintenance & Health' },
  'folderMgr.tabBackup': { ja: '💾 バックアップ', en: '💾 Backups & Auth' },

  // WatchedFoldersTab
  'folders.defaultsSaved': {
    ja: '✅ アップロード保存先のデフォルト設定を保存しました',
    en: '✅ Saved default upload destination settings',
  },
  'folders.saveError': { ja: '❌ 保存エラー: {error}', en: '❌ Save error: {error}' },
  'folders.convertFailed': { ja: '変換に失敗しました', en: 'Conversion failed' },
  'folders.lanTitle': {
    ja: 'iPad (Safari / PWA) からのWi-Fi接続アドレス',
    en: 'LAN / iPad (Safari & PWA) Access URLs',
  },
  'folders.lanDesc': {
    ja: 'iPadのSafariで上記URLを開き、「共有」→「ホーム画面に追加」でフルスクリーンアプリ(PWA)として動作します。',
    en: 'Open the URL above in Safari on your iPad and choose Share → Add to Home Screen to install as a full-screen PWA.',
  },
  'folders.hierarchyHeading': {
    ja: '📂 フォルダ階層 → 階層タグツリー自動生成＆一括タグ付け',
    en: '📂 Folder Hierarchy → Auto-Generate Tag Tree',
  },
  'folders.hierarchyDescPrefix': {
    ja: '監視フォルダ内のサブフォルダ構造（例: ',
    en: 'Reads subfolder structures (e.g. ',
  },
  'folders.hierarchyExample': {
    ja: '親フォルダ/子フォルダ/孫フォルダ/ファイル',
    en: 'Category/Subfolder/Series/file',
  },
  'folders.hierarchyDescSuffix': {
    ja: '）を読み取り、親子関係を維持した階層タグツリーを自動生成して各ファイルに一括付与します。',
    en: ') and automatically creates matching nested tags on each file.',
  },
  'folders.targetFolderLabel': { ja: '対象の監視フォルダ', en: 'Target watched folder' },
  'folders.allFolders': { ja: 'すべての監視フォルダ', en: 'All watched folders' },
  'folders.itemCountSuffix': { ja: '({count}件)', en: '({count})' },
  'folders.rootParentLabel': {
    ja: '作成先の親タグ (任意)',
    en: 'Destination parent tag (optional)',
  },
  'folders.rootParentNone': {
    ja: '(ルート階層に直接作成)',
    en: '(Create directly at root level)',
  },
  'folders.underTagOption': { ja: '#{name} の配下に作成', en: 'Under #{name}' },
  'folders.attachAllLevels': {
    ja: '親・中間フォルダのタグもすべてファイルに直接付与する（未チェック時は最下層タグのみ付与し、階層継承検索でヒット）',
    en: 'Also attach parent/intermediate folder tags directly (when unchecked, only leaf tags are attached and inherited in search)',
  },
  'folders.includeRootName': {
    ja: 'ベースフォルダ名（例: Photos 等）も最上位の親タグに含める',
    en: 'Include root watched folder name (e.g., Photos) as the top-level parent tag',
  },
  'folders.previewBtn': { ja: 'プレビュー確認', en: 'Preview' },
  'folders.processing': { ja: '処理中…', en: 'Processing…' },
  'folders.runConvertBtn': {
    ja: '階層タグ自動生成＆一括タグ付けを実行',
    en: 'Generate & Apply Tags',
  },
  'folders.previewResult': {
    ja: '🔍 プレビュー結果（未保存）',
    en: '🔍 Preview Result (not saved)',
  },
  'folders.convertDone': {
    ja: '✅ フォルダ階層からの階層タグ生成・一括付与が完了しました！',
    en: '✅ Generated and applied hierarchical tags from folders!',
  },
  'folders.targetFilesStat': {
    ja: '対象ファイル: {matched} / {total} 件',
    en: 'Matched: {matched} / {total} files',
  },
  'folders.newTagsStat': { ja: '新規階層タグ数', en: 'New Tags' },
  'folders.taggedFilesStat': { ja: 'タグ付け対象ファイル', en: 'Tagged Files' },
  'folders.newLinksStat': { ja: '新規タグ紐付け数', en: 'New Links' },
  'folders.fileCount': { ja: '{count} 件', en: '{count} files' },
  'folders.noSubfoldersNote': {
    ja: '※ サブフォルダ階層を持つファイルが見つかりませんでした（ベースフォルダ直下のファイルも含める場合は「ベースフォルダ名も最上位の親タグに含める」にチェックを入れてください）。',
    en: 'No files inside subfolders were found. Enable "Include root watched folder name" to tag top-level files.',
  },
  'folders.uploadDefaultsHeading': {
    ja: 'アップロード時のデフォルト保存先（共通 ＆ ファイル形式別）',
    en: 'Default Upload Destinations (General & By Type)',
  },
  'folders.uploadDefaultsDesc': {
    ja: 'iPad・PCからアップロードした際の既定保存先を指定します。画像・動画・PDFごとに別フォルダへ自動振り分けすることも可能です。',
    en: 'Choose default folders for uploads. You can optionally route images, videos, and PDFs to separate folders.',
  },
  'folders.saving': { ja: '保存中…', en: 'Saving…' },
  'folders.saveDefaultsBtn': { ja: '保存先設定を保存', en: 'Save Defaults' },
  'folders.defaultCommonLabel': {
    ja: '★ 共通デフォルト保存先（基本）',
    en: '★ Default Destination (Fallback)',
  },
  'folders.defaultPdfLabel': { ja: '📄 PDF (.pdf) の保存先', en: '📄 PDF (.pdf) Destination' },
  'folders.defaultImageLabel': {
    ja: '🖼️ 画像 (JPG/PNG/WebP/HEIC等) の保存先',
    en: '🖼️ Images (JPG/PNG/WebP/HEIC) Destination',
  },
  'folders.defaultVideoLabel': {
    ja: '🎬 動画 (MP4/MOV/MKV等) の保存先',
    en: '🎬 Videos (MP4/MOV/MKV) Destination',
  },
  'folders.followCommonOption': { ja: '(共通デフォルトに従う)', en: '(Use default destination)' },
  'folders.registeredHeading': {
    ja: '登録済みの監視フォルダ (既存フォルダ構造・ファイル名は一切変更しません)',
    en: 'Watched Folders (original structure & filenames are never modified)',
  },
  'folders.scanningProgress': {
    ja: 'スキャン中 ({done}/{total})',
    en: 'Scanning ({done}/{total})',
  },
  'folders.rescanNow': { ja: '今すぐ全フォルダを再スキャン', en: 'Rescan All Folders' },
  'folders.badgeCommonDefault': { ja: '★ 共通既定', en: '★ Default' },
  'folders.badgeImageDefault': { ja: '画像既定', en: 'Images' },
  'folders.badgeVideoDefault': { ja: '動画既定', en: 'Videos' },
  'folders.badgePdfDefault': { ja: 'PDF既定', en: 'PDF' },
  'folders.pathMapping': {
    ja: '保存パス: {rel} → 実パス: {abs}',
    en: 'Path: {rel} → {abs}',
  },
  'folders.removeWatchTitle': {
    ja: '監視リストから解除 (実ファイルは削除されません)',
    en: 'Remove from watch list (files on disk are not deleted)',
  },
  'folders.addHeading': {
    ja: '監視フォルダを追加 (外部ドライブや既存メディアフォルダも直接参照可能)',
    en: 'Add Watched Folder (external drives & existing libraries supported)',
  },
  'folders.displayNamePlaceholder': {
    ja: '表示名 (例: イラスト資料・写真ライブラリ)',
    en: 'Display name (e.g., Photo Library)',
  },
  'folders.pathPlaceholder': {
    ja: 'フォルダパス (例: D:\\MediaLibrary または /mnt/media)',
    en: 'Folder path (e.g., D:\\MediaLibrary or /mnt/media)',
  },
  'folders.addAndScanBtn': {
    ja: 'フォルダを登録してスキャン開始',
    en: 'Add Folder & Scan',
  },

  // SystemStatusTab
  'sys.uptime': { ja: '稼働時間:', en: 'Uptime:' },
  'sys.loadingValue': { ja: '取得中…', en: 'Loading…' },
  'sys.autoRefresh3s': { ja: '3秒自動更新', en: 'Auto-refresh (3s)' },
  'sys.refresh': { ja: '更新', en: 'Refresh' },
  'sys.cpuUsage': { ja: 'CPU 使用率', en: 'CPU Usage' },
  'sys.logicalCores': { ja: '{count} 論理コア', en: '{count} logical cores' },
  'sys.ramMemory': { ja: 'RAM メモリ', en: 'RAM Memory' },
  'sys.used': { ja: '使用中:', en: 'Used:' },
  'sys.free': { ja: '空き: {gb} GB', en: 'Free: {gb} GB' },
  'sys.storageHeading': {
    ja: 'ストレージ空き容量 (Node.js fs.statfs)',
    en: 'Storage Space (fs.statfs)',
  },
  'sys.storageSub': {
    ja: 'データ・監視先・システム領域',
    en: 'Data, watched libraries & system drives',
  },
  'sys.driveUsed': { ja: '使用: {gb} GB', en: 'Used: {gb} GB' },
  'sys.driveFree': { ja: '空き: {gb} GB', en: 'Free: {gb} GB' },
  'sys.driveTotal': { ja: '総計: {gb} GB', en: 'Total: {gb} GB' },
  'sys.queueHeading': {
    ja: '処理キュー・タスク進行状態',
    en: 'Processing Queues & Tasks',
  },
  'sys.totalMedia': { ja: '登録総メディア数', en: 'Total Indexed Media' },
  'sys.itemsUnit': { ja: '件', en: 'items' },
  'sys.pendingThumbs': { ja: 'サムネイル未生成キュー', en: 'Pending Thumbnails' },
  'sys.allGenerated': { ja: 'すべて生成完了', en: 'All generated' },
  'sys.scannerStatus': {
    ja: 'スキャナー (chokidar) 状態',
    en: 'File Watcher (chokidar)',
  },
  'sys.scannerActive': { ja: 'スキャン処理中…', en: 'Scanning…' },
  'sys.scannerIdle': { ja: '待機中 (アイドル)', en: 'Idle' },
  'sys.loadingStatus': {
    ja: 'システムステータスを取得中…',
    en: 'Loading system status…',
  },

  // MaintenanceHealthTab
  'maint.diagError': { ja: '診断エラー: {error}', en: 'Diagnostics error: {error}' },
  'maint.relinkFailed': {
    ja: '自動追跡修復に失敗しました',
    en: 'Auto-relink failed',
  },
  'maint.relinkSuccess': {
    ja: '✅ ファイル指紋 (SHA-256) 照合により {count} 件のリンク切れファイルを自動追跡修復しました！（タグ・星評価・メモ完全保持）',
    en: '✅ Automatically relinked {count} moved/renamed files by SHA-256 fingerprint (tags, ratings & notes preserved)!',
  },
  'maint.relinkNone': {
    ja: '監視フォルダ内をスキャンしましたが、一致するファイル指紋を持つ移動先ファイルは見つかりませんでした（未解決: {count}件）。',
    en: 'Scanned all watched folders, but no matching fingerprint was found ({count} unresolved).',
  },
  'maint.errorPrefix': { ja: 'エラー: {error}', en: 'Error: {error}' },
  'maint.cleanupFailed': {
    ja: 'クリーンアップに失敗しました',
    en: 'Cleanup failed',
  },
  'maint.cleanupDone': {
    ja: '🗑️ 実ファイルが存在しないリンク切れレコード {count} 件をDBからクリーンアップ削除しました。',
    en: '🗑️ Removed {count} missing file records from the database.',
  },
  'maint.purgeFailed': {
    ja: '孤児サムネイル削除に失敗しました',
    en: 'Failed to purge orphan thumbnails',
  },
  'maint.purgeDone': {
    ja: '🧹 孤児サムネイルキャッシュ {count} 件（合計 {bytes}）を一括パージし、NVMe SSD容量を回復しました！',
    en: '🧹 Purged {count} orphan cache files ({bytes} freed)!',
  },
  'maint.dbCleanupFailed': {
    ja: 'DB整合性クリーンアップに失敗しました',
    en: 'Database cleanup failed',
  },
  'maint.dbCleanupDone': {
    ja: '🛡️ SQLite 孤立レコード整理と WAL チェックポイント（TRUNCATE）を実行しました。',
    en: '🛡️ Cleaned orphan SQLite rows and ran WAL checkpoint (TRUNCATE).',
  },
  'maint.intro': {
    ja: 'NVMe SSD（SQLite DB・WebPサムネイルキャッシュ）と HDD（実メディアファイル）の整合性をリアルタイム診断・修復します。',
    en: 'Inspect and repair consistency between SQLite, WebP caches, and watched media files.',
  },
  'maint.checking': { ja: '診断中…', en: 'Checking…' },
  'maint.recheckBtn': { ja: '今すぐ再診断', en: 'Run Diagnostics' },
  'maint.sqliteDb': { ja: 'SQLite DB (SSD)', en: 'SQLite DB' },
  'maint.dbBody': { ja: '.sqlite 本体: {bytes}', en: '.sqlite: {bytes}' },
  'maint.orphanFileTags': {
    ja: '孤立file_tags: {count}件',
    en: 'Orphan file_tags: {count}',
  },
  'maint.dbCleaning': { ja: 'クリーンアップ中…', en: 'Cleaning…' },
  'maint.dbCleanTitle': {
    ja: '孤立レコードの削除と WAL ファイルの TRUNCATE チェックポイントを実行します',
    en: 'Delete orphan rows and run WAL TRUNCATE checkpoint',
  },
  'maint.dbCleanBtn': { ja: 'DB整合性・WAL最適化', en: 'Clean DB & Optimize WAL' },
  'maint.webpCache': { ja: 'WebP キャッシュ (SSD)', en: 'WebP Cache' },
  'maint.sheetCount': { ja: '{count} 枚', en: '{count} files' },
  'maint.thumbsLine': {
    ja: 'サムネイル: {count}件 ({bytes})',
    en: 'Thumbnails: {count} ({bytes})',
  },
  'maint.previewsLine': {
    ja: 'プレビュー: {count}件 ({bytes})',
    en: 'Previews: {count} ({bytes})',
  },
  'maint.managedMedia': { ja: '管理中メディア (HDD)', en: 'Indexed Media' },
  'maint.imagesLine': {
    ja: '🖼️ 画像: {count}件 ({bytes})',
    en: '🖼️ Images: {count} ({bytes})',
  },
  'maint.videosLine': {
    ja: '🎬 動画: {count}件 ({bytes})',
    en: '🎬 Videos: {count} ({bytes})',
  },
  'maint.trashLine': {
    ja: '🗑️ ゴミ箱: {count}件 ({bytes})',
    en: '🗑️ Trash: {count} ({bytes})',
  },
  'maint.missingHeading': {
    ja: 'Missing Files（リンク切れ検出 ＆ ファイル指紋による自動追跡修復）',
    en: 'Missing Files (Detection & Fingerprint Relink)',
  },
  'maint.missingDesc': {
    ja: 'エクスプローラー等で別フォルダへ移動・リネームされたファイルを部分SHA-256指紋（fingerprint）で追跡し、タグ・星評価・メモを失わずにパスを一括修復します。',
    en: 'Tracks moved or renamed files by partial SHA-256 fingerprint and updates paths without losing tags, ratings, or notes.',
  },
  'maint.relinking': { ja: '追跡修復中…', en: 'Relinking…' },
  'maint.relinkBtn': { ja: '🔍 自動追跡修復 (Relink)', en: '🔍 Auto-Relink' },
  'maint.deleteSelectedMissing': {
    ja: '選択 ({count}件) をDBから削除',
    en: 'Remove Selected ({count})',
  },
  'maint.missingZero': {
    ja: 'すべてのDB登録ファイル（{count} 件）の実ファイル存在が確認されました。リンク切れは 0 件です。',
    en: 'All {count} indexed files exist on disk. Zero missing files.',
  },
  'maint.toggleAll': { ja: 'すべて選択 / 解除', en: 'Select / Deselect All' },
  'maint.deleteAllMissing': {
    ja: '全 {count} 件のリンク切れレコードを一括削除',
    en: 'Remove all {count} missing records',
  },
  'maint.missingPathPrefix': { ja: '不在パス: {path}', en: 'Missing: {path}' },
  'maint.orphanHeading': {
    ja: 'Orphan Thumbnails（孤児サムネイルキャッシュの検出・一括パージ）',
    en: 'Orphan Thumbnails (Unused Cache Cleanup)',
  },
  'maint.orphanDescPrefix': {
    ja: '内に残っている、DBに対応するレコードが存在しない不要な ',
    en: 'contains unused ',
  },
  'maint.orphanDescSuffix': {
    ja: ' ファイルです。一括削除すると安全に空き容量を回復できます。',
    en: ' cache files with no matching database record. Purging them safely frees disk space.',
  },
  'maint.purging': { ja: 'パージ中…', en: 'Purging…' },
  'maint.purgeBtn': {
    ja: '🧹 孤児キャッシュを一括削除 ({bytes} 回復)',
    en: '🧹 Purge Orphan Cache (free {bytes})',
  },
  'maint.orphanZero': {
    ja: '孤児サムネイルは 0 件です。NVMe SSD のキャッシュ領域はクリーンな状態です。',
    en: 'Zero orphan thumbnails found. Cache directory is clean.',
  },
  'maint.orphanBreakdown': {
    ja: '内訳 — thumbnails: {thumbsCount}件 ({thumbsBytes}) / previews: {previewsCount}件 ({previewsBytes})',
    en: 'Breakdown — thumbnails: {thumbsCount} ({thumbsBytes}) / previews: {previewsCount} ({previewsBytes})',
  },
  'maint.samplePrefix': { ja: '検出例: {list}', en: 'Samples: {list}' },
  'maint.sampleMore': { ja: ' ...他 {count} 件', en: ' ...+{count} more' },

  // BackupsAndAuthTab
  'backup.authSaving': { ja: '保存中…', en: 'Saving…' },
  'backup.authSaved': {
    ja: '✅ パスワード認証設定を保存しました',
    en: '✅ Saved authentication settings',
  },
  'backup.authCardTitle': {
    ja: '🔐 簡易パスワード認証設定 (LAN内の別PC・iPadブラウザからのアクセス保護)',
    en: '🔐 Password Protection (secure LAN / iPad browser access)',
  },
  'backup.authEnable': { ja: 'パスワード認証を有効化', en: 'Enable password login' },
  'backup.authNewPasswordPlaceholder': {
    ja: '新しいパスワード (変更する場合のみ入力)',
    en: 'New password (leave blank to keep current)',
  },
  'backup.authHintPlaceholder': {
    ja: 'ログイン画面のヒント表示 (任意)',
    en: 'Login hint (optional)',
  },
  'backup.authUpdateBtn': { ja: '認証設定を更新', en: 'Update Auth Settings' },
  'backup.creatingMsg': { ja: 'バックアップ作成中…', en: 'Creating backup…' },
  'backup.rotatedNotice': {
    ja: ' (古いバックアップ {count} 世代を自動ローテーション削除)',
    en: ' (rotated out {count} old backup(s))',
  },
  'backup.savedMsg': {
    ja: '✅ バックアップ保存完了: {filename} ({bytes}){rotated}',
    en: '✅ Backup saved: {filename} ({bytes}){rotated}',
  },
  'backup.deletedMsg': {
    ja: '🗑️ バックアップ {filename} を削除しました',
    en: '🗑️ Deleted backup {filename}',
  },
  'backup.deleteErr': { ja: '削除エラー: {error}', en: 'Delete error: {error}' },
  'backup.failFallback': { ja: '失敗', en: 'Failed' },
  'backup.heading': {
    ja: 'SQLite 自動世代バックアップ管理（最大 {max} 世代自動保持）',
    en: 'SQLite Rotating Backups (keeps up to {max} snapshots)',
  },
  'backup.descPre': {
    ja: 'サーバー起動時・6時間ごと・手動実行時に ',
    en: 'Creates WAL-checkpointed snapshots at startup, every 6 hours, or manually in ',
  },
  'backup.descPost': {
    ja: ' へWALチェックポイント済みスナップショットを保存し、{max}世代を超えた古いバックアップは自動削除されます。',
    en: ', automatically pruning snapshots beyond {max}.',
  },
  'backup.retainedBadge': {
    ja: '保持中: {count} / {max} 世代',
    en: 'Kept: {count} / {max}',
  },
  'backup.customDestPlaceholder': {
    ja: 'カスタム保存先フォルダ (空欄で標準の data/backups/ へ世代ローテーション保存)',
    en: 'Custom destination folder (leave blank for data/backups/)',
  },
  'backup.creatingBtn': { ja: '作成中…', en: 'Creating…' },
  'backup.createBtn': { ja: '今すぐバックアップ作成', en: 'Create Backup Now' },
  'backup.listHeading': {
    ja: '保存されているバックアップ一覧 (data/backups/)',
    en: 'Saved Backups (data/backups/)',
  },
  'backup.emptyList': {
    ja: '保存されているバックアップはまだありません。「今すぐバックアップ作成」を押すと作成されます。',
    en: 'No backups yet. Click "Create Backup Now" to take your first snapshot.',
  },
  'backup.latestBadge': { ja: '最新 #1', en: 'Latest #1' },
  'backup.dateLabel': { ja: '日時: {date}', en: 'Date: {date}' },
  'backup.sizeLabel': { ja: 'サイズ: {bytes}', en: 'Size: {bytes}' },
  'backup.deleteTitle': { ja: 'このバックアップ世代を削除', en: 'Delete this backup' },
  'backup.restoreTitle': {
    ja: '復元手順（サーバー停止後に差し替え）',
    en: 'Restore Procedure (stop server first)',
  },
  'backup.restoreStep1Prefix': {
    ja: 'まず ',
    en: 'Run ',
  },
  'backup.restoreStep1': {
    ja: ' 等でサーバーを完全停止する',
    en: ' (or equivalent) to stop the server completely',
  },
  'backup.restoreStep2': {
    ja: ' を退避または削除する',
    en: ' — move aside or delete',
  },
  'backup.restoreStep3Mid': {
    ja: ' の対象ファイルを ',
    en: ': copy your chosen backup file to ',
  },
  'backup.restoreStep3End': {
    ja: ' にコピーして再起動する',
    en: ' and restart the server',
  },
  'backup.lanAuthHeading': {
    ja: 'LAN / iPad アクセス保護設定',
    en: 'LAN / iPad Access Security',
  },

  // UploadModal
  'upload.titleProgress': { ja: 'アップロード進捗', en: 'Upload Progress' },
  'upload.titleDropped': {
    ja: 'ドロップしたファイルのアップロード',
    en: 'Upload Dropped Files',
  },
  'upload.titleAdd': { ja: 'メディアを追加', en: 'Add Media' },
  'upload.tabAdd': { ja: 'ファイル追加', en: 'Add Files' },
  'upload.tabProgress': { ja: '進捗 ({done}/{total})', en: 'Progress ({done}/{total})' },
  'upload.closeBgTitle': {
    ja: 'ウィンドウを閉じる（アップロードはバックグラウンドで継続します）',
    en: 'Close window (uploads continue in background)',
  },
  'upload.checkTagsHeading': {
    ja: '付与タグを確認してください',
    en: 'Please verify tags to assign',
  },
  'upload.dropPrompt': {
    ja: 'クリックまたはドラッグ＆ドロップで追加',
    en: 'Click or drag & drop files here',
  },
  'upload.dropHint': {
    ja: '画像 / 動画 / PDF（複数選択可）',
    en: 'Images / Videos / PDFs (multi-select supported)',
  },
  'upload.selectedFilesCount': {
    ja: '{count} 件選択中（クリック/ドロップで追加）',
    en: '{count} selected (click or drop to add more)',
  },
  'upload.clear': { ja: 'クリア', en: 'Clear' },
  'upload.moreFiles': { ja: '+他 {count} 件', en: '+{count} more' },
  'upload.destinationLabel': { ja: '保存先', en: 'Destination' },
  'upload.autoDestOption': {
    ja: '自動（既定: {name}）',
    en: 'Auto (default: {name})',
  },
  'upload.pdfRouteHintPre': { ja: 'PDF は ', en: 'PDFs will be saved to ' },
  'upload.pdfRouteHintPost': { ja: ' へ自動振り分け', en: '' },
  'upload.pdfMetaHeading': {
    ja: 'PDF 本棚メタ情報（任意）',
    en: 'PDF Bookshelf Metadata (optional)',
  },
  'upload.pdfMetaSeqHint': { ja: '巻数は連番付与', en: 'Volumes auto-numbered' },
  'upload.author': { ja: '作者', en: 'Author' },
  'upload.sourceWork': { ja: '原作', en: 'Source' },
  'upload.series': { ja: 'シリーズ', en: 'Series' },
  'upload.volumePlaceholder': { ja: '巻数 (例: 1)', en: 'Vol. (e.g., 1)' },
  'upload.tagsToAssign': {
    ja: '付与するタグ ({count}件)',
    en: 'Tags to assign ({count})',
  },
  'upload.addParentsTitle': {
    ja: '選択中タグの親階層タグも直接付与します',
    en: 'Also attach parent tags for selected tags',
  },
  'upload.addParentsBtn': { ja: '+ 親タグも付与', en: '+ Add Parents' },
  'upload.noTagsSelected': {
    ja: '未選択（未タグとして登録されます）',
    en: 'None selected (will be imported untagged)',
  },
  'upload.removeTagTitle': { ja: 'このタグを外す', en: 'Remove tag' },
  'upload.removeTagAria': { ja: '{name}を外す', en: 'Remove {name}' },
  'upload.pickerTitle': {
    ja: 'タグリストから選択（タップでON/OFF）',
    en: 'Select from tag tree (tap to toggle)',
  },
  'upload.addMoreFiles': { ja: 'さらにファイルを追加', en: 'Add More Files' },
  'upload.closeAndContinueBg': {
    ja: '閉じてバックグラウンドで続ける',
    en: 'Close & Continue in Background',
  },
  'upload.closeShortBg': { ja: '閉じて続ける', en: 'Hide' },
  'upload.submitBtn': {
    ja: 'アップロード ({count}件)',
    en: 'Upload ({count})',
  },
  'upload.orderHeading': {
    ja: 'アップロード順',
    en: 'Upload Order',
  },
  'upload.orderDateAsc': {
    ja: '更新日時順（古→新）',
    en: 'Date (Oldest → Newest)',
  },
  'upload.orderNameAsc': {
    ja: '名前順（1→10）',
    en: 'Name (1→10)',
  },
  'upload.orderDateDesc': {
    ja: '更新日時逆順（新→古）',
    en: 'Date (Newest → Oldest)',
  },
  'upload.orderNameDesc': {
    ja: '名前逆順（10→1）',
    en: 'Name (10→1)',
  },
  'upload.orderOriginal': {
    ja: '選択順のまま',
    en: 'Selection order',
  },
  'upload.stabilizeTsLabel': {
    ja: '連番・順序を維持して日時を補正（同日時・EXIF混在対策）',
    en: 'Preserve sequence with stepped timestamps (prevents same-time / EXIF scramble)',
  },
  'upload.tsDirAsc': {
    ja: '古い→新しい（通常）',
    en: 'Oldest → Newest',
  },
  'upload.tsDirDesc': {
    ja: '新しい順で 1→10 表示',
    en: 'Newest-first: 1→10',
  },

  // BookMetaModal
  'bookMeta.saveFailed': {
    ja: '書誌情報の保存に失敗しました',
    en: 'Failed to save book metadata',
  },
  'bookMeta.title': {
    ja: '本棚メタデータ・巻数設定（{count} 件選択）',
    en: 'Bookshelf Metadata & Volumes ({count} selected)',
  },
  'bookMeta.multiHint': {
    ja: '※ 複数選択時は既存値保護のため、入力した項目（またはチェックをONにした項目）のみが一括更新されます。未変更項目はそのまま維持されます。',
    en: 'When multiple items are selected, only checked/edited fields are updated. Existing values remain untouched otherwise.',
  },
  'bookMeta.authorLabel': { ja: '作者', en: 'Author' },
  'bookMeta.sourceLabel': { ja: '原作', en: 'Source / Fandom' },
  'bookMeta.seriesLabel': { ja: '作品シリーズ', en: 'Series' },
  'bookMeta.authorPlaceholder': {
    ja: '例: 山田太郎 / サークル名',
    en: 'e.g., Author or Studio',
  },
  'bookMeta.sourcePlaceholder': {
    ja: '例: オリジナル / 原作タイトル',
    en: 'e.g., Original / Franchise',
  },
  'bookMeta.seriesPlaceholder': { ja: '例: シリーズ名', en: 'e.g., Series Title' },
  'bookMeta.badgeUpdate': { ja: '更新', en: 'Update' },
  'bookMeta.badgeKeep': { ja: '維持', en: 'Keep' },
  'bookMeta.applyFieldTitle': {
    ja: '{label}を一括更新対象にする',
    en: 'Include {label} in batch update',
  },
  'bookMeta.mixedPlaceholder': {
    ja: '混在（変更しない場合は空欄/維持）',
    en: 'Mixed (leave blank to keep)',
  },
  'bookMeta.volumesHeading': {
    ja: '何巻目（巻数）をファイルごとに設定',
    en: 'Volume Numbers (per file)',
  },
  'bookMeta.startLabel': { ja: '開始:', en: 'Start:' },
  'bookMeta.seqAssignBtn': { ja: '1, 2, 3… 連番付与', en: 'Number 1, 2, 3…' },
  'bookMeta.extractBtn': { ja: 'ファイル名から推測', en: 'Detect from Filename' },
  'bookMeta.unset': { ja: '未設定', en: 'Unset' },
  'bookMeta.saving': { ja: '保存中…', en: 'Saving…' },
  'bookMeta.saveBtn': { ja: '保存して本棚に反映', en: 'Save to Bookshelf' },

  // StackManagerModal
  'stackMgr.fetchFailed': {
    ja: 'スタック情報の取得に失敗しました',
    en: 'Failed to load stack files',
  },
  'stackMgr.coverFailed': {
    ja: '代表カバーの設定に失敗しました',
    en: 'Failed to set cover image',
  },
  'stackMgr.removeConfirmLast': {
    ja: 'このメディアを除外すると残り1枚になるため、スタックは自動解散されます。よろしいですか？',
    en: 'Removing this item leaves only 1 file, so the stack will be dissolved. Continue?',
  },
  'stackMgr.removeFailed': {
    ja: 'スタックからの除外に失敗しました',
    en: 'Failed to remove item from stack',
  },
  'stackMgr.dissolveConfirm': {
    ja: 'スタック（{count}枚）を解散しますか？\n（各画像ファイル自体は削除されず、単独のメディアに戻ります）',
    en: 'Dissolve this stack ({count} items)?\n(Original files are kept as standalone media.)',
  },
  'stackMgr.dissolveFailed': {
    ja: 'スタックの解散に失敗しました',
    en: 'Failed to dissolve stack',
  },
  'stackMgr.title': {
    ja: '差分・シリーズ スタック管理',
    en: 'Stack Manager',
  },
  'stackMgr.countBadge': { ja: '{count} 枚', en: '{count} items' },
  'stackMgr.subtitle': {
    ja: '画像の左下にある ← → ボタン またはドラッグで順番（ページ・差分順）を入れ替えできます',
    en: 'Drag cards or use the ← / → buttons to reorder pages and variants',
  },
  'stackMgr.layoutSingleTitle': { ja: '縦スクロール大画面形式', en: 'Single-column large view' },
  'stackMgr.layoutSingle': { ja: '縦スクロール', en: 'Single' },
  'stackMgr.layoutGridTitle': { ja: 'グリッド一覧形式', en: 'Two-column grid view' },
  'stackMgr.layoutGrid': { ja: '2列グリッド', en: 'Grid' },
  'stackMgr.batchSortLabel': { ja: '一括並べ替え:', en: 'Quick sort:' },
  'stackMgr.reverseTitle': {
    ja: '現在の並び順を丸ごと反転（1番目を最後尾へ、最後尾を先頭へ）',
    en: 'Reverse current order',
  },
  'stackMgr.reverseBtn': { ja: '⇅ 逆順に反転', en: '⇅ Reverse' },
  'stackMgr.nameAscTitle': {
    ja: '連番ファイル名 (p01 → p02 → p10 / 1 → 2 → 3) の自然順で並べ替え',
    en: 'Sort naturally by filename (1 → 2 → 10)',
  },
  'stackMgr.nameAscBtn': { ja: '🔤 名前昇順 (1→9)', en: '🔤 Name (1→9)' },
  'stackMgr.dateAscTitle': {
    ja: '撮影・登録日時が古い順（初期ラフや第1話順）で並べ替え',
    en: 'Sort oldest first',
  },
  'stackMgr.dateAscBtn': { ja: '古い順 (登録順)', en: 'Oldest First' },
  'stackMgr.dateDescTitle': {
    ja: '撮影・登録日時が新しい順で並べ替え',
    en: 'Sort newest first',
  },
  'stackMgr.dateDescBtn': { ja: '新しい順', en: 'Newest First' },
  'stackMgr.autoSavedHint': { ja: '※並び替えは即時保存されます', en: 'Changes save automatically' },
  'stackMgr.loading': { ja: 'スタック情報を読み込み中…', en: 'Loading stack…' },
  'stackMgr.empty': {
    ja: 'スタックされたメディアが存在しません',
    en: 'No items in this stack',
  },
  'stackMgr.zoomTitle': { ja: 'クリックで拡大プレビュー', en: 'Click to open preview' },
  'stackMgr.unstackTitle': { ja: 'この画像をスタックから外す', en: 'Remove from stack' },
  'stackMgr.prevTitle': { ja: '前に移動 (←)', en: 'Move earlier (←)' },
  'stackMgr.nextTitle': { ja: '次に移動 (→)', en: 'Move later (→)' },
  'stackMgr.setCoverTitle': {
    ja: 'この画像を一覧の代表カバーにする',
    en: 'Set as stack cover in gallery',
  },
  'stackMgr.setCoverBtn': { ja: '代表にする', en: 'Set Cover' },
  'stackMgr.coverShort': { ja: '代表', en: 'Cover' },
  'stackMgr.lightboxPreviewTitle': {
    ja: 'Lightboxで拡大プレビュー',
    en: 'Open in Lightbox',
  },
  'stackMgr.dissolveTitle': {
    ja: 'スタックグループを解散し、各メディアを通常の一覧表示に戻します',
    en: 'Dissolve this stack and show all items individually',
  },
  'stackMgr.dissolveBtn': { ja: 'スタックを解散（全解除）', en: 'Dissolve Stack' },
  'stackMgr.setFirstCoverTitle': {
    ja: '先頭の画像（#1）を一覧の代表カバーに指定します',
    en: 'Set item #1 as the cover image',
  },
  'stackMgr.setFirstCoverBtn': { ja: '先頭(#1)を代表にする', en: 'Set #1 as Cover' },
  'stackMgr.done': { ja: '完了', en: 'Done' },

  // DuplicateResolverModal
  'dup.confirmPurgeModel': {
    ja: '非アクティブなモデル「{label}」のベクトルデータをDBから削除しますか？',
    en: 'Delete stored embeddings for inactive model "{label}"?',
  },
  'dup.zoomCompareTitle': {
    ja: 'クリックして拡大・切り替え比較',
    en: 'Click to inspect & toggle A/B',
  },
  'dup.zoomCompareBadge': { ja: '拡大比較', en: 'Compare' },
  'dup.recommended': { ja: 'キープ推奨', en: 'Recommended' },
  'dup.resolution': { ja: '解像度:', en: 'Resolution:' },
  'dup.size': { ja: '容量:', en: 'Size:' },
  'dup.date': { ja: '日時:', en: 'Date:' },
  'dup.unhashed': { ja: '未解析', en: 'Pending' },
  'dup.tagsCount': { ja: '付与タグ ({count}):', en: 'Tags ({count}):' },
  'dup.noTags': { ja: 'タグなし', en: 'No tags' },
  'dup.keepAndMergeBtn': { ja: 'こちらを残しタグ統合', en: 'Keep & Merge Tags' },
  'dup.trashThisOnlyTitle': { ja: 'この画像のみゴミ箱へ', en: 'Move only this item to Trash' },
  'dup.titleShort': { ja: '重複・類似選別', en: 'Duplicates' },
  'dup.titleFull': { ja: '重複・類似画像の選別リスト', en: 'Duplicate & Similar Media Review' },
  'dup.detectedPrefix': { ja: '検出: ', en: 'Found: ' },
  'dup.pairsUnit': { ja: ' ペア', en: ' pairs' },
  'dup.itemsShort': { ja: '件', en: '' },
  'dup.toolsToggleTitle': {
    ja: '診断統計・AIインデックス設定パネルを開閉',
    en: 'Toggle diagnostics & AI index controls',
  },
  'dup.toolsBtn': { ja: '詳細・AI', en: 'Details / AI' },
  'dup.rescan': { ja: '再スキャン', en: 'Rescan' },
  'dup.modeHashFull': {
    ja: 'Hash検出 (pHash・完全一致)',
    en: 'Hash (Exact / pHash)',
  },
  'dup.modeDateShort': { ja: '日時', en: 'Date' },
  'dup.modeDateFull': { ja: '日時検出 (iCloud等)', en: 'Date & Basename' },
  'dup.modeAll': { ja: 'すべて', en: 'All' },
  'dup.hashOnlyTitle': { ja: 'Hash検出時のみ有効', en: 'Only applies to hash mode' },
  'dup.hashSensTitle': {
    ja: 'pHash類似度の許容ビット数',
    en: 'Maximum pHash Hamming distance',
  },
  'dup.hashSensLabel': { ja: 'Hash感度:', en: 'Sensitivity:' },
  'dup.sens0': { ja: '完全一致のみ (0 bit)', en: 'Exact only (0 bit)' },
  'dup.sens4': { ja: '高精度 (〜4 bit)', en: 'High (≤4 bit)' },
  'dup.sens6': { ja: '標準 (〜6 bit)', en: 'Standard (≤6 bit)' },
  'dup.sens10': { ja: '類似含む (〜10 bit)', en: 'Similar (≤10 bit)' },
  'dup.sens14': { ja: '広域類似 (〜14 bit)', en: 'Broad (≤14 bit)' },
  'dup.computingProgress': {
    ja: '解析中 (残り {count})…',
    en: 'Hashing ({count} left)…',
  },
  'dup.computeAllBtn': { ja: '全件解析 ({count}件)', en: 'Hash All ({count})' },
  'dup.diagHashed': { ja: '解析済:', en: 'Hashed:' },
  'dup.diagExact': { ja: '完全一致:', en: 'Exact:' },
  'dup.diagPhash': { ja: 'pHash類似:', en: 'pHash:' },
  'dup.diagDate': { ja: '日時・ベース名:', en: 'Date/name:' },
  'dup.ignoreNote': {
    ja: '※「重複ではない」を押すと次回以降リストから除外されます',
    en: 'Ignored pairs stay hidden in future scans',
  },
  'dup.aiIndexTitle': { ja: 'AI構図・絵柄インデックス (CLIP)', en: 'AI Similarity Index (CLIP)' },
  'dup.stopping': { ja: '停止処理中…', en: 'Stopping…' },
  'dup.autoLowLoad': { ja: '自動・省負荷実行中', en: 'Auto low-load running' },
  'dup.bgRunning': { ja: 'バックグラウンド実行中', en: 'Running in background' },
  'dup.checking': { ja: '確認中…', en: 'Checking…' },
  'dup.computedLabel': { ja: '計算済:', en: 'Indexed:' },
  'dup.speedUnit': { ja: '({speed} 枚/秒)', en: '({speed} img/s)' },
  'dup.aiProgressAria': { ja: 'CLIP AIベクトル計算の進捗', en: 'AI embedding progress' },
  'dup.autoMaintainTitle': {
    ja: 'スキャン・アップロード・画像回転後や一定周期（10分おき）に、GPU負荷と温度を抑えた省負荷モード（待機180ms・1回最大400件）で未解析画像を自動インデックス化します',
    en: 'Automatically indexes new images in low-load background batches after scans/uploads and every 10 minutes',
  },
  'dup.autoMaintain': { ja: '自動維持 (省負荷)', en: 'Auto-index (low load)' },
  'dup.stopTitle': {
    ja: 'サーバー側でGPU解析がバックグラウンド実行中です。クリックで安全に一時停止できます（モーダルを閉じても処理は継続します）',
    en: 'Indexing is running on the server. Click to pause safely (continues even if you close this modal).',
  },
  'dup.startTitle': {
    ja: 'SSD上のWebPサムネイルのみを使用してCLIPベクトルを一括計算します（原本HDD非アクセス・モーダルを閉じても継続）',
    en: 'Computes CLIP embeddings from WebP thumbnails only (never touches original media files).',
  },
  'dup.stoppingShort': { ja: '停止中…', en: 'Stopping…' },
  'dup.pauseRemaining': {
    ja: '解析中・一時停止 (残り {count}件)',
    en: 'Pause ({count} left)',
  },
  'dup.startEmbed': {
    ja: 'AIベクトル一括解析 ({count}件)',
    en: 'Index AI Vectors ({count})',
  },
  'dup.allEmbedded': { ja: '全画像AIベクトル解析完了', en: 'All images indexed' },
  'dup.searchModelLabel': { ja: '検索モデル:', en: 'Active model:' },
  'dup.siglipBackfillStop': { ja: 'SigLIP 2 構築停止', en: 'Stop SigLIP 2' },
  'dup.siglipBackfillStart': { ja: 'SigLIP 2 裏で事前構築', en: 'Prebuild SigLIP 2' },
  'dup.switchToClipTitle': {
    ja: '検索エンジンを CLIP 512d に切り替えます',
    en: 'Switch search engine back to CLIP (512d)',
  },
  'dup.switchToSiglipTitle': {
    ja: '検索エンジンを多言語 SigLIP 2 (768d) に切り替えます',
    en: 'Switch search engine to multilingual SigLIP 2 (768d)',
  },
  'dup.switchToClip': { ja: 'CLIP に戻す', en: 'Use CLIP' },
  'dup.switchToSiglip': { ja: 'SigLIP 2 に切替', en: 'Use SigLIP 2' },
  'dup.purgeOldModelTitle': {
    ja: '非アクティブなモデルのベクトルを削除して容量を解放します',
    en: 'Delete embeddings for the inactive model to free disk space',
  },
  'dup.purgeOldModel': { ja: '旧モデル削除', en: 'Purge Old' },
  'dup.scanningPairs': { ja: '重複・類似ペアを走査中…', en: 'Scanning duplicate pairs…' },
  'dup.noPairs': {
    ja: '現在未処理の重複・類似画像ペアはありません！',
    en: 'No pending duplicate or similar pairs!',
  },
  'dup.exactMatch': { ja: '完全一致', en: 'Exact match' },
  'dup.distanceBits': { ja: '差異: {bits} bit', en: 'Diff: {bits} bit' },
  'dup.notDuplicateShort': { ja: '重複ではない', en: 'Not duplicate' },
  'dup.notDuplicateFull': { ja: '重複ではない (無視)', en: 'Not duplicate (ignore)' },
  'dup.viewingA': { ja: '表示中: 画像 A (キープ推奨)', en: 'Viewing: A (Recommended)' },
  'dup.viewingB': { ja: '表示中: 画像 B', en: 'Viewing: B' },
  'dup.imageA': { ja: '◀ A画像', en: '◀ Image A' },
  'dup.imageB': { ja: 'B画像 ▶', en: 'Image B ▶' },
  'dup.toggleHint': {
    ja: 'クリックまたは左右キーでA/B切り替え',
    en: 'Click or press arrow keys to toggle A/B',
  },
  'dup.showATitle': { ja: 'A画像を表示 (←)', en: 'Show Image A (←)' },
  'dup.showBTitle': { ja: 'B画像を表示 (→)', en: 'Show Image B (→)' },
  'dup.kbdHintPre': {
    ja: '※ 画面クリックまたはキーボードの ',
    en: 'Click image or press ',
  },
  'dup.kbdHintPost': { ja: ' で瞬時切り替え', en: ' to toggle A/B instantly' },
  'dup.keepCurrentAndMerge': {
    ja: '表示中の画像（{side}）を残しタグ統合',
    en: 'Keep {side} & Merge Tags',
  },

  // GhostRecordResolverModal
  'ghost.fetchFailed': {
    ja: 'ゴーストデータの取得に失敗しました: {error}',
    en: 'Failed to load missing records: {error}',
  },
  'ghost.mergedSuccess': {
    ja: 'ゴースト #{ghostId} ({ghostName}) のタグを 実体 #{targetId} ({targetName}) へ統合しました',
    en: 'Merged tags from missing #{ghostId} ({ghostName}) into #{targetId} ({targetName})',
  },
  'ghost.deletedSuccess': {
    ja: 'ゴースト #{ghostId} ({ghostName}) を削除しました',
    en: 'Deleted missing record #{ghostId} ({ghostName})',
  },
  'ghost.unknownError': {
    ja: '不明なエラーが発生しました',
    en: 'An unknown error occurred',
  },
  'ghost.actionFailed': {
    ja: '処理に失敗しました: {error}',
    en: 'Action failed: {error}',
  },
  'ghost.title': {
    ja: 'ゴースト修復ツール（手動ペア選択・統合）',
    en: 'Missing Record Repair (Manual Tag Transfer)',
  },
  'ghost.rescanTitle': { ja: 'データを再スキャン', en: 'Rescan records' },
  'ghost.step1Heading': {
    ja: '① 削除・修復するゴーストを選択 ({count}件)',
    en: '1. Select missing record ({count})',
  },
  'ghost.clickToSelect': { ja: 'クリックで選択', en: 'Click to select' },
  'ghost.scanning': { ja: 'スキャン中…', en: 'Scanning…' },
  'ghost.empty': {
    ja: 'ゴーストレコードはありません（すべて正常です）',
    en: 'No missing records found (library is healthy)',
  },
  'ghost.missingBadge': { ja: '実体なし', en: 'Missing' },
  'ghost.origNamePrefix': { ja: '元名: {name}', en: 'Original: {name}' },
  'ghost.step2Heading': {
    ja: '② タグを引き継ぐ実体画像を選択 ({count}件表示)',
    en: '2. Select target existing file ({count})',
  },
  'ghost.searchPlaceholder': { ja: 'ID またはファイル名…', en: 'ID or filename…' },
  'ghost.clearSearch': { ja: '検索クリア', en: 'Clear search' },
  'ghost.loadingValid': {
    ja: '実体画像を読み込み中…',
    en: 'Loading existing files…',
  },
  'ghost.noValidMatch': {
    ja: '該当する実体ファイルが見つかりません',
    en: 'No matching files found',
  },
  'ghost.noValidFiles': {
    ja: '実体ファイルがありません',
    en: 'No existing files available',
  },
  'ghost.footerGhost': {
    ja: 'ゴースト #{id} ({count}タグ)',
    en: 'Missing #{id} ({count} tags)',
  },
  'ghost.footerTarget': {
    ja: '実体 #{id} ({name})',
    en: 'Target #{id} ({name})',
  },
  'ghost.footerSelectTarget': {
    ja: '（右側で統合先の実体を選択してください）',
    en: '(Select a target file on the right)',
  },
  'ghost.footerSelectGhost': {
    ja: '左側から対象のゴーストを選択してください',
    en: 'Select a missing record on the left',
  },
  'ghost.mergeBtn': { ja: 'タグを引き継いで統合', en: 'Transfer Tags & Merge' },
  'ghost.deleteOnlyBtn': { ja: '選択ゴーストのみ削除', en: 'Delete Record Only' },

  // UiSandbox
  'sandbox.backToApp': { ja: 'アプリに戻る', en: 'Back to App' },
  'sandbox.badge': {
    ja: 'プライバシー保護モード (UI Sandbox)',
    en: 'Privacy-Safe Mode (UI Sandbox)',
  },
  'sandbox.subtitle': {
    ja: '実データ非接続・目に優しいパステルダミーで安全にスクショ撮影可能',
    en: 'No real data loaded — safe pastel placeholders for screenshots & testing',
  },
  'sandbox.aspect': { ja: '縦横比', en: 'Aspect' },
  'sandbox.square': { ja: '正方形', en: 'Square' },
  'sandbox.colsOption': { ja: '{count} 列', en: '{count} cols' },
  'sandbox.reordering': { ja: '並び替え中', en: 'Reordering' },
  'sandbox.reorder': { ja: '並び替え', en: 'Reorder' },
  'sandbox.selectCount': { ja: '選択 ({count})', en: 'Select ({count})' },
  'sandbox.regenerateTitle': { ja: 'アイテムを再生成', en: 'Regenerate mock items' },
  'sandbox.closeEsc': { ja: '閉じる (ESC)', en: 'Close (ESC)' },
} as const satisfies Record<string, { ja: string; en: string }>;
