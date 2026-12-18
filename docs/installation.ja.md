# マルチ AI エージェント導入ガイド

`pocketshout` は [Agent Skills オープン標準](https://agentskills.io/specification) に準拠し、リポジトリ直下の `skills/<skill-name>/SKILL.md`（フラット1階層）を **Single Source of Truth（単一ソース）** として管理しています。エージェントごとにスキルファイルを複製する必要はありません。

## AI エージェント別の検出パス

| AI エージェント | プロジェクト単位 | ユーザー（グローバル）単位 | 注意点 |
|---|---|---|---|
| **Cursor** | `.agents/skills/`（推奨）または `.cursor/skills/` | `~/.agents/skills/` または `~/.cursor/skills/` | `.agents/skills/` をネイティブ読込 |
| **OpenAI Codex CLI** | `.agents/skills/` | `~/.agents/skills/` | `.codex/skills/` は非推奨。`.claude/skills/` は読込しない |
| **Claude Code** | `.claude/skills/` | `~/.claude/skills/` | **`.agents/skills/` を自動読込しない**。フラット1階層のシンボリックリンクに対応 |

---

## 方法 1: `npx skills` による導入（リモート導入推奨）

MIT ライセンスの [`vercel-labs/skills`](https://github.com/vercel-labs/skills) CLI を利用します（Node.js >= 22.20 必要）：

```bash
# Cursor・Codex 等ユニバーサル対応エージェント向け (.agents/skills/)
npx skills add micci184/pocketshout --all

# Claude Code 向け (.claude/skills/) — -a claude-code を明示指定
npx skills add micci184/pocketshout --all -a claude-code
```

グローバル（ユーザーホーム配下）に導入したい場合は `-g` を付与してください。

---

## 方法 2: 同梱インストーラー `pocketshout install`（ローカル・オフライン対応）

リポジトリを clone（または導入）し、同梱のインストーラーを実行します：

```bash
pnpm install
pnpm build

# まず --dry-run で変更予定を確認（ファイル変更なし）
pnpm exec tsx src/cli.ts install --target /path/to/your-project --dry-run

# Cursor + Codex (.agents/skills/) と Claude Code (.claude/skills/) へシンボリックリンク導入
pnpm exec tsx src/cli.ts install \
  --agents cursor,codex,claude \
  --scope project \
  --target /path/to/your-project
```

### 主なオプション

- `--scope user`: グローバル（`~/.agents/skills/`, `~/.claude/skills/`）へ導入
- `--cursor-legacy`: Cursor 向け出力先を `.cursor/skills/` に変更
- `--copy`: シンボリックリンクの代わりにディレクトリをコピー（Windows で symlink 権限エラーが出た場合も自動でコピーにフォールバックします）
- `--check`: 導入済みスキルと正本 `skills/` の整合性を検証
- `--uninstall`: 対象エージェントディレクトリから `pocketshout` スキルを削除

---

## メディア生成機能の追加セットアップ（任意）

- **Playwright Chromium**（`screenshot` / `ogp` / `demo` コマンドで必要）:
  ```bash
  npx playwright install chromium
  ```
  *（既存の Chrome / Chromium を利用する場合は `PLAYWRIGHT_EXECUTABLE_PATH` 環境変数でも指定可能）*

- **外部 `ffmpeg` CLI**（`pocketshout demo` の MP4 / GIF 変換で必要・バイナリ非同梱）:
  - macOS: `brew install ffmpeg`
  - Ubuntu / Debian: `sudo apt update && sudo apt install -y ffmpeg`
  - Windows: `winget install Gyan.FFmpeg`

- **オプトイン Remotion テンプレート**（`templates/remotion-opt-in/`）:
  - ルート `package.json` には含まれていません。利用前に [`templates/remotion-opt-in/README.md`](../templates/remotion-opt-in/README.md) の Remotion License v5.0 条件（創業者・業務委託を含め総人数 3 名以下無料／4 名以上は有償 Company License 必須）を必ずご確認ください。
