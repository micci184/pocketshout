import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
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
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? 30)));
  const crf = Math.max(14, Math.min(35, Math.round(options.crf ?? 22)));
  const vfParts: string[] = [];

  if (options.maxWidth && options.maxWidth >= 320) {
    vfParts.push(`scale='min(${Math.round(options.maxWidth)},iw)':-2:flags=lanczos`);
  } else {
    vfParts.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  }

  return [
    "-y",
    "-i",
    inputPath,
    "-r",
    String(fps),
    "-vf",
    vfParts.join(","),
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
    outputPath,
  ];
}

export function buildMp4FromFramesArgs(
  framePattern: string,
  outputPath: string,
  options: Mp4Options = {},
): string[] {
  const inputFps = Math.max(1, Math.min(60, Math.round(options.fps ?? 10)));
  const crf = Math.max(14, Math.min(35, Math.round(options.crf ?? 20)));
  const vfParts: string[] = [];

  if (options.maxWidth && options.maxWidth >= 320) {
    vfParts.push(`scale='min(${Math.round(options.maxWidth)},iw)':-2:flags=lanczos`);
  } else {
    vfParts.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  }

  return [
    "-y",
    "-framerate",
    String(inputFps),
    "-i",
    framePattern,
    "-vf",
    vfParts.join(","),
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
    outputPath,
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
  const fps = Math.max(1, Math.min(30, Math.round(options.fps ?? 12)));
  const width = Math.max(320, Math.min(1920, Math.round(options.width ?? 960)));
  return [
    "-y",
    "-i",
    inputPath,
    "-vf",
    `fps=${fps},scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
    palettePath,
  ];
}

export function buildGifEncodeArgs(
  inputPath: string,
  palettePath: string,
  outputPath: string,
  options: GifOptions = {},
): string[] {
  const fps = Math.max(1, Math.min(30, Math.round(options.fps ?? 12)));
  const width = Math.max(320, Math.min(1920, Math.round(options.width ?? 960)));
  return [
    "-y",
    "-i",
    inputPath,
    "-i",
    palettePath,
    "-lavfi",
    `fps=${fps},scale=${width}:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5`,
    outputPath,
  ];
}

export function buildGifPaletteFromFramesArgs(
  framePattern: string,
  palettePath: string,
  options: GifOptions = {},
): string[] {
  const fps = Math.max(1, Math.min(30, Math.round(options.fps ?? 10)));
  const width = Math.max(320, Math.min(1920, Math.round(options.width ?? 960)));
  return [
    "-y",
    "-framerate",
    String(fps),
    "-i",
    framePattern,
    "-vf",
    `scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
    palettePath,
  ];
}

export function buildGifEncodeFromFramesArgs(
  framePattern: string,
  palettePath: string,
  outputPath: string,
  options: GifOptions = {},
): string[] {
  const fps = Math.max(1, Math.min(30, Math.round(options.fps ?? 10)));
  const width = Math.max(320, Math.min(1920, Math.round(options.width ?? 960)));
  return [
    "-y",
    "-framerate",
    String(fps),
    "-i",
    framePattern,
    "-i",
    palettePath,
    "-lavfi",
    `scale=${width}:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5`,
    outputPath,
  ];
}

export async function convertToMp4(
  inputPath: string,
  outputPath: string,
  options: Mp4Options = {},
): Promise<string> {
  const args = buildMp4Args(path.resolve(inputPath), path.resolve(outputPath), options);
  await execFileAsync("ffmpeg", args, {
    shell: false,
    timeout: 120_000,
  });
  return path.resolve(outputPath);
}

export async function convertToGif(
  inputPath: string,
  outputPath: string,
  options: GifOptions = {},
): Promise<string> {
  const resolvedInput = path.resolve(inputPath);
  const resolvedOutput = path.resolve(outputPath);
  const palettePath = path.join(
    os.tmpdir(),
    `pocketshout-palette-${process.pid}-${Date.now()}.png`,
  );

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
    await rm(palettePath, { force: true });
  }

  return resolvedOutput;
}

export async function encodeFramesToMp4(
  framePattern: string,
  outputPath: string,
  options: Mp4Options = {},
): Promise<string> {
  const resolvedOutput = path.resolve(outputPath);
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
  const resolvedOutput = path.resolve(outputPath);
  const palettePath = path.join(
    os.tmpdir(),
    `pocketshout-palette-${process.pid}-${Date.now()}.png`,
  );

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
    await rm(palettePath, { force: true });
  }

  return resolvedOutput;
}
