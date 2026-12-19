import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProductConfig } from "../config/schema.js";
import { launchBrowser } from "../visual/browser.js";
import { assertSafeHttpUrl } from "../visual/screenshot.js";
import {
  checkFfmpeg,
  encodeFramesToGif,
  encodeFramesToMp4,
} from "./ffmpeg.js";

export type DemoOutputFormat = "both" | "mp4" | "gif";

export interface RecordDemoOptions {
  config?: ProductConfig;
  url?: string;
  outDir: string;
  baseName?: string;
  durationSec?: number;
  fps?: number;
  width?: number;
  height?: number;
  format?: DemoOutputFormat;
  scrollDemo?: boolean;
}

export interface RecordDemoResult {
  frameCount: number;
  framesDir?: string;
  mp4Path?: string;
  gifPath?: string;
  ffmpegAvailable: boolean;
  warnings: string[];
}

export async function recordProductDemo(options: RecordDemoOptions): Promise<RecordDemoResult> {
  const targetUrlStr =
    options.url?.trim() ||
    options.config?.assets.app_url_local?.trim() ||
    options.config?.product.urls.demo?.trim() ||
    options.config?.product.urls.homepage?.trim();

  if (!targetUrlStr) {
    throw new Error(
      "No target URL provided. Pass --url or set assets.app_url_local / product.urls.demo in product.yaml.",
    );
  }

  const targetUrl = assertSafeHttpUrl(targetUrlStr).toString();
  const width = Math.max(640, Math.min(1920, Math.round(options.width ?? 1280)));
  const height = Math.max(360, Math.min(1080, Math.round(options.height ?? 720)));
  const durationSec = Math.max(2, Math.min(60, options.durationSec ?? 5));
  const fps = Math.max(4, Math.min(20, Math.round(options.fps ?? 10)));
  const totalFrames = Math.max(8, Math.round(durationSec * fps));
  const baseName = (options.baseName ?? "demo").replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  const format = options.format ?? "both";

  const resolvedOutDir = path.resolve(options.outDir);
  await mkdir(resolvedOutDir, { recursive: true });

  const ffmpeg = await checkFfmpeg();
  const keepFramesDir = !ffmpeg.available;
  const framesDir = keepFramesDir
    ? path.join(resolvedOutDir, `${baseName}-frames`)
    : await mkdtemp(path.join(os.tmpdir(), "pocketshout-frames-"));

  try {
    await mkdir(framesDir, { recursive: true });

    if (keepFramesDir) {
      const existingEntries = await readdir(framesDir, { withFileTypes: true }).catch(() => []);
      for (const entry of existingEntries) {
        if (entry.isFile() && /^frame-\d+\.png$/.test(entry.name)) {
          await rm(path.join(framesDir, entry.name), { force: true });
        }
      }
    }

    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
      });
      try {
        const page = await context.newPage();
        await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30_000 });

        const maxScrollY = await page.evaluate(() =>
          Math.max(0, Math.min(640, document.documentElement.scrollHeight - window.innerHeight)),
        );

        for (let i = 0; i < totalFrames; i++) {
          if (options.scrollDemo !== false && maxScrollY > 0) {
            const progress = i / Math.max(1, totalFrames - 1);
            const wave = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
            const eased = wave < 0.5 ? 2 * wave * wave : 1 - Math.pow(-2 * wave + 2, 2) / 2;
            const y = Math.round(maxScrollY * eased);
            await page.evaluate((scrollTop) => window.scrollTo(0, scrollTop), y);
          }

          const frameFile = path.join(framesDir, `frame-${String(i + 1).padStart(4, "0")}.png`);
          await page.screenshot({ path: frameFile, type: "png" });
        }
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
    }

    const warnings: string[] = [];
    if (!ffmpeg.available) {
      warnings.push(ffmpeg.installHint);
      return {
        frameCount: totalFrames,
        framesDir,
        ffmpegAvailable: false,
        warnings,
      };
    }

    const framePattern = path.join(framesDir, "frame-%04d.png");
    let mp4Path: string | undefined;
    let gifPath: string | undefined;

    if (format === "both" || format === "mp4") {
      mp4Path = await encodeFramesToMp4(framePattern, path.join(resolvedOutDir, `${baseName}.mp4`), {
        fps,
        crf: 20,
        maxWidth: width,
      });
    }

    if (format === "both" || format === "gif") {
      gifPath = await encodeFramesToGif(framePattern, path.join(resolvedOutDir, `${baseName}.gif`), {
        fps,
        width: Math.min(960, width),
      });
    }

    return {
      frameCount: totalFrames,
      mp4Path,
      gifPath,
      ffmpegAvailable: true,
      warnings,
    };
  } finally {
    if (!keepFramesDir) {
      await rm(framesDir, { recursive: true, force: true });
    }
  }
}
