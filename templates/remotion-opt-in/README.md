# Opt-In Remotion Demo Video Template

> **IMPORTANT LICENSE NOTICE (Remotion License v5.0)**  
> **Remotion is NOT OSI-approved open source software.** It is distributed under the proprietary **Remotion License** ([remotion.dev/docs/terms](https://www.remotion.dev/docs/terms) · [License FAQ](https://www.remotion.dev/docs/license/faq)):
> - **Free License**: Individuals, teams/companies with **up to 3 total headcount** (as of v5.0, founders, contractors, and freelancers count toward headcount), and eligible non-profit organizations.
> - **Company License (paid)**: Required for organizations with **4 or more total headcount**.
>
> Because `pocketshout` is MIT-licensed and used by organizations of all sizes, Remotion is **intentionally excluded from the root `package.json`** and isolated in this opt-in directory.
>
> If you want a **100% open-source** workflow with no proprietary license threshold, use the default `pocketshout demo` command (Playwright + external `ffmpeg`) instead.

## Usage (only if you qualify for Remotion Free License or hold a Company License)

1. Confirm your license eligibility at https://www.remotion.dev/docs/license/pricing.
2. Install dependencies inside this opt-in directory only:

```bash
cd templates/remotion-opt-in
pnpm install
```

3. Preview interactively in Remotion Studio:

```bash
pnpm start
```

4. Render an MP4 using custom props (pass values from your `product.yaml`):

```bash
pnpm exec remotion render ProductDemo out/demo.mp4 \
  --props='{"productName":"My Product","tagline":"Small toolkit. Big voice.","features":["Fast local workflow","Product-agnostic config","Open-source MIT"],"brandColor":"#2563EB","primaryColor":"#111827","backgroundColor":"#FFFFFF"}'
```
