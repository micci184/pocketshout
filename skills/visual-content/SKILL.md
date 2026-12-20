---
name: visual-content
description: Capture real product UI screenshots and generate OGP (1200x630), social square (1080x1080), and release/feature card PNGs locally with Playwright using existing brand colors, logo, and typography from product.yaml. Never fabricates non-existent UI or features. Use when creating screenshots, OGP images, or SNS visuals.
license: MIT
compatibility: Requires Node.js >= 22.20 and Playwright Chromium (or system Chrome/Chromium).
metadata:
  author: pocketshout
  version: "0.1.0"
---

# Visual Content

Generate factual, brand-consistent screenshots, OGP images, and SNS share cards locally using Playwright (`HTML/CSS/SVG -> PNG`) without needing a design server or paid SaaS.

## Core Rules & Guardrails

- **Real UI only**: Capture screenshots from the actual running product (`assets.app_url_local` or an explicitly provided URL). **Never fabricate fake UI screens or non-existent features.**
- **Respect existing brand identity**: Pull colors (`brand.colors`), typography (`brand.fonts`), and logo (`brand.logo_path`) directly from `product.yaml`. Do not invent conflicting palettes when brand tokens exist.
- **Privacy & secret hygiene**: Before capturing screenshots, confirm the target page uses clean demo/dummy data with **no real PII, private emails, session tokens, or local secrets** visible on screen.
- **Safe URLs**: Only capture `http://` or `https://` URLs explicitly configured by the user.

## Prerequisites & Inputs

1. Validate `product.yaml` first:
   ```bash
   npx pocketshout validate product.yaml
   ```
   (Or inside this repository: `pnpm exec tsx src/cli.ts validate product.yaml`)
2. Ensure the local app is running if capturing live UI screenshots (e.g., `assets.app_url_local`).
3. Ensure Playwright Chromium is available (`npx playwright install chromium`) or `PLAYWRIGHT_EXECUTABLE_PATH` points to Chrome/Chromium.

## Step-by-Step Workflow

1. **Plan the visual asset set** based on `channels.targets` and `product.status`:
   - Real UI screenshots: desktop (`1280x800`) and mobile (`390x844`), or custom specs from `assets.screenshots`.
   - OGP share image: `1200x630` (`--template ogp`) for `<meta property="og:image">` and X/LinkedIn/Bluesky link previews.
   - Social square card: `1080x1080` (`--template social-square`) for square feeds.
   - Release / feature card: `1200x675` (`--template release-card`) highlighting 1–3 factual `positioning.key_features`.
2. **Capture real product UI screenshots**:
   ```bash
   npx pocketshout screenshot \
     --config product.yaml \
     --out marketing/assets/screenshots
   ```
   - Optional flags: `--url http://localhost:5173`, `--preset desktop|mobile|wide|all`, `--reduced-motion`.
3. **Generate OGP & SNS share cards** (screenshot is optional—omitting `--screenshot` switches cleanly to a balanced 1-column hero or `key_features` summary card layout instead of an empty placeholder):
   ```bash
   npx pocketshout ogp \
     --config product.yaml \
     --template ogp \
     --screenshot marketing/assets/screenshots/home-desktop.png \
     --out marketing/assets/ogp/ogp.png

   npx pocketshout ogp \
     --config product.yaml \
     --template release-card \
     --out marketing/assets/ogp/release-card.png
   ```
   - **Wordmark logos**: Set `brand.logo_type: "wordmark"` in `product.yaml` (default: `"icon"`) or pass `--hide-product-name` so wordmark logos do not duplicate the adjacent text product name.
   - **Multilingual & Japanese/CJK cards**: Pass `--lang <bcp47>` (e.g., `--lang ja`), `--headline <text>`, `--one-liner <text>`, `--badge <text>`, and `--footer <text>` to override copy and `<html lang>` with CJK-friendly phrase wrapping (`word-break: auto-phrase; line-break: strict;`). All text inputs are strictly HTML-escaped.
4. **Verify every generated asset**:
   - Inspect dimensions, text wrapping (especially EN/JA text), contrast legibility, and confirm no sensitive data or clipped UI elements appear.
   - Write an asset inventory note at `marketing/assets/README.md` listing file paths, dimensions, alt text suggestions, and intended channels.

## Quality Checklist Before Finishing

- Every screenshot comes from actual product UI (no fabricated screens).
- Brand colors, logo, and copy match `product.yaml` and do not violate `positioning.non_claims`.
- Zero PII, API keys, or debug banners appear in saved PNGs.
- Alt text is provided for accessibility across social platforms.
