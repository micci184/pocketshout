# Contributing to pocketshout

Thank you for your interest in contributing to **pocketshout**!

Please read [AGENTS.md](AGENTS.md) alongside this guide—it covers our Agent Skills single-source-of-truth rules, factual integrity standards, security guardrails, and license hygiene.

## Ways to contribute

- Improve or add product-agnostic marketing skills and templates
- Fix bugs in CLI scripts, schemas, or visual/video pipelines
- Improve documentation and translations (English primary, Japanese companion docs)
- Report bugs or propose focused, indie-maker-friendly features

## Guiding principles for contributions

1. **Stay product-agnostic**: Never hardcode a specific product, brand, or URL into skills, templates, or scripts. Example configs belong under `examples/`.
2. **Keep it lean**: Avoid unnecessary frameworks, backend services, databases, or heavy abstractions.
3. **Single source of truth for skills**: Put all skills in `skills/<skill-name>/SKILL.md` (flat 1-level layout) following the [Agent Skills specification](https://agentskills.io/specification). Do not duplicate skill files per AI agent.
4. **No auto-posting**: Do not add direct SNS publishing or automated posting integrations. Outputs must stay human-reviewable local artifacts.
5. **License & security review**:
   - Check the license of every new dependency from its official repository.
   - Do not add non-OSI / proprietary dependencies (such as Remotion) to core `dependencies`.
   - Never commit secrets, tokens, or PII.

## Pull request workflow

1. Fork the repository and create a branch from `main` with a clear, descriptive name (e.g., `feat/social-content-skill`, `fix/yaml-validation`).
2. Keep pull requests focused on a single issue or topic.
3. Update relevant documentation (`README.md`, `README.ja.md`, etc.) when behavior or user-facing features change.
4. Run all local validation checks and tests before opening a pull request.
5. Fill out the pull request template completely, including verification steps and any license or security considerations.

## Code of conduct & communication

Be respectful, direct, and constructive in issues, pull requests, and reviews. Distinguish verified facts from assumptions when discussing bugs, metrics, or external tool behavior.
