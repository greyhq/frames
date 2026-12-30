import fs from "node:fs";
import path from "node:path";

export const DEFAULT_CSS_CANDIDATES = [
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

function stripJsonComments(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/,\s*([}\]])/g, "$1");
}

export function readJsonLenient<T>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(stripJsonComments(raw)) as T;
  } catch {
    return null;
  }
}

export function discoverTailwindCssEntries(projectRoot: string): string[] {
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
  const unique = Array.from(new Set(found));
  unique.sort((a, b) => {
    const aPkg = a.includes(`${path.sep}packages${path.sep}`) ? 0 : 1;
    const bPkg = b.includes(`${path.sep}packages${path.sep}`) ? 0 : 1;
    if (aPkg !== bPkg) return aPkg - bPkg;
    return a.localeCompare(b);
  });
  return unique;
}

export function loadTsconfigAliases(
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
      const prefix = pattern.slice(0, -1);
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

export function discoverWorkspaceTsconfig(projectRoot: string): string | undefined {
  for (const rel of DEFAULT_TSCONFIG_CANDIDATES) {
    const abs = path.resolve(projectRoot, rel);
    if (fs.existsSync(abs) && loadTsconfigAliases(abs).length > 0) {
      return abs;
    }
  }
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

export function discoverWorkspaceTailwindSources(projectRoot: string): string[] {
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

/**
 * Discovers canvas exploration page files inside `.frames/`.
 * Ignores dotfiles, `node_modules`, test files, and `_`-prefixed helpers/providers.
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

export function findProvidersFile(framesDir: string): string | null {
  for (const name of ["_providers.tsx", "_providers.jsx"]) {
    const candidate = path.join(framesDir, name);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}
