import fs from "node:fs";
import path from "node:path";
import { discoverFrameFiles, findProvidersFile } from "./config.ts";
import type { ResolvedFramesConfig } from "./config.ts";

export interface ManifestPageSpec {
  id: string;
  relPath: string;
  folder: string;
  fallbackTitle: string;
  staticTitle: string | null;
  staticFrameCount: number;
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

export function parseRuntimeErrorLocation(
  stack: string | undefined,
  projectRoot: string,
  fallbackRelPath: string,
): { file: string; line?: number; column?: number } {
  if (stack) {
    const normalizedRoot = projectRoot.split(path.sep).join("/").replace(/\/+$/, "");
    const re = /\/@fs(\/[^?)\s]+?)(?:\?[^)\s]*)?:(\d+):(\d+)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(stack)) !== null) {
      const abs = match[1]!;
      if (abs.includes("/node_modules/")) continue;
      if (abs.startsWith(normalizedRoot + "/")) {
        return {
          file: abs.slice(normalizedRoot.length + 1),
          line: Number(match[2]),
          column: Number(match[3]),
        };
      }
    }
  }
  return { file: `.frames/${fallbackRelPath}` };
}

function parseStaticPageMeta(absPath: string): {
  title: string | null;
  frameCount: number;
} {
  try {
    const src = fs.readFileSync(absPath, "utf8");
    const titleMatch = src.match(/export\s+const\s+title\s*=\s*["'`]([^"'`]+)["'`]/);
    const title = titleMatch?.[1]?.trim() || null;

    const framesBlock = src.match(/export\s+const\s+(?:frames|boards)\s*=\s*\[([\s\S]*?)\];/);
    if (framesBlock?.[1]) {
      const ids = framesBlock[1].match(/\bid\s*:\s*["'`][^"'`]+["'`]/g);
      return { title, frameCount: ids ? ids.length : 0 };
    }
    if (/export\s+default\s+/.test(src)) {
      return { title, frameCount: 1 };
    }
    return { title, frameCount: 0 };
  } catch {
    return { title: null, frameCount: 0 };
  }
}

function getLatestHelperMtimeMs(
  framesDir: string,
  knownFileSigs?: Map<string, string>,
): number {
  let latest = 0;
  if (!fs.existsSync(framesDir)) return latest;
  const walk = (dir: string, insideHelper: boolean) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      const isHelper = insideHelper || entry.name.startsWith("_");
      if (entry.isDirectory()) {
        walk(full, isHelper);
      } else if (isHelper && /\.(tsx|jsx|ts|js)$/.test(entry.name)) {
        try {
          const stat = fs.statSync(full);
          if (knownFileSigs && !knownFileSigs.has(full)) {
            knownFileSigs.set(full, `${stat.size}:${stat.mtimeMs}`);
          }
          if (stat.mtimeMs > latest) latest = stat.mtimeMs;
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
  knownFileSigs?: Map<string, string>,
): {
  pages: ManifestPageSpec[];
  providers: ManifestProvidersSpec | null;
} {
  const files = discoverFrameFiles(config.framesDir);
  const providersFile = findProvidersFile(config.framesDir);
  const helperMtime = Math.trunc(getLatestHelperMtimeMs(config.framesDir, knownFileSigs));
  if (knownFileSigs) {
    const configPath = path.join(config.framesDir, "config.json");
    if (!knownFileSigs.has(configPath)) {
      try {
        const stat = fs.statSync(configPath);
        knownFileSigs.set(configPath, `${stat.size}:${stat.mtimeMs}`);
      } catch {
        knownFileSigs.set(configPath, "missing");
      }
    }
  }

  const pages: ManifestPageSpec[] = files.map((absPath) => {
    const relPath = path.relative(config.framesDir, absPath).split(path.sep).join("/");
    const folder = path.dirname(relPath) === "." ? "" : path.dirname(relPath);
    const stat = fs.statSync(absPath);
    knownFileSigs?.set(absPath, `${stat.size}:${stat.mtimeMs}`);
    const id = relPath.replace(/\.(tsx|jsx)$/, "");
    const ver = Math.max(Math.trunc(stat.mtimeMs), helperMtime);
    const rev = (fileRevisions.get(absPath) ?? 0) + helperRevision;
    const meta = parseStaticPageMeta(absPath);
    return {
      id,
      relPath,
      folder,
      fallbackTitle: toDisplayLabel(relPath),
      staticTitle: meta.title,
      staticFrameCount: meta.frameCount,
      mtimeMs: stat.mtimeMs,
      importUrl: `${toViteFsPath(absPath)}?t=${ver}&r=${rev}`,
    };
  });

  let providers: ManifestProvidersSpec | null = null;
  if (providersFile) {
    const relPath = path.relative(config.framesDir, providersFile).split(path.sep).join("/");
    const pStat = fs.statSync(providersFile);
    knownFileSigs?.set(providersFile, `${pStat.size}:${pStat.mtimeMs}`);
    const ver = Math.max(Math.trunc(pStat.mtimeMs), helperMtime);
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
  knownFileSigs?: Map<string, string>,
): string {
  const { pages: pageEntries, providers } = buildManifestSpecs(
    config,
    fileRevisions,
    helperRevision,
    knownFileSigs,
  );

  const normalizedRoot = config.projectRoot.split(path.sep).join("/").replace(/\/+$/, "");

  return `function parseRuntimeLocation(stack, relPath) {
  if (typeof stack === "string") {
    const rootPrefix = ${JSON.stringify(normalizedRoot + "/")};
    const re = /\\/@fs(\\/[^?)\\s]+?)(?:\\?[^)\\s]*)?:(\\d+):(\\d+)/g;
    let m;
    while ((m = re.exec(stack)) !== null) {
      const abs = m[1];
      if (abs.includes("/node_modules/")) continue;
      if (abs.startsWith(rootPrefix)) {
        return { file: abs.slice(rootPrefix.length), line: Number(m[2]), column: Number(m[3]) };
      }
    }
  }
  return { file: ".frames/" + relPath };
}

async function fetchCompileError(relPath) {
  try {
    const res = await fetch("/__frames/compile-error?file=" + encodeURIComponent(relPath));
    if (res.ok) {
      const data = await res.json();
      if (data && data.message) return data;
    }
  } catch {
    // fall through
  }
  return null;
}

export async function safeLoadModule(url, relPath) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const targetUrl = attempt === 0 ? url : url + (url.includes("?") ? "&" : "?") + "retry=" + attempt;
    try {
      const mod = await import(/* @vite-ignore */ targetUrl);
      return { module: mod, compileError: null };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const serverErr = await fetchCompileError(relPath);
      if (serverErr) return { module: {}, compileError: serverErr };
      if (!/Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }
  const loc = parseRuntimeLocation(lastErr instanceof Error ? lastErr.stack : "", relPath);
  return {
    module: {},
    compileError: {
      ...loc,
      message: lastErr instanceof Error ? lastErr.message : String(lastErr),
    },
  };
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

export async function loadPageSpec(spec) {
  const loaded = await safeLoadModule(spec.importUrl, spec.relPath);
  return {
    id: spec.id,
    relPath: spec.relPath,
    folder: spec.folder,
    fallbackTitle: spec.fallbackTitle,
    staticTitle: spec.staticTitle,
    staticFrameCount: spec.staticFrameCount,
    mtimeMs: spec.mtimeMs,
    loaded: true,
    module: loaded.module,
    compileError: loaded.compileError,
  };
}
`;
}
