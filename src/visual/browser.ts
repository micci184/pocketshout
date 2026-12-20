import { access } from "node:fs/promises";
import { chromium, type Browser } from "playwright";

const SYSTEM_CHROMIUM_CANDIDATES = [
  "/usr/local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function resolveChromiumExecutablePath(): Promise<string | undefined> {
  const fromEnv = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (fromEnv && (await fileExists(fromEnv))) {
    return fromEnv;
  }

  try {
    const bundled = chromium.executablePath();
    if (bundled && (await fileExists(bundled))) {
      return bundled;
    }
  } catch {
    // Fall back to system candidates below
  }

  for (const candidate of SYSTEM_CHROMIUM_CANDIDATES) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

export async function launchBrowser(): Promise<Browser> {
  const executablePath = await resolveChromiumExecutablePath();
  if (!executablePath) {
    throw new Error(
      "No Chromium browser binary found. Install Playwright Chromium with: npx playwright install chromium (or set PLAYWRIGHT_EXECUTABLE_PATH).",
    );
  }
  return chromium.launch({
    headless: true,
    executablePath,
  });
}
