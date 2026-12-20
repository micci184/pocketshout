import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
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
  buildGifEncodeArgs,
  buildGifPaletteArgs,
  buildMp4Args,
  buildMp4FromFramesArgs,
  checkFfmpeg,
  validateFfmpegPath,
} from "../src/video/ffmpeg.js";
import { resolveChromiumExecutablePath } from "../src/visual/browser.js";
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
                  fetch("/event?type=" + encodeURIComponent(type) + "&val=" + encodeURIComponent(val));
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
      } finally {
        await server.close();
      }
    },
  );
});
