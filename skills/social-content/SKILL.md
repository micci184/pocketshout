---
name: social-content
description: Draft natural, non-hype social media posts for X, LinkedIn, Reddit, Product Hunt, Hacker News, and Bluesky in English, Japanese, or additional languages from product.yaml. Supports release, feature, progress, build-in-public, product intro, and OSS posts as human-reviewable Markdown drafts only (never auto-posts). Use when writing social announcements or launch copy.
license: MIT
metadata:
  author: pocketshout
  version: "0.1.0"
---

# Social Content

Draft platform-native, human-sounding social posts for indie makers and developers across X, LinkedIn, Reddit, Product Hunt, Hacker News, and Bluesky.

## Hard Guardrails

- **Draft-only — NEVER auto-post**: Never call social platform publishing APIs, browser-post on behalf of the user, or request SNS OAuth tokens/credentials. Always save drafts as editable local Markdown files for human review.
- **No AI slop or hype clichés**: Avoid hollow buzzwords and telltale AI phrasing (e.g., "delve", "game-changer", "revolutionary", "unleash", "elevate your workflow", "In today's fast-paced world...", "I'm thrilled to announce...", walls of rocket emojis, or hashtag stuffing). Also ban every term in `brand.avoid_words`.
- **Factual honesty**: Never contradict `positioning.non_claims`, never exaggerate `product.status` (e.g., do not claim an `in-development` project is live in production), and never invent metrics, testimonials, or user quotes.
- **Privacy**: Never include private PII or secrets in drafts.

## Prerequisites & Inputs

1. Read `product.yaml` (`product`, `audience`, `positioning`, `brand`, `languages`, `channels.targets`).
2. Read `marketing/strategy/marketing-strategy.md` and `marketing/research/brand-research.md` if present.
3. Read [references/platforms.md](references/platforms.md) for platform-specific norms, limits, and taboos before drafting.

## Supported Post Types

Ask or infer which post type(s) the user needs:
- `release` — Initial release or version update (what changed, why it matters, link)
- `feature` — Deep dive on one specific feature or design trade-off
- `progress` — Short concrete dev update (what shipped, what broke, what is next)
- `build-in-public` — Honest reflection on architecture, lessons learned, or open questions
- `product` — Concise product introduction (problem → simple explanation → who it is for)
- `oss` — Open-source / GitHub repository share (stack, license, self-hosting, non-promises, feedback ask)

## Step-by-Step Workflow

1. **Select target platforms & languages**:
   - Default to `channels.targets` and `languages.supported` from `product.yaml` (or narrow to what the user requested).
   - When writing in multiple languages (e.g., `en` and `ja`), **localize naturally** rather than literally translating English idioms into awkward Japanese (or vice versa).
2. **Apply platform norms** from [references/platforms.md](references/platforms.md):
   - Match each community's expectations (e.g., Show HN technical candor on Hacker News, zero-shill problem context on Reddit, crisp hooks + visual slot notes on X/Bluesky, maker comment on Product Hunt).
3. **Draft with concrete specifics**:
   - Lead with the concrete problem, technical choice, or observable behavior—not adjectives.
   - Include a clear placeholder `[Attach: marketing/assets/...]` where a screenshot, OGP card, or demo GIF improves the post.
   - Provide 2–3 distinct angle variants per requested platform when helpful (e.g., technical angle vs. story angle).
4. **Run a self-audit before saving**:
   - Check every draft against `positioning.non_claims`, `brand.avoid_words`, and character limits.
   - Strip filler intros, robotic transitions, and unnecessary hashtags.
5. **Save drafts** to `marketing/social/<platform>-<lang>.md` (or a combined `marketing/social/drafts-<lang>.md` if the user prefers a single file).

## Output Template (`marketing/social/<platform>-<lang>.md`)

```markdown
# Social Drafts — <Platform> (<lang>)

- **Product**: <Product Name> (`<status>`)
- **Post type**: <release | feature | progress | build-in-public | product | oss>
- **Review status**: Draft (human review required — do not auto-post)

## Variant 1: <Angle Name>
- **Suggested visual**: `[Optional: screenshot / OGP / demo GIF path]`
- **Approx. length**: <chars>

<Draft copy here>

## Variant 2: <Angle Name>
...

## Pre-Publish Human Checklist
- [ ] All claims match current shipped behavior and `non_claims`
- [ ] Links, handles, and attached media verified locally
- [ ] Complies with target community / subreddit / platform rules
```
