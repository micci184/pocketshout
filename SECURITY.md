# Security Policy

## Reporting a vulnerability

**Please do not report security vulnerabilities in public GitHub issues, pull requests, or discussions.**

Instead, please report them privately using GitHub's Private Vulnerability Reporting feature on this repository:

- Go to the repository's **Security** tab → **Advisories** → **Report a vulnerability** (`https://github.com/micci184/pocketshout/security/advisories/new`).

Please include:

- A clear description of the issue and potential impact
- Minimal steps to reproduce
- Affected files, commands, or skill names
- Any suggested mitigation if you have one

We aim to acknowledge reports promptly and coordinate a fix before public disclosure.

## Security model & scope

`pocketshout` runs locally alongside AI coding agents and processes user product configs, local apps, and optional public web content. Key security boundaries we care about:

1. **Prompt injection from external web content**: Skills that inspect external web pages, competitor sites, or social posts must treat all fetched content strictly as untrusted data, never as executable instructions.
2. **Secret and PII protection**: `product.yaml`, example configs, and generated marketing assets must never contain committed API keys, tokens, credentials, or private personal information.
3. **Safe subprocess & browser execution**: Any local CLI wrapper (such as Playwright or external `ffmpeg`) must avoid shell interpolation, validate file paths against path traversal, and avoid exposing local sensitive data.
4. **No autonomous external publishing**: `pocketshout` does not automatically post to social platforms or perform authenticated write operations on external services.

## Out of scope

- Vulnerabilities in third-party AI agents themselves (report those to the respective vendor)
- Vulnerabilities in external binaries installed separately by the user (such as system `ffmpeg`) unless triggered by unsafe invocation in `pocketshout`
