import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ModuleNode, ViteDevServer } from "vite";
import { discoverFrameFiles, findProvidersFile, resolveFramesConfig } from "./config.ts";
import type { ResolvedFramesConfig } from "./config.ts";
import {
  buildManifestSpecs,
  stripAnsi,
  toViteFsPath,
} from "./manifest-builder.ts";
import { appendStructuredLog } from "./logger.ts";
import {
  compileProjectCss,
  computeProjectCssCacheKey,
} from "./project-css.ts";
import type { CssCompileStats } from "./project-css.ts";

export function handleClientLogRoute(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader("Content-Type", "application/json");
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false }));
    return;
  }
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<
        string,
        unknown
      >;
      const level =
        body.level === "error" || body.level === "warn" || body.level === "debug"
          ? body.level
          : "info";
      const event = typeof body.event === "string" ? body.event : "ui.event";
      const { level: _l, event: _e, ...rest } = body;
      appendStructuredLog(level, event, rest);
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false }));
    }
  });
}

export async function handleCompileErrorRoute(
  req: IncomingMessage,
  res: ServerResponse,
  devServer: ViteDevServer,
  config: ResolvedFramesConfig,
  framesDirPrefix: string,
): Promise<void> {
  res.setHeader("Content-Type", "application/json");
  const relFile = new URL(req.url ?? "", "http://127.0.0.1").searchParams.get("file") ?? "";
  let currentFile = `.frames/${relFile}`;
  try {
    const absFile = path.resolve(config.framesDir, relFile);
    if (!absFile.startsWith(framesDirPrefix) || !fs.existsSync(absFile)) {
      res.statusCode = 404;
      res.end(JSON.stringify({ file: currentFile, message: "File not found" }));
      return;
    }

    const projectPrefix = config.projectRoot.endsWith(path.sep)
      ? config.projectRoot
      : config.projectRoot + path.sep;
    const queue: Array<{ url: string; absPath: string }> = [
      { url: toViteFsPath(absFile), absPath: absFile },
    ];
    const visited = new Set<string>([absFile]);

    // Walk the page and its local transitive imports so a broken `_components/*`
    // module reports its exact file, line, and missing import instead of a generic
    // browser "Failed to fetch dynamically imported module" error.
    while (queue.length > 0 && visited.size <= 80) {
      const next = queue.shift()!;
      currentFile = path.relative(config.projectRoot, next.absPath).split(path.sep).join("/");
      const existingMod = devServer.moduleGraph.getModuleById(next.absPath);
      if (existingMod) devServer.moduleGraph.invalidateModule(existingMod);
      await devServer.transformRequest(next.url);

      const transformed =
        devServer.moduleGraph.getModuleById(next.absPath) ??
        (await devServer.moduleGraph.getModuleByUrl(next.url));
      if (!transformed) continue;
      for (const child of transformed.importedModules) {
        const childFile = child.file?.split("?")[0];
        if (!childFile || visited.has(childFile)) continue;
        if (!childFile.startsWith(projectPrefix) || childFile.includes(`${path.sep}node_modules${path.sep}`)) {
          continue;
        }
        if (!/\.(tsx|jsx|ts|js|mjs|mts)$/.test(childFile)) continue;
        visited.add(childFile);
        queue.push({ url: toViteFsPath(childFile), absPath: childFile });
      }
    }

    res.end(JSON.stringify({ ok: true }));
  } catch (err) {
    const e = err as {
      id?: string;
      message?: string;
      frame?: string;
      plugin?: string;
      loc?: { file?: string; line?: number; column?: number };
    };
    const rawErrFile = (e.loc?.file || e.id || "").split("?")[0];
    const reportedFile =
      rawErrFile && path.isAbsolute(rawErrFile) && rawErrFile.startsWith(config.projectRoot)
        ? path.relative(config.projectRoot, rawErrFile).split(path.sep).join("/")
        : currentFile;
    res.end(
      JSON.stringify({
        file: reportedFile,
        message: stripAnsi(e.message || String(err)),
        ...(typeof e.loc?.line === "number" ? { line: e.loc.line } : {}),
        ...(typeof e.loc?.column === "number" ? { column: e.loc.column } : {}),
        ...(typeof e.frame === "string" && e.frame.trim() ? { frame: stripAnsi(e.frame) } : {}),
        ...(typeof e.plugin === "string" ? { plugin: e.plugin } : {}),
      }),
    );
  }
}

function collectHelperFiles(framesDir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(framesDir)) return out;
  const walk = (dir: string, insideHelper: boolean) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      const isHelper = insideHelper || entry.name.startsWith("_");
      if (entry.isDirectory()) walk(full, isHelper);
      else if (isHelper && /\.(tsx|jsx|ts|js)$/.test(entry.name)) out.push(full);
    }
  };
  walk(framesDir, false);
  return out;
}

/**
 * Invalidate a module and every transitive importer with `isHmr = true` and stamp
 * `lastHMRTimestamp` across the invalidated chain so Vite appends `?t=` to child
 * `_components/*` imports (preventing Chromium's ES module cache from serving stale helpers).
 */
export function invalidateModuleTree(
  devServer: ViteDevServer,
  mod: ModuleNode,
  timestamp = Date.now(),
): void {
  const invalidated = new Set<ModuleNode>();
  devServer.moduleGraph.invalidateModule(mod, invalidated, timestamp, true);
  for (const node of invalidated) {
    node.lastHMRTimestamp = timestamp;
  }
}

export async function handleSyncManifestRoute(
  res: ServerResponse,
  devServer: ViteDevServer,
  resolvedProjectCssId: string,
  state: {
    config: ResolvedFramesConfig;
    lastCssCacheKey: string;
    fileRevisions: Map<string, number>;
    knownFileSigs: Map<string, string>;
    helperRevision: number;
    onCssStats?: (stats: CssCompileStats) => void;
  },
): Promise<void> {
  res.setHeader("Content-Type", "application/json");

  // Reload .frames/config.json if edited on disk (e.g. tailwindSources added) so
  // CSS recompiles live without restarting Frames.
  const configPath = path.join(state.config.framesDir, "config.json");
  let configSig = "missing";
  try {
    const stat = fs.statSync(configPath);
    configSig = `${stat.size}:${stat.mtimeMs}`;
  } catch {
    // config.json optional
  }
  const prevConfigSig = state.knownFileSigs.get(configPath);
  if (prevConfigSig !== configSig) {
    if (prevConfigSig !== undefined) {
      state.config = resolveFramesConfig(state.config.projectRoot);
    }
    state.knownFileSigs.set(configPath, configSig);
  }

  // Explicitly detect any on-disk change that FSEvents/chokidar has not delivered yet
  // so immediate write-then-screenshot calls never see stale Vite module transforms.
  const pageFiles = discoverFrameFiles(state.config.framesDir);
  const providersFile = findProvidersFile(state.config.framesDir);
  const helperFiles = new Set(collectHelperFiles(state.config.framesDir));
  if (providersFile) helperFiles.add(providersFile);
  const allFiles = [...pageFiles, ...helperFiles];
  const now = Date.now();
  let helperChanged = false;
  for (const absPath of allFiles) {
    try {
      const stat = fs.statSync(absPath);
      const sig = `${stat.size}:${stat.mtimeMs}`;
      const prev = state.knownFileSigs.get(absPath);
      if (prev !== sig) {
        const mods = devServer.moduleGraph.getModulesByFile(absPath);
        if (mods) {
          for (const mod of mods) invalidateModuleTree(devServer, mod, now);
        }
        if (prev !== undefined) {
          state.fileRevisions.set(absPath, (state.fileRevisions.get(absPath) ?? 0) + 1);
          if (helperFiles.has(absPath)) helperChanged = true;
        }
        state.knownFileSigs.set(absPath, sig);
      }
    } catch {
      // ignore missing
    }
  }
  if (helperChanged) state.helperRevision += 1;

  let updatedCss: string | null = null;
  const nextCssKey = computeProjectCssCacheKey(state.config);
  if (nextCssKey !== state.lastCssCacheKey) {
    try {
      updatedCss = await compileProjectCss(state.config, resolvedProjectCssId, state.onCssStats);
      const cssMod = devServer.moduleGraph.getModuleById(resolvedProjectCssId);
      if (cssMod) devServer.moduleGraph.invalidateModule(cssMod);
      state.lastCssCacheKey = nextCssKey;
    } catch {
      // ignore transient CSS errors
    }
  }

  const specs = buildManifestSpecs(
    state.config,
    state.fileRevisions,
    state.helperRevision,
    state.knownFileSigs,
  );
  res.end(
    JSON.stringify({
      ...specs,
      ...(updatedCss !== null ? { css: updatedCss } : {}),
    }),
  );
}
