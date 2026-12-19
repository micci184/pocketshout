import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateSkillsDirectory } from "../src/skills/validator.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const EXPECTED_SKILLS = [
  "brand-research",
  "launch-campaign",
  "market-research",
  "marketing-strategy",
  "product-demo",
  "social-content",
  "visual-content",
];

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pocketshout-skills-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("Agent Skills validator (agentskills.io compliance)", () => {
  it("validates all 7 canonical skills in skills/", async () => {
    const result = await validateSkillsDirectory(path.join(REPO_ROOT, "skills"));
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.skills.map((s) => s.name)).toEqual(EXPECTED_SKILLS);
    for (const skill of result.skills) {
      expect(skill.lineCount).toBeLessThanOrEqual(500);
    }
  });

  it("rejects frontmatter name mismatch with parent directory", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "my-skill"), { recursive: true });
    await writeFile(
      path.join(root, "my-skill", "SKILL.md"),
      `---
name: wrong-name
description: Valid description
---
# Skill
`,
    );

    const res = await validateSkillsDirectory(root);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes("must match parent directory name"))).toBe(true);
  });

  it("rejects nested SKILL.md directories (flat 1-level layout required)", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "outer-skill", "nested-skill"), { recursive: true });
    await writeFile(
      path.join(root, "outer-skill", "SKILL.md"),
      `---
name: outer-skill
description: Outer skill description
---
# Outer
`,
    );
    await writeFile(
      path.join(root, "outer-skill", "nested-skill", "SKILL.md"),
      `---
name: nested-skill
description: Nested
---
# Nested
`,
    );

    const res = await validateSkillsDirectory(root);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes("Nested SKILL.md is not allowed"))).toBe(true);
  });

  it("rejects skills exceeding 500 lines and reserved skill name 'synced'", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "synced"), { recursive: true });
    const longBody = Array.from({ length: 505 }, (_, i) => `Line ${i}`).join("\n");
    await writeFile(
      path.join(root, "synced", "SKILL.md"),
      `---
name: synced
description: Reserved name and overly long body
---
${longBody}
`,
    );

    const res = await validateSkillsDirectory(root);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes("reserved"))).toBe(true);
    expect(res.issues.some((i) => i.message.includes("<= 500"))).toBe(true);
  });

  it("rejects broken relative references/ links", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "ref-skill"), { recursive: true });
    await writeFile(
      path.join(root, "ref-skill", "SKILL.md"),
      `---
name: ref-skill
description: Tests reference checking
---
See [guide](references/missing.md).
`,
    );

    const res = await validateSkillsDirectory(root);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes("references/missing.md"))).toBe(true);
  });

  it("scans all text files under skills/<name>/ (including references/) for secrets", async () => {
    const root = await makeTempDir();
    await mkdir(path.join(root, "ref-secret", "references"), { recursive: true });
    await writeFile(
      path.join(root, "ref-secret", "SKILL.md"),
      `---
name: ref-secret
description: Valid skill referencing a file containing a leaked secret
---
See [guide](references/notes.md).
`,
    );
    const leakedStripe = ["sk", "live", "9876543210abcdef9876"].join("_");
    await writeFile(
      path.join(root, "ref-secret", "references", "notes.md"),
      `# Notes\nDo not leak ${leakedStripe}\n`,
    );

    const res = await validateSkillsDirectory(root);
    expect(res.ok).toBe(false);
    expect(
      res.issues.some(
        (i) => i.file.endsWith(path.join("references", "notes.md")) && i.message.includes("Potential secret"),
      ),
    ).toBe(true);
  });
});
