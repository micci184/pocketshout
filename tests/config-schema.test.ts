import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contrastRatio } from "../src/config/colors.js";
import { initProductConfig } from "../src/config/init.js";
import {
  detectForbiddenKeys,
  detectSecretsInText,
  isForbiddenSecretKey,
  loadProductConfig,
  validateProductYamlString,
} from "../src/config/schema.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pocketshout-config-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

const MINIMAL_VALID_YAML = `
schema_version: "0.1"
product:
  name: "Demo"
  tagline: "Demo tagline"
  one_liner: "A factual one-liner"
  status: "beta"
audience:
  primary: ["Developers"]
positioning:
  key_features: ["Fast"]
brand: {}
languages:
  primary: "en"
  supported: ["en"]
channels:
  targets: ["x"]
`;

describe("product.yaml schema & secret hygiene", () => {
  it("validates templates/product.example.yaml", async () => {
    const res = await loadProductConfig(path.join(REPO_ROOT, "templates/product.example.yaml"));
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.config?.product.name).toBe("Your Product Name");
  });

  it("validates examples/chatpop/product.yaml", async () => {
    const res = await loadProductConfig(path.join(REPO_ROOT, "examples/chatpop/product.yaml"));
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.config?.product.name).toBe("chatpop");
    expect(res.config?.product.status).toBe("in-development");
    expect(res.config?.brand.colors.brand).toBe("#DDFC55");
    expect(res.config?.brand.logo_type).toBe("icon");
  });

  it("validates brand.logo_type values and defaults to 'icon'", () => {
    const defaultRes = validateProductYamlString(MINIMAL_VALID_YAML);
    expect(defaultRes.ok).toBe(true);
    expect(defaultRes.config?.brand.logo_type).toBe("icon");

    const wordmarkYaml = MINIMAL_VALID_YAML.replace("brand: {}", 'brand:\n  logo_type: "wordmark"');
    const wordmarkRes = validateProductYamlString(wordmarkYaml);
    expect(wordmarkRes.ok).toBe(true);
    expect(wordmarkRes.config?.brand.logo_type).toBe("wordmark");

    const invalidYaml = MINIMAL_VALID_YAML.replace("brand: {}", 'brand:\n  logo_type: "banner"');
    const invalidRes = validateProductYamlString(invalidYaml);
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.errors.some((e) => e.includes("brand.logo_type"))).toBe(true);
  });

  it("warns on overly long tagline/one_liner and rejects inputs exceeding hard schema limits", () => {
    const longWarnTagline = "A".repeat(90);
    const longWarnOneLiner = "B".repeat(200);
    const warnYaml = MINIMAL_VALID_YAML.replace(
      'tagline: "Demo tagline"',
      `tagline: "${longWarnTagline}"`,
    ).replace('one_liner: "A factual one-liner"', `one_liner: "${longWarnOneLiner}"`);
    const warnRes = validateProductYamlString(warnYaml);
    expect(warnRes.ok).toBe(true);
    expect(warnRes.warnings.some((w) => w.includes("product.tagline"))).toBe(true);
    expect(warnRes.warnings.some((w) => w.includes("product.one_liner"))).toBe(true);

    const tooLongTagline = "A".repeat(201);
    const tooLongOneLiner = "B".repeat(401);
    const failYaml = MINIMAL_VALID_YAML.replace(
      'tagline: "Demo tagline"',
      `tagline: "${tooLongTagline}"`,
    ).replace('one_liner: "A factual one-liner"', `one_liner: "${tooLongOneLiner}"`);
    const failRes = validateProductYamlString(failYaml);
    expect(failRes.ok).toBe(false);
    expect(failRes.errors.some((e) => e.includes("product.tagline"))).toBe(true);
    expect(failRes.errors.some((e) => e.includes("product.one_liner"))).toBe(true);
  });

  it("rejects missing required fields", () => {
    const raw = MINIMAL_VALID_YAML.replace('name: "Demo"', 'name: ""');
    const res = validateProductYamlString(raw);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("product.name"))).toBe(true);
  });

  it("detects real secret patterns (OpenAI, Stripe, AWS ASIA, npm, GitLab, JWT, URL creds) without false positives", () => {
    const openaiClassic = ["sk", "AbCdEfGhIjKlMnOpQrSt123456"].join("-");
    const openaiProj = ["sk", "proj", "AbCdEf1234567890_xyz1234"].join("-");
    const stripeLive = ["sk", "live", "1234567890abcdef1234"].join("_");
    const stripeTest = ["sk", "test", "1234567890abcdef1234"].join("_");
    const stripeRestricted = ["rk", "live", "1234567890abcdef1234"].join("_");
    const stripeWebhook = ["whsec", "1234567890abcdef1234"].join("_");
    const awsAsia = ["ASIA", "IOSFODNN7EXAMPLE"].join("");
    const npmTok = ["npm", "AbCdEfGhIjKlMnOpQrSt123456"].join("_");
    const gitlabPat = ["glpat", "AbCdEfGhIjKlMnOpQrSt1234"].join("_");
    const fakeJwt = [
      "eyJhbGciOiJIUzI1NiJ9",
      "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
      "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
    ].join(".");
    const urlWithCreds = "https://alice:supersecret@api.example.com/v1";

    for (const sample of [
      openaiClassic,
      openaiProj,
      stripeLive,
      stripeTest,
      stripeRestricted,
      stripeWebhook,
      awsAsia,
      npmTok,
      gitlabPat,
      fakeJwt,
      urlWithCreds,
    ]) {
      expect(detectSecretsInText(`notes: "${sample}"`).length, `expected detection for ${sample}`).toBeGreaterThan(0);
    }

    // Harmless kebab-case slugs must NOT trigger false positives
    expect(detectSecretsInText("slug: sk-product-overview-page")).toEqual([]);
    expect(detectSecretsInText("url: https://example.com/sk-marketing-guide")).toEqual([]);
  });

  it("rejects normalized forbidden secret keys (camelCase, kebab-case, suffixed)", () => {
    for (const badKey of [
      "apiKey",
      "api-key",
      "openai_api_key",
      "github_token",
      "token",
      "stripeSecret",
      "dbPassword",
    ]) {
      expect(isForbiddenSecretKey(badKey), `expected forbidden key: ${badKey}`).toBe(true);
    }

    expect(isForbiddenSecretKey("key_features")).toBe(false);
    expect(isForbiddenSecretKey("one_liner")).toBe(false);

    const findings = detectForbiddenKeys({
      product: { name: "Demo", apiKey: "not-allowed", openai_api_key: "nope" },
    });
    expect(findings.some((f) => f.includes("product.apiKey"))).toBe(true);
    expect(findings.some((f) => f.includes("product.openai_api_key"))).toBe(true);

    const res = validateProductYamlString(`${MINIMAL_VALID_YAML}\napiKey: "should-fail"\n`);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("Forbidden secret key"))).toBe(true);
  });

  it("rejects protocol-relative and backslash screenshot paths (SSRF / origin escape)", () => {
    for (const evilPath of ["//169.254.169.254/latest/meta-data", "/\\evil.example/steal", "relative/no-slash"]) {
      const yamlWithEvilPath = `${MINIMAL_VALID_YAML}
assets:
  app_url_local: "http://localhost:5173"
  screenshots:
    - name: "bad-shot"
      path: "${evilPath.replaceAll("\\", "\\\\")}"
      viewport:
        width: 1280
        height: 800
`;
      const res = validateProductYamlString(yamlWithEvilPath);
      expect(res.ok, `expected schema rejection for path '${evilPath}'`).toBe(false);
      expect(res.errors.some((e) => e.includes("assets.screenshots.0.path"))).toBe(true);
    }
  });

  it("rejects non-http URL protocols and malformed hex colors", () => {
    const res = validateProductYamlString(`
schema_version: "0.1"
product:
  name: "Demo"
  tagline: "Tag"
  one_liner: "One liner"
  status: "beta"
  urls:
    homepage: "javascript:alert(1)"
audience:
  primary: ["Devs"]
positioning:
  key_features: ["Feature"]
brand:
  colors:
    brand: "red;background:url(evil)"
languages:
  primary: "en"
  supported: ["en"]
channels:
  targets: ["x"]
`);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("product.urls.homepage"))).toBe(true);
    expect(res.errors.some((e) => e.includes("brand.colors.brand"))).toBe(true);
  });

  it("supports optional border/on_brand/font file tokens and emits WCAG contrast & avoid_words warnings", async () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);

    const lowContrastYaml = MINIMAL_VALID_YAML.replace(
      'tagline: "Demo tagline"',
      'tagline: "A revolutionary email fair demo"',
    ).replace(
      "brand: {}",
      `brand:
  avoid_words: ["revolutionary", "ai", "完全匿名"]
  colors:
    brand: "#DDFC55"
    on_brand: "#FAFAF2"
    background: "#FAFAF2"
    text: "#CCCCCC"
    muted: "#E5E5E5"`,
    );
    const lowRes = validateProductYamlString(lowContrastYaml);
    expect(lowRes.ok).toBe(true);
    expect(lowRes.warnings.some((w) => w.includes("brand.colors.text"))).toBe(true);
    expect(lowRes.warnings.some((w) => w.includes("brand.colors.muted"))).toBe(true);
    expect(lowRes.warnings.some((w) => w.includes("brand.colors.brand"))).toBe(true);
    expect(lowRes.warnings.some((w) => w.includes("brand.colors.on_brand"))).toBe(true);
    expect(lowRes.warnings.some((w) => w.includes("avoid_word 'revolutionary'"))).toBe(true);
    expect(lowRes.warnings.some((w) => w.includes("avoid_word 'ai'"))).toBe(false);

    const cjkAvoidYaml = MINIMAL_VALID_YAML.replace(
      'tagline: "Demo tagline"',
      'tagline: "完全匿名AIツール"',
    ).replace("brand: {}", 'brand:\n  avoid_words: ["完全匿名"]');
    const cjkAvoidRes = validateProductYamlString(cjkAvoidYaml);
    expect(cjkAvoidRes.warnings.some((w) => w.includes("avoid_word '完全匿名'"))).toBe(true);

    const goodYaml = MINIMAL_VALID_YAML.replace(
      "brand: {}",
      `brand:
  colors:
    brand: "#DDFC55"
    on_brand: "#20251D"
    border: "#77776F"
    background: "#FAFAF2"
    text: "#20251D"
    muted: "#595950"
  fonts:
    display: '"Nunito", sans-serif'
    display_file: "assets/missing.woff2"
  logo_path: "assets"`,
    );
    const tmp = await makeTempDir();
    await mkdir(path.join(tmp, "assets"), { recursive: true });
    const cfgPath = path.join(tmp, "product.yaml");
    await writeFile(cfgPath, goodYaml, "utf8");
    const loaded = await loadProductConfig(cfgPath);
    expect(loaded.ok).toBe(true);
    expect(loaded.config?.brand.colors.border).toBe("#77776F");
    expect(loaded.config?.brand.colors.on_brand).toBe("#20251D");
    expect(loaded.warnings.some((w) => w.includes("brand.colors"))).toBe(false);
    expect(
      loaded.warnings.some((w) => w.includes("brand.logo_path") && w.includes("not a directory")),
    ).toBe(true);
    expect(loaded.warnings.some((w) => w.includes("brand.fonts.display_file"))).toBe(true);
  });

  it("scaffolds a valid product.yaml via initProductConfig with overwrite & dangling symlink protection", async () => {
    const tmp = await makeTempDir();
    const targetFile = path.join(tmp, "sub", "product.yaml");

    const created = await initProductConfig({ outFile: targetFile });
    expect(created.outFile).toBe(targetFile);
    expect(created.overwritten).toBe(false);

    const loaded = await loadProductConfig(targetFile);
    expect(loaded.ok).toBe(true);

    await expect(initProductConfig({ outFile: targetFile })).rejects.toThrow(
      /already exists.*--force/i,
    );

    await writeFile(targetFile, "# custom sentinel\n", "utf8");
    const overwritten = await initProductConfig({ outFile: targetFile, force: true });
    expect(overwritten.overwritten).toBe(true);
    const content = await readFile(targetFile, "utf8");
    expect(content).toContain('schema_version: "0.1"');

    await expect(initProductConfig({ outFile: tmp })).rejects.toThrow(/is a directory/i);

    // Dangling symlink must be rejected without --force and replaced (not followed) with --force
    const danglingTarget = path.join(tmp, "should-not-be-created.yaml");
    const danglingLink = path.join(tmp, "dangling.yaml");
    await symlink(danglingTarget, danglingLink);

    await expect(initProductConfig({ outFile: danglingLink })).rejects.toThrow(
      /symlink.*--force/i,
    );
    const replaced = await initProductConfig({ outFile: danglingLink, force: true });
    expect(replaced.overwritten).toBe(true);
    await expect(access(danglingTarget)).rejects.toThrow();
  });
});
