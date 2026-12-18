import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectForbiddenKeys,
  detectSecretsInText,
  loadProductConfig,
  validateProductYamlString,
} from "../src/config/schema.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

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
  });

  it("rejects missing required fields", () => {
    const raw = `
schema_version: "0.1"
product:
  name: ""
  tagline: "Short"
  one_liner: "One line"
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
    const res = validateProductYamlString(raw);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("product.name"))).toBe(true);
  });

  it("rejects secret-like token values", () => {
    const fakeKey = ["sk", "liveSecretTokenValue1234567890"].join("-");
    const findings = detectSecretsInText(`notes: "${fakeKey}"`);
    expect(findings.length).toBeGreaterThan(0);

    const yamlWithSecret = `
schema_version: "0.1"
product:
  name: "Demo"
  tagline: "Demo tagline"
  one_liner: "Token leak ${fakeKey}"
  status: "beta"
audience:
  primary: ["Devs"]
positioning:
  key_features: ["Feature"]
brand: {}
languages:
  primary: "en"
  supported: ["en"]
channels:
  targets: ["x"]
`;
    const res = validateProductYamlString(yamlWithSecret);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("Potential secret detected"))).toBe(true);
  });

  it("rejects forbidden secret keys anywhere in config", () => {
    const findings = detectForbiddenKeys({
      product: { name: "Demo", api_key: "not-allowed" },
    });
    expect(findings.some((f) => f.includes("product.api_key"))).toBe(true);

    const res = validateProductYamlString(`
schema_version: "0.1"
product:
  name: "Demo"
  tagline: "Tag"
  one_liner: "One liner"
  status: "beta"
api_key: "should-fail"
audience:
  primary: ["Devs"]
positioning:
  key_features: ["Feature"]
brand: {}
languages:
  primary: "en"
  supported: ["en"]
channels:
  targets: ["x"]
`);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("Forbidden secret key"))).toBe(true);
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
});
