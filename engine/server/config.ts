import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CSS_CANDIDATES,
  discoverFrameFiles,
  discoverTailwindCssEntries,
  discoverWorkspaceTailwindSources,
  discoverWorkspaceTsconfig,
  findProvidersFile,
  loadTsconfigAliases,
  readJsonLenient,
} from "./config-discovery.ts";

export { discoverFrameFiles, findProvidersFile };

export interface FramesProjectConfigFile {
  name?: string;
  dir?: string;
  css?: string[];
  rootClassName?: string;
  tsconfig?: string;
  resolveFrom?: string;
  tailwindSources?: string[];
  aliases?: Record<string, string>;
}

export interface ResolvedFramesConfig {
  projectRoot: string;
  projectName: string;
  framesDir: string;
  cssEntries: string[];
  rootClassName: string;
  resolveFrom: string;
  aliases: Array<{ find: string | RegExp; replacement: string }>;
  tailwindSources: string[];
  configFilePath: string | null;
}

function resolveGitDir(projectRoot: string): string | null {
  const dotGit = path.join(projectRoot, ".git");
  if (!fs.existsSync(dotGit)) {
    return null;
  }
  try {
    const stat = fs.statSync(dotGit);
    if (stat.isDirectory()) {
      return dotGit;
    }
    if (stat.isFile()) {
      const content = fs.readFileSync(dotGit, "utf8");
      const match = content.match(/^gitdir:\s*(.+)$/m);
      if (match?.[1]) {
        return path.resolve(projectRoot, match[1].trim());
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Ensures `.frames/` is ignored locally via `.git/info/exclude` without editing `.gitignore`.
 */
export function ensureGitExcluded(projectRoot: string, framesDir: string): boolean {
  const rel = path.relative(projectRoot, framesDir).split(path.sep).join("/");
  if (!rel || rel.startsWith("..")) {
    return false;
  }

  const normalizedPattern = rel.replace(/\/+$/, "") + "/";
  const barePattern = rel.replace(/\/+$/, "");

  const hasPattern = (content: string): boolean =>
    content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .some(
        (line) =>
          line === normalizedPattern ||
          line === barePattern ||
          line === `/${normalizedPattern}` ||
          line === `/${barePattern}`,
      );

  const gitignorePath = path.join(projectRoot, ".gitignore");
  if (fs.existsSync(gitignorePath)) {
    try {
      if (hasPattern(fs.readFileSync(gitignorePath, "utf8"))) {
        return false;
      }
    } catch {
      // ignore
    }
  }

  const gitDir = resolveGitDir(projectRoot);
  if (!gitDir) {
    return false;
  }

  const excludePath = path.join(gitDir, "info", "exclude");
  try {
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const existing = fs.existsSync(excludePath)
      ? fs.readFileSync(excludePath, "utf8")
      : "";
    if (hasPattern(existing)) {
      return false;
    }
    const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    fs.writeFileSync(excludePath, `${existing}${prefix}${normalizedPattern}\n`);
    return true;
  } catch {
    return false;
  }
}

export function resolveFramesConfig(rawProjectRoot: string): ResolvedFramesConfig {
  const projectRoot = path.resolve(rawProjectRoot);

  const configCandidates = [
    path.join(projectRoot, ".frames", "config.json"),
    path.join(projectRoot, "frames.config.json"),
  ];

  let configFilePath: string | null = null;
  let fileConfig: FramesProjectConfigFile = {};
  for (const candidate of configCandidates) {
    if (fs.existsSync(candidate)) {
      const parsed = readJsonLenient<FramesProjectConfigFile>(candidate);
      if (parsed) {
        configFilePath = candidate;
        fileConfig = parsed;
        break;
      }
    }
  }

  const projectName = fileConfig.name?.trim() || path.basename(projectRoot);
  const framesDir = path.resolve(projectRoot, fileConfig.dir ?? ".frames");

  fs.mkdirSync(framesDir, { recursive: true });
  ensureGitExcluded(projectRoot, framesDir);

  const cssEntries: string[] = [];
  if (fileConfig.css && fileConfig.css.length > 0) {
    for (const rel of fileConfig.css) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) cssEntries.push(abs);
    }
  } else {
    for (const rel of DEFAULT_CSS_CANDIDATES) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) cssEntries.push(abs);
    }
    if (cssEntries.length === 0) {
      cssEntries.push(...discoverTailwindCssEntries(projectRoot));
    }
  }

  const aliases: Array<{ find: string | RegExp; replacement: string }> = [];
  if (fileConfig.aliases) {
    for (const [find, rel] of Object.entries(fileConfig.aliases)) {
      aliases.push({ find, replacement: path.resolve(projectRoot, rel) });
    }
  }

  const tsconfigPath = fileConfig.tsconfig
    ? path.resolve(projectRoot, fileConfig.tsconfig)
    : discoverWorkspaceTsconfig(projectRoot);

  if (tsconfigPath && fs.existsSync(tsconfigPath)) {
    aliases.push(...loadTsconfigAliases(tsconfigPath));
  }

  const tailwindSources = new Set<string>([framesDir]);
  if (fileConfig.tailwindSources) {
    for (const rel of fileConfig.tailwindSources) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) tailwindSources.add(abs);
    }
  } else {
    for (const abs of discoverWorkspaceTailwindSources(projectRoot)) {
      tailwindSources.add(abs);
    }
  }

  const resolveFrom = fileConfig.resolveFrom
    ? path.resolve(projectRoot, fileConfig.resolveFrom)
    : tsconfigPath && fs.existsSync(tsconfigPath)
      ? path.dirname(tsconfigPath)
      : projectRoot;

  return {
    projectRoot,
    projectName,
    framesDir,
    cssEntries,
    rootClassName: fileConfig.rootClassName ?? "",
    resolveFrom,
    aliases,
    tailwindSources: [...tailwindSources],
    configFilePath,
  };
}
