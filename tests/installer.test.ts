import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  OWNERSHIP_MARKER_FILE,
  installSkills,
  resolveAgentSkillDirs,
} from "../src/installer/install-skills.js";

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
    expect(res.actions).toHaveLength(14);
    expect(res.actions.every((a) => a.mode === "symlink")).toBe(true);

    await expect(lstat(path.join(target, ".agents"))).rejects.toThrow();
    await expect(lstat(path.join(target, ".claude"))).rejects.toThrow();
  });

  it("installs symlinks, verifies with --check via realpath, and removes cleanly with --uninstall", async () => {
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

    // Re-running install on already-linked skills reports [unchanged]
    const reinstalled = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
    });
    expect(reinstalled.ok).toBe(true);
    expect(reinstalled.actions).toHaveLength(14);
    expect(reinstalled.actions.every((a) => a.mode === "unchanged")).toBe(true);

    const uninstalled = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["cursor", "codex", "claude"],
      scope: "project",
      targetRoot: target,
      uninstall: true,
    });
    expect(uninstalled.ok).toBe(true);
    expect(uninstalled.actions.every((a) => a.mode === "uninstall")).toBe(true);

    // Empty managed directories are cleaned up after uninstall
    await expect(lstat(path.join(target, ".agents/skills"))).rejects.toThrow();
    await expect(lstat(path.join(target, ".agents"))).rejects.toThrow();
    await expect(lstat(path.join(target, ".claude/skills"))).rejects.toThrow();
    await expect(lstat(path.join(target, ".claude"))).rejects.toThrow();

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

  it("writes ownership marker in --copy mode and detects modified copied skill files during --check", async () => {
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

    const copiedSkillDir = path.join(target, ".claude/skills/social-content");
    const markerRaw = await readFile(path.join(copiedSkillDir, OWNERSHIP_MARKER_FILE), "utf8");
    const marker = JSON.parse(markerRaw) as { managedBy: string; skill: string };
    expect(marker.managedBy).toBe("pocketshout");
    expect(marker.skill).toBe("social-content");

    // Clean check passes
    const cleanCheck = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      check: true,
    });
    expect(cleanCheck.ok).toBe(true);

    // Re-running --copy when all files match reports [unchanged]
    const unchangedCopy = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      copy: true,
    });
    expect(unchangedCopy.ok).toBe(true);
    expect(unchangedCopy.actions.every((a) => a.mode === "unchanged")).toBe(true);

    // Mutate a nested reference file inside copied skill -> --check must detect drift!
    await writeFile(
      path.join(copiedSkillDir, "references", "platforms.md"),
      "# Drifted content\n",
      "utf8",
    );

    const driftedCheck = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      check: true,
    });
    expect(driftedCheck.ok).toBe(false);
    const socialAction = driftedCheck.actions.find((a) => a.skill === "social-content");
    expect(socialAction?.mode).toBe("check-mismatch");
    expect(socialAction?.detail).toContain("modified references/platforms.md");

    // Re-running --copy refreshes only the drifted skill and keeps the others [unchanged]
    const refreshedCopy = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      copy: true,
    });
    expect(refreshedCopy.ok).toBe(true);
    expect(refreshedCopy.actions.find((a) => a.skill === "social-content")?.mode).toBe("copy");
    expect(
      refreshedCopy.actions
        .filter((a) => a.skill !== "social-content")
        .every((a) => a.mode === "unchanged"),
    ).toBe(true);

    // Uninstall removes pocketshout-owned copied skills cleanly and preserves non-empty parent config
    await writeFile(path.join(target, ".claude", "settings.json"), "{}\n", "utf8");
    const uninstalled = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      uninstall: true,
    });
    expect(uninstalled.ok).toBe(true);
    await expect(lstat(copiedSkillDir)).rejects.toThrow();
    await expect(lstat(path.join(target, ".claude/skills"))).rejects.toThrow();
    expect((await lstat(path.join(target, ".claude/settings.json"))).isFile()).toBe(true);
  });

  it("preserves non-pocketshout user directories and foreign symlinks on install and --uninstall", async () => {
    const target = await makeTempDir();
    const foreignOrigin = await makeTempDir();
    await writeFile(path.join(foreignOrigin, "SKILL.md"), "# User custom linked skill\n", "utf8");

    const claudeSkillsDir = path.join(target, ".claude/skills");
    const userDir = path.join(claudeSkillsDir, "market-research");
    const foreignLink = path.join(claudeSkillsDir, "social-content");

    await mkdir(userDir, { recursive: true });
    await writeFile(path.join(userDir, "SKILL.md"), "# My private non-pocketshout skill\n", "utf8");
    await symlink(foreignOrigin, foreignLink, process.platform === "win32" ? "junction" : "dir");

    // Install without --force must refuse to overwrite both foreign entries while installing the other 5
    const installRes = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
    });
    expect(installRes.ok).toBe(false);
    expect(installRes.warnings.length).toBe(2);
    expect(installRes.actions.find((a) => a.skill === "market-research")?.mode).toBe("conflict");
    expect(installRes.actions.find((a) => a.skill === "social-content")?.mode).toBe("conflict");
    expect(installRes.actions.find((a) => a.skill === "brand-research")?.mode).toBe("symlink");

    // Verify both user entries remain intact
    expect(await readFile(path.join(userDir, "SKILL.md"), "utf8")).toBe(
      "# My private non-pocketshout skill\n",
    );
    expect((await lstat(foreignLink)).isSymbolicLink()).toBe(true);

    // Uninstall without --force must preserve both foreign entries while removing the 5 owned symlinks
    const uninstallRes = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      uninstall: true,
    });
    expect(uninstallRes.ok).toBe(false);
    expect(uninstallRes.actions.find((a) => a.skill === "market-research")?.mode).toBe("conflict");
    expect(uninstallRes.actions.find((a) => a.skill === "social-content")?.mode).toBe("conflict");
    expect(uninstallRes.actions.find((a) => a.skill === "brand-research")?.mode).toBe("uninstall");

    expect(await readFile(path.join(userDir, "SKILL.md"), "utf8")).toBe(
      "# My private non-pocketshout skill\n",
    );
    expect((await lstat(foreignLink)).isSymbolicLink()).toBe(true);
    await expect(lstat(path.join(claudeSkillsDir, "brand-research"))).rejects.toThrow();

    // Explicit --force overrides ownership protection when user asks for it
    const forceRes = await installSkills({
      sourceDir: SKILLS_DIR,
      agents: ["claude"],
      scope: "project",
      targetRoot: target,
      force: true,
    });
    expect(forceRes.ok).toBe(true);
    expect((await lstat(userDir)).isSymbolicLink()).toBe(true);
  });
});
