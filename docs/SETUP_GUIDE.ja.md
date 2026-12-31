# Archivolt 初回セットアップガイド

最終更新：2027-01-01  
対象：Windows / macOS / Linux（Node.js 20 以上）

手元の写真・動画・PDF をローカル環境で快適に閲覧・整理できるようになるまでの手順です。

---

## Step 1. 事前準備

1. **Node.js 20 以上**（LTS の Node 22 推奨）— [nodejs.org](https://nodejs.org/)
2. **FFmpeg** *（任意・推奨）* — 動画のサムネイル・プレビュー生成および任意 H.264 変換に使います。`ffmpeg` コマンドに `PATH` が通っていれば自動で認識されます。

---

## Step 2. 取得・ビルド・起動

```bash
git clone https://github.com/mannjyuunonaka/archivolt.git
cd archivolt/app
npm install
npm run build
npm start
```

起動後、ブラウザで `http://localhost:3000` を開きます。

> **ビルドと実行構成**：`npm run build` で Vite クライアント（`dist/`）と esbuild サーバー＆各 Worker（`dist-server/`）を一括ビルドし、`npm start` は `node dist-server/index.js` を単一プロセスで高速起動します。
>
> **ポート・保存先・言語を変更したい場合**：`npm start` 実行前に環境変数 `PORT`、`ARCHIVOLT_DATA_DIR`、`ARCHIVOLT_MEDIA_DIR`、`ARCHIVOLT_LOCALE`（`en` / `ja`）を指定できます。Web UI 上からもいつでも英語／日本語を即時切り替え可能です。

---

## Step 3. 初回セキュリティ設定（ロック画面）

初回起動時に `localhost` 上でセキュリティ設定画面が表示されます（後からいつでも設定画面で変更できます）。

- **自宅 PC だけで使う場合**：「パスワードなしで開始」を選択すると、次回からそのまま開けます。
- **スマホ・タブレットからも接続する場合（推奨）**：ログインパスワードを設定しておくと、同じネットワーク上の第三者からのアクセスを防げます。

---

## Step 4. メディアフォルダを登録する（完全非破壊）

Archivolt は**完全非破壊設計**です。普段使っている写真・動画・PDF フォルダや外付け HDD をそのまま登録しても、元のファイルが勝手に移動・リネーム・改変されることはありません。

1. 左サイドバーの **「保守・フォルダ」**（またはヘッダーのフォルダ設定アイコン）を開きます。
2. 読み込みたいフォルダのパス（例：`D:\Photos`、`E:\PDF_Books`）を追加します。
   - 外付け HDD / SSD のフォルダや、複数フォルダの登録にも対応しています。
3. 追加すると自動でバックグラウンドスキャンが始まり、サムネイルが生成されたファイルから順番に一覧へ表示されます。

> **外付け HDD を使う場合の安心ポイント**  
> 外付けドライブを取り外した状態で Archivolt を起動しても、オフライン保護機能により登録済みのタグや本棚データは消えません。再接続すればそのまま閲覧できます。

---

## Step 5. スマホ・タブレットから閲覧する

PC で Archivolt を起動したまま、同じネットワーク上のスマホ・タブレットのブラウザからそのまま閲覧・ダウンロードできます（専用アプリ不要）。

### 自宅 Wi-Fi（LAN）で繋ぐ場合
1. 起動時のターミナルに表示される `Mobile / LAN` の URL（例：`http://192.168.0.10:3000`）を確認します。
2. スマホ・タブレットのブラウザでその URL を開きます。
   - OS のファイアウォール確認画面が出た場合は「プライベートネットワーク」を許可してください。

### 外出先から安全に繋ぐ場合（Tailscale 推奨）
1. PC とスマホ・タブレットの両方に [Tailscale](https://tailscale.com/)（無料プランあり）を入れて同じアカウントでログインします。
2. Tailscale 上の PC アドレス（例：`http://100.x.x.x:3000`）をスマホ・タブレットのブラウザで開けば、外出先からでも安全に自宅ライブラリへアクセスできます。

---

## Step 6. ローカル AI 検索・自動タグ機能を使う場合（任意）

AI モデルを配置しなくても、ギャラリー・階層タグ・本棚・重複整理などの基本機能はすべてそのまま動作します。ローカル AI 機能を使いたい場合のみ、以下を設定してください。

1. `<ARCHIVOLT_DATA_DIR>/models/`（既定：`<repo>/data/models/`）配下に ONNX モデルファイルを配置します：
   - **CLIP ViT-B/32（512次元）**：`models/clip-vit-base-patch32/vision_model.onnx`（＋テキストモデル／トークナイザー）
   - **SigLIP 2 Base-384 多言語（768次元）**：`models/siglip2-base-patch16-384/vision_model.onnx`、`text_model.onnx`、`tokenizer.json`
   - **WD-EVA02-Large-Tagger v3**：`models/wd-eva02-large-tagger-v3/model.onnx`、`selected_tags.csv`
2. 左サイドバーまたはヘッダーの **「AI Hub / AI分析」**（または設定モーダル → **AI分析タブ**）から使用モデルの切替・事前計算・WD 相関学習の再構築・**レビューキュー**／**未設定ファセット監査**を利用できます。
3. ONNX Runtime により、対応 GPU（Windows では **DirectML**、CUDA 環境では **CUDA**）が自動選択され、GPU がない環境でも **CPU** にフォールバックしてローカル完結で動作します。アイドル時は `ARCHIVOLT_AI_WORKER_IDLE_MS`（既定 5 分）で AI Worker を自動解放して GPU/RAM を節約します。

---

## Step 7. アップデート方法

```bash
cd archivolt
git pull
cd app
npm install
npm run build
npm start
```

`data/`（または `ARCHIVOLT_DATA_DIR`）内の SQLite DB・タグ・スマートリスト・サムネイルはそのまま引き継がれます。

> **オフライン UI サンドボックス**：開発・デザイン確認向けに `http://localhost:3000/sandbox` を開くと、実ライブラリや API に一切アクセスしない 100% モックデータ上で仮想グリッド・AI UX・60-30-10 デザイントークン・EN/JA 切替を確認できます。

---

### 困ったときは
- **FAQ・既知の問題**：[FAQ.ja.md](./FAQ.ja.md)
- **不具合報告・改善提案**：[GitHub Issues](https://github.com/mannjyuunonaka/archivolt/issues)
