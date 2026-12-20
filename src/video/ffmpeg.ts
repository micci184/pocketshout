import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface FfmpegCheckResult {
  available: boolean;
  version?: string;
  installHint: string;
}

export const FFMPEG_INSTALL_HINT = [
  "External ffmpeg CLI was not found in PATH.",
  "Install ffmpeg locally to convert recordings to MP4 and GIF:",
  "  - macOS (Homebrew): brew install ffmpeg",
  "  - Ubuntu / Debian:  sudo apt update && sudo apt install -y ffmpeg",
  "  - Windows (winget): winget install Gyan.FFmpeg",
].join("\n");

const PROTOCOL_PREFIX_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:[\\/]/;

export function validateFfmpegPath(rawPath: string, label: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error(`Invalid ${label} path for ffmpeg: must be a non-empty local filesystem path.`);
  }
  if (trimmed.startsWith("-")) {
    throw new Error(`Unsafe ${label} path for ffmpeg (leading '-'): '${rawPath}'`);
  }
  if (PROTOCOL_PREFIX_RE.test(trimmed) && !WINDOWS_DRIVE_RE.test(trimmed)) {
    throw new Error(`Protocol-style ${label} paths are not allowed for ffmpeg: '${rawPath}'`);
  }
  const resolved = path.resolve(trimmed);
  if (resolved.startsWith("-")) {
    throw new Error(`Resolved ${label} path starts with '-': '${resolved}'`);
  }
  return resolved;
}

function validateBoundedInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
  label: string,
): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid ${label}: expected a finite number between ${min} and ${max}.`);
  }
  return Math.round(value);
}

function buildEvenScaleFilter(maxWidth: number | undefined): string {
  if (maxWidth === undefined) {
    return "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  }
  const bounded = validateBoundedInt(maxWidth, 1280, 320, 3840, "maxWidth");
  const evenMax = Math.floor(bounded / 2) * 2;
  return `scale='trunc(min(${evenMax},iw)/2)*2':-2:flags=lanczos`;
}

export async function checkFfmpeg(): Promise<FfmpegCheckResult> {
  try {
    const { stdout } = await execFileAsync("ffmpeg", ["-version"], {
      shell: false,
      timeout: 5_000,
    });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() ?? "ffmpeg";
    return {
      available: true,
      version: firstLine,
      installHint: FFMPEG_INSTALL_HINT,
    };
  } catch {
    return {
      available: false,
      installHint: FFMPEG_INSTALL_HINT,
    };
  }
}

export interface Mp4Options {
  fps?: number;
  crf?: number;
  maxWidth?: number;
}

export function buildMp4Args(
  inputPath: string,
  outputPath: string,
  options: Mp4Options = {},
): string[] {
  const safeInput = validateFfmpegPath(inputPath, "input");
  const safeOutput = validateFfmpegPath(outputPath, "output");
  const fps = validateBoundedInt(options.fps, 30, 1, 60, "fps");
  const crf = validateBoundedInt(options.crf, 22, 14, 35, "crf");
  const scaleFilter = buildEvenScaleFilter(options.maxWidth);

  return [
    "-y",
    "-i",
    safeInput,
    "-r",
    String(fps),
    "-vf",
    scaleFilter,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    safeOutput,
  ];
}

export function buildMp4FromFramesArgs(
  framePattern: string,
  outputPath: string,
  options: Mp4Options = {},
): string[] {
  const safePattern = validateFfmpegPath(framePattern, "framePattern");
  const safeOutput = validateFfmpegPath(outputPath, "output");
  const inputFps = validateBoundedInt(options.fps, 10, 1, 60, "fps");
  const crf = validateBoundedInt(options.crf, 20, 14, 35, "crf");
  const scaleFilter = buildEvenScaleFilter(options.maxWidth);

  return [
    "-y",
    "-framerate",
    String(inputFps),
    "-i",
    safePattern,
    "-vf",
    scaleFilter,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    safeOutput,
  ];
}

export interface GifOptions {
  fps?: number;
  width?: number;
}

export function buildGifPaletteArgs(
  inputPath: string,
  palettePath: string,
  options: GifOptions = {},
): string[] {
  const safeInput = validateFfmpegPath(inputPath, "input");
  const safePalette = validateFfmpegPath(palettePath, "palette");
  const fps = validateBoundedInt(options.fps, 12, 1, 30, "fps");
  const width = validateBoundedInt(options.width, 960, 320, 1920, "width");
  return [
    "-y",
    "-i",
    safeInput,
    "-vf",
    `fps=${fps},scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
    safePalette,
  ];
}

export function buildGifEncodeArgs(
  inputPath: string,
  palettePath: string,
  outputPath: string,
  options: GifOptions = {},
): string[] {
  const safeInput = validateFfmpegPath(inputPath, "input");
  const safePalette = validateFfmpegPath(palettePath, "palette");
  const safeOutput = validateFfmpegPath(outputPath, "output");
  const fps = validateBoundedInt(options.fps, 12, 1, 30, "fps");
  const width = validateBoundedInt(options.width, 960, 320, 1920, "width");
  return [
    "-y",
    "-i",
    safeInput,
    "-i",
    safePalette,
    "-lavfi",
    `fps=${fps},scale=${width}:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5`,
    safeOutput,
  ];
}

export function buildGifPaletteFromFramesArgs(
  framePattern: string,
  palettePath: string,
  options: GifOptions = {},
): string[] {
  const safePattern = validateFfmpegPath(framePattern, "framePattern");
  const safePalette = validateFfmpegPath(palettePath, "palette");
  const fps = validateBoundedInt(options.fps, 10, 1, 30, "fps");
  const width = validateBoundedInt(options.width, 960, 320, 1920, "width");
  return [
    "-y",
    "-framerate",
    String(fps),
    "-i",
    safePattern,
    "-vf",
    `scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
    safePalette,
  ];
}

export function buildGifEncodeFromFramesArgs(
  framePattern: string,
  palettePath: string,
  outputPath: string,
  options: GifOptions = {},
): string[] {
  const safePattern = validateFfmpegPath(framePattern, "framePattern");
  const safePalette = validateFfmpegPath(palettePath, "palette");
  const safeOutput = validateFfmpegPath(outputPath, "output");
  const fps = validateBoundedInt(options.fps, 10, 1, 30, "fps");
  const width = validateBoundedInt(options.width, 960, 320, 1920, "width");
  return [
    "-y",
    "-framerate",
    String(fps),
    "-i",
    safePattern,
    "-i",
    safePalette,
    "-lavfi",
    `scale=${width}:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5`,
    safeOutput,
  ];
}

export async function convertToMp4(
  inputPath: string,
  outputPath: string,
  options: Mp4Options = {},
): Promise<string> {
  const resolvedOutput = validateFfmpegPath(outputPath, "output");
  const args = buildMp4Args(inputPath, resolvedOutput, options);
  await execFileAsync("ffmpeg", args, {
    shell: false,
    timeout: 120_000,
  });
  return resolvedOutput;
}

export async function convertToGif(
  inputPath: string,
  outputPath: string,
  options: GifOptions = {},
): Promise<string> {
  const resolvedInput = validateFfmpegPath(inputPath, "input");
  const resolvedOutput = validateFfmpegPath(outputPath, "output");
  const paletteDir = await mkdtemp(path.join(os.tmpdir(), "pocketshout-palette-"));
  const palettePath = path.join(paletteDir, "palette.png");

  try {
    await execFileAsync("ffmpeg", buildGifPaletteArgs(resolvedInput, palettePath, options), {
      shell: false,
      timeout: 120_000,
    });
    await execFileAsync("ffmpeg", buildGifEncodeArgs(resolvedInput, palettePath, resolvedOutput, options), {
      shell: false,
      timeout: 120_000,
    });
  } finally {
    await rm(paletteDir, { recursive: true, force: true });
  }

  return resolvedOutput;
}

export async function encodeFramesToMp4(
  framePattern: string,
  outputPath: string,
  options: Mp4Options = {},
): Promise<string> {
  const resolvedOutput = validateFfmpegPath(outputPath, "output");
  const args = buildMp4FromFramesArgs(framePattern, resolvedOutput, options);
  await execFileAsync("ffmpeg", args, {
    shell: false,
    timeout: 120_000,
  });
  return resolvedOutput;
}

export async function encodeFramesToGif(
  framePattern: string,
  outputPath: string,
  options: GifOptions = {},
): Promise<string> {
  const resolvedOutput = validateFfmpegPath(outputPath, "output");
  const paletteDir = await mkdtemp(path.join(os.tmpdir(), "pocketshout-palette-"));
  const palettePath = path.join(paletteDir, "palette.png");

  try {
    await execFileAsync("ffmpeg", buildGifPaletteFromFramesArgs(framePattern, palettePath, options), {
      shell: false,
      timeout: 120_000,
    });
    await execFileAsync(
      "ffmpeg",
      buildGifEncodeFromFramesArgs(framePattern, palettePath, resolvedOutput, options),
      {
        shell: false,
        timeout: 120_000,
      },
    );
  } finally {
    await rm(paletteDir, { recursive: true, force: true });
  }

  return resolvedOutput;
}
