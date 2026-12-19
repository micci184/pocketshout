# Multi-AI-Agent Installation Guide

`pocketshout` follows the open [Agent Skills specification](https://agentskills.io/specification) with a **single source of truth** under `skills/<skill-name>/SKILL.md` (flat 1-level layout). You never need to duplicate skill files across agents.

## Skill Paths by Agent

| Agent | Project scope | User (global) scope | Important notes |
|---|---|---|---|
| **Cursor** | `.agents/skills/` (recommended) or `.cursor/skills/` | `~/.agents/skills/` or `~/.cursor/skills/` | Loads `.agents/skills/` natively |
| **OpenAI Codex CLI** | `.agents/skills/` | `~/.agents/skills/` | `.codex/skills/` is deprecated; `.claude/skills/` is not loaded |
| **Claude Code** | `.claude/skills/` | `~/.claude/skills/` | Does **not** auto-load `.agents/skills/`; supports symlinked flat skill folders |

---

## Option 1: Install via `npx skills` (Recommended for Remote Install)

Uses the MIT-licensed [`vercel-labs/skills`](https://github.com/vercel-labs/skills) CLI (requires Node.js >= 22.20):

```bash
# Cursor, Codex, and other universal agents (.agents/skills/)
npx skills add micci184/pocketshout --all

# Claude Code (.claude/skills/) — pass -a claude-code explicitly
npx skills add micci184/pocketshout --all -a claude-code
```

Add `-g` to install globally into your user home directory instead of the current project.

---

## Option 2: Install via Bundled `pocketshout install` CLI (Local / Offline Friendly)

Clone or install `pocketshout`, then run the bundled cross-agent installer:

```bash
pnpm install
pnpm build

# Preview actions first without modifying any files
pnpm exec tsx src/cli.ts install --target /path/to/your-project --dry-run

# Install symlinks for Cursor + Codex (.agents/skills/) and Claude Code (.claude/skills/)
pnpm exec tsx src/cli.ts install \
  --agents cursor,codex,claude \
  --scope project \
  --target /path/to/your-project
```

### Useful flags

- `--scope user` — Install globally into `~/.agents/skills/` and/or `~/.claude/skills/`
- `--cursor-legacy` — Target `.cursor/skills/` instead of `.agents/skills/` for Cursor
- `--copy` — Copy skill directories instead of symlinking (also used automatically as fallback on Windows if symlink creation returns `EPERM`/`EACCES`)
- `--check` — Verify all installed skills match the canonical `skills/` directory
- `--uninstall` — Remove `pocketshout` skills cleanly from target agent directories

---

## Optional Local Media Dependencies

- **Playwright Chromium** (required for `screenshot`, `ogp`, and `demo`):
  ```bash
  npx playwright install chromium
  ```
  *(Or point `PLAYWRIGHT_EXECUTABLE_PATH` to an existing local Chrome/Chromium binary.)*

- **External `ffmpeg` CLI** (required for MP4 and GIF conversion in `pocketshout demo`; never bundled):
  - macOS: `brew install ffmpeg`
  - Ubuntu / Debian: `sudo apt update && sudo apt install -y ffmpeg`
  - Windows: `winget install Gyan.FFmpeg`

- **Opt-in Remotion template** (`templates/remotion-opt-in/`):
  - **Not** installed by default. Review the Remotion License v5.0 notice in [`templates/remotion-opt-in/README.md`](../templates/remotion-opt-in/README.md) before opting in (free for individuals and teams up to 3 total headcount including founders/contractors; paid Company License required for 4+ headcount).
