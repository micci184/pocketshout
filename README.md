# pocketshout

**Small toolkit. Big voice.**

English | [日本語](README.ja.md)

An open-source, AI-powered marketing toolkit for indie makers and developers.

`pocketshout` packages practical marketing workflows—from market research and positioning to social copy, screenshots, OGP images, demo videos, and launch checklists—into portable [Agent Skills](https://agentskills.io) and lightweight local scripts driven by a single `product.yaml` config file.

> **Project status: `v0.1.0` MVP implemented locally**  
> All 7 core Agent Skills, the `product.yaml` Zod validator, cross-agent skill installer, Playwright screenshot/OGP/demo CLI, external `ffmpeg` MP4/GIF converter, opt-in Remotion template, and automated test suite are available now.

---

## Core principles

- **Product-agnostic**: Works for any indie app, SaaS, CLI, or OSS project via a single `product.yaml` config.
- **Agent-agnostic & single source of truth**: Follows the open [Agent Skills specification](https://agentskills.io/specification). One canonical flat `skills/` directory serves Cursor, Claude Code, OpenAI Codex, and other compatible agents without duplicating skill files.
- **LLM/provider-agnostic & local-first**: Runs through the AI coding agent you already use. No Web UI, no backend server, no database, and no required LLM API keys.
- **Honest, human-in-the-loop marketing**: No hype, no fabricated claims, and **no automatic posting** to social platforms. Every output is an editable local Markdown file, PNG, MP4, or GIF you review before publishing.
- **Security & license transparent**: Treats external web content as untrusted data, rejects committed secrets or forbidden config keys, invokes external `ffmpeg` via safe argument arrays (`execFile`, never shell strings), and keeps Remotion strictly opt-in outside root dependencies.

---

## Available now (`v0.1.0` MVP) vs. planned (`v0.2.0+`)

### Available now (`v0.1.0` MVP)

1. **Product config schema & CLI validator** (`product.yaml` with Zod validation + secret/forbidden-key rejection)
   - Generic template: [`templates/product.example.yaml`](templates/product.example.yaml)
   - Reference sample: [`examples/chatpop/product.yaml`](examples/chatpop/product.yaml) *(example only; `pocketshout` is completely product-agnostic)*
2. **All 7 portable Agent Skills** under `skills/<skill-name>/SKILL.md` (single source of truth, flat 1-level layout):
   - `market-research` — competitors, trends, target users, differentiation with source URLs, check dates, Fact/Inference/Unverified separation, and prompt-injection guardrails
   - `brand-research` — naming similarity, preliminary domain/handle/trademark signals, positioning & brand audit with an explicit non-legal-advice disclaimer
   - `marketing-strategy` — ICP, positioning, value prop, channels, release strategy, acquisition loops, and budget/non-profit-friendly KPIs
   - `social-content` — natural, non-hype drafts for X, LinkedIn, Reddit, Product Hunt, Hacker News, and Bluesky (EN/JA extensible; **draft-only, no auto-posting**)
   - `visual-content` — real UI screenshots + brand-consistent OGP/SNS/release visuals via Playwright
   - `product-demo` — Playwright walkthrough recording + external `ffmpeg` MP4 & palette-optimized GIF + opt-in Remotion workflow reference
   - `launch-campaign` — Pre-launch, Launch Day, and Post-launch timeline, copy plan, checklists, KPIs, and retro template in editable Markdown
3. **Cross-agent skill installer & validator** (`pocketshout install` with `--dry-run`, symlinks + Windows copy fallback, `--check`, `--uninstall`; `pocketshout validate-skills`)
4. **Local media CLI & templates**:
   - `pocketshout screenshot` — Playwright UI screenshots (desktop / mobile / wide / custom config specs)
   - `pocketshout ogp` — Playwright `HTML/CSS/SVG -> PNG` OGP (`1200x630`), social square (`1080x1080`), and release card (`1200x675`) generator (`templates/visual/`) with screenshot/no-screenshot layouts, wordmark logo handling (`brand.logo_type` / `--hide-product-name`), and multilingual/CJK overrides (`--lang`, `--one-liner`, `--footer`)
   - `pocketshout demo` — Playwright browser recording (default smooth scroll or declarative `--steps <yaml|json>` interactive flows) + external `ffmpeg` MP4 (`H.264`/`yuv420p`) & 2-pass palette-optimized GIF conversion
   - `pocketshout promo` — 100% MIT animated promo GIF & MP4 generator (landscape 16:9, square 1:1, and mobile vertical 9:16 portrait with browser/phone-framed optional real screenshots, kinetic title, staggered feature cards, and high-contrast outro) from `product.yaml` via Playwright + external `ffmpeg`
   - Opt-in Remotion starter template (`templates/remotion-opt-in/`) with explicit Remotion License v5.0 notice
5. **Multi-agent installation guides & automated tests**: [`docs/installation.md`](docs/installation.md) · [`docs/installation.ja.md`](docs/installation.ja.md)

### Planned for future releases (`v0.2.0+`)

- Optional headless-free SVG/PNG renderers (e.g., Satori + resvg-js) for environments without Chromium
- Additional visual card templates and localized community guides
- Multi-locale copy blocks inside `product.yaml` (`schema_version: "0.2"`)

---

## Quick start

Requirements: **Node.js >= 22.20** and `pnpm` (or `npm`).

```bash
# 1. Install dependencies & build
pnpm install
pnpm build

# 2. Validate sample configs and all 7 Agent Skills
pnpm validate:configs
pnpm validate:skills

# 3. Copy the product config template into your project and edit it
cp templates/product.example.yaml /path/to/your-project/product.yaml
```

### Generate local visual & demo assets

```bash
# Install Playwright Chromium once (or set PLAYWRIGHT_EXECUTABLE_PATH)
npx playwright install chromium

# Capture UI screenshots from your running local app
pnpm exec tsx src/cli.ts screenshot --config product.yaml --out marketing/assets/screenshots

# Render a 1200x630 OGP card PNG (screenshot optional; supports --lang, --one-liner, --footer, --hide-product-name)
pnpm exec tsx src/cli.ts ogp \
  --config product.yaml \
  --template ogp \
  --screenshot marketing/assets/screenshots/home-desktop.png \
  --out marketing/assets/ogp/ogp.png

# Record a product walkthrough (default scroll or interactive --steps YAML/JSON) and convert to MP4 + GIF (requires external ffmpeg)
pnpm exec tsx src/cli.ts demo --config product.yaml --out marketing/assets/demo --duration 8 --format both
pnpm exec tsx src/cli.ts demo --config product.yaml --steps demo-steps.yaml --out marketing/assets/demo --format both

# Render an animated motion promo GIF + MP4 from product.yaml (optional real screenshots, --aspect landscape|square|portrait, --lang ja)
pnpm exec tsx src/cli.ts promo --config product.yaml --out marketing/assets/promo --name promo --format both
```

---

## Multi-AI-Agent installation

`pocketshout` stores all 7 skills once in `skills/<skill-name>/SKILL.md`. See [`docs/installation.md`](docs/installation.md) for full details.

- **Via `npx skills`** (once published / from GitHub):
  ```bash
  # Cursor, Codex, and universal agents (.agents/skills/)
  npx skills add micci184/pocketshout --all

  # Claude Code (.claude/skills/)
  npx skills add micci184/pocketshout --all -a claude-code
  ```
- **Via bundled local installer** (symlinks by default; `--dry-run`, `--copy`, `--check`, `--uninstall` supported):
  ```bash
  pnpm exec tsx src/cli.ts install --target /path/to/your-project --dry-run
  pnpm exec tsx src/cli.ts install --agents cursor,codex,claude --scope project --target /path/to/your-project
  ```

---

## Third-party tool & license notes

`pocketshout` itself is licensed under the **MIT License**.

- **Core dependencies**: `playwright` (Apache-2.0), `zod` (MIT), `yaml` (ISC) — all OSI-approved permissive licenses.
- **FFmpeg (external CLI)**: Invoked strictly as a user-installed external binary via `execFile` with argument arrays (LGPL-2.1+ / GPL depending on your local system build); never bundled or linked into `pocketshout`.
- **Remotion (`templates/remotion-opt-in/` — opt-in only)**: Proprietary **Remotion License v5.0** (not OSI open source; free for individuals, teams of up to 3 total headcount including founders and contractors, and eligible non-profits; paid Company License required for 4+ headcount). Excluded from root `package.json`.

---

## Contributing & security

- Contributions are welcome—please read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).
- Report vulnerabilities privately following [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Masamitsu Maehara
