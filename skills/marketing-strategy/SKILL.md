---
name: marketing-strategy
description: Create a practical, budget-aware marketing strategy from product.yaml and prior research, covering target users (ICP), positioning, value proposition, channel strategy, release strategy, acquisition loops, and realistic KPIs for indie, OSS, or non-profit products. Use when planning how to position, distribute, and grow a product.
license: MIT
metadata:
  author: pocketshout
  version: "0.1.0"
---

# Marketing Strategy

Build a realistic, actionable marketing strategy sized for indie makers, solo developers, small teams, open-source maintainers, or non-profit projects.

## Prerequisites & Inputs

1. Read `product.yaml` (especially `product.status`, `product.pricing`, `product.license`, `audience`, `positioning`, `channels.targets`, `launch.goals`, and `languages`).
2. Read prior local research if present:
   - `marketing/research/market-research.md`
   - `marketing/research/brand-research.md`
3. If the product is free, open-source, or non-profit (`pricing` indicates free/OSS/non-profit), adapt goals and KPIs accordingly (e.g., GitHub stars, self-hosters, contributors, thoughtful feedback, sustainable community rather than paid MRR).

## Core Principles & Guardrails

- **Budget & scale realism**: Default to $0 / low-budget, high-leverage organic channels suitable for an indie builder with limited weekly hours. Only suggest paid acquisition if the user explicitly states a budget.
- **No fabricated benchmarks**: Label all target ranges and projections as `[Inference / Hypothesis]` rather than guaranteed outcomes.
- **Honor `non_claims` and `product.status`**: If `product.status` is `concept` or `in-development`, focus on build-in-public, architecture/story sharing, early feedback, and waitlist/star growth—never position an unlaunched app as live in production.
- **Respect community norms**: Never recommend spam, astroturfing, engagement pods, or automated posting.

## Step-by-Step Workflow

1. **Define Target Users (ICP & Segments)**:
   - Clarify primary vs. secondary users, where they actually hang out online, and what trigger makes them care.
2. **Craft Positioning & Value Proposition**:
   - Write a crisp positioning statement (For [audience], who [pain], [Product] is a [category] that [key benefit], unlike [alternative] because [factual differentiator]).
   - Create 3–4 messaging pillars grounded in `positioning.key_features` and checked against `positioning.non_claims`.
3. **Prioritize Channels**:
   - Rank `channels.targets` (plus developer-native channels like GitHub README, dev blogs, changelogs) into Primary (weekly focus) vs. Secondary (launch/milestone only) with clear rationale and effort estimate (low/medium/high effort, no calendar promises).
4. **Design Release & Acquisition Strategy**:
   - Map staged milestones (e.g., Soft/Developer Preview → Public Launch → Ongoing Build-in-Public / SEO / OSS Documentation loops).
   - Identify organic sharing mechanics built into the product or repo itself (README clarity, demo GIF, shareable output, good first issues).
5. **Define Realistic KPIs & Review Cadence**:
   - Pair leading indicators (feedback replies, click-throughs, clones/tries) with lagging indicators (stars, active users, retention, or revenue if commercial), using privacy-respecting measurement methods.
6. **Write editable Markdown output** to `marketing/strategy/marketing-strategy.md`.

## Required Output Structure (`marketing/strategy/marketing-strategy.md`)

```markdown
# Marketing Strategy: <Product Name>

- **Date**: YYYY-MM-DD
- **Product status**: <status>
- **Model / Budget assumption**: <free-oss / non-profit / indie SaaS, organic $0 default>

## 1. Target Users (ICP)
## 2. Positioning & Value Proposition
- Positioning statement
- Messaging pillars (fact-checked against `non_claims`)
## 3. Channel Strategy & Prioritization
| Channel | Role | Content Angle | Cadence / Effort | Why It Fits |
|---|---|---|---|---|
## 4. Release Strategy
## 5. Organic Acquisition Loops
## 6. Realistic KPIs & Privacy-Friendly Measurement
- Clearly mark target numbers as `[Hypothesis]` to revisit after initial launch data.
## 7. Risks, Constraints & Anti-Patterns to Avoid
```

## Quality Checklist Before Finishing

- Strategy fits the actual pricing/non-profit/OSS model and current `product.status`.
- All claims respect `positioning.non_claims` and `brand.avoid_words`.
- Clear separation between verified product facts and strategic hypotheses.
