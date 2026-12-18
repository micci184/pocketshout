import { readFile, mkdtemp, rm, stat } from "node:fs/promises";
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
  checkFfmpeg,
} from "../src/video/ffmpeg.js";
import { resolveChromiumExecutablePath } from "../src/visual/browser.js";
import {
  escapeHtml,
  generateVisualCard,
  safeHexColor,
  sanitizeFontFamily,
} from "../src/visual/ogp.js";
import {
  assertSafeHttpUrl,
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
  // Standard PNG signature: 89 50 4E 47 0D 0A 1A 0A, followed by IHDR chunk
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
  it("escapes HTML and sanitizes brand tokens", () => {
    expect(escapeHtml(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
    expect(safeHexColor("#DDFC55", "#000000")).toBe("#DDFC55");
    expect(safeHexColor("red; background:url(x)", "#000000")).toBe("#000000");
    expect(sanitizeFontFamily("Nunito; } body { display:none", "system-ui")).not.toContain(";");
    expect(sanitizeFontFamily("Nunito; } body { display:none", "system-ui")).not.toContain("}");
  });

  it("blocks unsafe URLs and output path traversal", () => {
    expect(() => assertSafeHttpUrl("javascript:alert(1)")).toThrow();
    expect(() => assertSafeHttpUrl("file:///etc/passwd")).toThrow();
    expect(assertSafeHttpUrl("http://localhost:5173/").protocol).toBe("http:");

    expect(() => resolveSafeOutputFile("/tmp/out", "../escape.png")).toThrow();
    expect(() => resolveSafeOutputFile("/tmp/out", "sub/file.png")).toThrow();
    expect(resolveSafeOutputFile("/tmp/out", "home.png")).toBe(path.resolve("/tmp/out/home.png"));
  });

  it("builds safe argument arrays for ffmpeg without shell interpolation", () => {
    const mp4Args = buildMp4Args("/tmp/in;rm -rf /.webm", "/tmp/out.mp4", {
      fps: 30,
      crf: 22,
      maxWidth: 1280,
    });
    expect(Array.isArray(mp4Args)).toBe(true);
    expect(mp4Args).toContain("-i");
    expect(mp4Args).toContain("/tmp/in;rm -rf /.webm");
    expect(mp4Args).toContain("yuv420p");

    const palArgs = buildGifPaletteArgs("/tmp/in.webm", "/tmp/pal.png", { fps: 12, width: 800 });
    expect(palArgs).toContain("/tmp/pal.png");
    expect(palArgs.some((a) => a.includes("palettegen"))).toBe(true);

    const gifArgs = buildGifEncodeArgs("/tmp/in.webm", "/tmp/pal.png", "/tmp/out.gif", {
      fps: 12,
      width: 800,
    });
    expect(gifArgs).toContain("/tmp/out.gif");
    expect(gifArgs.some((a) => a.includes("paletteuse"))).toBe(true);
  });
});

describe("Playwright & FFmpeg local smoke tests", async () => {
  const chromiumPath = await resolveChromiumExecutablePath();
  const ffmpegStatus = await checkFfmpeg();

  it.skipIf(!chromiumPath)(
    "captures a real PNG screenshot and renders 1200x630 OGP PNG with embedded screenshot",
    async () => {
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
        expect(shotDims.width).toBe(2560); // deviceScaleFactor: 2
        expect(shotDims.height).toBe(1600);

        const cfg = await loadProductConfig(path.join(REPO_ROOT, "examples/chatpop/product.yaml"));
        expect(cfg.ok && cfg.config).toBeTruthy();

        const ogpOut = path.join(tmp, "ogp/ogp.png");
        const rendered = await generateVisualCard({
          config: cfg.config!,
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

  it.skipIf(!chromiumPath || !ffmpegStatus.available)(
    "records a real Playwright walkthrough and converts to MP4 & palette-optimized GIF via external ffmpeg",
    async () => {
      const tmp = await makeTempDir();
      const server = await startLocalTestServer();
      try {
        const result = await recordProductDemo({
          url: server.url,
          outDir: path.join(tmp, "demo"),
          baseName: "smoke",
          durationSec: 2,
          width: 800,
          height: 450,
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
