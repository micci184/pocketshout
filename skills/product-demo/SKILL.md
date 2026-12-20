---
name: product-demo
description: Plan a concise product demo script and generate MP4 and palette-optimized GIF demos locally using Playwright + external ffmpeg CLI (100% OSS default), with an optional opt-in Remotion template workflow that includes explicit Remotion License v5.0 notices. Use when creating product walkthrough videos or demo GIFs.
license: MIT
compatibility: Requires Node.js >= 22.20, Playwright Chromium, and user-installed external ffmpeg CLI for MP4/GIF conversion.
metadata:
  author: pocketshout
  version: "0.1.0"
---

# Product Demo

Create short, honest product walkthrough videos (MP4) and lightweight looping GIFs locally from your running product.

## Engine & License Transparency

`pocketshout` offers two video paths—always explain the license distinction clearly to the user:

1. **Default path (100% OSS — Recommended for everyone)**:
   - **Playwright** (Apache-2.0) captures crisp deterministic walkthrough frames from the real product UI.
   - **External `ffmpeg` CLI** (user-installed binary, invoked via safe argument arrays without bundling) encodes those frames directly into social-compatible **MP4** (`H.264`, `yuv420p`, `+faststart`) and **2-pass palette-optimized GIF**.
2. **Opt-in Remotion path (`templates/remotion-opt-in/`)**:
   - **License Warning (Remotion License v5.0)**: Remotion is **NOT** OSI open-source software. It is free for individuals, teams/companies with **up to 3 total headcount** (founders, contractors, and freelancers count toward headcount), and eligible non-profits. Organizations with **4+ total headcount** must hold a paid Remotion Company License (`https://www.remotion.dev/docs/terms`).
   - Remotion is **not** installed in `pocketshout`'s root `package.json`. Only use `templates/remotion-opt-in/` after the user confirms eligibility or license compliance.

## Prerequisites & Guardrails

- Validate `product.yaml` before starting.
- Ensure the target app uses dummy/sample data with **zero PII or secrets** on screen.
- Show real working behavior only—never fake unimplemented flows.
- Keep indie product demos tight: **5–30 seconds** for social feeds/README GIFs; **30–60 seconds** for Product Hunt / landing pages.

## Step-by-Step Workflow

### 1. Draft a Concise Demo Shot List (`marketing/assets/demo/script.md`)
Keep it scannable:
- **0–3s (Hook)**: Product loaded cleanly on the primary screen (what it is immediately visible).
- **3–12s (Core Action)**: 1–2 real user actions showing the core value.
- **12–15s (Result / Takeaway)**: Concrete outcome + clean resting state (loops cleanly for GIF).

### 2. Record & Convert Using the Default OSS Pipeline (`Playwright + external ffmpeg`)

Default scroll walkthrough (for scrollable pages):

```bash
npx pocketshout demo \
  --config product.yaml \
  --out marketing/assets/demo \
  --name product-demo \
  --duration 8 \
  --format both
```

Interactive declarative scenario (recommended for single-screen / interactive apps via `--steps <steps.yaml|steps.json>`):

```yaml
# marketing/assets/demo/steps.yaml
default_timeout_ms: 5000
steps:
  - action: wait
    ms: 800
  - action: fill
    selector: "#message-input"
    value: "Hello from pocketshout demo"
  - action: click
    selector: "#send-button"
  - action: capture
    count: 6
    interval_ms: 150
```

```bash
npx pocketshout demo \
  --config product.yaml \
  --steps marketing/assets/demo/steps.yaml \
  --out marketing/assets/demo \
  --name interactive-demo \
  --format both
```

- Supported declarative actions (strictly Zod-validated, bounded step count and timeouts, same-origin navigation guard, popups auto-closed, no arbitrary JS execution): `wait` (`ms`, optional `capture`), `scroll` (`x`/`y` or `selector`), `click` (`selector`), `fill` (`selector`, `value`), `hover` (`selector`), `press` (`key`, optional `selector`), `capture` (`count`, `interval_ms`).
- Mode interaction: `--duration` and `--no-scroll` apply only to the default scroll mode. When combined with `--steps`, they are ignored with a warning (control recording length via `wait`/`capture` steps and scrolling via explicit `scroll` steps).
- Security rule: Never put real credentials, tokens, or PII in `--steps` files (secret patterns and forbidden keys are rejected automatically; use dummy sample data only).
- Outputs:
  - `marketing/assets/demo/product-demo.mp4` (H.264 `yuv420p`, ready for X / LinkedIn / Bluesky / Product Hunt)
  - `marketing/assets/demo/product-demo.gif` (2-pass palette-optimized GIF for GitHub README)
- If `ffmpeg` is not installed locally, `pocketshout demo` preserves the captured PNG frames under `marketing/assets/demo/product-demo-frames/` and prints OS-specific install commands (`brew install ffmpeg`, `sudo apt install -y ffmpeg`, `winget install Gyan.FFmpeg`).

### 2b. Animated Promo GIF / MP4 Without Running the App (`pocketshout promo` — 100% OSS)

Generate a sleek motion-graphics intro GIF & MP4 directly from `product.yaml` (kinetic title, optional macOS-framed real screenshot showcase, staggered feature cards, and high-contrast outro) using Playwright + external `ffmpeg` with zero proprietary license restrictions:

```bash
npx pocketshout promo \
  --config product.yaml \
  --out marketing/assets/promo \
  --name promo \
  --aspect landscape \
  --format both
```

- Optional overrides: `--aspect landscape|square|portrait` (`portrait` renders 9:16 mobile vertical `720x1280` with a smartphone device frame for screenshots), `--fps 8..20`, `--lang ja`, `--headline`, `--one-liner`, `--badge`, `--footer`, repeatable `--feature` (max 3), repeatable `--screenshot` (max 3 real UI screenshots), `--logo`, `--hide-product-name`.

### 3. Optional: Motion Title / Feature Demo via Opt-In Remotion Template
Only when the user explicitly opts in and confirms Remotion License v5.0 eligibility:
1. Review `templates/remotion-opt-in/README.md`.
2. Install dependencies strictly inside `templates/remotion-opt-in/`.
3. Render `ProductDemo` with props derived from `product.yaml` (`productName`, `tagline`, `features`, `brandColor`, `primaryColor`, `backgroundColor`, `footerUrl`).

## Quality Checklist Before Finishing

- Demo accurately shows real product functionality (respects `product.status` and `positioning.non_claims`).
- MP4 plays smoothly (`yuv420p` compatibility) and GIF size is reasonable for README / social embedding.
- Zero PII, passwords, or private browser state appear in the recording.
- If Remotion was discussed or used, the Remotion License v5.0 threshold (<=3 headcount free vs 4+ Company License) was clearly stated.
