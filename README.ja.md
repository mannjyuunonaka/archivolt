# Archivolt (v1.0)

[English](./README.md) | **日本語** | [初回セットアップガイド](./docs/SETUP_GUIDE.ja.md) | [FAQ・既知の問題](./docs/FAQ.ja.md)

**Archivolt** は、React・TypeScript・Express・SQLite・FFmpeg・ローカル ONNX Runtime AI で構築された、完全ローカル完結・非破壊型のメディア＆PDFアーカイブサーバーです。

お手持ちの PC や余っているノート PC を自分専用のメディア母艦に変え、クラウド課金・容量制限・BAN リスク・アップロード待ちから解放された環境で、PC・スマホ・タブレット（LAN / Tailscale 経由）から数万件の写真・動画・アニメーション・PDF を軽快に閲覧・整理できます。

> **エディション:** **Archivolt v1.0 — 完全版オープンソース（`AGPL-3.0-or-later`）**  
> 本リポジトリには、高速仮想グリッド・階層タグ・スマートリスト・一括 ZIP ダウンロード・PDF 本棚＆ページ編集・重複整理アシスタント・ローカル GPU/CPU AI 検索＆自動タグ提案を含む**全機能**が制限なしで含まれています。

---

## スクリーンショット

| ギャラリー ＆ 階層タグツリー | 2 カラムアップロード ＆ タグ選択 |
| :---: | :---: |
| ![Gallery View](./docs/screenshots/01-gallery-desktop.png) | ![Upload Modal](./docs/screenshots/02-upload-modal.png) |

| タグ管理リスト ＆ 階層エディタ | ライトボックス ＆ タグ同期パネル |
| :---: | :---: |
| ![Tag Manager](./docs/screenshots/03-tag-manager.png) | ![Lightbox View](./docs/screenshots/04-lightbox.png) |

---

## 主な機能（全機能オープンソース）

- **完全非破壊のフォルダ監視 ＆ オフライン保護**：既存フォルダや外付け HDD をそのまま監視（OS 標準の再帰 `fs.watch`・監視ルートごとに 1 ハンドル）し、元ファイルを勝手に移動・リネーム・改変しません。外付けドライブ未接続時に起動しても、登録済みのタグや本棚メタデータが消えない保護機能を搭載。
- **高速仮想スクロール**：数万件規模のライブラリでも 60fps で軽快に動くグリッド（`@tanstack/react-virtual`）、正方形／元比率切替、スタック（差分・シリーズまとめ）、ドラッグによる手動並び替えに対応。
- **階層タグ ＆ スマートリスト**：親子階層を持つタグツリー（先祖自動整理・子孫包含検索）、分類見出し、タグアバター、タグ統合、検索条件を保存できるスマートリストを搭載。
- **単体 ＆ 一括 ZIP ダウンロード**：ライトボックスや一括選択トレイから元ファイルをそのままダウンロード可能。複数ファイル選択時はストリーミング ZIP でまとめて取得できます。
- **スマホ・タブレット最適化ライトボックス**：スワイプ切替、スマホ長押し複数選択、動画の HTTP Range ストリーミング（NVENC H.264 任意変換・4分割ダブルタップ ±10 秒シーク）、タグ同期インスペクターに対応。
- **PDF 本棚モード ＆ PDF ページ編集**：著者・原作・シリーズ・巻数ごとの本棚整理、単ページ／見開きビューアに加え、PDF のページ並び替え・不要ページ削除に対応。
- **重複・類似メディア整理アシスタント**：完全一致（SHA-256）、撮影日時一致、視覚的類似（`pHash`）で重複候補を抽出し、見比べながら安全に整理できます。
- **完全ローカル AI 検索 ＆ タグ提案（任意機能）**：外部 API への送信ゼロで、お使いの GPU（DirectML / CUDA）または CPU 上で動作します。
  - 自然言語検索・AI 類似画像検索（**CLIP ViT-B/32** / 多言語 **SigLIP 2 Base-384**）
  - イラスト・画像向けの自動タグ解析 ＆ ハイブリッド AI タグ候補提案（**WD-EVA02-Large-Tagger v3**）
  - アイドル時の自動バックグラウンド解析スケジューラ
- **英語／日本語バイリンガル UI**：ブラウザ言語の自動判定と画面上での即時 EN / 日本語切替に対応し、Web UI とサーバー API 応答の両方を同期します（既定ロケールは `ARCHIVOLT_LOCALE` で変更可能）。
- **DB 保守・自動バックアップ・LAN セキュリティ**：孤立レコード診断、ゴーストファイル再リンク、WAL メンテナンス、自動 SQLite バックアップローテーション、`scrypt` パスワード認証（HttpOnly Cookie）、ログイン試行回数制限、プライベートネットワーク限定 CORS を内蔵。

---

## 動作要件

- **Node.js** 20 以上（LTS の Node 22 推奨）
- **FFmpeg** *（任意・推奨）*：システムの `PATH` が通っていること（動画のサムネイル・プレビュー生成および任意 H.264 変換に使用）
- **ローカル ONNX AI モデル** *（任意）*：ローカル AI 検索・自動タグ機能を使いたい場合のみ配置（詳細は[初回セットアップガイド](./docs/SETUP_GUIDE.ja.md)を参照）

---

## クイックスタート

```bash
git clone https://github.com/mannjyuunonaka/archivolt.git
cd archivolt/app
npm install
npm run build
npm start
```

ブラウザで `http://localhost:3000` を開きます：
1. 初回起動時は `localhost` 画面から**初期パスワードを設定**します（自宅 PC 単体利用としてパスワードなしも選択可能）。
2. 画面の **フォルダ設定** から、監視したいメディアフォルダを追加します（外付け HDD も可）。
3. 同じ Wi-Fi（LAN）または [Tailscale](https://tailscale.com/) 経由で、スマホ・タブレットのブラウザからターミナル表示の IP アドレスへアクセスします。

### 開発・検証コマンド

```bash
cd app
npm run dev      # Express + Vite 開発サーバー起動
npm run verify   # 型チェック (tsc --noEmit) + 本番ビルド + Vitest 全テスト実行
```

---

## 環境変数設定

| 変数名 | デフォルト値 | 説明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP サーバーの待受ポート |
| `ARCHIVOLT_DATA_DIR` | `<repo>/data` | SQLite DB・サムネイル・プレビュー・バックアップ・任意 AI モデル（`models/`）の保存先 |
| `ARCHIVOLT_MEDIA_DIR` | `<repo>/media` | アップロード用の既定ディレクトリ |
| `MEDIA_PASSWORD` | *(未設定)* | 設定すると初回対話セットアップを省略して初期パスワードを設定 |
| `ARCHIVOLT_REQUIRE_LOCAL_KEY` | `0` | `1` にすると localhost からの `/api/scan`・`/api/status` にも `X-Archivolt-Local-Key` を必須化 |
| `ARCHIVOLT_AI_WORKER_IDLE_MS` | `300000` | AI Worker（ONNX / DirectML）のアイドル自動解放までのミリ秒（`0` で無効） |
| `ARCHIVOLT_LOG_FILE` | *(未設定)* | 単一プロセス直接起動時のログ出力先（起動時に 5 MB 超なら `.old` へローテーション） |
| `ARCHIVOLT_LOCALE` | `en` | リクエストに明示的な言語ヘッダ／Cookie がない場合のサーバー既定ロケール（`en` または `ja`） |

---

## ドキュメント

- [初回セットアップガイド (日本語)](./docs/SETUP_GUIDE.ja.md) / [Setup Guide (English)](./docs/SETUP_GUIDE.md)
- [FAQ・既知の問題 (日本語)](./docs/FAQ.ja.md) / [FAQ & Known Issues (English)](./docs/FAQ.md)
- [セキュリティポリシー](./SECURITY.md)

---

## サポート方針・不具合報告

- Archivolt はオープンソースソフトウェアとして **現状有姿（As-Is）** で提供されます。
- バグ報告や改善提案は **GitHub Issues** へお寄せください（投稿時は個人ファイル名・サムネイル・ローカルパスを含めないようご注意ください）。

---

## ライセンス

本プロジェクトは **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** のもとで公開されています。詳細は [LICENSE](./LICENSE) をご確認ください。
