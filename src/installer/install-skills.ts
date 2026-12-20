import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type SupportedAgent = "cursor" | "codex" | "claude";
export type InstallScope = "project" | "user";

export const OWNERSHIP_MARKER_FILE = ".pocketshout-installed.json";

export interface OwnershipMarker {
  managedBy: "pocketshout";
  skill: string;
  sourcePath: string;
}

export interface InstallOptions {
  sourceDir: string;
  agents: SupportedAgent[];
  scope: InstallScope;
  targetRoot?: string;
  useCursorLegacyDir?: boolean;
  copy?: boolean;
  dryRun?: boolean;
  check?: boolean;
  uninstall?: boolean;
  force?: boolean;
}

export interface InstallActionRecord {
  agentGroup: string;
  skill: string;
  sourcePath: string;
  destPath: string;
  mode:
    | "symlink"
    | "copy"
    | "unchanged"
    | "check-ok"
    | "check-missing"
    | "check-mismatch"
    | "uninstall"
    | "conflict"
    | "skip";
  detail?: string;
}

export interface InstallSummary {
  ok: boolean;
  actions: InstallActionRecord[];
  warnings: string[];
}

export function resolveAgentSkillDirs(
  agents: SupportedAgent[],
  scope: InstallScope,
  targetRoot: string,
  useCursorLegacyDir = false,
): Array<{ label: string; dir: string }> {
  const base = scope === "user" ? os.homedir() : path.resolve(targetRoot);
  const byDir = new Map<string, string[]>();

  for (const agent of agents) {
    let relDir: string;
    if (agent === "claude") {
      relDir = path.join(".claude", "skills");
    } else if (agent === "cursor" && useCursorLegacyDir) {
      relDir = path.join(".cursor", "skills");
    } else {
      relDir = path.join(".agents", "skills");
    }
    const fullDir = path.resolve(base, relDir);
    const existing = byDir.get(fullDir) ?? [];
    if (!existing.includes(agent)) {
      existing.push(agent);
    }
    byDir.set(fullDir, existing);
  }

  return Array.from(byDir.entries()).map(([dir, labels]) => ({
    label: labels.join("+"),
    dir,
  }));
}

async function listCanonicalSkills(
  sourceDir: string,
): Promise<Array<{ name: string; fullPath: string; realPath: string }>> {
  const resolvedSource = path.resolve(sourceDir);
  const entries = await readdir(resolvedSource, { withFileTypes: true });
  const result: Array<{ name: string; fullPath: string; realPath: string }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const skillDir = path.join(resolvedSource, entry.name);
    const skillMd = path.join(skillDir, "SKILL.md");
    try {
      const st = await lstat(skillMd);
      if (st.isFile() || st.isSymbolicLink()) {
        const canonicalReal = await realpath(skillDir);
        result.push({ name: entry.name, fullPath: skillDir, realPath: canonicalReal });
      }
    } catch {
      // Ignore non-skill folders
    }
  }

  return result.sort((a, b) => a.name.localeCompare(b.name));
}

async function pathExistsLstat(targetPath: string) {
  try {
    return await lstat(targetPath);
  } catch {
    return null;
  }
}

async function safeRealpath(targetPath: string): Promise<string | null> {
  try {
    return await realpath(targetPath);
  } catch {
    return null;
  }
}

async function readOwnershipMarker(dirPath: string): Promise<OwnershipMarker | null> {
  try {
    const raw = await readFile(path.join(dirPath, OWNERSHIP_MARKER_FILE), "utf8");
    const parsed = JSON.parse(raw) as Partial<OwnershipMarker>;
    if (
      parsed &&
      parsed.managedBy === "pocketshout" &&
      typeof parsed.skill === "string" &&
      typeof parsed.sourcePath === "string"
    ) {
      return {
        managedBy: "pocketshout",
        skill: parsed.skill,
        sourcePath: parsed.sourcePath,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function writeOwnershipMarker(
  dirPath: string,
  skillName: string,
  canonicalRealPath: string,
): Promise<void> {
  const marker: OwnershipMarker = {
    managedBy: "pocketshout",
    skill: skillName,
    sourcePath: canonicalRealPath,
  };
  await writeFile(
    path.join(dirPath, OWNERSHIP_MARKER_FILE),
    `${JSON.stringify(marker, null, 2)}\n`,
    "utf8",
  );
}

type OwnershipStatus =
  | { kind: "absent" }
  | { kind: "owned-symlink" }
  | { kind: "owned-copy" }
  | { kind: "foreign-symlink"; target: string | null }
  | { kind: "foreign-dir" }
  | { kind: "foreign-other" };

async function inspectOwnership(
  destPath: string,
  skillName: string,
  canonicalRealPath: string,
): Promise<OwnershipStatus> {
  const st = await pathExistsLstat(destPath);
  if (!st) return { kind: "absent" };

  if (st.isSymbolicLink()) {
    const resolvedTarget = await safeRealpath(destPath);
    if (resolvedTarget && resolvedTarget === canonicalRealPath) {
      return { kind: "owned-symlink" };
    }
    return { kind: "foreign-symlink", target: resolvedTarget };
  }

  if (st.isDirectory()) {
    const marker = await readOwnershipMarker(destPath);
    if (marker && marker.skill === skillName) {
      return { kind: "owned-copy" };
    }
    return { kind: "foreign-dir" };
  }

  return { kind: "foreign-other" };
}

const MANIFEST_IGNORED_NAMES = new Set([OWNERSHIP_MARKER_FILE, ".DS_Store"]);

async function buildDirectoryHashManifest(
  rootDir: string,
  relPrefix = "",
): Promise<Map<string, string>> {
  const manifest = new Map<string, string>();
  const currentDir = relPrefix ? path.join(rootDir, relPrefix) : rootDir;
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (MANIFEST_IGNORED_NAMES.has(entry.name)) continue;
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const sub = await buildDirectoryHashManifest(rootDir, relPath);
      for (const [k, v] of sub) {
        manifest.set(k, v);
      }
    } else if (entry.isFile()) {
      const buf = await readFile(fullPath);
      const digest = createHash("sha256").update(buf).digest("hex");
      manifest.set(relPath, digest);
    }
  }

  return manifest;
}

async function diffCopiedSkillDir(sourceDir: string, destDir: string): Promise<string[]> {
  const [srcManifest, destManifest] = await Promise.all([
    buildDirectoryHashManifest(sourceDir),
    buildDirectoryHashManifest(destDir),
  ]);

  const diffs: string[] = [];
  for (const [relPath, srcHash] of srcManifest) {
    const destHash = destManifest.get(relPath);
    if (!destHash) {
      diffs.push(`missing ${relPath}`);
    } else if (destHash !== srcHash) {
      diffs.push(`modified ${relPath}`);
    }
  }
  for (const relPath of destManifest.keys()) {
    if (!srcManifest.has(relPath)) {
      diffs.push(`extra ${relPath}`);
    }
  }
  return diffs;
}

function isForeign(status: OwnershipStatus): boolean {
  return (
    status.kind === "foreign-symlink" ||
    status.kind === "foreign-dir" ||
    status.kind === "foreign-other"
  );
}

const MANAGED_AGENT_PARENT_DIRS = new Set([".agents", ".claude", ".cursor"]);

async function cleanupEmptyManagedDir(skillsDir: string, baseDir: string): Promise<void> {
  const resolvedBase = path.resolve(baseDir);
  const resolvedSkills = path.resolve(skillsDir);
  if (!resolvedSkills.startsWith(resolvedBase + path.sep)) return;

  try {
    await rmdir(resolvedSkills);
  } catch {
    // Non-empty or already absent; never remove user files.
    return;
  }

  const parentDir = path.dirname(resolvedSkills);
  if (
    path.dirname(parentDir) === resolvedBase &&
    MANAGED_AGENT_PARENT_DIRS.has(path.basename(parentDir))
  ) {
    try {
      await rmdir(parentDir);
    } catch {
      // Parent holds other agent config/files; leave intact.
    }
  }
}

export async function installSkills(options: InstallOptions): Promise<InstallSummary> {
  const resolvedSource = path.resolve(options.sourceDir);
  const targetRoot = path.resolve(options.targetRoot ?? process.cwd());
  const baseDir = options.scope === "user" ? os.homedir() : targetRoot;
  const skills = await listCanonicalSkills(resolvedSource);
  const destinations = resolveAgentSkillDirs(
    options.agents,
    options.scope,
    targetRoot,
    options.useCursorLegacyDir,
  );

  const actions: InstallActionRecord[] = [];
  const warnings: string[] = [];

  if (skills.length === 0) {
    return {
      ok: false,
      actions: [],
      warnings: [`No valid skills found under ${resolvedSource}`],
    };
  }

  for (const dest of destinations) {
    if (!options.dryRun && !options.check && !options.uninstall) {
      await mkdir(dest.dir, { recursive: true });
    }

    let removedAnyInDest = false;

    for (const skill of skills) {
      const destPath = path.join(dest.dir, skill.name);
      if (!destPath.startsWith(dest.dir + path.sep)) {
        warnings.push(`Skipped unsafe destination path for skill '${skill.name}'`);
        continue;
      }

      const ownership = await inspectOwnership(destPath, skill.name, skill.realPath);

      if (options.check) {
        if (ownership.kind === "absent") {
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "check-missing",
            detail: "Not installed",
          });
          continue;
        }
        if (ownership.kind === "owned-symlink") {
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "check-ok",
            detail: "Symlink realpath matches canonical source",
          });
          continue;
        }
        if (ownership.kind === "owned-copy") {
          const diffs = await diffCopiedSkillDir(skill.realPath, destPath);
          if (diffs.length === 0) {
            actions.push({
              agentGroup: dest.label,
              skill: skill.name,
              sourcePath: skill.fullPath,
              destPath,
              mode: "check-ok",
              detail: "Copied directory matches canonical source",
            });
          } else {
            actions.push({
              agentGroup: dest.label,
              skill: skill.name,
              sourcePath: skill.fullPath,
              destPath,
              mode: "check-mismatch",
              detail: `Copied skill drift detected: ${diffs.join(", ")}`,
            });
          }
          continue;
        }
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "check-mismatch",
          detail:
            ownership.kind === "foreign-symlink"
              ? `Symlink points to non-pocketshout target (${ownership.target ?? "broken"})`
              : "Existing entry is not owned by pocketshout",
        });
        continue;
      }

      if (options.uninstall) {
        if (ownership.kind === "absent") {
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "skip",
            detail: "Already absent",
          });
          continue;
        }
        if (isForeign(ownership) && !options.force) {
          const msg = `Refused to uninstall non-pocketshout entry at ${destPath} (pass --force to override).`;
          warnings.push(msg);
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "conflict",
            detail: "Preserved non-pocketshout entry",
          });
          continue;
        }
        if (!options.dryRun) {
          await rm(destPath, { recursive: true, force: true });
          removedAnyInDest = true;
        }
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "uninstall",
          detail: options.dryRun ? "Would remove" : "Removed",
        });
        continue;
      }

      // Install mode (symlink by default, copy if requested or if symlink is unsupported)
      const desiredMode = options.copy ? "copy" : "symlink";

      if (isForeign(ownership) && !options.force) {
        const msg = `Refused to overwrite non-pocketshout entry at ${destPath} (pass --force to override).`;
        warnings.push(msg);
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "conflict",
          detail: "Preserved non-pocketshout entry",
        });
        continue;
      }

      if (!options.copy && ownership.kind === "owned-symlink") {
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "unchanged",
          detail: "Already linked to canonical source",
        });
        continue;
      }

      if (options.copy && ownership.kind === "owned-copy") {
        const diffs = await diffCopiedSkillDir(skill.realPath, destPath);
        if (diffs.length === 0) {
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "unchanged",
            detail: "Copied directory already matches canonical source",
          });
          continue;
        }
      }

      if (options.dryRun) {
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: desiredMode,
          detail:
            ownership.kind !== "absent"
              ? `Would replace existing entry via ${desiredMode}`
              : `Would install via ${desiredMode}`,
        });
        continue;
      }

      if (ownership.kind !== "absent") {
        await rm(destPath, { recursive: true, force: true });
      }

      if (options.copy) {
        await cp(skill.fullPath, destPath, { recursive: true });
        await writeOwnershipMarker(destPath, skill.name, skill.realPath);
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "copy",
          detail: "Copied directory with ownership marker",
        });
        continue;
      }

      try {
        const symlinkType = process.platform === "win32" ? "junction" : "dir";
        await symlink(skill.realPath, destPath, symlinkType);
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "symlink",
          detail: "Linked to canonical source",
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "EPERM" || code === "EACCES" || code === "ENOTSUP") {
          warnings.push(
            `Symlink failed for '${skill.name}' (${code}); falling back to directory copy.`,
          );
          await cp(skill.fullPath, destPath, { recursive: true });
          await writeOwnershipMarker(destPath, skill.name, skill.realPath);
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "copy",
            detail: `Fallback copy after symlink ${code}`,
          });
        } else {
          throw err;
        }
      }
    }

    if (options.uninstall && !options.dryRun && removedAnyInDest) {
      await cleanupEmptyManagedDir(dest.dir, baseDir);
    }
  }

  const hasFailures = actions.some(
    (a) => a.mode === "check-missing" || a.mode === "check-mismatch" || a.mode === "conflict",
  );

  return {
    ok: !hasFailures,
    actions,
    warnings,
  };
}
