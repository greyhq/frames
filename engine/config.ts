import fs from "node:fs";
import path from "node:path";

export interface FramesProjectConfigFile {
  /** Display name shown in the canvas titlebar. Defaults to folder name. */
  name?: string;
  /** Relative folder containing exploration `.tsx` files. Defaults to `.frames`. */
  dir?: string;
  /** Project-relative CSS entry files imported before rendering frames. */
  css?: string[];
  /** Extra CSS classes added to each frame root (e.g. `"grey-fonts"`). */
  rootClassName?: string;
  /** Optional project-relative tsconfig path for path alias resolution. */
  tsconfig?: string;
  /** Optional project-relative directory used for monorepo package resolution (defaults to tsconfig folder or project root). */
  resolveFrom?: string;
  /** Extra project-relative directories for Tailwind v4 `@source` scanning. */
  tailwindSources?: string[];
  /** Explicit alias overrides (`{ "@": "apps/web/src" }`). */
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

const DEFAULT_CSS_CANDIDATES = [
  "packages/ui/src/styles/globals.css",
  "apps/web/src/lib/app/fonts.css",
  "src/styles/globals.css",
  "src/globals.css",
  "src/index.css",
  "src/app/globals.css",
  "app/globals.css",
];

const DEFAULT_TSCONFIG_CANDIDATES = [
  "apps/web/tsconfig.json",
  "tsconfig.json",
];

function stripJsonComments(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/,\s*([}\]])/g, "$1");
}

function readJsonLenient<T>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(stripJsonComments(raw)) as T;
  } catch {
    return null;
  }
}

const SKIP_SCAN_DIRS = new Set([
  "node_modules",
  ".git",
  ".frames",
  "dist",
  "build",
  ".next",
  ".output",
  ".turbo",
  ".cache",
  "coverage",
  "target",
  "vendor",
]);

function discoverTailwindCssEntries(projectRoot: string): string[] {
  const found: string[] = [];

  function walk(dir: string, depth: number): void {
    if (depth > 4) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_SCAN_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith(".") && entry.name !== ".storybook") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".css") &&
        !entry.name.endsWith(".module.css")
      ) {
        try {
          const stat = fs.statSync(full);
          if (stat.size > 128 * 1024) continue;
          const head = fs.readFileSync(full, "utf8").slice(0, 4096);
          if (
            /@import\s+["']tailwindcss["']/.test(head) ||
            /@tailwind\s+base\b/.test(head)
          ) {
            found.push(full);
            // Include sibling fonts.css if present in the same directory.
            const siblingFonts = path.join(path.dirname(full), "fonts.css");
            if (fs.existsSync(siblingFonts)) {
              found.push(siblingFonts);
            }
          }
        } catch {
          // ignore unreadable css files
        }
      }
    }
  }

  walk(projectRoot, 0);
  // Load shared packages/* CSS before app-specific CSS.
  const unique = Array.from(new Set(found));
  unique.sort((a, b) => {
    const aPkg = a.includes(`${path.sep}packages${path.sep}`) ? 0 : 1;
    const bPkg = b.includes(`${path.sep}packages${path.sep}`) ? 0 : 1;
    if (aPkg !== bPkg) return aPkg - bPkg;
    return a.localeCompare(b);
  });
  return unique;
}

function loadTsconfigAliases(
  tsconfigPath: string,
  depth = 0,
): Array<{ find: string | RegExp; replacement: string }> {
  if (depth > 2) return [];
  const parsed = readJsonLenient<{
    extends?: string;
    compilerOptions?: {
      baseUrl?: string;
      paths?: Record<string, string[]>;
    };
  }>(tsconfigPath);

  const tsconfigDir = path.dirname(tsconfigPath);
  const result: Array<{ find: string | RegExp; replacement: string }> = [];

  if (parsed?.extends && typeof parsed.extends === "string" && parsed.extends.startsWith(".")) {
    const parentPath = path.resolve(
      tsconfigDir,
      parsed.extends.endsWith(".json") ? parsed.extends : `${parsed.extends}.json`,
    );
    if (fs.existsSync(parentPath)) {
      result.push(...loadTsconfigAliases(parentPath, depth + 1));
    }
  }

  const pathsMap = parsed?.compilerOptions?.paths;
  if (!pathsMap) {
    return result;
  }

  const baseDir = parsed.compilerOptions?.baseUrl
    ? path.resolve(tsconfigDir, parsed.compilerOptions.baseUrl)
    : tsconfigDir;

  for (const [pattern, targets] of Object.entries(pathsMap)) {
    const firstTarget = targets[0];
    if (!firstTarget) {
      continue;
    }

    if (pattern.endsWith("/*") && firstTarget.endsWith("/*")) {
      const prefix = pattern.slice(0, -1); // keep trailing slash
      const targetDir = path.resolve(baseDir, firstTarget.slice(0, -2)) + path.sep;
      result.push({ find: prefix, replacement: targetDir });
    } else if (!pattern.includes("*")) {
      result.push({
        find: pattern,
        replacement: path.resolve(baseDir, firstTarget),
      });
    }
  }
  return result;
}

function discoverWorkspaceTsconfig(projectRoot: string): string | undefined {
  for (const rel of DEFAULT_TSCONFIG_CANDIDATES) {
    const abs = path.resolve(projectRoot, rel);
    if (fs.existsSync(abs)) {
      const aliases = loadTsconfigAliases(abs);
      if (aliases.length > 0) return abs;
    }
  }
  // Check common workspace app folders (`apps/*/tsconfig.json`, `web/tsconfig.json`).
  const appsDir = path.join(projectRoot, "apps");
  if (fs.existsSync(appsDir)) {
    try {
      for (const entry of fs.readdirSync(appsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(appsDir, entry.name, "tsconfig.json");
        if (fs.existsSync(candidate) && loadTsconfigAliases(candidate).length > 0) {
          return candidate;
        }
      }
    } catch {
      // ignore
    }
  }
  for (const rel of ["web/tsconfig.json", "frontend/tsconfig.json", ...DEFAULT_TSCONFIG_CANDIDATES]) {
    const abs = path.resolve(projectRoot, rel);
    if (fs.existsSync(abs)) return abs;
  }
  return undefined;
}

function discoverWorkspaceTailwindSources(projectRoot: string): string[] {
  const dirs: string[] = [];
  for (const rel of ["src", "app", "components"]) {
    const abs = path.join(projectRoot, rel);
    if (fs.existsSync(abs)) dirs.push(abs);
  }
  for (const parent of ["packages", "apps"]) {
    const parentDir = path.join(projectRoot, parent);
    if (!fs.existsSync(parentDir)) continue;
    try {
      for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const srcDir = path.join(parentDir, entry.name, "src");
        if (fs.existsSync(srcDir)) dirs.push(srcDir);
      }
    } catch {
      // ignore
    }
  }
  return dirs;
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
 * Ensures the `.frames/` directory is ignored locally via `.git/info/exclude`
 * (never modifying the repository's tracked `.gitignore`).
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
      .some((line) => line === normalizedPattern || line === barePattern || line === `/${normalizedPattern}` || line === `/${barePattern}`);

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

/**
 * Discovers canvas exploration page files inside `.frames/`.
 * Ignores dotfiles, `node_modules`, test files, and `_`-prefixed files/folders
 * (e.g. `_components/`, `_shared/`, `_providers.tsx`) so agents can share helper
 * components and fixtures without polluting the page switcher.
 */
export function discoverFrameFiles(framesDir: string): string[] {
  if (!fs.existsSync(framesDir)) {
    return [];
  }

  const files: string[] = [];
  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name.startsWith(".") ||
        entry.name.startsWith("_") ||
        entry.name === "node_modules"
      ) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (
        /\.(tsx|jsx)$/.test(entry.name) &&
        !/\.test\.(tsx|jsx)$/.test(entry.name)
      ) {
        files.push(fullPath);
      }
    }
  }

  walk(framesDir);
  files.sort((a, b) => a.localeCompare(b));
  return files;
}

/**
 * Finds an optional `.frames/_providers.{tsx,jsx}` wrapper component.
 */
export function findProvidersFile(framesDir: string): string | null {
  for (const name of ["_providers.tsx", "_providers.jsx"]) {
    const candidate = path.join(framesDir, name);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveFramesConfig(rawProjectRoot: string): ResolvedFramesConfig {
  const projectRoot = path.resolve(rawProjectRoot);

  // Check `.frames/config.json` first (gitignored), then root `frames.config.json`.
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

  // Ensure the exploration directory exists and is excluded locally in `.git/info/exclude`.
  fs.mkdirSync(framesDir, { recursive: true });
  ensureGitExcluded(projectRoot, framesDir);

  // Resolve CSS entries: explicit list if provided, otherwise fast default paths + shallow Tailwind scan.
  const cssEntries: string[] = [];
  if (fileConfig.css && fileConfig.css.length > 0) {
    for (const rel of fileConfig.css) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) {
        cssEntries.push(abs);
      }
    }
  } else {
    for (const rel of DEFAULT_CSS_CANDIDATES) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) {
        cssEntries.push(abs);
      }
    }
    if (cssEntries.length === 0) {
      cssEntries.push(...discoverTailwindCssEntries(projectRoot));
    }
  }

  // Resolve aliases from tsconfig + explicit overrides.
  const aliases: Array<{ find: string | RegExp; replacement: string }> = [];
  if (fileConfig.aliases) {
    for (const [find, rel] of Object.entries(fileConfig.aliases)) {
      aliases.push({
        find,
        replacement: path.resolve(projectRoot, rel),
      });
    }
  }

  const tsconfigPath = fileConfig.tsconfig
    ? path.resolve(projectRoot, fileConfig.tsconfig)
    : discoverWorkspaceTsconfig(projectRoot);

  if (tsconfigPath && fs.existsSync(tsconfigPath)) {
    aliases.push(...loadTsconfigAliases(tsconfigPath));
  }

  // Resolve Tailwind @source directories so utility classes inside `.frames` and shared UI packages always compile.
  const tailwindSources = new Set<string>([framesDir]);
  if (fileConfig.tailwindSources) {
    for (const rel of fileConfig.tailwindSources) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) {
        tailwindSources.add(abs);
      }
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
