import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  detectForbiddenKeys,
  detectSecretsInText,
  type ProductConfig,
} from "../config/schema.js";
import { launchBrowser } from "../visual/browser.js";
import {
  assertSafeHttpUrl,
  formatNavigationError,
  resolvePageWaitUntil,
  type PageWaitUntil,
} from "../visual/screenshot.js";
import {
  checkFfmpeg,
  encodeFramesToGif,
  encodeFramesToMp4,
} from "./ffmpeg.js";

export type DemoOutputFormat = "both" | "mp4" | "gif";

export const MAX_DEMO_STEPS = 50;
export const MAX_STEP_WAIT_MS = 10_000;
export const MAX_STEP_TIMEOUT_MS = 15_000;
export const DEFAULT_STEP_TIMEOUT_MS = 5_000;
export const MAX_CAPTURE_FRAMES_PER_STEP = 120;
export const MAX_CAPTURE_INTERVAL_MS = 2_000;
export const MAX_TOTAL_DEMO_FRAMES = 600;
export const MAX_SELECTOR_LENGTH = 256;
export const MAX_FILL_VALUE_LENGTH = 1_000;
export const MAX_SCROLL_COORD = 20_000;

const SAFE_KEY_RE = /^[A-Za-z0-9_+.-]{1,32}$/;
const SENSITIVE_SELECTOR_RE = /password|passwd|secret|token|api[-_]?key/i;

const selectorSchema = z
  .string()
  .trim()
  .min(1, "Selector must not be empty")
  .max(MAX_SELECTOR_LENGTH, `Selector must be at most ${MAX_SELECTOR_LENGTH} characters`)
  .refine((value) => !/[\0\r\n]/.test(value), {
    message: "Selector must not contain control characters or newlines",
  });

const stepTimeoutSchema = z
  .number()
  .int()
  .min(100, "timeout_ms must be at least 100")
  .max(MAX_STEP_TIMEOUT_MS, `timeout_ms must be at most ${MAX_STEP_TIMEOUT_MS}`);

const waitStepSchema = z
  .object({
    action: z.literal("wait"),
    ms: z
      .number()
      .int()
      .min(0, "wait ms must be >= 0")
      .max(MAX_STEP_WAIT_MS, `wait ms must be <= ${MAX_STEP_WAIT_MS}`),
    capture: z.boolean().optional().default(true),
  })
  .strict();

const scrollStepSchema = z
  .object({
    action: z.literal("scroll"),
    selector: selectorSchema.optional(),
    x: z.number().int().min(0).max(MAX_SCROLL_COORD).optional(),
    y: z.number().int().min(0).max(MAX_SCROLL_COORD).optional(),
    timeout_ms: stepTimeoutSchema.optional(),
  })
  .strict()
  .refine(
    (step) => step.selector !== undefined || step.x !== undefined || step.y !== undefined,
    { message: "scroll step requires at least one of 'selector', 'x', or 'y'" },
  );

const clickStepSchema = z
  .object({
    action: z.literal("click"),
    selector: selectorSchema,
    timeout_ms: stepTimeoutSchema.optional(),
  })
  .strict();

const fillStepSchema = z
  .object({
    action: z.literal("fill"),
    selector: selectorSchema,
    value: z
      .string()
      .max(MAX_FILL_VALUE_LENGTH, `fill value must be at most ${MAX_FILL_VALUE_LENGTH} characters`),
    timeout_ms: stepTimeoutSchema.optional(),
  })
  .strict();

const hoverStepSchema = z
  .object({
    action: z.literal("hover"),
    selector: selectorSchema,
    timeout_ms: stepTimeoutSchema.optional(),
  })
  .strict();

const pressStepSchema = z
  .object({
    action: z.literal("press"),
    key: z
      .string()
      .trim()
      .regex(SAFE_KEY_RE, "press key must be a valid Playwright key name (e.g. Enter, Tab, ArrowDown)"),
    selector: selectorSchema.optional(),
    timeout_ms: stepTimeoutSchema.optional(),
  })
  .strict();

const captureStepSchema = z
  .object({
    action: z.literal("capture"),
    count: z
      .number()
      .int()
      .min(1, "capture count must be >= 1")
      .max(MAX_CAPTURE_FRAMES_PER_STEP, `capture count must be <= ${MAX_CAPTURE_FRAMES_PER_STEP}`)
      .optional()
      .default(1),
    interval_ms: z
      .number()
      .int()
      .min(0, "capture interval_ms must be >= 0")
      .max(MAX_CAPTURE_INTERVAL_MS, `capture interval_ms must be <= ${MAX_CAPTURE_INTERVAL_MS}`)
      .optional()
      .default(100),
  })
  .strict();

export const demoStepSchema = z.discriminatedUnion("action", [
  waitStepSchema,
  scrollStepSchema,
  clickStepSchema,
  fillStepSchema,
  hoverStepSchema,
  pressStepSchema,
  captureStepSchema,
]);

export type DemoStep = z.infer<typeof demoStepSchema>;

const demoStepsArraySchema = z
  .array(demoStepSchema)
  .min(1, "Demo scenario must contain at least 1 step")
  .max(MAX_DEMO_STEPS, `Demo scenario cannot exceed ${MAX_DEMO_STEPS} steps`);

export const demoStepsFileSchema = z
  .object({
    default_timeout_ms: stepTimeoutSchema.optional().default(DEFAULT_STEP_TIMEOUT_MS),
    steps: demoStepsArraySchema,
  })
  .strict();

export type DemoStepsConfig = z.infer<typeof demoStepsFileSchema>;

export interface DemoStepsValidationResult {
  ok: boolean;
  config?: DemoStepsConfig;
  errors: string[];
  warnings: string[];
}

function collectStepWarnings(steps: DemoStep[]): string[] {
  const warnings: string[] = [];
  steps.forEach((step, idx) => {
    if (step.action === "fill" && SENSITIVE_SELECTOR_RE.test(step.selector)) {
      warnings.push(
        `Step ${idx + 1} (fill '${step.selector}') targets a sensitive-looking field; use dummy/sample values only and never real credentials.`,
      );
    }
  });
  return warnings;
}

export function validateDemoStepsString(
  rawContent: string,
  format: "yaml" | "json" = "yaml",
): DemoStepsValidationResult {
  const errors: string[] = [];

  for (const finding of detectSecretsInText(rawContent)) {
    errors.push(`${finding}. Do not place real credentials in demo step files; use dummy data.`);
  }

  let parsed: unknown;
  try {
    parsed = format === "json" ? JSON.parse(rawContent) : parseYaml(rawContent);
  } catch (err) {
    return {
      ok: false,
      errors: [
        `${format.toUpperCase()} syntax error: ${err instanceof Error ? err.message : String(err)}`,
      ],
      warnings: [],
    };
  }

  if (parsed === null || typeof parsed !== "object") {
    return {
      ok: false,
      errors: [...errors, "Demo steps file must be a YAML/JSON object with 'steps' or an array of steps"],
      warnings: [],
    };
  }

  errors.push(...detectForbiddenKeys(parsed));

  const normalized = Array.isArray(parsed) ? { steps: parsed } : parsed;
  const schemaResult = demoStepsFileSchema.safeParse(normalized);
  if (!schemaResult.success) {
    for (const issue of schemaResult.error.issues) {
      const fieldPath = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      errors.push(`${fieldPath}: ${issue.message}`);
    }
  }

  if (errors.length > 0 || !schemaResult.success) {
    return { ok: false, errors, warnings: [] };
  }

  return {
    ok: true,
    config: schemaResult.data,
    errors: [],
    warnings: collectStepWarnings(schemaResult.data.steps),
  };
}

export async function loadDemoSteps(filePath: string): Promise<DemoStepsValidationResult> {
  const raw = await readFile(filePath, "utf8");
  const ext = path.extname(filePath).toLowerCase();
  return validateDemoStepsString(raw, ext === ".json" ? "json" : "yaml");
}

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
  stepsPath?: string;
  steps?: DemoStep[];
  waitUntil?: PageWaitUntil;
}

export interface RecordDemoResult {
  frameCount: number;
  framesDir?: string;
  mp4Path?: string;
  gifPath?: string;
  ffmpegAvailable: boolean;
  warnings: string[];
}

function resolveStepsConfig(
  steps: DemoStep[] | undefined,
): { config: DemoStepsConfig; warnings: string[] } {
  const schemaResult = demoStepsFileSchema.safeParse({ steps });
  if (!schemaResult.success) {
    const details = schemaResult.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid demo steps: ${details}`);
  }

  for (const step of schemaResult.data.steps) {
    if (step.action === "fill") {
      const secretFindings = detectSecretsInText(step.value);
      if (secretFindings.length > 0) {
        throw new Error(
          `${secretFindings.join("; ")}. Do not place real credentials in demo fill steps; use dummy data.`,
        );
      }
    }
  }

  return {
    config: schemaResult.data,
    warnings: collectStepWarnings(schemaResult.data.steps),
  };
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

  const parsedTargetUrl = assertSafeHttpUrl(targetUrlStr);
  const targetUrl = parsedTargetUrl.toString();
  const targetOrigin = parsedTargetUrl.origin;
  const width = Math.max(640, Math.min(1920, Math.round(options.width ?? 1280)));
  const height = Math.max(360, Math.min(1080, Math.round(options.height ?? 720)));
  const durationSec = Math.max(2, Math.min(60, options.durationSec ?? 5));
  const fps = Math.max(4, Math.min(20, Math.round(options.fps ?? 10)));
  const baseName = (options.baseName ?? "demo").replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  const format = options.format ?? "both";
  const waitUntil = resolvePageWaitUntil(options.waitUntil);

  const warnings: string[] = [];
  let stepsConfig: DemoStepsConfig | undefined;

  if (options.stepsPath?.trim()) {
    const loaded = await loadDemoSteps(path.resolve(options.stepsPath.trim()));
    if (!loaded.ok || !loaded.config) {
      throw new Error(`Invalid steps file '${options.stepsPath}': ${loaded.errors.join("; ")}`);
    }
    stepsConfig = loaded.config;
    warnings.push(...loaded.warnings);
  } else if (options.steps) {
    const resolved = resolveStepsConfig(options.steps);
    stepsConfig = resolved.config;
    warnings.push(...resolved.warnings);
  }

  if (stepsConfig) {
    if (options.durationSec !== undefined) {
      warnings.push(
        "--duration (durationSec) is ignored when --steps is provided; recording length is controlled by the step scenario (use 'wait' or 'capture' steps).",
      );
    }
    if (options.scrollDemo === false) {
      warnings.push(
        "--no-scroll (scrollDemo: false) is ignored when --steps is provided; scrolling only occurs when a 'scroll' step is included.",
      );
    }
  }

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

    let capturedFrames = 0;
    let frameCapWarned = false;

    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
      });
      try {
        let blockedOffOriginUrl: string | null = null;
        let closedPopupCount = 0;
        const pendingPopupCloses: Array<Promise<void>> = [];

        await context.route("**/*", async (route) => {
          const request = route.request();
          if (request.isNavigationRequest()) {
            let reqOrigin: string | null = null;
            try {
              reqOrigin = new URL(request.url()).origin;
            } catch {
              reqOrigin = null;
            }
            if (reqOrigin !== targetOrigin) {
              blockedOffOriginUrl = request.url();
              await route.abort("blockedbyclient");
              return;
            }
          }
          await route.continue();
        });

        const page = await context.newPage();

        context.on("page", (popup) => {
          closedPopupCount += 1;
          const popupUrl = popup.url();
          if (popupUrl && popupUrl !== "about:blank") {
            try {
              if (new URL(popupUrl).origin !== targetOrigin) {
                blockedOffOriginUrl = popupUrl;
              }
            } catch {
              blockedOffOriginUrl = popupUrl;
            }
          }
          pendingPopupCloses.push(popup.close().catch(() => {}));
        });

        const assertSameOrigin = async (): Promise<void> => {
          if (pendingPopupCloses.length > 0) {
            const closes = pendingPopupCloses.splice(0, pendingPopupCloses.length);
            await Promise.all(closes);
          }
          if (blockedOffOriginUrl !== null) {
            throw new Error(
              `Blocked off-origin navigation to '${blockedOffOriginUrl}' (allowed origin: '${targetOrigin}').`,
            );
          }
          const currentUrl = page.url();
          let currentOrigin: string | null = null;
          try {
            currentOrigin = new URL(currentUrl).origin;
          } catch {
            currentOrigin = null;
          }
          if (currentOrigin !== targetOrigin) {
            throw new Error(
              `Blocked off-origin navigation: page moved to '${currentUrl}' (allowed origin: '${targetOrigin}').`,
            );
          }
        };

        try {
          await page.goto(targetUrl, { waitUntil, timeout: 30_000 });
        } catch (err) {
          throw formatNavigationError(err, targetUrl, waitUntil);
        }
        await assertSameOrigin();

        const captureFrame = async (): Promise<boolean> => {
          await assertSameOrigin();
          if (capturedFrames >= MAX_TOTAL_DEMO_FRAMES) {
            if (!frameCapWarned) {
              frameCapWarned = true;
              warnings.push(
                `Reached maximum frame limit (${MAX_TOTAL_DEMO_FRAMES}); remaining captures were skipped.`,
              );
            }
            return false;
          }
          capturedFrames += 1;
          const frameFile = path.join(
            framesDir,
            `frame-${String(capturedFrames).padStart(4, "0")}.png`,
          );
          await page.screenshot({ path: frameFile, type: "png" });
          await assertSameOrigin();
          return true;
        };

        if (stepsConfig) {
          const defaultTimeout = stepsConfig.default_timeout_ms;
          await captureFrame();

          for (const step of stepsConfig.steps) {
            switch (step.action) {
              case "wait": {
                if (!step.capture) {
                  if (step.ms > 0) {
                    await page.waitForTimeout(step.ms);
                  }
                } else {
                  const frameCount = Math.max(
                    1,
                    Math.min(
                      MAX_CAPTURE_FRAMES_PER_STEP,
                      Math.round((step.ms / 1000) * fps),
                    ),
                  );
                  const sliceMs = step.ms > 0 ? Math.round(step.ms / frameCount) : 0;
                  for (let i = 0; i < frameCount; i++) {
                    if (sliceMs > 0) {
                      await page.waitForTimeout(sliceMs);
                    }
                    if (!(await captureFrame())) break;
                  }
                }
                await assertSameOrigin();
                break;
              }
              case "scroll": {
                const timeout = step.timeout_ms ?? defaultTimeout;
                if (step.selector) {
                  await page.locator(step.selector).first().scrollIntoViewIfNeeded({ timeout });
                } else {
                  const targetX = step.x ?? 0;
                  const targetY = step.y ?? 0;
                  await page.evaluate(
                    ({ x, y }) => window.scrollTo(x, y),
                    { x: targetX, y: targetY },
                  );
                }
                await assertSameOrigin();
                await captureFrame();
                break;
              }
              case "click": {
                const timeout = step.timeout_ms ?? defaultTimeout;
                await page.locator(step.selector).first().click({ timeout });
                await assertSameOrigin();
                await captureFrame();
                break;
              }
              case "fill": {
                const timeout = step.timeout_ms ?? defaultTimeout;
                await page.locator(step.selector).first().fill(step.value, { timeout });
                await assertSameOrigin();
                await captureFrame();
                break;
              }
              case "hover": {
                const timeout = step.timeout_ms ?? defaultTimeout;
                await page.locator(step.selector).first().hover({ timeout });
                await assertSameOrigin();
                await captureFrame();
                break;
              }
              case "press": {
                const timeout = step.timeout_ms ?? defaultTimeout;
                if (step.selector) {
                  await page.locator(step.selector).first().press(step.key, { timeout });
                } else {
                  await page.keyboard.press(step.key);
                }
                await assertSameOrigin();
                await captureFrame();
                break;
              }
              case "capture": {
                for (let i = 0; i < step.count; i++) {
                  if (i > 0 && step.interval_ms > 0) {
                    await page.waitForTimeout(step.interval_ms);
                  }
                  if (!(await captureFrame())) break;
                }
                await assertSameOrigin();
                break;
              }
            }
          }

          await assertSameOrigin();
          if (capturedFrames < 2) {
            await captureFrame();
          }
        } else {
          if (waitUntil !== "networkidle") {
            await page.waitForTimeout(250);
            await assertSameOrigin();
          }
          const totalFrames = Math.max(8, Math.min(MAX_TOTAL_DEMO_FRAMES, Math.round(durationSec * fps)));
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

            await captureFrame();
          }
        }

        if (closedPopupCount > 0) {
          warnings.push(
            `Closed ${closedPopupCount} unexpected popup window(s) opened during demo recording.`,
          );
        }
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
    }

    if (!ffmpeg.available) {
      warnings.push(ffmpeg.installHint);
      return {
        frameCount: capturedFrames,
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
      frameCount: capturedFrames,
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
