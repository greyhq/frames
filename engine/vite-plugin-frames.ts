import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import postcss from "postcss";
import tailwindcssPostcss from "@tailwindcss/postcss";
import type { Plugin, ViteDevServer } from "vite";
import { discoverFrameFiles, findProvidersFile } from "./config.ts";
import type { ResolvedFramesConfig } from "./config.ts";
import type { LiveActivityEntry } from "./ui/types.ts";

const VIRTUAL_MANIFEST_ID = "virtual:frames-manifest";
const RESOLVED_MANIFEST_ID = "\0" + VIRTUAL_MANIFEST_ID;
const VIRTUAL_PROJECT_CSS_ID = "virtual:frames-project.css";
const ACTIVITY_FILENAME = ".activity.json";

function toViteFsPath(absPath: string): string {
  return "/@fs" + absPath.split(path.sep).join("/");
}

function toDisplayLabel(relPath: string): string {
  const withoutExt = relPath.replace(/\.(tsx|jsx)$/, "");
  const base = path.basename(withoutExt);
  return base
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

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

function generateManifestModule(config: ResolvedFramesConfig): string {
  const files = discoverFrameFiles(config.framesDir);
  const providersFile = findProvidersFile(config.framesDir);

  const pageEntries = files.map((absPath, index) => {
    const relPath = path.relative(config.framesDir, absPath).split(path.sep).join("/");
    const folder = path.dirname(relPath) === "." ? "" : path.dirname(relPath);
    const stat = fs.statSync(absPath);
    const id = relPath.replace(/\.(tsx|jsx)$/, "");
    return {
      varName: `page_${index}`,
      id,
      relPath,
      folder,
      fallbackTitle: toDisplayLabel(relPath),
      mtimeMs: stat.mtimeMs,
      importPath: toViteFsPath(absPath),
    };
  });

  const imports = pageEntries
    .map((entry) => `import * as ${entry.varName} from ${JSON.stringify(entry.importPath)};`)
    .join("\n");

  const providersImport = providersFile
    ? `import ProvidersComponent from ${JSON.stringify(toViteFsPath(providersFile))};`
    : "const ProvidersComponent = null;";

  const pagesArray = pageEntries
    .map(
      (entry) => `  {
    id: ${JSON.stringify(entry.id)},
    relPath: ${JSON.stringify(entry.relPath)},
    folder: ${JSON.stringify(entry.folder)},
    fallbackTitle: ${JSON.stringify(entry.fallbackTitle)},
    mtimeMs: ${entry.mtimeMs},
    module: ${entry.varName},
  }`,
    )
    .join(",\n");

  return `${imports}
${providersImport}

export const Providers = ProvidersComponent;

export const project = ${JSON.stringify({
    name: config.projectName,
    root: config.projectRoot,
    framesDir: config.framesDir,
    rootClassName: config.rootClassName,
    configFilePath: config.configFilePath,
  })};

export const pages = [
${pagesArray}
];
`;
}

function generateProjectCss(config: ResolvedFramesConfig): string {
  const lines: string[] = [];

  if (config.cssEntries.length > 0) {
    for (const cssPath of config.cssEntries) {
      lines.push(`@import ${JSON.stringify(cssPath)};`);
    }
  } else {
    // Resolve Frames's own bundled Tailwind CSS so even repos with no local node_modules work out of the box.
    let tailwindCssPath = "tailwindcss";
    try {
      const req = createRequire(import.meta.url);
      tailwindCssPath = req.resolve("tailwindcss/index.css");
    } catch {
      // fall back to bare specifier
    }
    lines.push(`@import ${JSON.stringify(tailwindCssPath)};`);
  }

  for (const sourceDir of config.tailwindSources) {
    lines.push(`@source ${JSON.stringify(sourceDir)};`);
  }

  return lines.join("\n") + "\n";
}

function extractTailwindTokenDigest(filePath: string): string {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const tokens = new Set<string>();
    // Extract quoted string & template literal contents (captures className="...", cn("..."), const cls = "...", etc.)
    // while ignoring plain JSX prose, comments, and whitespace-only edits.
    const stringRe = /(["'`])(?:\\.|(?!\1)[^\\])*\1/g;
    for (const match of content.matchAll(stringRe)) {
      const inner = match[0].slice(1, -1);
      for (const tok of inner.split(/\s+/)) {
        if (tok.length > 0 && tok.length <= 80 && !tok.includes("${")) {
          tokens.add(tok);
        }
      }
    }
    const sorted = Array.from(tokens).sort();
    return crypto.createHash("sha1").update(sorted.join(" ")).digest("hex");
  } catch {
    return "missing";
  }
}

function computeProjectCssCacheKey(config: ResolvedFramesConfig): string {
  const hash = crypto.createHash("sha1");
  hash.update("frames-css-v2\n");
  hash.update(config.projectRoot + "\n");
  hash.update(config.tailwindSources.join(",") + "\n");

  const allFrameFiles: string[] = [];
  if (fs.existsSync(config.framesDir)) {
    const walkAll = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkAll(full);
        else if (/\.(tsx|jsx|ts|js)$/.test(entry.name)) allFrameFiles.push(full);
      }
    };
    walkAll(config.framesDir);
  }

  const staticFilesToStat: string[] = [...config.cssEntries];
  if (config.configFilePath) {
    staticFilesToStat.push(config.configFilePath);
  }
  // Include sibling CSS files next to configured CSS entries (e.g. tokens.css imported by globals.css).
  for (const cssFile of config.cssEntries) {
    const dir = path.dirname(cssFile);
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (entry.endsWith(".css")) {
          staticFilesToStat.push(path.join(dir, entry));
        }
      }
    } catch {
      // ignore
    }
  }

  staticFilesToStat.sort();
  for (const file of staticFilesToStat) {
    try {
      const stat = fs.statSync(file);
      hash.update(`${file}:${stat.size}:${Math.trunc(stat.mtimeMs)}\n`);
    } catch {
      hash.update(`${file}:missing\n`);
    }
  }

  allFrameFiles.sort();
  for (const file of allFrameFiles) {
    hash.update(`frame:${file}:${extractTailwindTokenDigest(file)}\n`);
  }
  return hash.digest("hex");
}

function getCssCachePath(config: ResolvedFramesConfig): string {
  const projectHash = crypto
    .createHash("sha1")
    .update(config.projectRoot)
    .digest("hex")
    .slice(0, 12);
  return path.join(os.tmpdir(), "frames-css-cache", `${projectHash}.json`);
}

interface CssCompileStats {
  ms: number;
  cacheHit: boolean;
  bytes: number;
}

async function compileProjectCss(
  config: ResolvedFramesConfig,
  resolvedProjectCssId: string,
  onStats?: (stats: CssCompileStats) => void,
): Promise<string> {
  const t0 = performance.now();
  const cacheKey = computeProjectCssCacheKey(config);
  const cachePath = getCssCachePath(config);

  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
        key?: string;
        css?: string;
      };
      if (cached.key === cacheKey && typeof cached.css === "string") {
        onStats?.({
          ms: Number((performance.now() - t0).toFixed(2)),
          cacheHit: true,
          bytes: cached.css.length,
        });
        return cached.css;
      }
    } catch {
      // cache corrupt, recompile cleanly
    }
  }

  const rawCss = generateProjectCss(config);
  const result = await postcss([
    tailwindcssPostcss({
      base: config.framesDir,
    }),
  ]).process(rawCss, { from: resolvedProjectCssId });

  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(
      cachePath,
      JSON.stringify({ key: cacheKey, css: result.css }),
    );
  } catch {
    // non-fatal if tmp cache cannot be written
  }

  onStats?.({
    ms: Number((performance.now() - t0).toFixed(2)),
    cacheHit: false,
    bytes: result.css.length,
  });
  return result.css;
}

export function framesVitePlugin(config: ResolvedFramesConfig): Plugin {
  // PostCSS / Tailwind v4 passes CSS file IDs to Node fs APIs which reject `\0` null bytes.
  const resolvedProjectCssId = path.join(config.projectRoot, "__frames_project__.css");
  const activityPath = path.join(config.framesDir, ACTIVITY_FILENAME);
  let server: ViteDevServer | null = null;
  let transientEntries: LiveActivityEntry[] = [];
  const perfEnabled = process.env.FRAMES_PERF === "1";
  const cssCompiles: CssCompileStats[] = [];
  const httpTimings: Array<{ url: string; ms: number; status: number }> = [];
  let lastCssCacheKey = "";

  function getMergedActivities(): LiveActivityEntry[] {
    const now = Date.now();
    transientEntries = transientEntries.filter((e) => e.expiresAt > now);
    const fileEntries = readActivityFile(activityPath);
    const byId = new Map<string, LiveActivityEntry>();
    for (const entry of transientEntries) {
      byId.set(entry.id, entry);
    }
    for (const entry of fileEntries) {
      byId.set(entry.id, entry);
    }
    return Array.from(byId.values());
  }

  function broadcastActivities() {
    if (!server) {
      return;
    }
    server.ws.send({
      type: "custom",
      event: "frames:activity",
      data: {
        entries: getMergedActivities(),
      },
    });
  }

  function invalidateManifest() {
    if (!server) {
      return;
    }
    const mod = server.moduleGraph.getModuleById(RESOLVED_MANIFEST_ID);
    if (mod) {
      server.moduleGraph.invalidateModule(mod);
      void server.reloadModule(mod);
    } else {
      server.ws.send({ type: "full-reload" });
    }
  }

  return {
    name: "frames-engine",
    enforce: "pre",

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

      devServer.middlewares.use("/__frames/activity", (req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ entries: getMergedActivities() }));
      });

      if (perfEnabled) {
        devServer.middlewares.use("/__frames/perf", (_req, res) => {
          res.setHeader("Content-Type", "application/json");
          const topRequests = [...httpTimings]
            .sort((a, b) => b.ms - a.ms)
            .slice(0, 15);
          res.end(
            JSON.stringify({
              cssCompiles,
              totalRequests: httpTimings.length,
              topRequests,
            }),
          );
        });
        devServer.middlewares.use((req, res, next) => {
          const url = req.url ?? "";
          if (url.startsWith("/__frames/perf")) {
            next();
            return;
          }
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

      const isPageFile = (absPath: string): string | null => {
        if (!absPath.startsWith(config.framesDir) || !/\.(tsx|jsx)$/.test(absPath)) {
          return null;
        }
        const relPath = path.relative(config.framesDir, absPath).split(path.sep).join("/");
        if (relPath.split("/").some((seg) => seg.startsWith("_") || seg.startsWith("."))) {
          return null;
        }
        return relPath.replace(/\.(tsx|jsx)$/, "");
      };

      const markAutoPageEditing = (pageId: string) => {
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
      };

      const handleStructuralFsEvent = (changedPath: string) => {
        if (changedPath === activityPath) {
          broadcastActivities();
          return;
        }
        if (!changedPath.startsWith(config.framesDir)) {
          return;
        }
        if (/\.(tsx|jsx)$/.test(changedPath)) {
          const pageId = isPageFile(changedPath);
          if (pageId && fs.existsSync(changedPath)) {
            markAutoPageEditing(pageId);
          }
          invalidateManifest();
        }
      };

      const handleChangeEvent = (changedPath: string) => {
        if (changedPath === activityPath) {
          broadcastActivities();
          return;
        }
        if (changedPath.startsWith(config.framesDir) && /\.(tsx|jsx)$/.test(changedPath)) {
          const pageId = isPageFile(changedPath);
          if (pageId) {
            markAutoPageEditing(pageId);
          }
          // Only recompile Tailwind utilities if candidate class tokens actually changed.
          const nextCssKey = computeProjectCssCacheKey(config);
          if (nextCssKey !== lastCssCacheKey) {
            const cssMod = server?.moduleGraph.getModuleById(resolvedProjectCssId);
            if (cssMod && server) {
              server.moduleGraph.invalidateModule(cssMod);
              void server.reloadModule(cssMod);
            }
          }
        }
      };

      devServer.watcher.on("add", handleStructuralFsEvent);
      devServer.watcher.on("unlink", handleStructuralFsEvent);
      devServer.watcher.on("change", handleChangeEvent);
    },

    async resolveId(id, importer, options) {
      if (id === VIRTUAL_MANIFEST_ID) {
        return RESOLVED_MANIFEST_ID;
      }
      if (id === VIRTUAL_PROJECT_CSS_ID) {
        return resolvedProjectCssId;
      }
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
        const direct = await this.resolve(id, importer, {
          ...options,
          skipSelf: true,
        });
        if (direct) {
          return direct;
        }
        // Pure Node + Vite fallback for monorepo workspace packages symlinked inside
        // `config.resolveFrom/node_modules` (e.g. `apps/web/node_modules/@workspace/ui`).
        const resolveBaseFile = path.join(config.resolveFrom, "package.json");
        if (fs.existsSync(resolveBaseFile)) {
          const fromResolveDir = await this.resolve(id, resolveBaseFile, {
            ...options,
            skipSelf: true,
          });
          if (fromResolveDir) {
            return fromResolveDir;
          }
          try {
            const req = createRequire(resolveBaseFile);
            return req.resolve(id);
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
        return generateManifestModule(config);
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
