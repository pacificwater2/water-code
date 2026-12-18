import { parseFrontmatter } from "../utils/frontmatter.js";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const SKILL_ROOT = path.join(".water-code", "skills");
const SUPPORTED_EXTENSIONS = new Set([".md", ".txt"]);

function stripFence(text) {
  return String(text ?? "").trim();
}

function inferDescription(body) {
  const lines = String(body ?? "")
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return "Project skill";
  }

  return lines[0].replace(/^#+\s*/, "").slice(0, 120);
}

function interpolateTemplate(template, values) {
  return String(template).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      return String(values[key] ?? "");
    }
    return "";
  });
}

async function loadRoot(root, skills, allowTemplates) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  // Prefer existing Water templates over directory skills of the same name.
  entries.sort((a, b) => Number(b.isFile()) - Number(a.isFile()) || a.name.localeCompare(b.name));
  for (const entry of entries) {
    const extension = path.extname(entry.name);
    const directory = entry.isDirectory();
    const template = allowTemplates && entry.isFile() && SUPPORTED_EXTENSIONS.has(extension.toLowerCase());
    if (!directory && !template) continue;
    const name = directory ? entry.name : path.basename(entry.name, extension);
    if (!name || skills.has(name)) continue;

    const sourcePath = directory
      ? path.join(root, name, "SKILL.md")
      : path.join(root, entry.name);
    if (directory) {
      try {
        if (!(await lstat(sourcePath)).isFile()) continue;
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
    }
    const { attributes, body } = parseFrontmatter(await readFile(sourcePath, "utf8"));
    const prompt = stripFence(body);
    if (!prompt) continue;
    if (directory) {
      if (attributes.name !== name || !attributes.description) continue;
      if (name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) continue;
    }

    skills.set(name, {
      name,
      description: attributes.description || inferDescription(body),
      whenToUse: attributes.whenToUse || attributes.when_to_use || "",
      prompt,
      sourcePath,
      directory
    });
  }
}

export async function loadProjectSkills(cwd) {
  const skills = new Map();
  await loadRoot(path.join(cwd, SKILL_ROOT), skills, true);
  await loadRoot(path.join(cwd, ".agents", "skills"), skills, false);
  return [...skills.values()];
}

export function renderProjectSkillPrompt(skill, runtime) {
  if (skill.directory) return skill.prompt;
  const activeAgent = runtime.getActiveAgent?.();
  const activeSkills = runtime.getActiveSkills?.() || [];

  return interpolateTemplate(skill.prompt, {
    cwd: runtime.cwd,
    project_summary: runtime.getProjectContext().summary,
    projectSummary: runtime.getProjectContext().summary,
    permission_mode: runtime.permissionMode,
    permissionMode: runtime.permissionMode,
    active_agent: activeAgent?.name || "none",
    activeAgent: activeAgent?.name || "none",
    active_skills: activeSkills.map(item => item.name).join(", "),
    activeSkills: activeSkills.map(item => item.name).join(", "),
    skill_name: skill.name,
    skillName: skill.name
  }).trim();
}
