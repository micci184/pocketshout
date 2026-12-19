export {
  FORBIDDEN_SECRET_KEYS,
  PRODUCT_STATUSES,
  SAFE_RELATIVE_PATH_RE,
  SECRET_VALUE_PATTERNS,
  SUPPORTED_CHANNELS,
  detectForbiddenKeys,
  detectSecretsInText,
  isForbiddenSecretKey,
  loadProductConfig,
  normalizeKeyName,
  productConfigSchema,
  validateProductYamlString,
  type ProductConfig,
  type ProductConfigValidationResult,
} from "./config/schema.js";

export {
  extractFrontmatter,
  validateSkillsDirectory,
  type SkillFrontmatter,
  type SkillValidationIssue,
  type SkillValidationResult,
} from "./skills/validator.js";

export {
  OWNERSHIP_MARKER_FILE,
  installSkills,
  resolveAgentSkillDirs,
  type InstallActionRecord,
  type InstallOptions,
  type InstallScope,
  type InstallSummary,
  type OwnershipMarker,
  type SupportedAgent,
} from "./installer/install-skills.js";

export {
  VIEWPORT_PRESETS,
  assertSafeHttpUrl,
  assertSameOriginPath,
  buildScreenshotTargets,
  captureScreenshots,
  resolveSafeOutputFile,
  type ScreenshotTarget,
  type ViewportPresetName,
} from "./visual/screenshot.js";

export {
  VISUAL_TEMPLATES,
  escapeHtml,
  generateVisualCard,
  renderTemplateHtml,
  resolveConfigRelativeAsset,
  safeHexColor,
  sanitizeFontFamily,
  type RenderVisualCardOptions,
  type VisualTemplateName,
} from "./visual/ogp.js";

export {
  FFMPEG_INSTALL_HINT,
  buildGifEncodeArgs,
  buildGifEncodeFromFramesArgs,
  buildGifPaletteArgs,
  buildGifPaletteFromFramesArgs,
  buildMp4Args,
  buildMp4FromFramesArgs,
  checkFfmpeg,
  convertToGif,
  convertToMp4,
  encodeFramesToGif,
  encodeFramesToMp4,
  validateFfmpegPath,
  type FfmpegCheckResult,
  type GifOptions,
  type Mp4Options,
} from "./video/ffmpeg.js";

export {
  recordProductDemo,
  type DemoOutputFormat,
  type RecordDemoOptions,
  type RecordDemoResult,
} from "./video/demo.js";
