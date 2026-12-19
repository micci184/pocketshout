import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { detectSecretsInText } from "../config/schema.js";

const SKILL_NAME_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SKILL_NAME_LEN = 64;
const MAX_DESCRIPTION_LEN = 1024;
const MAX_COMPATIBILITY_LEN = 500;
const MAX_SKILL_LINES = 500;
const RESERVED_SKILL_NAMES = new Set(["synced"]);

export interface SkillFrontmatter {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, string>;
}

export interface SkillValidationIssue {
  skill: string;
  file: string;
  message: string;
}

export interface SkillValidationResult {
  ok: boolean;
  skills: Array<{
    name: string;
    dir: string;
    skillMdPath: string;
    lineCount: number;
    frontmatter: SkillFrontmatter;
  }>;
  issues: SkillValidationIssue[];
}

export function extractFrontmatter(content: string): {
  frontmatterRaw: string;
  body: string;
} | null {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return null;
  }
  const endIndex = normalized.indexOf("\n---\n", 4);
  if (endIndex === -1) {
    if (normalized.endsWith("\n---")) {
      return {
        frontmatterRaw: normalized.slice(4, normalized.length - 4),
        body: "",
      };
    }
    return null;
  }
  return {
    frontmatterRaw: normalized.slice(4, endIndex),
    body: normalized.slice(endIndex + 5),
  };
}

async function findNestedSkillFiles(dir: string, depth: number): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await findNestedSkillFiles(full, depth + 1)));
    } else if (entry.isFile() && entry.name.toLowerCase() === "skill.md" && depth > 0) {
      found.push(full);
    }
  }
  return found;
}

async function collectAllFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectAllFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function isLikelyBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export async function validateSkillsDirectory(skillsRoot: string): Promise<SkillValidationResult> {
  const resolvedRoot = path.resolve(skillsRoot);
  const issues: SkillValidationIssue[] = [];
  const skills: SkillValidationResult["skills"] = [];

  let entries;
  try {
    entries = await readdir(resolvedRoot, { withFileTypes: true });
  } catch (err) {
    return {
      ok: false,
      skills: [],
      issues: [
        {
          skill: "(root)",
          file: resolvedRoot,
          message: `Unable to read skills directory: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }

  const skillDirs = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (skillDirs.length === 0) {
    issues.push({
      skill: "(root)",
      file: resolvedRoot,
      message: "No skill directories found under skills root",
    });
  }

  for (const dirEntry of skillDirs) {
    const dirName = dirEntry.name;
    const skillDir = path.join(resolvedRoot, dirName);
    const skillMdPath = path.join(skillDir, "SKILL.md");

    let rawContent: string;
    try {
      rawContent = await readFile(skillMdPath, "utf8");
    } catch {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: "Missing required SKILL.md directly inside skill directory (flat 1-level layout required)",
      });
      continue;
    }

    // Ensure no nested SKILL.md exists inside subdirectories (Claude Code does not load nested skills)
    const nested = await findNestedSkillFiles(skillDir, 0);
    for (const nestedFile of nested) {
      issues.push({
        skill: dirName,
        file: nestedFile,
        message: "Nested SKILL.md is not allowed; skills must stay flat (skills/<skill-name>/SKILL.md)",
      });
    }

    const lines = rawContent.replace(/\r\n/g, "\n").split("\n");
    if (lines.length > MAX_SKILL_LINES) {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: `SKILL.md has ${lines.length} lines (must be <= ${MAX_SKILL_LINES} lines for progressive disclosure)`,
      });
    }

    // Scan all text files under skills/<name>/ (SKILL.md, references/, scripts/, assets/)
    const allSkillFiles = await collectAllFiles(skillDir);
    for (const filePath of allSkillFiles) {
      const buf = await readFile(filePath);
      if (isLikelyBinary(buf)) continue;
      const text = buf.toString("utf8");
      for (const secretFinding of detectSecretsInText(text)) {
        issues.push({
          skill: dirName,
          file: filePath,
          message: secretFinding,
        });
      }
    }

    const extracted = extractFrontmatter(rawContent);
    if (!extracted) {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: "SKILL.md must start on line 1 with valid YAML frontmatter delimited by ---",
      });
      continue;
    }

    let fmObj: unknown;
    try {
      fmObj = parseYaml(extracted.frontmatterRaw);
    } catch (err) {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: `Invalid YAML frontmatter: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    if (!fmObj || typeof fmObj !== "object" || Array.isArray(fmObj)) {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: "YAML frontmatter must be a key-value mapping",
      });
      continue;
    }

    const fm = fmObj as Record<string, unknown>;
    const name = typeof fm.name === "string" ? fm.name.trim() : "";
    const description = typeof fm.description === "string" ? fm.description.trim() : "";

    if (!name) {
      issues.push({ skill: dirName, file: skillMdPath, message: "Frontmatter 'name' is required" });
    } else {
      if (name.length > MAX_SKILL_NAME_LEN) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Frontmatter 'name' exceeds ${MAX_SKILL_NAME_LEN} characters`,
        });
      }
      if (!SKILL_NAME_REGEX.test(name)) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Frontmatter 'name' ('${name}') must contain only lowercase alphanumeric characters and single hyphens`,
        });
      }
      if (name !== dirName) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Frontmatter 'name' ('${name}') must match parent directory name ('${dirName}')`,
        });
      }
      if (RESERVED_SKILL_NAMES.has(name.toLowerCase())) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Skill name '${name}' is reserved by Claude Code and must not be used`,
        });
      }
    }

    if (!description) {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: "Frontmatter 'description' is required and non-empty",
      });
    } else if (description.length > MAX_DESCRIPTION_LEN) {
      issues.push({
        skill: dirName,
        file: skillMdPath,
        message: `Frontmatter 'description' exceeds ${MAX_DESCRIPTION_LEN} characters (${description.length})`,
      });
    }

    if (fm.compatibility !== undefined) {
      if (typeof fm.compatibility !== "string" || fm.compatibility.length > MAX_COMPATIBILITY_LEN) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Frontmatter 'compatibility' must be a string <= ${MAX_COMPATIBILITY_LEN} characters`,
        });
      }
    }

    if (fm.metadata !== undefined) {
      if (typeof fm.metadata !== "object" || fm.metadata === null || Array.isArray(fm.metadata)) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: "Frontmatter 'metadata' must be a string-to-string key-value map",
        });
      } else {
        for (const [k, v] of Object.entries(fm.metadata as Record<string, unknown>)) {
          if (typeof v !== "string") {
            issues.push({
              skill: dirName,
              file: skillMdPath,
              message: `Frontmatter 'metadata.${k}' must be a string per agentskills.io specification`,
            });
          }
        }
      }
    }

    const relLinkRegex = /\[[^\]]+\]\(((?:references|scripts|assets)\/[^)#\s]+)\)/g;
    for (const match of extracted.body.matchAll(relLinkRegex)) {
      const relTarget = match[1];
      if (!relTarget) continue;
      const absTarget = path.resolve(skillDir, relTarget);
      if (!absTarget.startsWith(skillDir + path.sep)) {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Disallowed path traversal reference '${relTarget}'`,
        });
        continue;
      }
      try {
        await access(absTarget);
      } catch {
        issues.push({
          skill: dirName,
          file: skillMdPath,
          message: `Referenced skill asset does not exist: ${relTarget}`,
        });
      }
    }

    if (name && description) {
      skills.push({
        name,
        dir: skillDir,
        skillMdPath,
        lineCount: lines.length,
        frontmatter: {
          name,
          description,
          license: typeof fm.license === "string" ? fm.license : undefined,
          compatibility: typeof fm.compatibility === "string" ? fm.compatibility : undefined,
          metadata:
            fm.metadata && typeof fm.metadata === "object" && !Array.isArray(fm.metadata)
              ? (fm.metadata as Record<string, string>)
              : undefined,
        },
      });
    }
  }

  return {
    ok: issues.length === 0,
    skills,
    issues,
  };
}
