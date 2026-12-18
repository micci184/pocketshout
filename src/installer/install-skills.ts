import {
  cp,
  lstat,
  mkdir,
  readdir,
  readlink,
  rm,
  symlink,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type SupportedAgent = "cursor" | "codex" | "claude";
export type InstallScope = "project" | "user";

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
}

export interface InstallActionRecord {
  agentGroup: string;
  skill: string;
  sourcePath: string;
  destPath: string;
  mode: "symlink" | "copy" | "check-ok" | "check-missing" | "check-mismatch" | "uninstall" | "skip";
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
      // Cursor and OpenAI Codex both read .agents/skills natively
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

async function listCanonicalSkills(sourceDir: string): Promise<Array<{ name: string; fullPath: string }>> {
  const resolvedSource = path.resolve(sourceDir);
  const entries = await readdir(resolvedSource, { withFileTypes: true });
  const result: Array<{ name: string; fullPath: string }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const skillDir = path.join(resolvedSource, entry.name);
    const skillMd = path.join(skillDir, "SKILL.md");
    try {
      const st = await lstat(skillMd);
      if (st.isFile() || st.isSymbolicLink()) {
        result.push({ name: entry.name, fullPath: skillDir });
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

export async function installSkills(options: InstallOptions): Promise<InstallSummary> {
  const resolvedSource = path.resolve(options.sourceDir);
  const targetRoot = path.resolve(options.targetRoot ?? process.cwd());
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

    for (const skill of skills) {
      const destPath = path.join(dest.dir, skill.name);
      if (!destPath.startsWith(dest.dir + path.sep)) {
        warnings.push(`Skipped unsafe destination path for skill '${skill.name}'`);
        continue;
      }

      const existing = await pathExistsLstat(destPath);

      if (options.check) {
        if (!existing) {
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
        if (existing.isSymbolicLink()) {
          const rawLink = await readlink(destPath);
          const resolvedLink = path.resolve(path.dirname(destPath), rawLink);
          if (resolvedLink === skill.fullPath) {
            actions.push({
              agentGroup: dest.label,
              skill: skill.name,
              sourcePath: skill.fullPath,
              destPath,
              mode: "check-ok",
              detail: "Symlink matches canonical source",
            });
          } else {
            actions.push({
              agentGroup: dest.label,
              skill: skill.name,
              sourcePath: skill.fullPath,
              destPath,
              mode: "check-mismatch",
              detail: `Symlink points to ${resolvedLink}`,
            });
          }
        } else if (existing.isDirectory()) {
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "check-ok",
            detail: "Installed as copied directory",
          });
        } else {
          actions.push({
            agentGroup: dest.label,
            skill: skill.name,
            sourcePath: skill.fullPath,
            destPath,
            mode: "check-mismatch",
            detail: "Destination exists but is neither symlink nor directory",
          });
        }
        continue;
      }

      if (options.uninstall) {
        if (!existing) {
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
        if (!options.dryRun) {
          await rm(destPath, { recursive: true, force: true });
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

      if (options.dryRun) {
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: desiredMode,
          detail: existing ? `Would replace existing entry via ${desiredMode}` : `Would install via ${desiredMode}`,
        });
        continue;
      }

      if (existing) {
        await rm(destPath, { recursive: true, force: true });
      }

      if (options.copy) {
        await cp(skill.fullPath, destPath, { recursive: true });
        actions.push({
          agentGroup: dest.label,
          skill: skill.name,
          sourcePath: skill.fullPath,
          destPath,
          mode: "copy",
          detail: "Copied directory",
        });
        continue;
      }

      try {
        const symlinkType = process.platform === "win32" ? "junction" : "dir";
        await symlink(skill.fullPath, destPath, symlinkType);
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
  }

  const hasCheckFailures = actions.some(
    (a) => a.mode === "check-missing" || a.mode === "check-mismatch",
  );

  return {
    ok: !hasCheckFailures,
    actions,
    warnings,
  };
}
