import fs from "node:fs";
import path from "node:path";
import { discoverFrameFiles, findProvidersFile } from "./config.ts";
import type { ResolvedFramesConfig } from "./config.ts";

export interface ManifestPageSpec {
  id: string;
  relPath: string;
  folder: string;
  fallbackTitle: string;
  mtimeMs: number;
  importUrl: string;
}

export interface ManifestProvidersSpec {
  relPath: string;
  importUrl: string;
}

export function toViteFsPath(absPath: string): string {
  return "/@fs" + absPath.split(path.sep).join("/");
}

export function toDisplayLabel(relPath: string): string {
  const withoutExt = relPath.replace(/\.(tsx|jsx)$/, "");
  const base = path.basename(withoutExt);
  return base
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

function getLatestHelperMtimeMs(framesDir: string): number {
  let latest = 0;
  if (!fs.existsSync(framesDir)) {
    return latest;
  }
  const walk = (dir: string, insideHelper: boolean) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      const isHelper = insideHelper || entry.name.startsWith("_");
      if (entry.isDirectory()) {
        walk(full, isHelper);
      } else if (isHelper && /\.(tsx|jsx|ts|js)$/.test(entry.name)) {
        try {
          const m = fs.statSync(full).mtimeMs;
          if (m > latest) latest = m;
        } catch {
          // ignore
        }
      }
    }
  };
  walk(framesDir, false);
  return latest;
}

export function buildManifestSpecs(
  config: ResolvedFramesConfig,
  fileRevisions: Map<string, number>,
  helperRevision: number,
): {
  pages: ManifestPageSpec[];
  providers: ManifestProvidersSpec | null;
} {
  const files = discoverFrameFiles(config.framesDir);
  const providersFile = findProvidersFile(config.framesDir);
  const helperMtime = Math.trunc(getLatestHelperMtimeMs(config.framesDir));

  const pages: ManifestPageSpec[] = files.map((absPath) => {
    const relPath = path.relative(config.framesDir, absPath).split(path.sep).join("/");
    const folder = path.dirname(relPath) === "." ? "" : path.dirname(relPath);
    const stat = fs.statSync(absPath);
    const id = relPath.replace(/\.(tsx|jsx)$/, "");
    const ver = Math.max(Math.trunc(stat.mtimeMs), helperMtime);
    const rev = (fileRevisions.get(absPath) ?? 0) + helperRevision;
    return {
      id,
      relPath,
      folder,
      fallbackTitle: toDisplayLabel(relPath),
      mtimeMs: stat.mtimeMs,
      importUrl: `${toViteFsPath(absPath)}?t=${ver}&r=${rev}`,
    };
  });

  let providers: ManifestProvidersSpec | null = null;
  if (providersFile) {
    const relPath = path.relative(config.framesDir, providersFile).split(path.sep).join("/");
    const ver = Math.max(Math.trunc(fs.statSync(providersFile).mtimeMs), helperMtime);
    const rev = (fileRevisions.get(providersFile) ?? 0) + helperRevision;
    providers = {
      relPath,
      importUrl: `${toViteFsPath(providersFile)}?t=${ver}&r=${rev}`,
    };
  }

  return { pages, providers };
}

export function generateManifestModule(
  config: ResolvedFramesConfig,
  fileRevisions: Map<string, number>,
  helperRevision: number,
): string {
  const { pages: pageEntries, providers } = buildManifestSpecs(
    config,
    fileRevisions,
    helperRevision,
  );

  return `async function fetchCompileError(relPath, fallbackErr) {
  try {
    const res = await fetch("/__frames/compile-error?file=" + encodeURIComponent(relPath));
    if (res.ok) {
      const data = await res.json();
      if (data && data.message) return data;
    }
  } catch {
    // fall through
  }
  return {
    file: ".frames/" + relPath,
    message: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
  };
}

export async function safeLoadModule(url, relPath) {
  try {
    const mod = await import(/* @vite-ignore */ url);
    return { module: mod, compileError: null };
  } catch (err) {
    return { module: {}, compileError: await fetchCompileError(relPath, err) };
  }
}

export const providersSpec = ${JSON.stringify(providers)};

const providersLoaded = providersSpec
  ? await safeLoadModule(providersSpec.importUrl, providersSpec.relPath)
  : { module: { default: null }, compileError: null };

export const Providers = providersLoaded.module?.default ?? null;
export const providersError = providersLoaded.compileError;

export const project = ${JSON.stringify({
    name: config.projectName,
    root: config.projectRoot,
    framesDir: config.framesDir,
    rootClassName: config.rootClassName,
    configFilePath: config.configFilePath,
  })};

export const pageSpecs = ${JSON.stringify(pageEntries)};

export const pages = await Promise.all(
  pageSpecs.map(async (spec) => {
    const loaded = await safeLoadModule(spec.importUrl, spec.relPath);
    return {
      id: spec.id,
      relPath: spec.relPath,
      folder: spec.folder,
      fallbackTitle: spec.fallbackTitle,
      mtimeMs: spec.mtimeMs,
      module: loaded.module,
      compileError: loaded.compileError,
    };
  }),
);
`;
}
