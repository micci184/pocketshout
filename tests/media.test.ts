import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadProductConfig } from "../src/config/schema.js";
import {
  MAX_DEMO_STEPS,
  MAX_STEP_WAIT_MS,
  recordProductDemo,
  validateDemoStepsString,
} from "../src/video/demo.js";
import {
  buildPromoMotionHtml,
  generatePromoVideo,
  pickContrastingTextColor,
} from "../src/video/promo.js";
import {
  buildGifEncodeArgs,
  buildGifPaletteArgs,
  buildMp4Args,
  buildMp4FromFramesArgs,
  checkFfmpeg,
  validateFfmpegPath,
} from "../src/video/ffmpeg.js";
import { launchBrowser, resolveChromiumExecutablePath } from "../src/visual/browser.js";
import {
  buildVisualCardHtml,
  escapeHtml,
  generateVisualCard,
  renderTemplateHtml,
  resolveConfigRelativeAsset,
  resolveVisualLang,
  safeHexColor,
  sanitizeFontFamily,
  type VisualTemplateName,
} from "../src/visual/ogp.js";
import {
  assertSafeHttpUrl,
  assertSameOriginPath,
  buildScreenshotTargets,
  captureScreenshots,
  formatNavigationError,
  resolvePageWaitUntil,
  resolveSafeOutputFile,
} from "../src/visual/screenshot.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pocketshout-media-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

function readPngDimensions(pngBuf: Buffer): { width: number; height: number } {
  expect(pngBuf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return {
    width: pngBuf.readUInt32BE(16),
    height: pngBuf.readUInt32BE(20),
  };
}

async function startLocalTestServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>pocketshout smoke app</title>
          <style>
            body { margin: 0; font-family: system-ui, sans-serif; background: #FAFAF2; color: #20251D; }
            header { padding: 48px; background: #DDFC55; }
            section { padding: 48px; height: 900px; }
          </style>
        </head>
        <body>
          <header><h1>Sample Indie App</h1><p>Smoke test screen for pocketshout.</p></header>
          <section><h2>Core workflow</h2><p>Clean deterministic local page.</p></section>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind local test server");
  }
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

describe("media security & argument builders", () => {
  it("escapes HTML, prevents secondary template injection, and whitelists CSS font-family", () => {
    expect(escapeHtml(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );

    // Secondary template injection: {{LOGO_HTML}} inside PRODUCT_NAME must NOT be expanded
    const rendered = renderTemplateHtml("<h1>{{PRODUCT_NAME}}</h1><div>{{LOGO_HTML}}</div>", {
      PRODUCT_NAME: "Evil {{LOGO_HTML}}",
      LOGO_HTML: '<img src="secret" />',
    });
    expect(rendered).toBe('<h1>Evil {{LOGO_HTML}}</h1><div><img src="secret" /></div>');

    expect(safeHexColor("#DDFC55", "#000000")).toBe("#DDFC55");
    expect(safeHexColor("red; background:url(x)", "#000000")).toBe("#000000");

    expect(sanitizeFontFamily('"Nunito", system-ui, sans-serif', "system-ui")).toBe(
      '"Nunito", system-ui, sans-serif',
    );
    expect(sanitizeFontFamily("Nunito; } body { display:none", "system-ui")).toBe("system-ui");
    expect(sanitizeFontFamily("Nunito 800 (Latin) / system-ui", "system-ui")).toBe("system-ui");
    expect(sanitizeFontFamily("url(https://evil.example/font.woff2)", "system-ui")).toBe("system-ui");
  });

  it("resolves config-relative logo_path safely and blocks path/symlink traversal", async () => {
    const configDir = await makeTempDir();
    const outsideDir = await makeTempDir();
    await mkdir(path.join(configDir, "assets"), { recursive: true });
    const insideLogo = path.join(configDir, "assets", "logo.svg");
    const outsideLogo = path.join(outsideDir, "secret.svg");
    await writeFile(insideLogo, "<svg></svg>", "utf8");
    await writeFile(outsideLogo, "<svg></svg>", "utf8");

    const escapedSymlink = path.join(configDir, "assets", "escape.svg");
    await symlink(outsideLogo, escapedSymlink);

    const resolvedInside = await resolveConfigRelativeAsset("assets/logo.svg", configDir);
    expect(resolvedInside.endsWith(path.join("assets", "logo.svg"))).toBe(true);

    await expect(resolveConfigRelativeAsset("../outside.svg", configDir)).rejects.toThrow(/escapes/);
    await expect(resolveConfigRelativeAsset("/etc/passwd", configDir)).rejects.toThrow(/relative/);
    await expect(resolveConfigRelativeAsset("assets/escape.svg", configDir)).rejects.toThrow(/symlink escapes/);
  });

  it("blocks unsafe URLs, origin-escaping screenshot paths, and output path traversal", () => {
    expect(() => assertSafeHttpUrl("javascript:alert(1)")).toThrow();
    expect(() => assertSafeHttpUrl("file:///etc/passwd")).toThrow();
    expect(assertSafeHttpUrl("http://localhost:5173/").protocol).toBe("http:");

    const base = new URL("http://localhost:5173");
    expect(assertSameOriginPath("/docs", base).toString()).toBe("http://localhost:5173/docs");
    expect(() => assertSameOriginPath("//169.254.169.254/latest/meta-data", base)).toThrow();
    expect(() => assertSameOriginPath("/\\evil.example/steal", base)).toThrow();

    expect(() =>
      buildScreenshotTargets({
        url: "http://localhost:5173",
        config: {
          schema_version: "0.1",
          product: {
            name: "X",
            tagline: "T",
            one_liner: "O",
            description: "",
            status: "beta",
            category: "",
            pricing: "",
            license: "",
            urls: { homepage: "", repository: "", demo: "", docs: "" },
          },
          audience: { primary: ["Devs"], secondary: [], pain_points: [] },
          positioning: { key_features: ["F"], differentiators: [], non_claims: [], competitors: [] },
          brand: {
            tone: [],
            avoid_words: [],
            colors: { brand: "", primary: "", background: "", surface: "", text: "", muted: "", accent: "", danger: "" },
            fonts: { display: "system-ui", body: "system-ui" },
            logo_path: "",
            logo_type: "icon",
          },
          languages: { primary: "en", supported: ["en"] },
          channels: { targets: ["x"] },
          launch: { target_window: "TBD", goals: [] },
          assets: {
            app_url_local: "http://localhost:5173",
            screenshots: [
              { name: "ssrf", path: "//169.254.169.254/", viewport: { width: 1280, height: 800 } },
            ],
          },
        },
      }),
    ).toThrow(/Unsafe screenshot path/);

    expect(() => resolveSafeOutputFile("/tmp/out", "../escape.png")).toThrow();
    expect(() => resolveSafeOutputFile("/tmp/out", "sub/file.png")).toThrow();
    expect(resolveSafeOutputFile("/tmp/out", "home.png")).toBe(path.resolve("/tmp/out/home.png"));
  });

  it("validates ffmpeg paths/bounds and guarantees even widths for odd maxWidth", () => {
    expect(() => validateFfmpegPath("-evil.mp4", "input")).toThrow(/leading '-'/);
    expect(() => validateFfmpegPath("http://169.254.169.254/v.mp4", "input")).toThrow(/Protocol-style/);
    expect(() => validateFfmpegPath("concat:/etc/passwd", "input")).toThrow(/Protocol-style/);

    expect(() => buildMp4Args("/tmp/in.webm", "/tmp/out.mp4", { maxWidth: Number.NaN })).toThrow(/maxWidth/);
    expect(() => buildMp4Args("/tmp/in.webm", "/tmp/out.mp4", { maxWidth: 100 })).toThrow(/maxWidth/);

    // Odd maxWidth (801) must produce even scale expression trunc(min(800,iw)/2)*2
    const oddArgs = buildMp4Args("/tmp/in.webm", "/tmp/out.mp4", { maxWidth: 801 });
    expect(oddArgs).toContain("scale='trunc(min(800,iw)/2)*2':-2:flags=lanczos");

    const oddFrameArgs = buildMp4FromFramesArgs("/tmp/frame-%04d.png", "/tmp/out.mp4", { maxWidth: 959 });
    expect(oddFrameArgs).toContain("scale='trunc(min(958,iw)/2)*2':-2:flags=lanczos");

    const palArgs = buildGifPaletteArgs("/tmp/in.webm", "/tmp/pal.png", { fps: 12, width: 800 });
    expect(palArgs).toContain(path.resolve("/tmp/pal.png"));
    expect(palArgs.some((a) => a.includes("palettegen"))).toBe(true);

    const gifArgs = buildGifEncodeArgs("/tmp/in.webm", "/tmp/pal.png", "/tmp/out.gif", {
      fps: 12,
      width: 800,
    });
    expect(gifArgs).toContain(path.resolve("/tmp/out.gif"));
    expect(gifArgs.some((a) => a.includes("paletteuse"))).toBe(true);
  });

  it("renders balanced no-screenshot layouts without preview-placeholder and preserves 2-column screenshot showcase", async () => {
    const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
    const cfg = await loadProductConfig(cfgPath);
    expect(cfg.ok && cfg.config).toBeTruthy();

    const templates: VisualTemplateName[] = ["ogp", "social-square", "release-card"];
    for (const template of templates) {
      const noShot = await buildVisualCardHtml({
        config: cfg.config!,
        configDir: path.dirname(cfgPath),
        template,
      });
      expect(noShot.html).toContain("no-screenshot");
      expect(noShot.html).not.toContain("preview-placeholder");
      expect(noShot.html).not.toContain("placeholder-title");
      expect(noShot.html).not.toContain("placeholder-sub");
      if (template === "social-square" || template === "release-card") {
        expect(noShot.html).toContain("Random 1:1 matching");
      }
    }

    const tmp = await makeTempDir();
    const fakeShot = path.join(tmp, "shot.png");
    await writeFile(fakeShot, Buffer.from("89504e470d0a1a0a", "hex"));

    for (const template of templates) {
      const withShot = await buildVisualCardHtml({
        config: cfg.config!,
        configDir: path.dirname(cfgPath),
        template,
        screenshotPath: fakeShot,
      });
      expect(withShot.html).toContain("has-screenshot");
      expect(withShot.html).toContain('class="preview-frame"');
      expect(withShot.html).toContain("data:image/png;base64,");
    }
  });

  it("handles wordmark logo_type and --hide-product-name without duplicating product name", async () => {
    const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
    const cfg = await loadProductConfig(cfgPath);
    expect(cfg.ok && cfg.config).toBeTruthy();

    const tmp = await makeTempDir();
    const logoSvg = path.join(tmp, "wordmark.svg");
    await writeFile(logoSvg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 32"><text y="24">chatpop</text></svg>', "utf8");

    const wordmarkConfig = {
      ...cfg.config!,
      brand: { ...cfg.config!.brand, logo_type: "wordmark" as const },
    };

    // Wordmark + rendered logo => suppresses adjacent product-name
    const withWordmarkLogo = await buildVisualCardHtml({
      config: wordmarkConfig,
      template: "ogp",
      logoPath: logoSvg,
    });
    expect(withWordmarkLogo.html).toContain("brand-logo--wordmark");
    expect(withWordmarkLogo.html).not.toContain('<span class="product-name">');

    // Wordmark WITHOUT logo => still shows product-name next to brand-dot
    const wordmarkWithoutLogo = await buildVisualCardHtml({
      config: wordmarkConfig,
      template: "ogp",
    });
    expect(wordmarkWithoutLogo.html).toContain('class="brand-dot"');
    expect(wordmarkWithoutLogo.html).toContain('<span class="product-name">chatpop</span>');

    // Icon logo => keeps product-name by default
    const iconWithLogo = await buildVisualCardHtml({
      config: cfg.config!,
      template: "ogp",
      logoPath: logoSvg,
    });
    expect(iconWithLogo.html).toContain('<span class="product-name">chatpop</span>');

    // Explicit --hide-product-name => suppresses product-name even for icon logo
    const hiddenByFlag = await buildVisualCardHtml({
      config: cfg.config!,
      template: "ogp",
      logoPath: logoSvg,
      hideProductName: true,
    });
    expect(hiddenByFlag.html).not.toContain('<span class="product-name">');
  });

  it("supports --lang, --one-liner, --footer overrides with strict validation, escaping, and CJK wrapping", async () => {
    const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
    const cfg = await loadProductConfig(cfgPath);
    expect(cfg.ok && cfg.config).toBeTruthy();

    expect(resolveVisualLang(undefined, cfg.config!)).toBe("en");
    expect(resolveVisualLang("ja", cfg.config!)).toBe("ja");
    expect(resolveVisualLang("zh-Hans", cfg.config!)).toBe("zh-Hans");
    expect(() => resolveVisualLang("", cfg.config!)).toThrow(/Invalid --lang/);
    expect(() => resolveVisualLang('ja" onload="alert(1)', cfg.config!)).toThrow(/Invalid --lang/);
    expect(() => resolveVisualLang("english", cfg.config!)).toThrow(/Invalid --lang/);

    const rendered = await buildVisualCardHtml({
      config: cfg.config!,
      template: "ogp",
      lang: "ja",
      headline: "知らない誰かと、ちょっとだけ。",
      oneLiner: '<b>Cloudflare Workers</b> & Durable Objects で動く匿名チャット',
      footer: 'github.com/micci184/chatpop <script>x</script>',
    });

    expect(rendered.html).toContain('<html lang="ja">');
    expect(rendered.html).toContain("word-break: auto-phrase;");
    expect(rendered.html).toContain("line-break: strict;");
    expect(rendered.html).toContain("overflow-wrap: anywhere;");
    expect(rendered.html).toContain("知らない誰かと、ちょっとだけ。");
    expect(rendered.html).toContain("&lt;b&gt;Cloudflare Workers&lt;/b&gt; &amp; Durable Objects で動く匿名チャット");
    expect(rendered.html).toContain("github.com/micci184/chatpop &lt;script&gt;x&lt;/script&gt;");
    expect(rendered.html).not.toContain("<script>x</script>");
  });

  it("validates declarative demo --steps YAML/JSON strictly and enforces security guardrails", () => {
    const validYaml = `
default_timeout_ms: 3000
steps:
  - action: wait
    ms: 300
  - action: fill
    selector: "#query"
    value: "hello demo"
  - action: click
    selector: "#submit"
  - action: hover
    selector: "#badge"
  - action: press
    key: "Enter"
  - action: scroll
    y: 200
  - action: scroll
    selector: "#footer"
  - action: capture
    count: 3
    interval_ms: 50
`;
    const okYaml = validateDemoStepsString(validYaml, "yaml");
    expect(okYaml.ok).toBe(true);
    expect(okYaml.config?.steps).toHaveLength(8);
    expect(okYaml.warnings).toEqual([]);

    // Bare JSON array is also accepted
    const okJson = validateDemoStepsString(
      JSON.stringify([{ action: "wait", ms: 200 }, { action: "capture", count: 2 }]),
      "json",
    );
    expect(okJson.ok).toBe(true);
    expect(okJson.config?.steps).toHaveLength(2);

    // Rejects arbitrary JS / unknown actions or extra fields
    const evilEval = validateDemoStepsString(
      JSON.stringify({ steps: [{ action: "evaluate", script: "alert(1)" }] }),
      "json",
    );
    expect(evilEval.ok).toBe(false);

    const extraField = validateDemoStepsString(
      JSON.stringify({ steps: [{ action: "click", selector: "#btn", eval: "process.exit(1)" }] }),
      "json",
    );
    expect(extraField.ok).toBe(false);

    // Rejects excessive step count and unbounded wait
    const tooMany = validateDemoStepsString(
      JSON.stringify(Array.from({ length: MAX_DEMO_STEPS + 1 }, () => ({ action: "wait", ms: 10 }))),
      "json",
    );
    expect(tooMany.ok).toBe(false);

    const tooLongWait = validateDemoStepsString(
      JSON.stringify([{ action: "wait", ms: MAX_STEP_WAIT_MS + 1 }]),
      "json",
    );
    expect(tooLongWait.ok).toBe(false);

    // Rejects scroll without selector/x/y and invalid press key
    expect(validateDemoStepsString(JSON.stringify([{ action: "scroll" }]), "json").ok).toBe(false);
    expect(
      validateDemoStepsString(JSON.stringify([{ action: "press", key: "Enter; alert(1)" }]), "json").ok,
    ).toBe(false);

    // Rejects secrets and forbidden keys inside steps file
    const fakeToken = ["ghp", "AbCdEfGhIjKlMnOpQrSt123456"].join("_");
    const secretInFill = validateDemoStepsString(
      JSON.stringify([{ action: "fill", selector: "#tok", value: fakeToken }]),
      "json",
    );
    expect(secretInFill.ok).toBe(false);
    expect(secretInFill.errors.some((e) => e.includes("Potential secret"))).toBe(true);

    const forbiddenKeyInSteps = validateDemoStepsString(
      `api_key: "nope"\nsteps:\n  - action: wait\n    ms: 100\n`,
      "yaml",
    );
    expect(forbiddenKeyInSteps.ok).toBe(false);
    expect(forbiddenKeyInSteps.errors.some((e) => e.includes("Forbidden secret key"))).toBe(true);

    // Emits clear warning when filling a password-like selector with dummy data
    const passwordWarn = validateDemoStepsString(
      JSON.stringify([{ action: "fill", selector: "#demo-password", value: "dummy-pass" }]),
      "json",
    );
    expect(passwordWarn.ok).toBe(true);
    expect(passwordWarn.warnings.some((w) => w.includes("sensitive-looking field"))).toBe(true);
  });

  it("builds safe promo motion HTML with auto-contrast, escaping, wordmark/CJK support, and screenshot bounds", async () => {
    expect(pickContrastingTextColor("#DDFC55")).toBe("#111827");
    expect(pickContrastingTextColor("#2563EB")).toBe("#FFFFFF");
    expect(pickContrastingTextColor("#20251D")).toBe("#FFFFFF");

    const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
    const cfg = await loadProductConfig(cfgPath);
    expect(cfg.ok && cfg.config).toBeTruthy();

    const noShot = await buildPromoMotionHtml({
      config: cfg.config!,
      configDir: path.dirname(cfgPath),
      aspect: "landscape",
      lang: "ja",
      headline: "知らない誰かと、ちょっとだけ。",
      oneLiner: "<b>Cloudflare Workers</b> で動く匿名 1:1 チャット",
      footer: 'github.com/micci184/chatpop <script>alert(1)</script>',
      features: ["特徴A <img onerror=x>", "特徴B", "特徴C"],
      hideProductName: true,
    });

    expect(noShot.width).toBe(1200);
    expect(noShot.height).toBe(675);
    expect(noShot.durationMs).toBe(8_000);
    expect(noShot.html).toContain('<html lang="ja">');
    expect(noShot.html).toContain('data-has-screenshots="false"');
    expect(noShot.html).not.toContain('<span class="product-name">');
    expect(noShot.html).toContain("&lt;b&gt;Cloudflare Workers&lt;/b&gt;");
    expect(noShot.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(noShot.html).toContain("特徴A &lt;img onerror=x&gt;");
    expect(noShot.html).not.toContain("<script>alert(1)</script>");

    const tmp = await makeTempDir();
    const dummyPng = path.join(tmp, "ui.png");
    await writeFile(
      dummyPng,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
        "base64",
      ),
    );

    const withShot = await buildPromoMotionHtml({
      config: cfg.config!,
      configDir: path.dirname(cfgPath),
      aspect: "square",
      screenshotPaths: [dummyPng],
    });
    expect(withShot.width).toBe(960);
    expect(withShot.height).toBe(960);
    expect(withShot.durationMs).toBe(10_500);
    expect(withShot.html).toContain('data-has-screenshots="true"');
    expect(withShot.html).toContain("data:image/png;base64,");

    const portrait = await buildPromoMotionHtml({
      config: cfg.config!,
      configDir: path.dirname(cfgPath),
      aspect: "portrait",
      screenshotPaths: [dummyPng],
    });
    expect(portrait.width).toBe(720);
    expect(portrait.height).toBe(1280);
    expect(portrait.gifWidth).toBe(480);
    expect(portrait.html).toContain('class="aspect-portrait"');
    expect(portrait.html).toContain("phone-notch");

    await expect(
      buildPromoMotionHtml({
        config: cfg.config!,
        screenshotPaths: [dummyPng, dummyPng, dummyPng, dummyPng],
      }),
    ).rejects.toThrow(/At most 3 screenshots/);
  });

  it("formats helpful navigation errors and validates --wait-until options", () => {
    expect(resolvePageWaitUntil(undefined)).toBe("load");
    expect(resolvePageWaitUntil("domcontentloaded")).toBe("domcontentloaded");
    expect(resolvePageWaitUntil("networkidle")).toBe("networkidle");
    expect(() => resolvePageWaitUntil("invalid")).toThrow(/Invalid --wait-until/);

    const refused = formatNavigationError(
      new Error("page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:5173/"),
      "http://localhost:5173/",
      "load",
    );
    expect(refused.message).toContain("connection refused");
    expect(refused.message).toContain("--url");

    const idleTimeout = formatNavigationError(
      new Error("page.goto: Timeout 30000ms exceeded."),
      "http://localhost:5173/",
      "networkidle",
    );
    expect(idleTimeout.message).toContain("WebSockets");
    expect(idleTimeout.message).toContain("--wait-until load");
  });

  it("embeds local @font-face files safely and applies explicit border/on_brand tokens", async () => {
    const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
    const cfg = await loadProductConfig(cfgPath);
    expect(cfg.ok && cfg.config).toBeTruthy();

    const tmp = await makeTempDir();
    const dummyFont = path.join(tmp, "brand.woff2");
    await writeFile(dummyFont, Buffer.from("wOF2dummyfontbytes"));

    const configWithTokens = {
      ...cfg.config!,
      brand: {
        ...cfg.config!.brand,
        colors: {
          ...cfg.config!.brand.colors,
          border: "#77776F",
          on_brand: "#10140E",
        },
        fonts: {
          ...cfg.config!.brand.fonts,
          display_file: "brand.woff2",
          body_file: "",
        },
      },
    };

    const card = await buildVisualCardHtml({
      config: configWithTokens,
      configDir: tmp,
      template: "ogp",
    });
    expect(card.html).toContain("--border: #77776F;");
    expect(card.html).toContain("--on-brand: #10140E;");
    expect(card.html).toContain('@font-face { font-family: "Nunito";');
    expect(card.html).toContain("data:font/woff2;base64,");
    expect(card.expectedLocalFonts).toEqual([]);

    const promo = await buildPromoMotionHtml({
      config: configWithTokens,
      configDir: tmp,
    });
    expect(promo.html).toContain("--border: #77776F;");
    expect(promo.html).toContain("data:font/woff2;base64,");

    // Distinct @font-face family names when both display & body embed files for the same family
    const bodyFontFile = path.join(tmp, "body.woff2");
    await writeFile(bodyFontFile, Buffer.from("wOF2bodyfontbytes"));
    const sameFamilyConfig = {
      ...configWithTokens,
      brand: {
        ...configWithTokens.brand,
        fonts: {
          display: '"Inter", sans-serif',
          body: '"Inter", sans-serif',
          display_file: "brand.woff2",
          body_file: "body.woff2",
        },
      },
    };
    const sameFamilyCard = await buildVisualCardHtml({
      config: sameFamilyConfig,
      configDir: tmp,
      template: "ogp",
    });
    expect(sameFamilyCard.html).toContain('@font-face { font-family: "Inter";');
    expect(sameFamilyCard.html).toContain('@font-face { font-family: "PocketshoutBody";');
    expect(sameFamilyCard.html).toContain('--font-body: "PocketshoutBody", "Inter", sans-serif;');

    const escapingConfig = {
      ...configWithTokens,
      brand: {
        ...configWithTokens.brand,
        fonts: { ...configWithTokens.brand.fonts, display_file: "../escape.woff2" },
      },
    };
    await expect(
      buildVisualCardHtml({ config: escapingConfig, configDir: tmp, template: "ogp" }),
    ).rejects.toThrow(/escapes product\.yaml directory/);
  });
});

describe("Playwright & FFmpeg local smoke tests", async () => {
  const isCI = process.env.CI === "true";
  const chromiumPath = await resolveChromiumExecutablePath();
  const ffmpegStatus = await checkFfmpeg();

  it.skipIf(!isCI && !chromiumPath)(
    "captures a real PNG screenshot and renders 1200x630 OGP PNG with embedded screenshot",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
      }
      const tmp = await makeTempDir();
      const server = await startLocalTestServer();
      try {
        const shots = await captureScreenshots({
          targets: [{ name: "home-desktop", url: server.url, width: 1280, height: 800, waitMs: 50 }],
          outDir: path.join(tmp, "screenshots"),
        });
        expect(shots).toHaveLength(1);
        const shotBuf = await readFile(shots[0]!);
        const shotDims = readPngDimensions(shotBuf);
        expect(shotDims.width).toBe(2560);
        expect(shotDims.height).toBe(1600);

        const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
        const cfg = await loadProductConfig(cfgPath);
        expect(cfg.ok && cfg.config).toBeTruthy();

        const ogpOut = path.join(tmp, "ogp/ogp.png");
        const rendered = await generateVisualCard({
          config: cfg.config!,
          configDir: path.dirname(cfgPath),
          template: "ogp",
          outFile: ogpOut,
          screenshotPath: shots[0],
        });

        expect(rendered.width).toBe(1200);
        expect(rendered.height).toBe(630);
        const ogpBuf = await readFile(ogpOut);
        expect(readPngDimensions(ogpBuf)).toEqual({ width: 1200, height: 630 });
      } finally {
        await server.close();
      }
    },
  );

  it.skipIf(!isCI && (!chromiumPath || !ffmpegStatus.available))(
    "records a real Playwright walkthrough (even with odd width) and converts to MP4 & palette-optimized GIF via external ffmpeg",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
        expect(ffmpegStatus.available, "External ffmpeg CLI must be installed in CI").toBe(true);
      }
      const tmp = await makeTempDir();
      const server = await startLocalTestServer();
      try {
        const result = await recordProductDemo({
          url: server.url,
          outDir: path.join(tmp, "demo"),
          baseName: "smoke",
          durationSec: 2,
          width: 801,
          height: 451,
          format: "both",
        });

        expect(result.ffmpegAvailable).toBe(true);
        expect(result.mp4Path).toBeTruthy();
        expect(result.gifPath).toBeTruthy();

        const mp4Stat = await stat(result.mp4Path!);
        const gifStat = await stat(result.gifPath!);
        expect(mp4Stat.size).toBeGreaterThan(1000);
        expect(gifStat.size).toBeGreaterThan(1000);

        const gifHeader = (await readFile(result.gifPath!)).subarray(0, 6).toString("ascii");
        expect(gifHeader).toMatch(/^GIF8[79]a$/);
      } finally {
        await server.close();
      }
    },
  );

  it.skipIf(!isCI && (!chromiumPath || !ffmpegStatus.available))(
    "executes declarative --steps (wait/fill/click/hover/press/scroll/capture) against a local interactive page",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
        expect(ffmpegStatus.available, "External ffmpeg CLI must be installed in CI").toBe(true);
      }

      const observedEvents: string[] = [];
      const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        if (reqUrl.pathname === "/event") {
          const type = reqUrl.searchParams.get("type") ?? "";
          const val = reqUrl.searchParams.get("val") ?? "";
          observedEvents.push(`${type}:${val}`);
          res.writeHead(204);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
          <html>
            <head>
              <meta charset="utf-8" />
              <title>interactive demo page</title>
              <style>
                body { margin: 0; padding: 32px; font-family: system-ui, sans-serif; background: #FAFAF2; color: #20251D; }
                #badge { display: inline-block; padding: 8px 16px; background: #DDFC55; border: 2px solid #20251D; margin-top: 16px; }
                #bottom { margin-top: 900px; padding: 24px; background: #EAEAE5; }
              </style>
            </head>
            <body>
              <h1>Interactive App</h1>
              <input id="msg" type="text" placeholder="Type message" />
              <button id="send" type="button">Send</button>
              <div id="badge">Hover Target</div>
              <pre id="log"></pre>
              <footer id="bottom">Scrolled Footer</footer>
              <script>
                const log = document.getElementById("log");
                const input = document.getElementById("msg");
                function emit(type, val) {
                  log.textContent += type + ":" + val + "\\n";
                  const xhr = new XMLHttpRequest();
                  xhr.open(
                    "GET",
                    "/event?type=" + encodeURIComponent(type) + "&val=" + encodeURIComponent(val),
                    false,
                  );
                  xhr.send();
                }
                document.getElementById("send").addEventListener("click", () => emit("click", input.value));
                document.getElementById("badge").addEventListener("mouseenter", () => emit("hover", "badge"));
                input.addEventListener("keydown", (e) => {
                  if (e.key === "Enter") emit("press", input.value);
                });
              </script>
            </body>
          </html>`);
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Failed to bind interactive test server");
      }
      const url = `http://127.0.0.1:${address.port}/`;
      const tmp = await makeTempDir();

      try {
        const stepsPath = path.join(tmp, "steps.yaml");
        await writeFile(
          stepsPath,
          `default_timeout_ms: 4000
steps:
  - action: wait
    ms: 150
  - action: fill
    selector: "#msg"
    value: "hello interactive"
  - action: click
    selector: "#send"
  - action: hover
    selector: "#badge"
  - action: press
    selector: "#msg"
    key: "Enter"
  - action: scroll
    selector: "#bottom"
  - action: scroll
    x: 0
    y: 0
  - action: capture
    count: 3
    interval_ms: 30
`,
          "utf8",
        );

        const result = await recordProductDemo({
          url,
          stepsPath,
          outDir: path.join(tmp, "demo"),
          baseName: "interactive",
          width: 800,
          height: 450,
          format: "both",
        });

        expect(observedEvents).toContain("click:hello interactive");
        expect(observedEvents).toContain("hover:badge");
        expect(observedEvents).toContain("press:hello interactive");
        expect(result.frameCount).toBeGreaterThanOrEqual(10);
        expect(result.ffmpegAvailable).toBe(true);
        expect(result.mp4Path).toBeTruthy();
        expect(result.gifPath).toBeTruthy();
        expect((await stat(result.mp4Path!)).size).toBeGreaterThan(1000);
        expect((await stat(result.gifPath!)).size).toBeGreaterThan(1000);
        expect(result.warnings).toEqual([]);

        // Combining --steps with durationSec / scrollDemo: false warns clearly
        const combined = await recordProductDemo({
          url,
          steps: [{ action: "wait", ms: 100, capture: true }],
          durationSec: 4,
          scrollDemo: false,
          outDir: path.join(tmp, "demo-warn"),
          baseName: "warned",
          width: 640,
          height: 360,
          format: "mp4",
        });
        expect(combined.warnings.some((w) => w.includes("--duration"))).toBe(true);
        expect(combined.warnings.some((w) => w.includes("--no-scroll"))).toBe(true);
      } finally {
        await server.close();
      }
    },
  );

  it.skipIf(!isCI && !chromiumPath)(
    "blocks off-origin navigation, closes popups, and cleans up temp frames on step failure",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
      }

      let otherServerHits = 0;
      const otherServer = http.createServer((_req, res) => {
        otherServerHits += 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<html><body><h1>Internal Admin</h1></body></html>");
      });
      await new Promise<void>((resolve) => otherServer.listen(0, "127.0.0.1", () => resolve()));
      const otherAddr = otherServer.address();
      if (!otherAddr || typeof otherAddr === "string") {
        throw new Error("Failed to bind secondary test server");
      }
      const otherUrl = `http://127.0.0.1:${otherAddr.port}/internal-admin`;

      const mainServer = http.createServer((req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        if (req.url === "/popup") {
          res.end("<html><body><h1>Same-origin popup</h1></body></html>");
          return;
        }
        res.end(`<!doctype html>
          <html>
            <body>
              <h1>Main App</h1>
              <a id="off-origin" href="${otherUrl}">Off-origin Admin</a>
              <a id="off-origin-popup" href="${otherUrl}" target="_blank" rel="noopener">Off-origin Popup</a>
              <a id="same-origin-popup" href="/popup" target="_blank" rel="noopener">Same-origin Popup</a>
            </body>
          </html>`);
      });
      await new Promise<void>((resolve) => mainServer.listen(0, "127.0.0.1", () => resolve()));
      const mainAddr = mainServer.address();
      if (!mainAddr || typeof mainAddr === "string") {
        throw new Error("Failed to bind main test server");
      }
      const mainUrl = `http://127.0.0.1:${mainAddr.port}/`;
      const tmp = await makeTempDir();

      const listPocketshoutTempDirs = async (): Promise<Set<string>> => {
        const entries = await readdir(os.tmpdir());
        return new Set(entries.filter((e) => e.startsWith("pocketshout-frames-")));
      };

      try {
        // 1. Off-origin link click is aborted and throws; secondary server never receives a hit
        await expect(
          recordProductDemo({
            url: mainUrl,
            steps: [{ action: "click", selector: "#off-origin" }],
            outDir: path.join(tmp, "off-origin"),
            format: "mp4",
          }),
        ).rejects.toThrow(/off-origin/i);
        expect(otherServerHits).toBe(0);

        // 2. Off-origin popup is closed/aborted and secondary server never receives a hit
        try {
          const popupRes = await recordProductDemo({
            url: mainUrl,
            steps: [
              { action: "click", selector: "#off-origin-popup" },
              { action: "wait", ms: 100, capture: true },
            ],
            outDir: path.join(tmp, "off-origin-popup"),
            format: "mp4",
          });
          // If popup closed before issuing network navigation, popup warning must be reported
          expect(popupRes.warnings.some((w) => w.includes("popup"))).toBe(true);
        } catch (err) {
          expect(String(err)).toMatch(/off-origin/i);
        }
        expect(otherServerHits).toBe(0);

        // 3. Same-origin popup is automatically closed with a warning while main page completes
        const sameOriginPopup = await recordProductDemo({
          url: mainUrl,
          steps: [
            { action: "click", selector: "#same-origin-popup" },
            { action: "wait", ms: 100, capture: true },
          ],
          outDir: path.join(tmp, "same-origin-popup"),
          format: "mp4",
        });
        expect(sameOriginPopup.warnings.some((w) => w.includes("popup"))).toBe(true);

        // 4. Missing selector timeout rejects cleanly and cleans up temp frames directory
        const beforeTmpDirs = await listPocketshoutTempDirs();
        await expect(
          recordProductDemo({
            url: mainUrl,
            steps: [{ action: "click", selector: "#nonexistent-element", timeout_ms: 300 }],
            outDir: path.join(tmp, "timeout-fail"),
            format: "mp4",
          }),
        ).rejects.toThrow();
        const afterTmpDirs = await listPocketshoutTempDirs();
        const leaked = [...afterTmpDirs].filter((d) => !beforeTmpDirs.has(d));
        expect(leaked).toEqual([]);
      } finally {
        await mainServer.close();
        await otherServer.close();
      }
    },
  );

  it.skipIf(!isCI && !chromiumPath)(
    "applies CJK computed line-height in no-screenshot layouts and keeps footer inside canvas for long EN/JA copy",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
      }

      const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
      const cfg = await loadProductConfig(cfgPath);
      expect(cfg.ok && cfg.config).toBeTruthy();

      const tmp = await makeTempDir();
      // Create a valid 1x1 PNG screenshot fixture for with-screenshot overflow checks
      const dummyShot = path.join(tmp, "shot.png");
      await writeFile(
        dummyShot,
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
          "base64",
        ),
      );

      const browser = await launchBrowser();
      try {
        // 1. Measure computed CJK line-height ratios in no-screenshot mode across all templates
        const jaChecks: Array<{
          template: VisualTemplateName;
          expectedTagline: number;
          expectedOneLiner: number;
          expectedFeature?: number;
        }> = [
          { template: "ogp", expectedTagline: 1.28, expectedOneLiner: 1.65 },
          { template: "social-square", expectedTagline: 1.28, expectedOneLiner: 1.65, expectedFeature: 1.62 },
          { template: "release-card", expectedTagline: 1.28, expectedOneLiner: 1.65, expectedFeature: 1.6 },
        ];

        for (const check of jaChecks) {
          const built = await buildVisualCardHtml({
            config: cfg.config!,
            configDir: path.dirname(cfgPath),
            template: check.template,
            lang: "ja",
            headline: "知らない誰かと、ちょっとだけ話せる匿名チャット",
            oneLiner:
              "Cloudflare Workers と Durable Objects で動く、登録不要・ログ保存なしの1対1ランダムマッチング匿名チャットです。",
          });

          const context = await browser.newContext({
            viewport: { width: built.width, height: built.height },
            deviceScaleFactor: 1,
            offline: true,
          });
          try {
            const page = await context.newPage();
            await page.setContent(built.html, { waitUntil: "load" });
            const ratios = await page.evaluate(() => {
              const ratio = (sel: string): number | null => {
                const el = document.querySelector(sel);
                if (!el) return null;
                const cs = getComputedStyle(el);
                return Number.parseFloat(cs.lineHeight) / Number.parseFloat(cs.fontSize);
              };
              return {
                tagline: ratio(".tagline"),
                oneLiner: ratio(".one-liner"),
                feature: ratio(".feature-item"),
              };
            });

            expect(ratios.tagline, `${check.template} JA tagline ratio`).toBeCloseTo(
              check.expectedTagline,
              2,
            );
            expect(ratios.oneLiner, `${check.template} JA one-liner ratio`).toBeCloseTo(
              check.expectedOneLiner,
              2,
            );
            if (check.expectedFeature !== undefined) {
              expect(ratios.feature, `${check.template} JA feature ratio`).toBeCloseTo(
                check.expectedFeature,
                2,
              );
            }
          } finally {
            await context.close();
          }
        }

        // 2. Verify footer remains fully inside canvas for long EN and JA copy (with and without screenshot)
        const longCases = [
          {
            label: "long-EN",
            lang: "en",
            headline:
              "An extremely long headline that keeps going to test how the layout behaves when copy overflows the card",
            oneLiner:
              "A very long one-liner ".repeat(14).trim(),
          },
          {
            label: "long-JA",
            lang: "ja",
            headline:
              "非常に長い日本語の見出しテキストが複数行にわたって折り返された場合でもフッターが画面外に押し出されないことを検証するテスト見出し",
            oneLiner:
              "これは非常に長い日本語の説明文であり、複数行に折り返されてもレイアウトが崩れずフッターが常にキャンバス内に収まることを検証するためのサンプルテキストです。".repeat(3),
          },
        ];

        const templates: VisualTemplateName[] = ["ogp", "social-square", "release-card"];
        for (const template of templates) {
          for (const longCase of longCases) {
            for (const withShot of [false, true]) {
              const built = await buildVisualCardHtml({
                config: cfg.config!,
                configDir: path.dirname(cfgPath),
                template,
                lang: longCase.lang,
                headline: longCase.headline,
                oneLiner: longCase.oneLiner,
                screenshotPath: withShot ? dummyShot : undefined,
              });

              const context = await browser.newContext({
                viewport: { width: built.width, height: built.height },
                deviceScaleFactor: 1,
                offline: true,
              });
              try {
                const page = await context.newPage();
                await page.setContent(built.html, { waitUntil: "load" });
                const footerBox = await page.evaluate(() => {
                  const footer = document.querySelector("footer.footer");
                  if (!footer) return null;
                  const rect = footer.getBoundingClientRect();
                  return { top: rect.top, bottom: rect.bottom, height: rect.height };
                });

                expect(
                  footerBox,
                  `${template}/${longCase.label}/shot=${withShot} footer missing`,
                ).not.toBeNull();
                expect(
                  footerBox!.top,
                  `${template}/${longCase.label}/shot=${withShot} footer top`,
                ).toBeGreaterThanOrEqual(0);
                expect(
                  footerBox!.bottom,
                  `${template}/${longCase.label}/shot=${withShot} footer bottom <= ${built.height}`,
                ).toBeLessThanOrEqual(built.height);
                expect(
                  footerBox!.height,
                  `${template}/${longCase.label}/shot=${withShot} footer visible height`,
                ).toBeGreaterThan(10);
              } finally {
                await context.close();
              }
            }
          }
        }
      } finally {
        await browser.close();
      }
    },
  );

  it.skipIf(!isCI && (!chromiumPath || !ffmpegStatus.available))(
    "renders an animated promo MP4 and palette-optimized GIF via Playwright + external ffmpeg",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
        expect(ffmpegStatus.available, "External ffmpeg CLI must be installed in CI").toBe(true);
      }

      const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
      const cfg = await loadProductConfig(cfgPath);
      expect(cfg.ok && cfg.config).toBeTruthy();

      const tmp = await makeTempDir();
      const beforeTmp = new Set(
        (await readdir(os.tmpdir())).filter((e) => e.startsWith("pocketshout-promo-frames-")),
      );

      const res = await generatePromoVideo({
        config: cfg.config!,
        configDir: path.dirname(cfgPath),
        outDir: path.join(tmp, "promo"),
        baseName: "smoke-promo",
        aspect: "landscape",
        format: "both",
        fps: 8,
      });

      expect(res.ffmpegAvailable).toBe(true);
      expect(res.frameCount).toBe(64);
      expect(res.mp4Path).toBeTruthy();
      expect(res.gifPath).toBeTruthy();
      expect((await stat(res.mp4Path!)).size).toBeGreaterThan(2000);
      expect((await stat(res.gifPath!)).size).toBeGreaterThan(2000);

      const gifHeader = (await readFile(res.gifPath!)).subarray(0, 6).toString("ascii");
      expect(gifHeader).toMatch(/^GIF8[79]a$/);

      const afterTmp = (await readdir(os.tmpdir())).filter((e) =>
        e.startsWith("pocketshout-promo-frames-"),
      );
      const leaked = afterTmp.filter((d) => !beforeTmp.has(d));
      expect(leaked).toEqual([]);
    },
  );

  it.skipIf(!isCI && !chromiumPath)(
    "warns when a configured non-generic custom font is missing locally during offline OGP render",
    async () => {
      if (isCI) {
        expect(chromiumPath, "Chromium binary must be installed in CI").toBeTruthy();
      }

      const cfgPath = path.join(REPO_ROOT, "examples/chatpop/product.yaml");
      const cfg = await loadProductConfig(cfgPath);
      expect(cfg.ok && cfg.config).toBeTruthy();

      const tmp = await makeTempDir();
      const missingFontConfig = {
        ...cfg.config!,
        brand: {
          ...cfg.config!.brand,
          fonts: {
            ...cfg.config!.brand.fonts,
            display: '"NonExistentBrandFont999", system-ui, sans-serif',
            display_file: "",
          },
        },
      };

      const rendered = await generateVisualCard({
        config: missingFontConfig,
        configDir: path.dirname(cfgPath),
        template: "ogp",
        outFile: path.join(tmp, "ogp-missing-font.png"),
      });

      expect(
        rendered.warnings.some((w) => w.includes("NonExistentBrandFont999")),
        `Expected missing font warning, got: ${JSON.stringify(rendered.warnings)}`,
      ).toBe(true);
    },
  );
});
