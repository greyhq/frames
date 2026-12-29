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

function loadTsconfigAliases(
  tsconfigPath: string,
): Array<{ find: string | RegExp; replacement: string }> {
  const parsed = readJsonLenient<{
    compilerOptions?: {
      baseUrl?: string;
      paths?: Record<string, string[]>;
    };
  }>(tsconfigPath);

  const pathsMap = parsed?.compilerOptions?.paths;
  if (!pathsMap) {
    return [];
  }

  const tsconfigDir = path.dirname(tsconfigPath);
  const baseDir = parsed.compilerOptions?.baseUrl
    ? path.resolve(tsconfigDir, parsed.compilerOptions.baseUrl)
    : tsconfigDir;

  const result: Array<{ find: string | RegExp; replacement: string }> = [];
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

  // Ensure the exploration directory exists so watchers and agents can write into it right away.
  fs.mkdirSync(framesDir, { recursive: true });

  // Resolve CSS entries: explicit list if provided, otherwise auto-detect common paths.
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
    : DEFAULT_TSCONFIG_CANDIDATES.map((rel) => path.resolve(projectRoot, rel)).find(
        (abs) => fs.existsSync(abs),
      );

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
    for (const rel of ["packages/ui/src", "src", "apps/web/src"]) {
      const abs = path.resolve(projectRoot, rel);
      if (fs.existsSync(abs)) {
        tailwindSources.add(abs);
      }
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
