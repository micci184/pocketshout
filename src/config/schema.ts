import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { contrastRatio } from "./colors.js";

export const PRODUCT_STATUSES = [
  "concept",
  "in-development",
  "beta",
  "launched",
] as const;

export const LOGO_TYPES = ["icon", "wordmark"] as const;

export const MAX_TAGLINE_LENGTH = 200;
export const MAX_ONE_LINER_LENGTH = 400;
export const RECOMMENDED_TAGLINE_LENGTH = 80;
export const RECOMMENDED_ONE_LINER_LENGTH = 180;

export const SUPPORTED_CHANNELS = [
  "x",
  "linkedin",
  "reddit",
  "product-hunt",
  "hacker-news",
  "bluesky",
] as const;

export const SAFE_RELATIVE_PATH_RE = /^\/(?!\/)[^\\]*$/;

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^$|^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, {
    message: "Color must be empty or a valid hex color (e.g. #2563EB)",
  });

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      if (value === "") return true;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "URL must be empty or use http:// or https://" },
  );

const screenshotSpecSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
      message: "Screenshot name must be kebab-case (e.g. home-desktop)",
    }),
  path: z
    .string()
    .trim()
    .min(1)
    .regex(SAFE_RELATIVE_PATH_RE, {
      message:
        "Screenshot path must be a single-origin path starting with '/' (no '//' or '\\')",
    }),
  viewport: z.object({
    width: z.number().int().min(320).max(3840),
    height: z.number().int().min(320).max(2160),
  }),
  full_page: z.boolean().optional(),
  wait_ms: z.number().int().min(0).max(30_000).optional(),
});

export const productConfigSchema = z
  .object({
    schema_version: z.literal("0.1"),
    product: z.object({
      name: z.string().trim().min(1, "product.name is required"),
      tagline: z
        .string()
        .trim()
        .min(1, "product.tagline is required")
        .max(
          MAX_TAGLINE_LENGTH,
          `product.tagline must be at most ${MAX_TAGLINE_LENGTH} characters`,
        ),
      one_liner: z
        .string()
        .trim()
        .min(1, "product.one_liner is required")
        .max(
          MAX_ONE_LINER_LENGTH,
          `product.one_liner must be at most ${MAX_ONE_LINER_LENGTH} characters`,
        ),
      description: z.string().trim().optional().default(""),
      status: z.enum(PRODUCT_STATUSES),
      category: z.string().trim().optional().default(""),
      pricing: z.string().trim().optional().default(""),
      license: z.string().trim().optional().default(""),
      urls: z
        .object({
          homepage: optionalHttpUrlSchema.optional().default(""),
          repository: optionalHttpUrlSchema.optional().default(""),
          demo: optionalHttpUrlSchema.optional().default(""),
          docs: optionalHttpUrlSchema.optional().default(""),
        })
        .optional()
        .default({ homepage: "", repository: "", demo: "", docs: "" }),
    }),
    audience: z.object({
      primary: z.array(z.string().trim().min(1)).min(1, "audience.primary needs at least one entry"),
      secondary: z.array(z.string().trim().min(1)).optional().default([]),
      pain_points: z.array(z.string().trim().min(1)).optional().default([]),
    }),
    positioning: z.object({
      key_features: z.array(z.string().trim().min(1)).min(1, "positioning.key_features needs at least one entry"),
      differentiators: z.array(z.string().trim().min(1)).optional().default([]),
      non_claims: z.array(z.string().trim().min(1)).optional().default([]),
      competitors: z
        .array(
          z.object({
            name: z.string().trim().min(1),
            url: optionalHttpUrlSchema.optional().default(""),
            notes: z.string().trim().optional().default(""),
          }),
        )
        .optional()
        .default([]),
    }),
    brand: z.object({
      tone: z.array(z.string().trim().min(1)).optional().default([]),
      avoid_words: z.array(z.string().trim().min(1)).optional().default([]),
      colors: z
        .object({
          brand: hexColorSchema.optional().default(""),
          on_brand: hexColorSchema.optional().default(""),
          primary: hexColorSchema.optional().default(""),
          background: hexColorSchema.optional().default(""),
          surface: hexColorSchema.optional().default(""),
          text: hexColorSchema.optional().default(""),
          muted: hexColorSchema.optional().default(""),
          accent: hexColorSchema.optional().default(""),
          border: hexColorSchema.optional().default(""),
          danger: hexColorSchema.optional().default(""),
        })
        .optional()
        .default({
          brand: "",
          on_brand: "",
          primary: "",
          background: "",
          surface: "",
          text: "",
          muted: "",
          accent: "",
          border: "",
          danger: "",
        }),
      fonts: z
        .object({
          display: z.string().trim().optional().default("system-ui"),
          body: z.string().trim().optional().default("system-ui"),
          display_file: z.string().trim().optional().default(""),
          body_file: z.string().trim().optional().default(""),
        })
        .optional()
        .default({ display: "system-ui", body: "system-ui", display_file: "", body_file: "" }),
      logo_path: z.string().trim().optional().default(""),
      logo_type: z.enum(LOGO_TYPES).optional().default("icon"),
    }),
    languages: z.object({
      primary: z.string().trim().min(2).max(16),
      supported: z.array(z.string().trim().min(2).max(16)).min(1),
    }),
    channels: z.object({
      targets: z.array(z.enum(SUPPORTED_CHANNELS)).min(1),
    }),
    launch: z
      .object({
        target_window: z.string().trim().optional().default("TBD"),
        goals: z.array(z.string().trim().min(1)).optional().default([]),
      })
      .optional()
      .default({ target_window: "TBD", goals: [] }),
    assets: z
      .object({
        app_url_local: optionalHttpUrlSchema.optional().default(""),
        screenshots: z.array(screenshotSpecSchema).optional().default([]),
      })
      .optional()
      .default({ app_url_local: "", screenshots: [] }),
  })
  .strict();

export type ProductConfig = z.infer<typeof productConfigSchema>;

export const FORBIDDEN_SECRET_KEYS = new Set([
  "api_key",
  "apikey",
  "api_secret",
  "secret",
  "secret_key",
  "password",
  "passwd",
  "token",
  "access_token",
  "refresh_token",
  "auth_token",
  "bearer_token",
  "private_key",
  "client_secret",
  "webhook_secret",
  "session_secret",
  "credentials",
]);

const FORBIDDEN_SECRET_KEY_SUFFIXES = [
  "_api_key",
  "_apikey",
  "_secret",
  "_secret_key",
  "_password",
  "_passwd",
  "_token",
  "_private_key",
  "_access_key",
  "_client_secret",
] as const;

export function normalizeKeyName(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();
}

export function isForbiddenSecretKey(key: string): boolean {
  const normalized = normalizeKeyName(key);
  if (FORBIDDEN_SECRET_KEYS.has(normalized)) {
    return true;
  }
  return FORBIDDEN_SECRET_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export const SECRET_VALUE_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "OpenAI scoped API key", pattern: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}\b/ },
  { label: "OpenAI secret key", pattern: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { label: "Stripe API key", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { label: "Stripe webhook secret", pattern: /\bwhsec_[A-Za-z0-9]{16,}\b/ },
  { label: "GitHub classic token", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { label: "GitHub fine-grained PAT", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: "GitLab PAT", pattern: /\bglpat[-_][A-Za-z0-9_-]{20,}\b/ },
  { label: "npm access token", pattern: /\bnpm_[A-Za-z0-9]{20,}\b/ },
  { label: "Slack token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: "AWS access key ID", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { label: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "JSON Web Token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { label: "URL with embedded credentials", pattern: /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@[^\s/]+/i },
  { label: "Bearer token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/ },
  { label: "PEM private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export function detectSecretsInText(rawText: string): string[] {
  const findings: string[] = [];
  for (const { label, pattern } of SECRET_VALUE_PATTERNS) {
    if (pattern.test(rawText)) {
      findings.push(`Potential secret detected (${label})`);
    }
  }
  return findings;
}

export function detectForbiddenKeys(value: unknown, pathPrefix = ""): string[] {
  const findings: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      findings.push(...detectForbiddenKeys(item, `${pathPrefix}[${index}]`));
    });
    return findings;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (isForbiddenSecretKey(key)) {
        findings.push(`Forbidden secret key '${nextPath}' is not allowed in product config`);
      }
      findings.push(...detectForbiddenKeys(nested, nextPath));
    }
  }
  return findings;
}

export interface ProductConfigValidationResult {
  ok: boolean;
  config?: ProductConfig;
  errors: string[];
  warnings: string[];
}

export function collectCopyLengthWarnings(tagline: string, oneLiner: string): string[] {
  const warnings: string[] = [];
  if (tagline.length > RECOMMENDED_TAGLINE_LENGTH) {
    warnings.push(
      `product.tagline is ${tagline.length} characters (recommended <= ${RECOMMENDED_TAGLINE_LENGTH} to avoid visual card truncation).`,
    );
  }
  if (oneLiner.length > RECOMMENDED_ONE_LINER_LENGTH) {
    warnings.push(
      `product.one_liner is ${oneLiner.length} characters (recommended <= ${RECOMMENDED_ONE_LINER_LENGTH} to avoid visual card truncation).`,
    );
  }
  return warnings;
}

export function collectColorContrastWarnings(
  colors: ProductConfig["brand"]["colors"],
): string[] {
  const warnings: string[] = [];
  const bg = colors.background?.trim() || "";
  const text = colors.text?.trim() || colors.primary?.trim() || "";
  const muted = colors.muted?.trim() || "";
  const brand = colors.brand?.trim() || "";
  const onBrand = colors.on_brand?.trim() || "";

  if (bg && text) {
    const ratio = contrastRatio(text, bg);
    if (ratio !== null && ratio < 4.5) {
      warnings.push(
        `Low WCAG contrast (${ratio.toFixed(2)}:1, AA requires >= 4.5:1) between brand.colors.text (${text}) and brand.colors.background (${bg}).`,
      );
    }
  }

  if (bg && muted) {
    const ratio = contrastRatio(muted, bg);
    if (ratio !== null && ratio < 3.0) {
      warnings.push(
        `Low contrast (${ratio.toFixed(2)}:1, recommended >= 3.0:1) between brand.colors.muted (${muted}) and brand.colors.background (${bg}).`,
      );
    }
  }

  if (bg && brand) {
    const ratio = contrastRatio(brand, bg);
    if (ratio !== null && ratio < 1.5 && !colors.border?.trim()) {
      warnings.push(
        `Light/low-contrast brand accent (${ratio.toFixed(2)}:1) between brand.colors.brand (${brand}) and brand.colors.background (${bg}). Consider setting brand.colors.border (and brand.colors.on_brand) for crisper UI outlines.`,
      );
    }
  }

  if (brand && onBrand) {
    const ratio = contrastRatio(onBrand, brand);
    if (ratio !== null && ratio < 4.5) {
      warnings.push(
        `Low WCAG contrast (${ratio.toFixed(2)}:1, AA requires >= 4.5:1) between brand.colors.on_brand (${onBrand}) and brand.colors.brand (${brand}).`,
      );
    }
  }

  return warnings;
}

function matchesAvoidWord(text: string, word: string): boolean {
  const needle = word.trim();
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const prefix = /^[A-Za-z0-9]/.test(needle) ? "(?<![A-Za-z0-9_])" : "";
  const suffix = /[A-Za-z0-9]$/.test(needle) ? "(?![A-Za-z0-9_])" : "";
  return new RegExp(`${prefix}${escaped}${suffix}`, "i").test(text);
}

export function collectAvoidWordWarnings(config: ProductConfig): string[] {
  const warnings: string[] = [];
  const avoidWords = config.brand.avoid_words;
  if (avoidWords.length === 0) return warnings;

  const fields: Array<{ name: string; value: string }> = [
    { name: "product.tagline", value: config.product.tagline },
    { name: "product.one_liner", value: config.product.one_liner },
    { name: "product.description", value: config.product.description },
  ];

  for (const word of avoidWords) {
    if (!word.trim()) continue;
    for (const field of fields) {
      if (matchesAvoidWord(field.value, word)) {
        warnings.push(
          `${field.name} contains avoid_word '${word}' listed in brand.avoid_words.`,
        );
      }
    }
  }
  return warnings;
}

async function checkConfigRelativeAssetWarning(
  fieldName: string,
  assetPath: string,
  configDir: string,
): Promise<string | null> {
  const trimmed = assetPath.trim();
  if (!trimmed) return null;
  if (trimmed.includes("\0") || path.isAbsolute(trimmed)) {
    return `${fieldName} ('${trimmed}') must be a relative path inside the product.yaml directory.`;
  }
  const resolvedBase = path.resolve(configDir);
  const candidate = path.resolve(resolvedBase, trimmed);
  if (!candidate.startsWith(resolvedBase + path.sep)) {
    return `${fieldName} ('${trimmed}') escapes the product.yaml directory.`;
  }
  let info;
  try {
    info = await stat(candidate);
  } catch {
    return `${fieldName} ('${trimmed}') does not exist relative to '${resolvedBase}'.`;
  }
  if (!info.isFile()) {
    return `${fieldName} ('${trimmed}') must point to a file, not a directory.`;
  }
  const realBase = await realpath(resolvedBase).catch(() => resolvedBase);
  const realCandidate = await realpath(candidate).catch(() => candidate);
  if (!realCandidate.startsWith(realBase + path.sep)) {
    return `${fieldName} ('${trimmed}') symlink escapes the product.yaml directory.`;
  }
  return null;
}

export function validateProductYamlString(rawYaml: string): ProductConfigValidationResult {
  const errors: string[] = [];

  errors.push(...detectSecretsInText(rawYaml));

  let parsed: unknown;
  try {
    parsed = parseYaml(rawYaml);
  } catch (err) {
    return {
      ok: false,
      errors: [`YAML syntax error: ${err instanceof Error ? err.message : String(err)}`],
      warnings: [],
    };
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      errors: [...errors, "Root of product.yaml must be a YAML mapping/object"],
      warnings: [],
    };
  }

  errors.push(...detectForbiddenKeys(parsed));

  const schemaResult = productConfigSchema.safeParse(parsed);
  if (!schemaResult.success) {
    for (const issue of schemaResult.error.issues) {
      const fieldPath = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      errors.push(`${fieldPath}: ${issue.message}`);
    }
  }

  if (errors.length > 0 || !schemaResult.success) {
    return { ok: false, errors, warnings: [] };
  }

  const warnings = [
    ...collectCopyLengthWarnings(
      schemaResult.data.product.tagline,
      schemaResult.data.product.one_liner,
    ),
    ...collectColorContrastWarnings(schemaResult.data.brand.colors),
    ...collectAvoidWordWarnings(schemaResult.data),
  ];

  return { ok: true, config: schemaResult.data, errors: [], warnings };
}

export async function loadProductConfig(filePath: string): Promise<ProductConfigValidationResult> {
  const raw = await readFile(filePath, "utf8");
  const result = validateProductYamlString(raw);
  if (result.ok && result.config) {
    const configDir = path.dirname(path.resolve(filePath));
    const assetChecks = [
      ["brand.logo_path", result.config.brand.logo_path],
      ["brand.fonts.display_file", result.config.brand.fonts.display_file],
      ["brand.fonts.body_file", result.config.brand.fonts.body_file],
    ] as const;
    for (const [fieldName, assetPath] of assetChecks) {
      const warn = await checkConfigRelativeAssetWarning(fieldName, assetPath, configDir);
      if (warn) {
        result.warnings.push(warn);
      }
    }
  }
  return result;
}
