#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { initProductConfig } from "./config/init.js";
import { loadProductConfig } from "./config/schema.js";
import {
  installSkills,
  type InstallScope,
  type SupportedAgent,
} from "./installer/install-skills.js";
import { validateSkillsDirectory } from "./skills/validator.js";
import { recordProductDemo, type DemoOutputFormat } from "./video/demo.js";
import {
  generatePromoVideo,
  PROMO_ASPECTS,
  type PromoAspect,
} from "./video/promo.js";
import { generateVisualCard, VISUAL_TEMPLATES, type VisualTemplateName } from "./visual/ogp.js";
import {
  buildScreenshotTargets,
  captureScreenshots,
  resolvePageWaitUntil,
  type ViewportPresetName,
} from "./visual/screenshot.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_SKILLS_DIR = path.resolve(__dirname, "../skills");

function printHelp(): void {
  console.log(`pocketshout — Small toolkit. Big voice.

Usage:
  pocketshout init [options]
      Create a starter product.yaml in the current directory (or --out path).
      --out <file>         Output config path (default: product.yaml)
      --force              Overwrite an existing file at --out

  pocketshout validate <file.yaml> [more.yaml...]
      Validate product.yaml config files with Zod schema, secret checks, and WCAG contrast warnings.

  pocketshout validate-skills [skills-dir]
      Validate Agent Skills (agentskills.io compliance, flat 1-level layout, <=500 lines).

  pocketshout install [options]
      Install canonical skills into Cursor, Codex, and/or Claude Code.
      --agents <list>      Comma-separated: cursor,codex,claude (default: cursor,codex,claude)
      --scope <scope>      project | user (default: project)
      --target <dir>       Project root when --scope project (default: cwd)
      --source <dir>       Canonical skills dir (default: bundled skills/)
      --cursor-legacy      Use .cursor/skills instead of .agents/skills for Cursor
      --copy               Copy skill directories instead of symlinking
      --dry-run            Preview planned actions without changing files
      --check              Verify installed skills match canonical source
      --uninstall          Remove installed pocketshout skills from target agents
      --force              Override ownership checks when overwriting/removing non-pocketshout entries

  pocketshout screenshot [options]
      Capture product UI screenshots with Playwright.
      --config <file>      Path to product.yaml
      --url <url>          Target http(s) URL (overrides config)
      --out <dir>          Output directory (default: marketing/assets/screenshots)
      --preset <name>      desktop | mobile | wide | all
      --wait-until <mode>  load | domcontentloaded | networkidle (default: load)

  pocketshout ogp [options]
      Render OGP / SNS share card PNG via Playwright HTML/CSS templates.
      --config <file>      Path to product.yaml (required)
      --template <name>    ogp | social-square | release-card (default: ogp)
      --out <file>         Output PNG path (default: marketing/assets/ogp/<template>.png)
      --headline <text>    Optional headline override
      --one-liner <text>   Optional one-liner override
      --badge <text>       Optional badge override
      --footer <text>      Optional footer override
      --lang <tag>         Optional BCP-47 language tag override (e.g. en, ja, zh-Hans)
      --hide-product-name  Hide adjacent text product name next to logo
      --screenshot <file>  Optional local PNG screenshot to embed
      --logo <file>        Optional local logo PNG/SVG to embed
      --font-display-file  Optional local display font (.woff2/.woff/.ttf/.otf) to embed
      --font-body-file     Optional local body font (.woff2/.woff/.ttf/.otf) to embed

  pocketshout demo [options]
      Record a local browser walkthrough and convert to MP4 & GIF via external ffmpeg.
      --config <file>      Path to product.yaml
      --url <url>          Target http(s) URL (overrides config)
      --out <dir>          Output directory (default: marketing/assets/demo)
      --name <basename>    Output base filename (default: demo)
      --duration <sec>     Recording duration in seconds (default: 5; scroll mode)
      --format <fmt>       both | mp4 | gif (default: both)
      --steps <file>       Optional YAML/JSON declarative interaction steps file
      --wait-until <mode>  load | domcontentloaded | networkidle (default: load)
      --no-scroll          Disable default vertical scroll animation

  pocketshout promo [options]
      Generate an animated promo GIF / MP4 from product.yaml (and optional real screenshots).
      --config <file>      Path to product.yaml (required)
      --out <dir>          Output directory (default: marketing/assets/promo)
      --name <basename>    Output base filename (default: promo)
      --aspect <name>      landscape | square | portrait (default: landscape)
      --format <fmt>       both | mp4 | gif (default: both)
      --fps <num>          Frames per second, 8-20 (default: 12)
      --headline <text>    Optional headline override
      --one-liner <text>   Optional one-liner override
      --badge <text>       Optional badge override
      --footer <text>      Optional footer override
      --lang <tag>         Optional BCP-47 language tag override (e.g. en, ja)
      --feature <text>     Optional feature highlight override (repeatable, max 3)
      --screenshot <file>  Optional real screenshot PNG/JPEG/WebP (repeatable, max 3)
      --logo <file>        Optional local logo PNG/SVG to embed
      --font-display-file  Optional local display font (.woff2/.woff/.ttf/.otf) to embed
      --font-body-file     Optional local body font (.woff2/.woff/.ttf/.otf) to embed
      --hide-product-name  Hide adjacent text product name next to logo
`);
}

function parseAgents(raw: string): SupportedAgent[] {
  const allowed = new Set<SupportedAgent>(["cursor", "codex", "claude"]);
  const parts = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const agents: SupportedAgent[] = [];
  for (const part of parts) {
    if (!allowed.has(part as SupportedAgent)) {
      throw new Error(`Unsupported agent '${part}'. Supported: cursor, codex, claude`);
    }
    agents.push(part as SupportedAgent);
  }
  if (agents.length === 0) {
    throw new Error("At least one agent must be specified via --agents");
  }
  return agents;
}

async function runInit(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      out: { type: "string", default: "product.yaml" },
      force: { type: "boolean", default: false },
    },
  });

  const result = await initProductConfig({
    outFile: values.out,
    force: values.force,
  });

  console.log(
    `${result.overwritten ? "Overwrote" : "Created"} ${result.outFile}`,
  );
  console.log("Next step: edit product.yaml and run 'pocketshout validate product.yaml'.");
  return 0;
}

async function runValidate(args: string[]): Promise<number> {
  if (args.length === 0) {
    console.error("Error: provide at least one product.yaml path.");
    return 1;
  }
  let allOk = true;
  for (const filePath of args) {
    const result = await loadProductConfig(filePath);
    if (result.ok) {
      console.log(`OK: ${filePath} (${result.config?.product.name})`);
      for (const warn of result.warnings) {
        console.warn(`WARN: ${warn}`);
      }
    } else {
      allOk = false;
      console.error(`FAIL: ${filePath}`);
      for (const err of result.errors) {
        console.error(`  - ${err}`);
      }
    }
  }
  return allOk ? 0 : 1;
}

async function runValidateSkills(args: string[]): Promise<number> {
  const skillsDir = args[0] ?? REPO_SKILLS_DIR;
  const result = await validateSkillsDirectory(skillsDir);
  for (const skill of result.skills) {
    console.log(`OK: ${skill.name} (${skill.lineCount} lines)`);
  }
  if (!result.ok) {
    console.error(`Skill validation failed with ${result.issues.length} issue(s):`);
    for (const issue of result.issues) {
      console.error(`  - [${issue.skill}] ${issue.message} (${issue.file})`);
    }
    return 1;
  }
  console.log(`Validated ${result.skills.length} skill(s) successfully.`);
  return 0;
}

async function runInstall(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      agents: { type: "string", default: "cursor,codex,claude" },
      scope: { type: "string", default: "project" },
      target: { type: "string" },
      source: { type: "string", default: REPO_SKILLS_DIR },
      "cursor-legacy": { type: "boolean", default: false },
      copy: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      check: { type: "boolean", default: false },
      uninstall: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
    },
  });

  const scope = values.scope as InstallScope;
  if (scope !== "project" && scope !== "user") {
    throw new Error(`Invalid --scope '${values.scope}'. Use 'project' or 'user'.`);
  }

  const summary = await installSkills({
    sourceDir: values.source ?? REPO_SKILLS_DIR,
    agents: parseAgents(values.agents ?? "cursor,codex,claude"),
    scope,
    targetRoot: values.target,
    useCursorLegacyDir: values["cursor-legacy"],
    copy: values.copy,
    dryRun: values["dry-run"],
    check: values.check,
    uninstall: values.uninstall,
    force: values.force,
  });

  for (const warning of summary.warnings) {
    console.warn(`WARN: ${warning}`);
  }
  for (const action of summary.actions) {
    console.log(
      `[${action.mode}] (${action.agentGroup}) ${action.skill} -> ${action.destPath}${action.detail ? ` (${action.detail})` : ""}`,
    );
  }
  return summary.ok ? 0 : 1;
}

async function runScreenshot(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      config: { type: "string" },
      url: { type: "string" },
      out: { type: "string", default: "marketing/assets/screenshots" },
      preset: { type: "string" },
      "wait-until": { type: "string", default: "load" },
      "reduced-motion": { type: "boolean", default: false },
    },
  });

  let config;
  if (values.config) {
    const res = await loadProductConfig(values.config);
    if (!res.ok || !res.config) {
      console.error(`Invalid config ${values.config}:\n  - ${res.errors.join("\n  - ")}`);
      return 1;
    }
    config = res.config;
  }

  const preset = values.preset as ViewportPresetName | undefined;
  if (preset && !["desktop", "mobile", "wide", "all"].includes(preset)) {
    throw new Error(`Invalid --preset '${preset}'. Use desktop, mobile, wide, or all.`);
  }

  const waitUntil = resolvePageWaitUntil(values["wait-until"]);

  const targets = buildScreenshotTargets({
    config,
    url: values.url,
    preset,
  });
  const written = await captureScreenshots({
    targets,
    outDir: values.out ?? "marketing/assets/screenshots",
    reducedMotion: values["reduced-motion"],
    waitUntil,
  });

  for (const file of written) {
    console.log(`Captured: ${file}`);
  }
  return 0;
}

async function runOgp(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      config: { type: "string" },
      template: { type: "string", default: "ogp" },
      out: { type: "string" },
      headline: { type: "string" },
      "one-liner": { type: "string" },
      badge: { type: "string" },
      footer: { type: "string" },
      lang: { type: "string" },
      "hide-product-name": { type: "boolean", default: false },
      screenshot: { type: "string" },
      logo: { type: "string" },
      "font-display-file": { type: "string" },
      "font-body-file": { type: "string" },
    },
  });

  if (!values.config) {
    throw new Error("--config <product.yaml> is required for 'ogp'.");
  }

  const template = (values.template ?? "ogp") as VisualTemplateName;
  if (!(template in VISUAL_TEMPLATES)) {
    throw new Error(
      `Unknown --template '${template}'. Supported: ${Object.keys(VISUAL_TEMPLATES).join(", ")}`,
    );
  }

  const res = await loadProductConfig(values.config);
  if (!res.ok || !res.config) {
    console.error(`Invalid config ${values.config}:\n  - ${res.errors.join("\n  - ")}`);
    return 1;
  }

  const outFile = values.out ?? path.join("marketing/assets/ogp", `${template}.png`);
  const rendered = await generateVisualCard({
    config: res.config,
    configDir: path.dirname(path.resolve(values.config)),
    template,
    outFile,
    headline: values.headline,
    oneLiner: values["one-liner"],
    badge: values.badge,
    footer: values.footer,
    lang: values.lang,
    hideProductName: values["hide-product-name"],
    screenshotPath: values.screenshot,
    logoPath: values.logo,
    fontDisplayFile: values["font-display-file"],
    fontBodyFile: values["font-body-file"],
  });

  console.log(`Generated ${rendered.width}x${rendered.height} PNG: ${rendered.outFile}`);
  for (const warn of rendered.warnings) {
    console.warn(`WARN: ${warn}`);
  }
  return 0;
}

async function runDemo(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      config: { type: "string" },
      url: { type: "string" },
      out: { type: "string", default: "marketing/assets/demo" },
      name: { type: "string", default: "demo" },
      duration: { type: "string" },
      format: { type: "string", default: "both" },
      steps: { type: "string" },
      "wait-until": { type: "string", default: "load" },
      "no-scroll": { type: "boolean", default: false },
    },
  });

  let config;
  if (values.config) {
    const res = await loadProductConfig(values.config);
    if (!res.ok || !res.config) {
      console.error(`Invalid config ${values.config}:\n  - ${res.errors.join("\n  - ")}`);
      return 1;
    }
    config = res.config;
  }

  const format = (values.format ?? "both") as DemoOutputFormat;
  if (!["both", "mp4", "gif"].includes(format)) {
    throw new Error(`Invalid --format '${format}'. Use both, mp4, or gif.`);
  }

  let durationSec: number | undefined;
  if (values.duration !== undefined) {
    durationSec = Number(values.duration);
    if (!Number.isFinite(durationSec) || durationSec < 2 || durationSec > 60) {
      throw new Error("--duration must be a number between 2 and 60 seconds.");
    }
  } else if (!values.steps) {
    durationSec = 5;
  }

  const waitUntil = resolvePageWaitUntil(values["wait-until"]);

  const result = await recordProductDemo({
    config,
    url: values.url,
    outDir: values.out ?? "marketing/assets/demo",
    baseName: values.name ?? "demo",
    durationSec,
    format,
    scrollDemo: values["no-scroll"] ? false : undefined,
    stepsPath: values.steps,
    waitUntil,
  });

  console.log(`Captured ${result.frameCount} demo frames.`);
  if (result.framesDir) console.log(`Saved raw frames: ${result.framesDir}`);
  if (result.mp4Path) console.log(`Converted MP4: ${result.mp4Path}`);
  if (result.gifPath) console.log(`Converted GIF: ${result.gifPath}`);
  for (const warn of result.warnings) {
    console.warn(`WARN: ${warn}`);
  }
  return 0;
}

async function runPromo(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      config: { type: "string" },
      out: { type: "string", default: "marketing/assets/promo" },
      name: { type: "string", default: "promo" },
      aspect: { type: "string", default: "landscape" },
      format: { type: "string", default: "both" },
      fps: { type: "string", default: "12" },
      headline: { type: "string" },
      "one-liner": { type: "string" },
      badge: { type: "string" },
      footer: { type: "string" },
      lang: { type: "string" },
      feature: { type: "string", multiple: true },
      screenshot: { type: "string", multiple: true },
      logo: { type: "string" },
      "font-display-file": { type: "string" },
      "font-body-file": { type: "string" },
      "hide-product-name": { type: "boolean", default: false },
    },
  });

  if (!values.config) {
    throw new Error("--config <product.yaml> is required for 'promo'.");
  }

  const aspect = (values.aspect ?? "landscape") as PromoAspect;
  if (!(aspect in PROMO_ASPECTS)) {
    throw new Error(
      `Invalid --aspect '${aspect}'. Supported: ${Object.keys(PROMO_ASPECTS).join(", ")}`,
    );
  }

  const format = (values.format ?? "both") as DemoOutputFormat;
  if (!["both", "mp4", "gif"].includes(format)) {
    throw new Error(`Invalid --format '${format}'. Use both, mp4, or gif.`);
  }

  const fps = Number(values.fps ?? "12");
  if (!Number.isFinite(fps) || fps < 8 || fps > 20) {
    throw new Error("--fps must be a number between 8 and 20.");
  }

  const res = await loadProductConfig(values.config);
  if (!res.ok || !res.config) {
    console.error(`Invalid config ${values.config}:\n  - ${res.errors.join("\n  - ")}`);
    return 1;
  }

  const result = await generatePromoVideo({
    config: res.config,
    configDir: path.dirname(path.resolve(values.config)),
    outDir: values.out ?? "marketing/assets/promo",
    baseName: values.name ?? "promo",
    aspect,
    format,
    fps,
    headline: values.headline,
    oneLiner: values["one-liner"],
    badge: values.badge,
    footer: values.footer,
    lang: values.lang,
    features: values.feature,
    screenshotPaths: values.screenshot,
    logoPath: values.logo,
    fontDisplayFile: values["font-display-file"],
    fontBodyFile: values["font-body-file"],
    hideProductName: values["hide-product-name"],
  });

  console.log(
    `Rendered ${result.frameCount} promo frames (${result.width}x${result.height}, ${(result.durationMs / 1000).toFixed(1)}s).`,
  );
  if (result.framesDir) console.log(`Saved raw frames: ${result.framesDir}`);
  if (result.mp4Path) console.log(`Generated MP4: ${result.mp4Path}`);
  if (result.gifPath) console.log(`Generated GIF: ${result.gifPath}`);
  for (const warn of result.warnings) {
    console.warn(`WARN: ${warn}`);
  }
  return 0;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === "-h" || command === "--help" || command === "help") {
    printHelp();
    process.exit(0);
  }

  let exitCode = 0;
  try {
    switch (command) {
      case "init":
        exitCode = await runInit(rest);
        break;
      case "validate":
        exitCode = await runValidate(rest);
        break;
      case "validate-skills":
        exitCode = await runValidateSkills(rest);
        break;
      case "install":
        exitCode = await runInstall(rest);
        break;
      case "screenshot":
        exitCode = await runScreenshot(rest);
        break;
      case "ogp":
        exitCode = await runOgp(rest);
        break;
      case "demo":
        exitCode = await runDemo(rest);
        break;
      case "promo":
        exitCode = await runPromo(rest);
        break;
      default:
        console.error(`Unknown command: ${command}\n`);
        printHelp();
        exitCode = 1;
    }
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    exitCode = 1;
  }

  process.exit(exitCode);
}

await main();
