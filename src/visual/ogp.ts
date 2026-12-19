import { mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ProductConfig } from "../config/schema.js";
import { launchBrowser } from "./browser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TEMPLATE_DIR = path.resolve(__dirname, "../../templates/visual");

export const VISUAL_TEMPLATES = {
  ogp: {
    file: "ogp-1200x630.html",
    width: 1200,
    height: 630,
  },
  "social-square": {
    file: "social-square-1080x1080.html",
    width: 1080,
    height: 1080,
  },
  "release-card": {
    file: "release-card-1200x675.html",
    width: 1200,
    height: 675,
  },
} as const;

export type VisualTemplateName = keyof typeof VISUAL_TEMPLATES;

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SAFE_FONT_SEGMENT_RE =
  /^(?:[A-Za-z][A-Za-z0-9\s-]*|"[A-Za-z0-9\s-]+"|'[A-Za-z0-9\s-]+')$/;

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function safeHexColor(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function sanitizeFontFamily(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return fallback;
  const segments = trimmed
    .split(",")
    .map((seg) => seg.trim())
    .filter(Boolean);
  if (segments.length === 0) return fallback;
  for (const segment of segments) {
    if (!SAFE_FONT_SEGMENT_RE.test(segment)) {
      return fallback;
    }
  }
  return segments.join(", ");
}

export async function resolveConfigRelativeAsset(
  assetPath: string,
  baseDir: string,
): Promise<string> {
  const trimmed = assetPath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error(`Invalid asset path: '${assetPath}'`);
  }
  if (path.isAbsolute(trimmed)) {
    throw new Error(`Config asset path must be relative to product.yaml directory: '${assetPath}'`);
  }

  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, trimmed);
  if (!candidate.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Config asset path escapes product.yaml directory: '${assetPath}'`);
  }

  const realBase = await realpath(resolvedBase).catch(() => resolvedBase);
  const realCandidate = await realpath(candidate).catch(() => candidate);
  if (!realCandidate.startsWith(realBase + path.sep)) {
    throw new Error(`Config asset symlink escapes product.yaml directory: '${assetPath}'`);
  }

  return realCandidate;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

async function readImageAsDataUri(imagePath: string): Promise<string> {
  const ext = path.extname(imagePath).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) {
    throw new Error(`Unsupported image extension '${ext}'. Use PNG, JPEG, WebP, or SVG.`);
  }
  const buf = await readFile(imagePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

export interface RenderVisualCardOptions {
  config: ProductConfig;
  template: VisualTemplateName;
  outFile: string;
  configDir?: string;
  templateDir?: string;
  headline?: string;
  badge?: string;
  screenshotPath?: string;
  logoPath?: string;
}

export function renderTemplateHtml(
  templateRaw: string,
  replacements: Record<string, string>,
): string {
  return templateRaw.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(replacements, key)
      ? replacements[key]!
      : match;
  });
}

export async function generateVisualCard(options: RenderVisualCardOptions): Promise<{
  outFile: string;
  width: number;
  height: number;
}> {
  const spec = VISUAL_TEMPLATES[options.template];
  const templateDir = path.resolve(options.templateDir ?? DEFAULT_TEMPLATE_DIR);
  const templatePath = path.join(templateDir, spec.file);
  const templateRaw = await readFile(templatePath, "utf8");

  const { product, brand, positioning } = options.config;
  const brandColor = safeHexColor(brand.colors.brand, "#2563EB");
  const primaryColor = safeHexColor(brand.colors.primary, "#111827");
  const bgColor = safeHexColor(brand.colors.background, "#FFFFFF");
  const surfaceColor = safeHexColor(brand.colors.surface, bgColor);
  const textColor = safeHexColor(brand.colors.text, primaryColor);
  const mutedColor = safeHexColor(brand.colors.muted, "#52525B");
  const accentColor = safeHexColor(brand.colors.accent, "#E4E4E7");

  const displayFont = sanitizeFontFamily(
    brand.fonts.display,
    'system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif',
  );
  const bodyFont = sanitizeFontFamily(
    brand.fonts.body,
    'system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif',
  );

  const featuresHtml = positioning.key_features
    .slice(0, 3)
    .map((feat) => `<li class="feature-item">${escapeHtml(feat)}</li>`)
    .join("\n");

  let screenshotHtml = "";
  if (options.screenshotPath) {
    const dataUri = await readImageAsDataUri(path.resolve(options.screenshotPath));
    screenshotHtml = `<div class="preview-frame"><img src="${dataUri}" alt="${escapeHtml(product.name)} preview" /></div>`;
  } else {
    screenshotHtml = `<div class="preview-placeholder"><div class="placeholder-title">${escapeHtml(product.name)}</div><div class="placeholder-sub">${escapeHtml(product.tagline)}</div></div>`;
  }

  let logoHtml = "";
  if (options.logoPath?.trim()) {
    const logoUri = await readImageAsDataUri(path.resolve(options.logoPath.trim()));
    logoHtml = `<img class="brand-logo" src="${logoUri}" alt="${escapeHtml(product.name)} logo" />`;
  } else if (brand.logo_path?.trim()) {
    const resolvedLogo = await resolveConfigRelativeAsset(
      brand.logo_path,
      options.configDir ?? process.cwd(),
    );
    const logoUri = await readImageAsDataUri(resolvedLogo);
    logoHtml = `<img class="brand-logo" src="${logoUri}" alt="${escapeHtml(product.name)} logo" />`;
  } else {
    logoHtml = `<span class="brand-dot" aria-hidden="true"></span>`;
  }

  const badgeText =
    options.badge?.trim() ||
    (product.license ? `${product.status} · ${product.license}` : product.status);
  const footerUrl =
    product.urls.homepage || product.urls.repository || product.urls.demo || "";

  const html = renderTemplateHtml(templateRaw, {
    PRODUCT_NAME: escapeHtml(product.name),
    TAGLINE: escapeHtml(options.headline?.trim() || product.tagline),
    ONE_LINER: escapeHtml(product.one_liner),
    BADGE: escapeHtml(badgeText),
    FOOTER_URL: escapeHtml(footerUrl.replace(/^https?:\/\//, "")),
    FEATURES_HTML: featuresHtml,
    SCREENSHOT_HTML: screenshotHtml,
    LOGO_HTML: logoHtml,
    COLOR_BRAND: brandColor,
    COLOR_PRIMARY: primaryColor,
    COLOR_BACKGROUND: bgColor,
    COLOR_SURFACE: surfaceColor,
    COLOR_TEXT: textColor,
    COLOR_MUTED: mutedColor,
    COLOR_ACCENT: accentColor,
    FONT_DISPLAY: displayFont,
    FONT_BODY: bodyFont,
  });

  const resolvedOutFile = path.resolve(options.outFile);
  await mkdir(path.dirname(resolvedOutFile), { recursive: true });

  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({
      viewport: { width: spec.width, height: spec.height },
      deviceScaleFactor: 1,
      offline: true,
    });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load" });
      await page.screenshot({
        path: resolvedOutFile,
        type: "png",
      });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }

  return {
    outFile: resolvedOutFile,
    width: spec.width,
    height: spec.height,
  };
}
