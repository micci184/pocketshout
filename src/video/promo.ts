import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectCopyLengthWarnings, type ProductConfig } from "../config/schema.js";
import { launchBrowser } from "../visual/browser.js";
import {
  escapeHtml,
  readImageAsDataUri,
  renderTemplateHtml,
  resolveConfigRelativeAsset,
  resolveVisualLang,
  safeHexColor,
  sanitizeFontFamily,
} from "../visual/ogp.js";
import type { DemoOutputFormat } from "./demo.js";
import { checkFfmpeg, encodeFramesToGif, encodeFramesToMp4 } from "./ffmpeg.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TEMPLATE_DIR = path.resolve(__dirname, "../../templates/visual");

export const PROMO_ASPECTS = {
  landscape: {
    width: 1200,
    height: 675,
    gifWidth: 800,
  },
  square: {
    width: 960,
    height: 960,
    gifWidth: 720,
  },
  portrait: {
    width: 720,
    height: 1280,
    gifWidth: 480,
  },
} as const;

export type PromoAspect = keyof typeof PROMO_ASPECTS;

export const MAX_PROMO_SCREENSHOTS = 3;
export const MAX_PROMO_FEATURES = 3;
export const MIN_PROMO_FPS = 8;
export const MAX_PROMO_FPS = 20;

export function pickContrastingTextColor(
  bgHex: string,
  darkFallback = "#111827",
  lightFallback = "#FFFFFF",
): string {
  const cleaned = bgHex.trim().replace(/^#/, "");
  let r = 0;
  let g = 0;
  let b = 0;

  if (cleaned.length === 3) {
    r = Number.parseInt(cleaned[0]! + cleaned[0]!, 16);
    g = Number.parseInt(cleaned[1]! + cleaned[1]!, 16);
    b = Number.parseInt(cleaned[2]! + cleaned[2]!, 16);
  } else if (cleaned.length === 6 || cleaned.length === 8) {
    r = Number.parseInt(cleaned.slice(0, 2), 16);
    g = Number.parseInt(cleaned.slice(2, 4), 16);
    b = Number.parseInt(cleaned.slice(4, 6), 16);
  } else {
    return lightFallback;
  }

  const toLinear = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.35 ? darkFallback : lightFallback;
}

export interface GeneratePromoOptions {
  config: ProductConfig;
  outDir: string;
  baseName?: string;
  configDir?: string;
  templateDir?: string;
  aspect?: PromoAspect;
  format?: DemoOutputFormat;
  fps?: number;
  headline?: string;
  oneLiner?: string;
  badge?: string;
  footer?: string;
  lang?: string;
  features?: string[];
  screenshotPaths?: string[];
  logoPath?: string;
  hideProductName?: boolean;
}

export interface GeneratePromoResult {
  frameCount: number;
  durationMs: number;
  width: number;
  height: number;
  framesDir?: string;
  mp4Path?: string;
  gifPath?: string;
  ffmpegAvailable: boolean;
  warnings: string[];
}

export async function buildPromoMotionHtml(
  options: Omit<GeneratePromoOptions, "outDir" | "baseName" | "format" | "fps">,
): Promise<{
  html: string;
  width: number;
  height: number;
  gifWidth: number;
  durationMs: number;
  warnings: string[];
}> {
  const aspect: PromoAspect = options.aspect ?? "landscape";
  if (!(aspect in PROMO_ASPECTS)) {
    throw new Error(
      `Unsupported --aspect '${aspect}'. Use 'landscape', 'square', or 'portrait'.`,
    );
  }
  const spec = PROMO_ASPECTS[aspect];
  const templateDir = path.resolve(options.templateDir ?? DEFAULT_TEMPLATE_DIR);
  const templateRaw = await readFile(path.join(templateDir, "promo-motion.html"), "utf8");

  const { product, brand, positioning } = options.config;
  const lang = resolveVisualLang(options.lang, options.config);
  const brandColor = safeHexColor(brand.colors.brand, "#2563EB");
  const primaryColor = safeHexColor(brand.colors.primary, "#111827");
  const bgColor = safeHexColor(brand.colors.background, "#FFFFFF");
  const surfaceColor = safeHexColor(brand.colors.surface, bgColor);
  const textColor = safeHexColor(brand.colors.text, primaryColor);
  const mutedColor = safeHexColor(brand.colors.muted, "#52525B");
  const accentColor = safeHexColor(brand.colors.accent, "#E4E4E7");

  const onBrandColor = pickContrastingTextColor(
    brandColor,
    pickContrastingTextColor(primaryColor, "#FFFFFF", "#111827") === "#FFFFFF"
      ? primaryColor
      : "#111827",
    "#FFFFFF",
  );
  const onPrimaryColor = pickContrastingTextColor(primaryColor, "#111827", "#FFFFFF");

  const displayFont = sanitizeFontFamily(
    brand.fonts.display,
    'system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif',
  );
  const bodyFont = sanitizeFontFamily(
    brand.fonts.body,
    'system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif',
  );

  const rawScreenshots = (options.screenshotPaths ?? [])
    .map((p) => p.trim())
    .filter(Boolean);
  if (rawScreenshots.length > MAX_PROMO_SCREENSHOTS) {
    throw new Error(
      `At most ${MAX_PROMO_SCREENSHOTS} screenshots can be passed to 'promo' (received ${rawScreenshots.length}).`,
    );
  }

  const slideParts: string[] = [];
  for (let i = 0; i < rawScreenshots.length; i++) {
    const dataUri = await readImageAsDataUri(path.resolve(rawScreenshots[i]!));
    slideParts.push(
      `<div class="showcase-slide"><img src="${dataUri}" alt="${escapeHtml(product.name)} screen ${i + 1}" /></div>`,
    );
  }
  const hasScreenshots = slideParts.length > 0;
  const durationMs = hasScreenshots ? 10_500 : 8_000;

  let hasLogoImage = false;
  let logoHtml = "";
  const logoClass =
    brand.logo_type === "wordmark" ? "brand-logo brand-logo--wordmark" : "brand-logo";
  if (options.logoPath?.trim()) {
    const logoUri = await readImageAsDataUri(path.resolve(options.logoPath.trim()));
    logoHtml = `<img class="${logoClass}" src="${logoUri}" alt="${escapeHtml(product.name)} logo" />`;
    hasLogoImage = true;
  } else if (brand.logo_path?.trim()) {
    const resolvedLogo = await resolveConfigRelativeAsset(
      brand.logo_path,
      options.configDir ?? process.cwd(),
    );
    const logoUri = await readImageAsDataUri(resolvedLogo);
    logoHtml = `<img class="${logoClass}" src="${logoUri}" alt="${escapeHtml(product.name)} logo" />`;
    hasLogoImage = true;
  } else {
    logoHtml = `<span class="brand-dot" aria-hidden="true"></span>`;
  }

  const shouldHideProductName =
    Boolean(options.hideProductName) || (hasLogoImage && brand.logo_type === "wordmark");
  const productNameHtml = shouldHideProductName
    ? ""
    : `<span class="product-name">${escapeHtml(product.name)}</span>`;

  const effectiveHeadline = options.headline?.trim() || product.tagline;
  const effectiveOneLiner = options.oneLiner?.trim() || product.one_liner;
  const badgeText =
    options.badge?.trim() ||
    (product.license ? `${product.status} · ${product.license}` : product.status);
  const defaultFooter = (
    product.urls.homepage ||
    product.urls.repository ||
    product.urls.demo ||
    ""
  ).replace(/^https?:\/\//, "");
  const footerText = options.footer !== undefined ? options.footer.trim() : defaultFooter;

  const customFeatures = (options.features ?? []).map((f) => f.trim()).filter(Boolean);
  const chosenFeatures = (
    customFeatures.length > 0 ? customFeatures : positioning.key_features
  ).slice(0, MAX_PROMO_FEATURES);

  const promoFeaturesHtml = chosenFeatures
    .map(
      (feat, idx) =>
        `<div class="feature-card"><div class="feature-num">${String(idx + 1).padStart(2, "0")}</div><div class="feature-text">${escapeHtml(feat)}</div></div>`,
    )
    .join("\n");

  const warnings = collectCopyLengthWarnings(effectiveHeadline, effectiveOneLiner);

  const html = renderTemplateHtml(templateRaw, {
    LANG: escapeHtml(lang),
    ASPECT: aspect,
    WIDTH: String(spec.width),
    HEIGHT: String(spec.height),
    DURATION_MS: String(durationMs),
    HAS_SCREENSHOTS: hasScreenshots ? "true" : "false",
    SCREENSHOT_COUNT: String(slideParts.length),
    PRODUCT_NAME: escapeHtml(product.name),
    PRODUCT_NAME_HTML: productNameHtml,
    TAGLINE: escapeHtml(effectiveHeadline),
    ONE_LINER: escapeHtml(effectiveOneLiner),
    BADGE: escapeHtml(badgeText),
    FOOTER_URL: escapeHtml(footerText),
    LOGO_HTML: logoHtml,
    SCREENSHOT_SLIDES_HTML: slideParts.join("\n"),
    PROMO_FEATURES_HTML: promoFeaturesHtml,
    COLOR_BRAND: brandColor,
    COLOR_ON_BRAND: onBrandColor,
    COLOR_PRIMARY: primaryColor,
    COLOR_ON_PRIMARY: onPrimaryColor,
    COLOR_BACKGROUND: bgColor,
    COLOR_SURFACE: surfaceColor,
    COLOR_TEXT: textColor,
    COLOR_MUTED: mutedColor,
    COLOR_ACCENT: accentColor,
    FONT_DISPLAY: displayFont,
    FONT_BODY: bodyFont,
  });

  return {
    html,
    width: spec.width,
    height: spec.height,
    gifWidth: spec.gifWidth,
    durationMs,
    warnings,
  };
}

export async function generatePromoVideo(
  options: GeneratePromoOptions,
): Promise<GeneratePromoResult> {
  const format: DemoOutputFormat = options.format ?? "both";
  if (!["both", "mp4", "gif"].includes(format)) {
    throw new Error(`Invalid --format '${format}'. Use both, mp4, or gif.`);
  }

  const rawFps = options.fps ?? 12;
  if (!Number.isFinite(rawFps) || rawFps < MIN_PROMO_FPS || rawFps > MAX_PROMO_FPS) {
    throw new Error(`--fps must be a number between ${MIN_PROMO_FPS} and ${MAX_PROMO_FPS}.`);
  }
  const fps = Math.round(rawFps);

  const built = await buildPromoMotionHtml(options);
  const baseName = (options.baseName ?? "promo").replace(/[^a-zA-Z0-9_-]/g, "") || "promo";
  const resolvedOutDir = path.resolve(options.outDir);
  await mkdir(resolvedOutDir, { recursive: true });

  const totalFrames = Math.max(16, Math.round((built.durationMs / 1000) * fps));
  const ffmpeg = await checkFfmpeg();
  const keepFramesDir = !ffmpeg.available;
  const framesDir = keepFramesDir
    ? path.join(resolvedOutDir, `${baseName}-frames`)
    : await mkdtemp(path.join(os.tmpdir(), "pocketshout-promo-frames-"));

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
        viewport: { width: built.width, height: built.height },
        deviceScaleFactor: 1,
        offline: true,
      });
      try {
        const page = await context.newPage();
        await page.setContent(built.html, { waitUntil: "load" });

        for (let i = 0; i < totalFrames; i++) {
          const timeMs =
            totalFrames > 1 ? Math.round((i / (totalFrames - 1)) * built.durationMs) : 0;
          await page.evaluate((ms) => {
            const setter = (window as unknown as { __setPromoTime?: (t: number) => void })
              .__setPromoTime;
            if (setter) setter(ms);
          }, timeMs);

          const frameFile = path.join(
            framesDir,
            `frame-${String(i + 1).padStart(4, "0")}.png`,
          );
          await page.screenshot({ path: frameFile, type: "png" });
        }
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
    }

    const warnings = [...built.warnings];
    if (!ffmpeg.available) {
      warnings.push(ffmpeg.installHint);
      return {
        frameCount: totalFrames,
        durationMs: built.durationMs,
        width: built.width,
        height: built.height,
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
        crf: 19,
        maxWidth: built.width,
      });
    }

    if (format === "both" || format === "gif") {
      gifPath = await encodeFramesToGif(framePattern, path.join(resolvedOutDir, `${baseName}.gif`), {
        fps,
        width: built.gifWidth,
      });
    }

    return {
      frameCount: totalFrames,
      durationMs: built.durationMs,
      width: built.width,
      height: built.height,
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
