import { mkdir } from "node:fs/promises";
import path from "node:path";
import { SAFE_RELATIVE_PATH_RE, type ProductConfig } from "../config/schema.js";
import { launchBrowser } from "./browser.js";

export interface ScreenshotTarget {
  name: string;
  url: string;
  width: number;
  height: number;
  fullPage?: boolean;
  waitMs?: number;
}

export const VIEWPORT_PRESETS = {
  desktop: { name: "desktop", width: 1280, height: 800 },
  mobile: { name: "mobile", width: 390, height: 844 },
  wide: { name: "wide", width: 1440, height: 900 },
} as const;

export type ViewportPresetName = keyof typeof VIEWPORT_PRESETS | "all";

export const PAGE_WAIT_UNTIL_OPTIONS = ["load", "domcontentloaded", "networkidle"] as const;
export type PageWaitUntil = (typeof PAGE_WAIT_UNTIL_OPTIONS)[number];

export function resolvePageWaitUntil(value: string | undefined): PageWaitUntil {
  const chosen = (value ?? "load").trim();
  if ((PAGE_WAIT_UNTIL_OPTIONS as readonly string[]).includes(chosen)) {
    return chosen as PageWaitUntil;
  }
  throw new Error(
    `Invalid --wait-until '${value}'. Supported: ${PAGE_WAIT_UNTIL_OPTIONS.join(", ")}.`,
  );
}

export function formatNavigationError(
  err: unknown,
  url: string,
  waitUntil: PageWaitUntil,
): Error {
  const message = err instanceof Error ? err.message : String(err);
  if (/ERR_CONNECTION_REFUSED/i.test(message)) {
    return new Error(
      `Could not connect to '${url}' (connection refused). Make sure your local app server is running, or pass --url with a reachable http(s) URL.`,
      { cause: err },
    );
  }
  if (/ERR_NAME_NOT_RESOLVED/i.test(message)) {
    return new Error(
      `Could not resolve host for '${url}'. Check the hostname or pass --url with a reachable http(s) URL.`,
      { cause: err },
    );
  }
  if (/ERR_CONNECTION_TIMED_OUT|ERR_ADDRESS_UNREACHABLE/i.test(message)) {
    return new Error(
      `Could not reach '${url}' (network unreachable or timed out). Verify the server is accessible or pass a different --url.`,
      { cause: err },
    );
  }
  if (/Timeout|exceeded/i.test(message)) {
    if (waitUntil === "networkidle") {
      return new Error(
        `Timed out waiting for '${url}' to reach 'networkidle' (apps with WebSockets, SSE, or polling may never become network-idle). Retry with --wait-until load or --wait-until domcontentloaded.`,
        { cause: err },
      );
    }
    return new Error(
      `Timed out loading '${url}' (waitUntil='${waitUntil}'). Verify the server responds promptly, or try --wait-until domcontentloaded.`,
      { cause: err },
    );
  }
  return err instanceof Error ? err : new Error(message);
}

export function assertSafeHttpUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol '${parsed.protocol}'. Only http:// and https:// are allowed.`);
  }
  return parsed;
}

export function assertSameOriginPath(rawPath: string, baseUrl: URL): URL {
  if (!SAFE_RELATIVE_PATH_RE.test(rawPath)) {
    throw new Error(
      `Unsafe screenshot path '${rawPath}': must start with '/' and must not start with '//' or contain backslashes.`,
    );
  }
  const resolved = new URL(rawPath, baseUrl);
  if (resolved.origin !== baseUrl.origin) {
    throw new Error(
      `Screenshot path '${rawPath}' resolves to different origin '${resolved.origin}' (expected '${baseUrl.origin}').`,
    );
  }
  return assertSafeHttpUrl(resolved.toString());
}

export function resolveSafeOutputFile(outDir: string, filename: string): string {
  const resolvedDir = path.resolve(outDir);
  const safeBase = path.basename(filename);
  if (!safeBase || safeBase === "." || safeBase === ".." || safeBase !== filename) {
    throw new Error(`Unsafe output filename: '${filename}'`);
  }
  const fullPath = path.resolve(resolvedDir, safeBase);
  if (!fullPath.startsWith(resolvedDir + path.sep)) {
    throw new Error(`Output path escapes output directory: '${filename}'`);
  }
  return fullPath;
}

export function buildScreenshotTargets(options: {
  config?: ProductConfig;
  url?: string;
  preset?: ViewportPresetName;
}): ScreenshotTarget[] {
  const baseUrlStr =
    options.url?.trim() ||
    options.config?.assets.app_url_local?.trim() ||
    options.config?.product.urls.demo?.trim() ||
    options.config?.product.urls.homepage?.trim();

  if (!baseUrlStr) {
    throw new Error(
      "No target URL provided. Pass --url or set assets.app_url_local / product.urls.homepage in product.yaml.",
    );
  }

  const baseUrl = assertSafeHttpUrl(baseUrlStr);

  // If explicit preset requested or config has no screenshot definitions, use presets
  const configured = options.config?.assets.screenshots ?? [];
  if (!options.preset && configured.length > 0) {
    return configured.map((item) => {
      const targetUrl = assertSameOriginPath(item.path, baseUrl).toString();
      return {
        name: item.name,
        url: targetUrl,
        width: item.viewport.width,
        height: item.viewport.height,
        fullPage: item.full_page ?? false,
        waitMs: item.wait_ms ?? 300,
      };
    });
  }

  const preset = options.preset ?? "all";
  const chosenPresets =
    preset === "all"
      ? [VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.mobile]
      : [VIEWPORT_PRESETS[preset]];

  return chosenPresets.map((vp) => ({
    name: `capture-${vp.name}`,
    url: baseUrl.toString(),
    width: vp.width,
    height: vp.height,
    fullPage: false,
    waitMs: 300,
  }));
}

export async function captureScreenshots(options: {
  targets: ScreenshotTarget[];
  outDir: string;
  reducedMotion?: boolean;
  waitUntil?: PageWaitUntil;
}): Promise<string[]> {
  const waitUntil = resolvePageWaitUntil(options.waitUntil);
  const resolvedOutDir = path.resolve(options.outDir);
  await mkdir(resolvedOutDir, { recursive: true });

  const browser = await launchBrowser();
  const writtenFiles: string[] = [];

  try {
    for (const target of options.targets) {
      assertSafeHttpUrl(target.url);
      const outPath = resolveSafeOutputFile(resolvedOutDir, `${target.name}.png`);
      const context = await browser.newContext({
        viewport: { width: target.width, height: target.height },
        deviceScaleFactor: 2,
        reducedMotion: options.reducedMotion ? "reduce" : "no-preference",
      });
      try {
        const page = await context.newPage();
        try {
          await page.goto(target.url, { waitUntil, timeout: 30_000 });
        } catch (err) {
          throw formatNavigationError(err, target.url, waitUntil);
        }
        if (target.waitMs && target.waitMs > 0) {
          await page.waitForTimeout(target.waitMs);
        }
        await page.screenshot({
          path: outPath,
          type: "png",
          fullPage: target.fullPage ?? false,
        });
        writtenFiles.push(outPath);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  return writtenFiles;
}
