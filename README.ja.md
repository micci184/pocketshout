# pocketshout

**Small toolkit. Big voice.**

[English](README.md) | 日本語

個人開発者・インディーメーカー向けの、オープンソース AI マーケティングツールキットです。

`pocketshout` は、市場調査・ブランド整理・マーケティング戦略・SNS 投稿案・スクリーンショット撮影・OGP 画像生成・デモ動画/GIF 作成・ローンチ計画までの一連のマーケティング作業を、[Agent Skills](https://agentskills.io) オープン標準と軽量なローカルスクリプトとして提供します。1つの `product.yaml` を起点に、あらゆるプロダクトへ適用できます。

> **現在のステータス: `v0.1.0` MVP ローカル実装完了**  
> 初期 7 スキル、`product.yaml` Zod バリデータ、クロスエージェントスキルインストーラー、Playwright によるスクショ/OGP/デモ撮影 CLI、外部 `ffmpeg` MP4/GIF 変換、オプトイン Remotion テンプレート、および自動テストスイートが利用可能です。

---

## 基本方針

- **プロダクト非依存**: 単一の `product.yaml` を差し替えるだけで、Web アプリ・SaaS・CLI・OSS など任意のプロダクトに使えます。
- **AI エージェント非依存 & 単一ソース（Single Source of Truth）**: [Agent Skills 標準仕様](https://agentskills.io/specification) に準拠し、フラット1階層の `skills/` から Cursor・Claude Code・OpenAI Codex 等へ重複なく導入できます。
- **LLM 非依存・ローカル完結**: 普段利用している AI コーディングエージェント上で動作します。Web UI・認証・DB・バックエンドサーバー・必須 LLM API キーはありません。
- **誠実なヒューマン・イン・ザ・ループ**: 誇大表現や事実の捏造を避け、**SNS への自動投稿は一切行いません**。出力はすべて人間が確認・編集できるローカルの Markdown / PNG / MP4 / GIF です。
- **セキュリティとライセンス透明性**: 外部 Web 情報を未信頼データとして扱い（プロンプトインジェクション対策）、シークレットや禁止キーを設定検証で遮断、外部 `ffmpeg` は引数配列（`execFile`）のみで安全実行し、Remotion はルート依存から完全分離したオプトイン構成としています。

---

## 現在利用できる機能（`v0.1.0` MVP）と今後の予定（`v0.2.0+`）

### 現在利用できる機能（`v0.1.0` MVP）

1. **プロダクト設定スキーマ & CLI バリデータ**（Zod 検証＋シークレット様文字列・禁止キー検知）
   - 汎用テンプレート: [`templates/product.example.yaml`](templates/product.example.yaml)
   - 参考サンプル設定: [`examples/chatpop/product.yaml`](examples/chatpop/product.yaml) *（参考用のみ。`pocketshout` 本体は完全にプロダクト非依存）*
2. **全 7 個の Agent Skills**（`skills/<skill-name>/SKILL.md`・フラット1階層）:
   - `market-research` — 競合・トレンド・ターゲット・差別化調査（出典 URL・確認日・事実/推測/未確認分離・プロンプトインジェクション対策）
   - `brand-research` — 名称類似・ドメイン/ハンドル/商標の簡易事前調査・ブランド監査（法的助言ではない旨を明記）
   - `marketing-strategy` — ICP・ポジショニング・価値提案・チャネル・リリース戦略・非営利/個人開発向け KPI
   - `social-content` — X / LinkedIn / Reddit / Product Hunt / Hacker News / Bluesky 向けの自然な投稿案（EN/JA 拡張可能・**下書きのみ／自動投稿なし**）
   - `visual-content` — 実プロダクト UI のスクリーンショット撮影＆既存ブランド準拠の OGP/SNS/リリースカード生成
   - `product-demo` — Playwright 操作録画＋外部 `ffmpeg` による MP4 & パレット最適化 GIF 変換＋オプトイン Remotion ワークフロー案内
   - `launch-campaign` — Pre-launch / Launch Day / Post-launch スケジュール、チャネル別コピー計画、チェックリスト、KPI・振り返りテンプレート
3. **クロスエージェント導入 & スキル検証 CLI**（`pocketshout install`: `--dry-run`, symlink＋Windows コピーフォールバック, `--check`, `--uninstall` / `pocketshout validate-skills`）
4. **ローカルメディア生成 CLI & テンプレート**:
   - `pocketshout screenshot` — Playwright スクリーンショット撮影（desktop / mobile / wide / カスタム定義）
   - `pocketshout ogp` — Playwright `HTML/CSS/SVG -> PNG` による OGP（`1200x630`）・スクエア（`1080x1080`）・リリースカード（`1200x675`）生成（`templates/visual/`。スクショ有無に応じたレイアウト切替、ワードマーク対応 `brand.logo_type` / `--hide-product-name`、多言語・和文改行向け `--lang` / `--one-liner` / `--footer` 対応）
   - `pocketshout demo` — Playwright ブラウザ録画（既定スクロールまたは宣言的 `--steps <yaml|json>` インタラクティブ操作）＋外部 `ffmpeg` による MP4（`H.264`/`yuv420p`）＆ 2 パスパレット最適化 GIF 生成
   - `pocketshout promo` — 100% MIT のアニメーション紹介 GIF / MP4 生成（横長 16:9・正方形 1:1・スマホ縦型 9:16 `portrait` に対応。タイトル演出・任意の実スクショ PC/スマホ枠ズーム・特徴カード順次表示・高コントラストアウトロを `product.yaml` から Playwright + 外部 `ffmpeg` で生成）
   - オプトイン Remotion テンプレート（`templates/remotion-opt-in/`・Remotion License v5.0 注意書き同梱）
5. **マルチ AI エージェント導入ガイド & 自動テスト**: [`docs/installation.ja.md`](docs/installation.ja.md) · [`docs/installation.md`](docs/installation.md)

### 今後の予定（`v0.2.0+`）

- Chromium 不要環境向けの任意レンダラー対応（Satori + resvg-js 等）
- 追加の SNS ビジュアルテンプレートと多言語コミュニティガイド
- `product.yaml` 内の多言語コピーブロック定義（`schema_version: "0.2"`）

---

## クイックスタート

必要環境: **Node.js >= 22.20** と `pnpm`（または `npm`）。

```bash
# 1. 依存インストール & ビルド
pnpm install
pnpm build

# 2. サンプル設定と全 7 スキルの検証
pnpm validate:configs
pnpm validate:skills

# 3. 自分のプロジェクトに product.yaml テンプレートを生成して編集
pnpm exec tsx src/cli.ts init --out /path/to/your-project/product.yaml
```

### ローカルで画像・デモ動画を生成する

```bash
# 初回のみ Playwright Chromium を導入（または PLAYWRIGHT_EXECUTABLE_PATH を指定）
npx playwright install chromium

# ローカル起動中アプリのスクリーンショットを撮影
pnpm exec tsx src/cli.ts screenshot --config product.yaml --out marketing/assets/screenshots

# ブランドカラーから 1200x630 OGP 画像（PNG）を生成（スクショ任意。--lang / --one-liner / --footer / --hide-product-name 対応）
pnpm exec tsx src/cli.ts ogp \
  --config product.yaml \
  --template ogp \
  --screenshot marketing/assets/screenshots/home-desktop.png \
  --out marketing/assets/ogp/ogp.png

# ブラウザ操作を録画し、外部 ffmpeg で MP4 とパレット最適化 GIF に変換（既定スクロールまたは --steps YAML/JSON）
pnpm exec tsx src/cli.ts demo --config product.yaml --out marketing/assets/demo --duration 8 --format both
pnpm exec tsx src/cli.ts demo --config product.yaml --steps demo-steps.yaml --out marketing/assets/demo --format both

# product.yaml（＋任意の実スクショ）からアニメーション紹介 GIF / MP4 を生成（--aspect landscape|square|portrait, --lang ja 対応）
pnpm exec tsx src/cli.ts promo --config product.yaml --out marketing/assets/promo --name promo --format both
```

---

## マルチ AI エージェント導入

全 7 スキルの正本は `skills/<skill-name>/SKILL.md` のみです。詳細は [`docs/installation.ja.md`](docs/installation.ja.md) を参照してください。

- **`npx skills` 経由**（公開後 / GitHub から直接導入）:
  ```bash
  # Cursor・Codex 等 (.agents/skills/)
  npx skills add micci184/pocketshout --all

  # Claude Code (.claude/skills/)
  npx skills add micci184/pocketshout --all -a claude-code
  ```
- **同梱ローカルインストーラー経由**（symlink 既定・`--dry-run` / `--copy` / `--check` / `--uninstall` 対応）:
  ```bash
  pnpm exec tsx src/cli.ts install --target /path/to/your-project --dry-run
  pnpm exec tsx src/cli.ts install --agents cursor,codex,claude --scope project --target /path/to/your-project
  ```

---

## サードパーティツールとライセンスに関する注意

`pocketshout` 本体は **MIT License** です。

- **コア依存**: `playwright`（Apache-2.0）、`zod`（MIT）、`yaml`（ISC）— いずれも OSI 承認パーミッシブライセンス。
- **FFmpeg（外部 CLI）**: バイナリ同梱・リンクは一切行わず、ユーザーがローカル導入した `ffmpeg` を `execFile` の引数配列で外部実行します（LGPL-2.1+ / システムビルドにより GPL）。
- **Remotion（`templates/remotion-opt-in/`・オプトイン専用）**: 独自プロプライエタリライセンス（**Remotion License v5.0**。OSI 非承認。個人・創業者や業務委託を含む総人数 3 名以下のチーム・適格非営利団体は無料。4 名以上は有償 Company License 必須）。ルート `package.json` には含まれません。

---

## コントリビューション・セキュリティ

- コントリビューションは [CONTRIBUTING.md](CONTRIBUTING.md) と [AGENTS.md](AGENTS.md) をご確認ください。
- セキュリティ脆弱性は [SECURITY.md](SECURITY.md) に従い非公開で報告してください。

## ライセンス

[MIT](LICENSE) © 2026 Masamitsu Maehara
