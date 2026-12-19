---
name: launch-campaign
description: Generate a complete, editable Markdown launch campaign plan from product.yaml and existing marketing artifacts, covering Pre-launch, Launch Day, Post-launch schedules, channel-specific copy plans, checklists, content production plans, KPIs, and retrospective templates. Use when planning a product or OSS release launch.
license: MIT
metadata:
  author: pocketshout
  version: "0.1.0"
---

# Launch Campaign

Compile research, strategy, social copy, and visual/demo assets into a practical, editable Markdown launch plan with clear checklists and realistic KPIs.

## Prerequisites & Inputs

1. Read `product.yaml` (`product`, `channels.targets`, `languages`, `launch.target_window`, `launch.goals`, `positioning.non_claims`).
2. Inspect any existing local marketing artifacts and link them by relative path when present:
   - `marketing/research/market-research.md`
   - `marketing/research/brand-research.md`
   - `marketing/strategy/marketing-strategy.md`
   - `marketing/social/*.md`
   - `marketing/assets/screenshots/*.png`, `marketing/assets/ogp/*.png`, `marketing/assets/demo/*`

## Core Rules & Guardrails

- **Editable, human-owned workflow**: Output a clean Markdown file with GitHub-flavored task checkboxes (`- [ ]`) that the maker can modify and execute manually.
- **No auto-posting or external side effects**: Never publish posts, schedule external campaigns, or submit to directories automatically.
- **Respect launch readiness & gates**: If `product.status` is `in-development` or `concept`, explicitly include a **Pre-Launch Readiness Gate** section (legal/privacy/security/ops sign-off before going public) and use relative milestones (`T-14d`, `T-7d`, `T-1d`, `Launch Day`, `T+3d`, `T+7d`, `T+14d`) instead of assuming a hard date.
- **Realistic KPIs**: Frame targets as hypotheses scaled to an indie/OSS/non-profit maker rather than vanity hype numbers.

## Step-by-Step Workflow

1. **Audit readiness & missing assets**:
   - List which `marketing/` artifacts already exist and which still need creation (referencing the matching `pocketshout` skill: `social-content`, `visual-content`, `product-demo`, etc.).
2. **Build the 3-phase timeline**:
   - **Pre-Launch (`T-14d` to `T-1d`)**: Finalize README/landing page, OGP tags, screenshots, demo GIF/MP4, verify `non_claims`, dry-run install/onboarding, prepare channel drafts.
   - **Launch Day (`T-0`)**: Staggered manual posting plan across `channels.targets` (accounting for time zones and community rules), active Q&A monitoring, bug triage buffer.
   - **Post-Launch (`T+1d` to `T+14d`)**: Follow-up replies, shipping quick fixes from early feedback, writing a candid post-launch recap, and retrospective review.
3. **Create the channel-specific copy & content production matrix**:
   - Map each target channel to its draft file path, visual/demo asset path, language(s), and human review status.
4. **Add KPI tracking & Retrospective template**:
   - Include a lightweight metrics table (baseline vs. `T+7d` vs. `T+14d`) and concise retrospective prompts (What resonated? What confused users? What to improve next?).
5. **Save output** to `marketing/launch/launch-campaign.md`.

## Required Output Structure (`marketing/launch/launch-campaign.md`)

```markdown
# Launch Campaign Plan: <Product Name>

- **Created**: YYYY-MM-DD
- **Product status**: <status>
- **Target window**: <launch.target_window>
- **Languages**: <languages.supported>

## 1. Launch Goals & Readiness Gates
- [ ] Technical / security / privacy readiness verified
- [ ] Public claims reviewed against `positioning.non_claims`

## 2. Content & Asset Production Plan
| Asset / Copy | Channel(s) | Path | Skill | Status |
|---|---|---|---|---|

## 3. Channel-Specific Copy Plan
- Summary per channel in `channels.targets` linking to `marketing/social/` drafts (manual review & posting only).

## 4. Phase Schedule & Actionable Checklist
### Phase A: Pre-Launch (`T-14d` – `T-1d`)
### Phase B: Launch Day (`T-0`)
### Phase C: Post-Launch (`T+1d` – `T+14d`)

## 5. KPIs & Lightweight Measurement
| Metric | Why It Matters | Hypothesis Target | T+7d Actual | T+14d Actual |
|---|---|---|---|---|

## 6. Post-Launch Retrospective (Fill in at `T+14d`)
- What worked better than expected?
- What questions or friction came up repeatedly?
- Top 3 product or messaging improvements for the next iteration:
```
