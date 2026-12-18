import { lstat, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installSkills, resolveAgentSkillDirs } from "../src/installer/install-skills.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SKILLS_DIR = path.join(REPO_ROOT, "skills");

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pocketshout-install-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("cross-agent skill installer", () => {
  it("deduplicates .agents/skills for cursor + codex while separating claude to .claude/skills", () => {
    const dirs = resolveAgentSkillDirs(["cursor", "codex", "claude"], "project", "/tmp/proj");
    expect(dirs).toEqual([
      { label: "cursor+codex", dir: path.resolve("/tmp/proj/.agents/skills") },
      { label: "claude", dir: path.resolve("/tmp/proj/.claude/skills") },
    ]);

    const legacy = resolveAgentSkillDirs(["cursor", "codex"], "project", "/tmp/proj", true);
    expect(legacy).toEqual([
      { label: "cursor", dir: path.resolve("/tmp/proj/.cursor/skills") },
      { label: "codex", dir: path.resolve("/tmp/proj/.agents/skills") },
    ]);
  });

  it("previews actions without writing files in --dry-run mode", async () => {
    const target = await makeTempDir();
    const res = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
      dryRun: true,
    });

    expect(res.ok).toBe(true);
    // 7 skills x 2 deduplicated directories (.agents/skills + .claude/skills) = 14
    expect(res.actions).toHaveLength(14);
    expect(res.actions.every((a) => a.mode === "symlink")).toBe(true);

    await expect(lstat(path.join(target, ".agents"))).rejects.toThrow();
    await expect(lstat(path.join(target, ".claude"))).rejects.toThrow();
  });

  it("installs symlinks, verifies with --check, and removes cleanly with --uninstall", async () => {
    const target = await makeTempDir();
    const installed = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
    });

    expect(installed.ok).toBe(true);
    expect(installed.actions).toHaveLength(14);

    const agentsSkillStat = await lstat(path.join(target, ".agents/skills/market-research"));
    const claudeSkillStat = await lstat(path.join(target, ".claude/skills/market-research"));
    expect(agentsSkillStat.isSymbolicLink()).toBe(true);
    expect(claudeSkillStat.isSymbolicLink()).toBe(true);

    const checked = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
      check: true,
    });
    expect(checked.ok).toBe(true);
    expect(checked.actions.every((a) => a.mode === "check-ok")).toBe(true);

    const uninstalled = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
      uninstall: true,
    });
    expect(uninstalled.ok).toBe(true);
    expect(uninstalled.actions.every((a) => a.mode === "uninstall")).toBe(true);

    const checkedAfter = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
      check: true,
    });
    expect(checkedAfter.ok).toBe(false);
    expect(checkedAfter.actions.every((a) => a.mode === "check-missing")).toBe(true);
  });

  it("supports --copy fallback mode", async () => {
    const target = await makeTempDir();
    const copied = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      copy: true,
    });

    expect(copied.ok).toBe(true);
    expect(copied.actions).toHaveLength(7);
    expect(copied.actions.every((a) => a.mode === "copy")).toBe(true);

    const skillStat = await lstat(path.join(target, ".claude/skills/social-content"));
    expect(skillStat.isDirectory()).toBe(true);
    expect(skillStat.isSymbolicLink()).toBe(false);
  });
});
