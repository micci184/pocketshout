import { mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { pickContrastingTextColor } from "../config/colors.js";
import { collectCopyLengthWarnings, type ProductConfig } from "../config/schema.js";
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

export const SAFE_LANG_TAG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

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

export function resolveVisualLang(
  langOverride: string | undefined,
  config: ProductConfig,
): string {
  if (langOverride !== undefined) {
    const trimmed = langOverride.trim();
    if (!SAFE_LANG_TAG_RE.test(trimmed)) {
      throw new Error(
        `Invalid --lang '${langOverride}'. Use a BCP-47 language tag (e.g. en, ja, zh-Hans).`,
      );
    }
    return trimmed;
  }

  const candidates = [config.languages.primary, config.languages.supported[0]];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && SAFE_LANG_TAG_RE.test(trimmed)) {
      return trimmed;
    }
  }

  return "en";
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

const FONT_FORMAT_BY_EXT: Record<string, { mime: string; format: string }> = {
  ".woff2": { mime: "font/woff2", format: "woff2" },
  ".woff": { mime: "font/woff", format: "woff" },
  ".ttf": { mime: "font/ttf", format: "truetype" },
  ".otf": { mime: "font/otf", format: "opentype" },
};

const GENERIC_FONT_FAMILIES = new Set([
  "system-ui",
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "emoji",
  "math",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
]);

export async function readImageAsDataUri(imagePath: string): Promise<string> {
  const ext = path.extname(imagePath).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) {
    throw new Error(`Unsupported image extension '${ext}'. Use PNG, JPEG, WebP, or SVG.`);
  }
  const buf = await readFile(imagePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

export async function readFontAsDataUri(
  fontPath: string,
): Promise<{ dataUri: string; format: string }> {
  const ext = path.extname(fontPath).toLowerCase();
  const spec = FONT_FORMAT_BY_EXT[ext];
  if (!spec) {
    throw new Error(
      `Unsupported font extension '${ext}'. Use .woff2, .woff, .ttf, or .otf.`,
    );
  }
  const buf = await readFile(fontPath);
  return {
    dataUri: `data:${spec.mime};base64,${buf.toString("base64")}`,
    format: spec.format,
  };
}

export function extractPrimaryCustomFontName(fontStack: string): string | null {
  const first = fontStack.split(",")[0]?.trim() ?? "";
  if (!first) return null;
  const unquoted = first.replace(/^["']|["']$/g, "").trim();
  if (!unquoted || GENERIC_FONT_FAMILIES.has(unquoted.toLowerCase())) {
    return null;
  }
  return unquoted;
}

export interface ExpectedLocalFont {
  role: "display" | "body";
  family: string;
}

export async function resolveBrandFonts(options: {
  config: ProductConfig;
  configDir?: string;
  fontDisplayFile?: string;
  fontBodyFile?: string;
}): Promise<{
  displayFont: string;
  bodyFont: string;
  fontFaceCss: string;
  expectedLocalFonts: ExpectedLocalFont[];
}> {
  const defaultStack =
    'system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif';
  let displayFont = sanitizeFontFamily(options.config.brand.fonts.display, defaultStack);
  let bodyFont = sanitizeFontFamily(options.config.brand.fonts.body, defaultStack);

  const fontFaceRules: string[] = [];
  const expectedLocalFonts: ExpectedLocalFont[] = [];
  const usedEmbeddedFamilies = new Set<string>();

  const slots: Array<{
    role: "display" | "body";
    cliFile?: string;
    configFile?: string;
    fallbackName: string;
  }> = [
    {
      role: "display",
      cliFile: options.fontDisplayFile,
      configFile: options.config.brand.fonts.display_file,
      fallbackName: "PocketshoutDisplay",
    },
    {
      role: "body",
      cliFile: options.fontBodyFile,
      configFile: options.config.brand.fonts.body_file,
      fallbackName: "PocketshoutBody",
    },
  ];

  for (const slot of slots) {
    const currentStack = slot.role === "display" ? displayFont : bodyFont;
    const primaryCustom = extractPrimaryCustomFontName(currentStack);

    let resolvedFontPath: string | null = null;
    if (slot.cliFile?.trim()) {
      resolvedFontPath = path.resolve(slot.cliFile.trim());
    } else if (slot.configFile?.trim()) {
      resolvedFontPath = await resolveConfigRelativeAsset(
        slot.configFile,
        options.configDir ?? process.cwd(),
      );
    }

    if (resolvedFontPath) {
      const { dataUri, format } = await readFontAsDataUri(resolvedFontPath);
      const preferredName = primaryCustom ?? slot.fallbackName;
      const familyName = usedEmbeddedFamilies.has(preferredName.toLowerCase())
        ? slot.fallbackName
        : preferredName;
      usedEmbeddedFamilies.add(familyName.toLowerCase());
      fontFaceRules.push(
        `@font-face { font-family: "${familyName}"; src: url("${dataUri}") format("${format}"); font-weight: 100 900; font-style: normal; font-display: block; }`,
      );
      if (familyName !== primaryCustom) {
        const updatedStack = `"${familyName}", ${currentStack}`;
        if (slot.role === "display") displayFont = updatedStack;
        else bodyFont = updatedStack;
      }
    } else if (primaryCustom) {
      expectedLocalFonts.push({ role: slot.role, family: primaryCustom });
    }
  }

  return {
    displayFont,
    bodyFont,
    fontFaceCss: fontFaceRules.join("\n"),
    expectedLocalFonts,
  };
}

export async function detectMissingLocalFonts(
  page: Page,
  expectedLocalFonts: ExpectedLocalFont[],
): Promise<string[]> {
  if (expectedLocalFonts.length === 0) return [];
  const missingEntries = await page.evaluate(async (entries) => {
    await document.fonts.ready;
    const loadedFaces = new Set<string>();
    document.fonts.forEach((face) => {
      if (face.status === "loaded") {
        loadedFaces.add(face.family.replace(/^["']|["']$/g, "").trim().toLowerCase());
      }
    });

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const sample = "mmmmmmmmmmlli1234567890W@";
    const bases = ["monospace", "serif", "sans-serif"] as const;
    const baseWidths: Record<string, number> = {};
    if (ctx) {
      for (const base of bases) {
        ctx.font = `72px ${base}`;
        baseWidths[base] = ctx.measureText(sample).width;
      }
    }

    const missing: Array<{ role: "display" | "body"; family: string }> = [];
    for (const entry of entries) {
      const normalized = entry.family.toLowerCase();
      if (loadedFaces.has(normalized)) continue;
      if (!ctx) continue;

      let differed = false;
      for (const base of bases) {
        ctx.font = `72px "${entry.family}", ${base}`;
        if (Math.abs(ctx.measureText(sample).width - baseWidths[base]!) > 0.1) {
          differed = true;
          break;
        }
      }
      if (!differed) {
        missing.push(entry);
      }
    }
    return missing;
  }, expectedLocalFonts);

  const seen = new Set<string>();
  const warnings: string[] = [];
  for (const item of missingEntries) {
    const key = `${item.role}:${item.family.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    warnings.push(
      `Configured ${item.role} font '${item.family}' is not installed locally (offline rendering fell back to a system font). Set brand.fonts.${item.role}_file or pass --font-${item.role}-file (.woff2/.ttf/.otf) to embed it.`,
    );
  }
  return warnings;
}

export function resolveBrandDerivedColors(colors: ProductConfig["brand"]["colors"]): {
  brandColor: string;
  onBrandColor: string;
  primaryColor: string;
  onPrimaryColor: string;
  bgColor: string;
  surfaceColor: string;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  borderColor: string;
} {
  const brandColor = safeHexColor(colors.brand, "#2563EB");
  const primaryColor = safeHexColor(colors.primary, "#111827");
  const bgColor = safeHexColor(colors.background, "#FFFFFF");
  const surfaceColor = safeHexColor(colors.surface, bgColor);
  const textColor = safeHexColor(colors.text, primaryColor);
  const mutedColor = safeHexColor(colors.muted, "#52525B");
  const accentColor = safeHexColor(colors.accent, "#E4E4E7");
  const explicitBorder = safeHexColor(colors.border, "");
  const borderColor =
    explicitBorder || `color-mix(in srgb, ${primaryColor} 18%, ${accentColor})`;

  const darkInkCandidate =
    pickContrastingTextColor(primaryColor, "#FFFFFF", "#111827") === "#FFFFFF"
      ? primaryColor
      : "#111827";
  const autoOnBrand = pickContrastingTextColor(brandColor, darkInkCandidate, "#FFFFFF");
  const onBrandColor = safeHexColor(colors.on_brand, autoOnBrand);
  const onPrimaryColor = pickContrastingTextColor(primaryColor, "#111827", "#FFFFFF");

  return {
    brandColor,
    onBrandColor,
    primaryColor,
    onPrimaryColor,
    bgColor,
    surfaceColor,
    textColor,
    mutedColor,
    accentColor,
    borderColor,
  };
}

export interface RenderVisualCardOptions {
  config: ProductConfig;
  template: VisualTemplateName;
  outFile: string;
  configDir?: string;
  templateDir?: string;
  headline?: string;
  oneLiner?: string;
  badge?: string;
  footer?: string;
  lang?: string;
  hideProductName?: boolean;
  screenshotPath?: string;
  logoPath?: string;
  fontDisplayFile?: string;
  fontBodyFile?: string;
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

export async function buildVisualCardHtml(
  options: Omit<RenderVisualCardOptions, "outFile">,
): Promise<{
  html: string;
  width: number;
  height: number;
  expectedLocalFonts: ExpectedLocalFont[];
}> {
  const spec = VISUAL_TEMPLATES[options.template];
  const templateDir = path.resolve(options.templateDir ?? DEFAULT_TEMPLATE_DIR);
  const templatePath = path.join(templateDir, spec.file);
  const templateRaw = await readFile(templatePath, "utf8");

  const { product, brand, positioning } = options.config;
  const lang = resolveVisualLang(options.lang, options.config);
  const {
    brandColor,
    onBrandColor,
    primaryColor,
    onPrimaryColor,
    bgColor,
    surfaceColor,
    textColor,
    mutedColor,
    accentColor,
    borderColor,
  } = resolveBrandDerivedColors(brand.colors);

  const { displayFont, bodyFont, fontFaceCss, expectedLocalFonts } = await resolveBrandFonts({
    config: options.config,
    configDir: options.configDir,
    fontDisplayFile: options.fontDisplayFile,
    fontBodyFile: options.fontBodyFile,
  });

  const featuresHtml = positioning.key_features
    .slice(0, 3)
    .map((feat) => `<li class="feature-item"><span class="feature-text">${escapeHtml(feat)}</span></li>`)
    .join("\n");

  const hasScreenshot = Boolean(options.screenshotPath?.trim());
  let screenshotHtml = "";
  if (hasScreenshot) {
    const dataUri = await readImageAsDataUri(path.resolve(options.screenshotPath!.trim()));
    screenshotHtml = `<div class="preview-frame"><img src="${dataUri}" alt="${escapeHtml(product.name)} preview" /></div>`;
  }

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
  const oneLinerText = options.oneLiner?.trim() || product.one_liner;

  const html = renderTemplateHtml(templateRaw, {
    LANG: escapeHtml(lang),
    LAYOUT_CLASS: hasScreenshot ? "has-screenshot" : "no-screenshot",
    PRODUCT_NAME: escapeHtml(product.name),
    PRODUCT_NAME_HTML: productNameHtml,
    TAGLINE: escapeHtml(options.headline?.trim() || product.tagline),
    ONE_LINER: escapeHtml(oneLinerText),
    BADGE: escapeHtml(badgeText),
    FOOTER_URL: escapeHtml(footerText),
    FEATURES_HTML: featuresHtml,
    SCREENSHOT_HTML: screenshotHtml,
    LOGO_HTML: logoHtml,
    COLOR_BRAND: brandColor,
    COLOR_ON_BRAND: onBrandColor,
    COLOR_PRIMARY: primaryColor,
    COLOR_ON_PRIMARY: onPrimaryColor,
    COLOR_BACKGROUND: bgColor,
    COLOR_SURFACE: surfaceColor,
    COLOR_TEXT: textColor,
    COLOR_MUTED: mutedColor,
    COLOR_ACCENT: accentColor,
    COLOR_BORDER: borderColor,
    FONT_FACE_CSS: fontFaceCss,
    FONT_DISPLAY: displayFont,
    FONT_BODY: bodyFont,
  });

  return {
    html,
    width: spec.width,
    height: spec.height,
    expectedLocalFonts,
  };
}

export async function generateVisualCard(options: RenderVisualCardOptions): Promise<{
  outFile: string;
  width: number;
  height: number;
  warnings: string[];
}> {
  const { html, width, height, expectedLocalFonts } = await buildVisualCardHtml(options);
  const effectiveHeadline = options.headline?.trim() || options.config.product.tagline;
  const effectiveOneLiner = options.oneLiner?.trim() || options.config.product.one_liner;
  const warnings = collectCopyLengthWarnings(effectiveHeadline, effectiveOneLiner);

  const resolvedOutFile = path.resolve(options.outFile);
  await mkdir(path.dirname(resolvedOutFile), { recursive: true });

  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      offline: true,
    });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load" });
      warnings.push(...(await detectMissingLocalFonts(page, expectedLocalFonts)));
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
    width,
    height,
    warnings,
  };
}
