import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadProductConfig } from "../src/config/schema.js";
import { recordProductDemo } from "../src/video/demo.js";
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
  escapeHtml,
  generateVisualCard,
  renderTemplateHtml,
  resolveConfigRelativeAsset,
  safeHexColor,
  sanitizeFontFamily,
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
});
