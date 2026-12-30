import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ViteDevServer } from "vite";
import { discoverFrameFiles, findProvidersFile } from "./config.ts";
import type { ResolvedFramesConfig } from "./config.ts";
import {
  buildManifestSpecs,
  stripAnsi,
  toViteFsPath,
} from "./manifest-builder.ts";
import {
  compileProjectCss,
  computeProjectCssCacheKey,
} from "./project-css.ts";
import type { CssCompileStats } from "./project-css.ts";

export async function handleCompileErrorRoute(
  req: IncomingMessage,
  res: ServerResponse,
  devServer: ViteDevServer,
  config: ResolvedFramesConfig,
  framesDirPrefix: string,
): Promise<void> {
  res.setHeader("Content-Type", "application/json");
  const relFile = new URL(req.url ?? "", "http://127.0.0.1").searchParams.get("file") ?? "";
  try {
    const absFile = path.resolve(config.framesDir, relFile);
    if (!absFile.startsWith(framesDirPrefix) || !fs.existsSync(absFile)) {
      res.statusCode = 404;
      res.end(JSON.stringify({ file: `.frames/${relFile}`, message: "File not found" }));
      return;
    }
    const existingMod = devServer.moduleGraph.getModuleById(absFile);
    if (existingMod) devServer.moduleGraph.invalidateModule(existingMod);
    await devServer.transformRequest(toViteFsPath(absFile));
    res.end(JSON.stringify({ ok: true }));
  } catch (err) {
    const e = err as {
      message?: string;
      frame?: string;
      plugin?: string;
      loc?: { line?: number; column?: number };
    };
    res.end(
      JSON.stringify({
        file: `.frames/${relFile}`,
        message: stripAnsi(e.message || String(err)),
        ...(typeof e.loc?.line === "number" ? { line: e.loc.line } : {}),
        ...(typeof e.loc?.column === "number" ? { column: e.loc.column } : {}),
        ...(typeof e.frame === "string" && e.frame.trim() ? { frame: stripAnsi(e.frame) } : {}),
        ...(typeof e.plugin === "string" ? { plugin: e.plugin } : {}),
      }),
    );
  }
}

export async function handleSyncManifestRoute(
  res: ServerResponse,
  devServer: ViteDevServer,
  config: ResolvedFramesConfig,
  resolvedProjectCssId: string,
  state: {
    lastCssCacheKey: string;
    fileRevisions: Map<string, number>;
    knownFileSigs: Map<string, string>;
    helperRevision: number;
    onCssStats?: (stats: CssCompileStats) => void;
  },
): Promise<string> {
  res.setHeader("Content-Type", "application/json");

  // Explicitly detect any on-disk change that FSEvents/chokidar has not delivered yet
  // so immediate write-then-screenshot calls never see stale Vite module transforms.
  const files = discoverFrameFiles(config.framesDir);
  const providersFile = findProvidersFile(config.framesDir);
  if (providersFile) files.push(providersFile);
  for (const absPath of files) {
    try {
      const stat = fs.statSync(absPath);
      const sig = `${stat.size}:${stat.mtimeMs}`;
      const prev = state.knownFileSigs.get(absPath);
      if (prev !== sig) {
        const mods = devServer.moduleGraph.getModulesByFile(absPath);
        if (mods) {
          for (const mod of mods) devServer.moduleGraph.invalidateModule(mod);
        }
        if (prev !== undefined) {
          state.fileRevisions.set(absPath, (state.fileRevisions.get(absPath) ?? 0) + 1);
        }
        state.knownFileSigs.set(absPath, sig);
      }
    } catch {
      // ignore missing
    }
  }

  let updatedCss: string | null = null;
  const nextCssKey = computeProjectCssCacheKey(config);
  if (nextCssKey !== state.lastCssCacheKey) {
    try {
      updatedCss = await compileProjectCss(config, resolvedProjectCssId, state.onCssStats);
      const cssMod = devServer.moduleGraph.getModuleById(resolvedProjectCssId);
      if (cssMod) devServer.moduleGraph.invalidateModule(cssMod);
    } catch {
      // ignore transient CSS errors
    }
  }

  const specs = buildManifestSpecs(
    config,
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
  return nextCssKey;
}
