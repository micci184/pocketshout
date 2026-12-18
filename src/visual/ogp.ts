import { mkdir, readFile } from "node:fs/promises";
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
  // Strip characters that could break out of a CSS custom property value
  const cleaned = trimmed.replace(/[;{}<>\\]/g, "");
  return cleaned || fallback;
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
  let output = templateRaw;
  for (const [key, value] of Object.entries(replacements)) {
    output = output.replaceAll(`{{${key}}}`, value);
  }
  return output;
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
  const effectiveLogo = options.logoPath?.trim() || brand.logo_path?.trim();
  if (effectiveLogo) {
    const logoUri = await readImageAsDataUri(path.resolve(effectiveLogo));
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
