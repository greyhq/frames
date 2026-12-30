import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import type { ResolvedFramesConfig } from "./config.ts";
import type { LiveActivityEntry } from "../ui/types.ts";
import {
  buildManifestSpecs,
  generateManifestModule,
  stripAnsi,
  toViteFsPath,
} from "./manifest-builder.ts";
import {
  compileProjectCss,
  computeProjectCssCacheKey,
} from "./project-css.ts";
import type { CssCompileStats } from "./project-css.ts";

const VIRTUAL_MANIFEST_ID = "virtual:frames-manifest";
const RESOLVED_MANIFEST_ID = "\0" + VIRTUAL_MANIFEST_ID;
const VIRTUAL_PROJECT_CSS_ID = "virtual:frames-project.css";
const ACTIVITY_FILENAME = ".activity.json";

function readActivityFile(activityPath: string): LiveActivityEntry[] {
  if (!fs.existsSync(activityPath)) {
    return [];
  }
  try {
    const raw = JSON.parse(fs.readFileSync(activityPath, "utf8")) as unknown;
    const list = Array.isArray(raw) ? raw : [];
    const now = Date.now();
    return list.filter(
      (item): item is LiveActivityEntry =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as LiveActivityEntry).id === "string" &&
        typeof (item as LiveActivityEntry).expiresAt === "number" &&
        (item as LiveActivityEntry).expiresAt > now,
    );
  } catch {
    return [];
  }
}

export function framesVitePlugin(config: ResolvedFramesConfig): Plugin {
  const resolvedProjectCssId = path.join(config.projectRoot, "__frames_project__.css");
  const activityPath = path.join(config.framesDir, ACTIVITY_FILENAME);
  let server: ViteDevServer | null = null;
  let transientEntries: LiveActivityEntry[] = [];
  const perfEnabled = process.env.FRAMES_PERF === "1";
  const cssCompiles: CssCompileStats[] = [];
  const httpTimings: Array<{ url: string; ms: number; status: number }> = [];
  let lastCssCacheKey = "";
  const fileRevisions = new Map<string, number>();
  let helperRevision = 0;
  let pendingUpdateTimer: ReturnType<typeof setTimeout> | null = null;
  const framesDirPrefix = config.framesDir.endsWith(path.sep)
    ? config.framesDir
    : config.framesDir + path.sep;

  function isInsideFramesDir(absPath: string): boolean {
    return absPath === config.framesDir || absPath.startsWith(framesDirPrefix);
  }

  function isPageFile(absPath: string): string | null {
    if (!isInsideFramesDir(absPath) || !/\.(tsx|jsx)$/.test(absPath)) return null;
    const relPath = path.relative(config.framesDir, absPath).split(path.sep).join("/");
    if (relPath.split("/").some((seg) => seg.startsWith("_") || seg.startsWith("."))) {
      return null;
    }
    return relPath.replace(/\.(tsx|jsx)$/, "");
  }

  function isHelperFile(absPath: string): boolean {
    if (!isInsideFramesDir(absPath) || !/\.(tsx|jsx|ts|js)$/.test(absPath)) return false;
    const relPath = path.relative(config.framesDir, absPath).split(path.sep).join("/");
    return relPath.split("/").some((seg) => seg.startsWith("_"));
  }

  function getMergedActivities(): LiveActivityEntry[] {
    const now = Date.now();
    transientEntries = transientEntries.filter((e) => e.expiresAt > now);
    const byId = new Map<string, LiveActivityEntry>();
    for (const entry of transientEntries) byId.set(entry.id, entry);
    for (const entry of readActivityFile(activityPath)) byId.set(entry.id, entry);
    return Array.from(byId.values());
  }

  function broadcastActivities() {
    server?.ws.send({
      type: "custom",
      event: "frames:activity",
      data: { entries: getMergedActivities() },
    });
  }

  function markAutoPageEditing(pageId: string) {
    const now = Date.now();
    transientEntries = transientEntries.filter((e) => e.id !== `file:${pageId}`);
    transientEntries.push({
      id: `file:${pageId}`,
      pageId,
      scope: "page",
      label: "Editing",
      status: "editing",
      updatedAt: now,
      expiresAt: now + 3200,
    });
    broadcastActivities();
  }

  async function flushLiveUpdate() {
    if (!server) return;
    const nextCssKey = computeProjectCssCacheKey(config);
    if (nextCssKey !== lastCssCacheKey) {
      try {
        lastCssCacheKey = nextCssKey;
        const css = await compileProjectCss(config, resolvedProjectCssId, (stats) => {
          if (perfEnabled) cssCompiles.push(stats);
        });
        const cssMod = server.moduleGraph.getModuleById(resolvedProjectCssId);
        if (cssMod) server.moduleGraph.invalidateModule(cssMod);
        server.ws.send({ type: "custom", event: "frames:css-update", data: { css } });
      } catch {
        // ignore transient CSS errors during incomplete saves
      }
    }

    const manifestMod = server.moduleGraph.getModuleById(RESOLVED_MANIFEST_ID);
    if (manifestMod) server.moduleGraph.invalidateModule(manifestMod);

    const specs = buildManifestSpecs(config, fileRevisions, helperRevision);
    server.ws.send({ type: "custom", event: "frames:pages-update", data: specs });
  }

  function scheduleLiveUpdate() {
    if (pendingUpdateTimer) clearTimeout(pendingUpdateTimer);
    pendingUpdateTimer = setTimeout(() => {
      pendingUpdateTimer = null;
      void flushLiveUpdate();
    }, 25);
  }

  return {
    name: "frames-engine",
    enforce: "pre",

    handleHotUpdate(ctx) {
      if (ctx.file === activityPath) {
        broadcastActivities();
        return [];
      }
      if (!isInsideFramesDir(ctx.file)) return;
      if (/\.(tsx|jsx|ts|js)$/.test(ctx.file)) {
        for (const mod of ctx.modules) ctx.server.moduleGraph.invalidateModule(mod);
        fileRevisions.set(ctx.file, (fileRevisions.get(ctx.file) ?? 0) + 1);
        if (isHelperFile(ctx.file)) helperRevision += 1;
        const pageId = isPageFile(ctx.file);
        if (pageId) markAutoPageEditing(pageId);
        scheduleLiveUpdate();
      }
      return [];
    },

    transformIndexHtml(html, ctx) {
      if (ctx.originalUrl?.includes("capture=1")) {
        return html.replace("/ui/main.tsx", "/ui/capture-main.tsx");
      }
      return html;
    },

    configureServer(devServer) {
      server = devServer;
      devServer.watcher.add(config.framesDir);
      devServer.watcher.add(activityPath);

      devServer.middlewares.use("/__frames/activity", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ entries: getMergedActivities() }));
      });

      devServer.middlewares.use("/__frames/compile-error", async (req, res) => {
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
          const e = err as { message?: string; frame?: string; plugin?: string; loc?: { line?: number; column?: number } };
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
      });

      if (perfEnabled) {
        devServer.middlewares.use("/__frames/perf", (_req, res) => {
          res.setHeader("Content-Type", "application/json");
          const topRequests = [...httpTimings].sort((a, b) => b.ms - a.ms).slice(0, 15);
          res.end(JSON.stringify({ cssCompiles, totalRequests: httpTimings.length, topRequests }));
        });
        devServer.middlewares.use((req, res, next) => {
          const url = req.url ?? "";
          if (url.startsWith("/__frames/perf")) return next();
          const t0 = performance.now();
          res.once("finish", () => {
            httpTimings.push({
              url: url.slice(0, 120),
              ms: Number((performance.now() - t0).toFixed(2)),
              status: res.statusCode,
            });
          });
          next();
        });
      }

      const handleStructuralFsEvent = (changedPath: string) => {
        if (changedPath === activityPath) return broadcastActivities();
        if (!isInsideFramesDir(changedPath) || !/\.(tsx|jsx|ts|js)$/.test(changedPath)) return;
        fileRevisions.set(changedPath, (fileRevisions.get(changedPath) ?? 0) + 1);
        if (isHelperFile(changedPath)) helperRevision += 1;
        const pageId = isPageFile(changedPath);
        if (pageId && fs.existsSync(changedPath)) markAutoPageEditing(pageId);
        scheduleLiveUpdate();
      };

      devServer.watcher.on("add", handleStructuralFsEvent);
      devServer.watcher.on("unlink", handleStructuralFsEvent);
    },

    async resolveId(id, importer, options) {
      if (id === VIRTUAL_MANIFEST_ID) return RESOLVED_MANIFEST_ID;
      if (id === VIRTUAL_PROJECT_CSS_ID) return resolvedProjectCssId;
      if (
        importer &&
        importer.startsWith(config.projectRoot) &&
        !id.startsWith(".") &&
        !id.startsWith("/") &&
        !id.startsWith("\0") &&
        !id.startsWith("virtual:") &&
        id !== "react" &&
        !id.startsWith("react/") &&
        id !== "react-dom" &&
        !id.startsWith("react-dom/")
      ) {
        const direct = await this.resolve(id, importer, { ...options, skipSelf: true });
        if (direct) return direct;
        const resolveBaseFile = path.join(config.resolveFrom, "package.json");
        if (fs.existsSync(resolveBaseFile)) {
          const fromResolveDir = await this.resolve(id, resolveBaseFile, {
            ...options,
            skipSelf: true,
          });
          if (fromResolveDir) return fromResolveDir;
          try {
            return createRequire(resolveBaseFile).resolve(id);
          } catch {
            // fall through
          }
        }
        return null;
      }
      return null;
    },

    async load(id) {
      if (id === RESOLVED_MANIFEST_ID) {
        return generateManifestModule(config, fileRevisions, helperRevision);
      }
      if (id === resolvedProjectCssId) {
        lastCssCacheKey = computeProjectCssCacheKey(config);
        return await compileProjectCss(config, resolvedProjectCssId, (stats) => {
          if (perfEnabled) cssCompiles.push(stats);
        });
      }
      return null;
    },
  };
}
