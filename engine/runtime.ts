import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import {
  discoverFrameFiles,
  ensureGitExcluded,
  findProvidersFile,
  resolveFramesConfig,
} from "./config.ts";
import { framesVitePlugin } from "./vite-plugin-frames.ts";
import { validateFrameDefinitions, validatePageId } from "./ui/validate.ts";
import type { NamingIssue } from "./ui/validate.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDefaultRoots(): { engineRoot: string; framesRepoRoot: string } {
  if (fs.existsSync(path.join(__dirname, "index.html"))) {
    return {
      engineRoot: __dirname,
      framesRepoRoot: path.resolve(__dirname, ".."),
    };
  }
  const bundledEngine = path.join(__dirname, "engine");
  if (fs.existsSync(path.join(bundledEngine, "index.html"))) {
    return {
      engineRoot: bundledEngine,
      framesRepoRoot: __dirname,
    };
  }
  const repoRootFile = path.join(__dirname, "repo-root.txt");
  if (fs.existsSync(repoRootFile)) {
    const repoRoot = fs.readFileSync(repoRootFile, "utf8").trim();
    if (repoRoot && fs.existsSync(path.join(repoRoot, "engine", "index.html"))) {
      return {
        engineRoot: path.join(repoRoot, "engine"),
        framesRepoRoot: repoRoot,
      };
    }
  }
  return {
    engineRoot: __dirname,
    framesRepoRoot: path.resolve(__dirname, ".."),
  };
}

const STARTER_EXPLORATION = `export const title = "Getting started";

export const frames = [
  {
    id: "welcome",
    title: "Starter frame",
    note: "Import your real components from this repo and render variations side by side.",
    width: 960,
    padding: 40,
    render: () => (
      <div className="flex flex-col gap-4">
        <div data-frame-block="header" className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold">Ready in .frames/</h1>
            <p className="text-sm opacity-70">
              Edit this file or add new .tsx files to explore UI with your project’s real components.
            </p>
          </div>
        </div>
      </div>
    ),
  },
];
`;

/**
 * Resolves a package from the target project first (so we never end up with
 * duplicate React instances between Frames and the opened repo), falling back
 * to Frames's own dependencies.
 */
function resolvePackageDir(
  pkgName: string,
  projectRoot: string,
  framesRepoRoot: string,
): string | null {
  const candidates = [
    path.join(projectRoot, "package.json"),
    path.join(projectRoot, "apps", "web", "package.json"),
    path.join(projectRoot, "packages", "ui", "package.json"),
    path.join(framesRepoRoot, "package.json"),
  ];

  for (const pkgJson of candidates) {
    if (!fs.existsSync(pkgJson)) {
      continue;
    }
    try {
      const req = createRequire(pkgJson);
      const resolved = req.resolve(`${pkgName}/package.json`);
      return path.dirname(resolved);
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function findFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export interface ListedPagesResult {
  projectName: string;
  projectRoot: string;
  framesDir: string;
  pages: Array<{ id: string; relPath: string; folder: string }>;
}

export function listFramesPages(projectDir: string): ListedPagesResult {
  const config = resolveFramesConfig(projectDir);
  const files = discoverFrameFiles(config.framesDir);
  const pages = files.map((full) => {
    const relPath = path
      .relative(config.framesDir, full)
      .split(path.sep)
      .join("/");
    const folder = path.dirname(relPath) === "." ? "" : path.dirname(relPath);
    return {
      id: relPath.replace(/\.(tsx|jsx)$/, ""),
      relPath,
      folder,
    };
  });

  return {
    projectName: config.projectName,
    projectRoot: config.projectRoot,
    framesDir: config.framesDir,
    pages,
  };
}

function discoverUiComponentSpecifiers(projectRoot: string): string[] {
  const specs = new Set<string>();

  // 1. Monorepo UI package exports (e.g. `packages/ui/package.json`)
  const uiPkgCandidates = [
    path.join(projectRoot, "packages", "ui", "package.json"),
    path.join(projectRoot, "packages", "design-system", "package.json"),
  ];
  for (const pkgPath of uiPkgCandidates) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        name?: string;
        exports?: Record<string, string | Record<string, string>>;
      };
      const pkgName = pkg.name;
      if (!pkgName || !pkg.exports) continue;
      const pkgDir = path.dirname(pkgPath);

      for (const [subpath, target] of Object.entries(pkg.exports)) {
        if (!subpath.startsWith("./components/")) continue;
        if (subpath.endsWith(".css")) continue;
        if (subpath === "./components/*" && typeof target === "string") {
          const targetDir = path.resolve(pkgDir, target.replace(/\/\*.*$/, ""));
          if (fs.existsSync(targetDir)) {
            for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
              if (entry.isFile() && /\.(tsx|ts)$/.test(entry.name) && !entry.name.endsWith(".test.tsx")) {
                const stem = entry.name.replace(/\.(tsx|ts)$/, "");
                specs.add(`${pkgName}/components/${stem}`);
              }
            }
          }
        } else if (!subpath.includes("*")) {
          specs.add(`${pkgName}/${subpath.slice(2)}`);
        }
      }
    } catch {
      // ignore invalid package.json
    }
  }

  // 2. Standard app `components/ui` directory (shadcn / single-app repos)
  const localUiDirs = [
    { dir: path.join(projectRoot, "src", "components", "ui"), prefix: "@/components/ui/" },
    { dir: path.join(projectRoot, "components", "ui"), prefix: "@/components/ui/" },
    { dir: path.join(projectRoot, "apps", "web", "src", "components", "ui"), prefix: "@/components/ui/" },
  ];
  for (const { dir, prefix } of localUiDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isFile() && /\.(tsx|ts)$/.test(entry.name) && !entry.name.endsWith(".test.tsx")) {
          specs.add(`${prefix}${entry.name.replace(/\.(tsx|ts)$/, "")}`);
        }
      }
    } catch {
      // ignore
    }
  }

  return Array.from(specs).sort((a, b) => a.localeCompare(b));
}

function listSharedFrameFiles(framesDir: string): string[] {
  if (!fs.existsSync(framesDir)) return [];
  const shared: string[] = [];

  function walk(dir: string, insideShared: boolean): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      const isShared = insideShared || entry.name.startsWith("_");
      if (entry.isDirectory()) {
        walk(full, isShared);
      } else if (isShared && /\.(tsx|ts|jsx|js)$/.test(entry.name)) {
        shared.push(path.relative(framesDir, full).split(path.sep).join("/"));
      }
    }
  }

  walk(framesDir, false);
  shared.sort((a, b) => a.localeCompare(b));
  return shared;
}

function parsePageMetaFromSource(filePath: string): {
  title: string | null;
  frames: Array<{ id: string; title: string | null }>;
} {
  try {
    const src = fs.readFileSync(filePath, "utf8");
    const titleMatch = src.match(/export\s+const\s+title\s*=\s*["'`]([^"'`]+)["'`]/);
    const title = titleMatch?.[1] ?? null;

    const frames: Array<{ id: string; title: string | null }> = [];
    const framesBlock = src.match(/export\s+const\s+(?:frames|boards)\s*=\s*\[([\s\S]*?)\];/);
    if (framesBlock?.[1]) {
      const idRegex = /id\s*:\s*["'`]([^"'`]+)["'`](?:[\s\S]{0,180}?title\s*:\s*["'`]([^"'`]+)["'`])?/g;
      for (const m of framesBlock[1].matchAll(idRegex)) {
        if (m[1]) {
          frames.push({ id: m[1], title: m[2] ?? null });
        }
      }
    }
    return { title, frames };
  } catch {
    return { title: null, frames: [] };
  }
}

export interface FramesContextResult {
  projectName: string;
  projectRoot: string;
  framesDir: string;
  rootClassName: string;
  hasProviders: boolean;
  pages: Array<{
    id: string;
    relPath: string;
    title: string | null;
    frames: Array<{ id: string; title: string | null }>;
  }>;
  sharedFiles: string[];
  uiComponents: string[];
  namingIssues?: NamingIssue[];
  conventions: {
    naming: string;
    sharedHelpers: string;
    providersWrapper: string;
    blockHighlightAttr: string;
  };
  commands: {
    screenshot: string;
    screenshotBlock: string;
    inspect: string;
  };
}

export function getFramesContext(projectDir: string): FramesContextResult {
  const config = resolveFramesConfig(projectDir);
  const files = discoverFrameFiles(config.framesDir);
  const pages = files.map((full) => {
    const relPath = path.relative(config.framesDir, full).split(path.sep).join("/");
    const id = relPath.replace(/\.(tsx|jsx)$/, "");
    const meta = parsePageMetaFromSource(full);
    return {
      id,
      relPath,
      title: meta.title,
      frames: meta.frames,
    };
  });

  const namingIssues: NamingIssue[] = [];
  for (const page of pages) {
    namingIssues.push(...validatePageId(page.id));
    if (page.frames.length > 0) {
      namingIssues.push(
        ...validateFrameDefinitions(
          page.frames.map((f) => ({ id: f.id, title: f.title ?? f.id })),
          page.id,
        ),
      );
    }
  }

  return {
    projectName: config.projectName,
    projectRoot: config.projectRoot,
    framesDir: config.framesDir,
    rootClassName: config.rootClassName,
    hasProviders: findProvidersFile(config.framesDir) !== null,
    pages,
    sharedFiles: listSharedFrameFiles(config.framesDir),
    uiComponents: discoverUiComponentSpecifiers(config.projectRoot),
    ...(namingIssues.length > 0 ? { namingIssues } : {}),
    conventions: {
      naming: "Use unique kebab-case IDs for page filenames (.frames/<kebab-case>.tsx), frame.id, and data-frame-block (enforced by frames screenshot/inspect).",
      sharedHelpers: "Put reusable exploration components/fixtures in .frames/_components/ or _-prefixed files (ignored by page switcher).",
      providersWrapper: "Optional .frames/_providers.tsx default export automatically wraps every frame.",
      blockHighlightAttr: 'Add data-frame-block="<kebab-case-id>" on sections for HMR glow, close-up --block captures, and frames inspect.',
    },
    commands: {
      screenshot: `frames screenshot ${config.projectRoot} --page <pageId> --frame <frameId> --theme light -o /tmp/frame.png`,
      screenshotBlock: `frames screenshot ${config.projectRoot} --page <pageId> --frame <frameId> --block <blockId> --theme light -o /tmp/block.png`,
      inspect: `frames inspect ${config.projectRoot} --page <pageId> --frame <frameId> --theme light`,
    },
  };
}

export interface InitProjectResult {
  ok: true;
  projectName: string;
  projectRoot: string;
  framesDir: string;
  addedToGitExclude: boolean;
  createdExample: string | null;
  cssEntries: string[];
}

export function initFramesProject(projectDir: string): InitProjectResult {
  const projectRoot = path.resolve(projectDir);
  const preliminaryFramesDir = path.join(projectRoot, ".frames");
  const addedToGitExclude = ensureGitExcluded(projectRoot, preliminaryFramesDir);
  const config = resolveFramesConfig(projectRoot);
  const existing = listFramesPages(projectRoot);

  let createdExample: string | null = null;
  if (existing.pages.length === 0) {
    const examplePath = path.join(config.framesDir, "example.tsx");
    fs.writeFileSync(examplePath, STARTER_EXPLORATION);
    createdExample = examplePath;
  }

  return {
    ok: true,
    projectName: config.projectName,
    projectRoot: config.projectRoot,
    framesDir: config.framesDir,
    addedToGitExclude,
    createdExample,
    cssEntries: config.cssEntries,
  };
}

export interface ActivityUpdateOptions {
  pageId?: string;
  frameId?: string;
  blockId?: string;
  label?: string;
  ttlSeconds?: number;
}

export function updateFramesActivity(
  projectDir: string,
  action: "start" | "clear",
  opts: ActivityUpdateOptions = {},
): { ok: true; count: number } {
  const config = resolveFramesConfig(projectDir);
  const activityPath = path.join(config.framesDir, ".activity.json");
  fs.mkdirSync(config.framesDir, { recursive: true });

  let entries: Array<Record<string, unknown>> = [];
  if (fs.existsSync(activityPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(activityPath, "utf8"));
      if (Array.isArray(parsed)) {
        entries = parsed;
      }
    } catch {
      entries = [];
    }
  }

  const now = Date.now();
  entries = entries.filter(
    (e) => typeof e.expiresAt === "number" && e.expiresAt > now,
  );

  const { pageId, frameId, blockId, label, ttlSeconds = 30 } = opts;
  const entryId = [pageId ?? "*", frameId ?? "*", blockId ?? "*"].join(":");

  if (action === "start") {
    entries = entries.filter((e) => e.id !== entryId);
    entries.push({
      id: entryId,
      ...(pageId ? { pageId } : {}),
      ...(frameId ? { frameId } : {}),
      ...(blockId ? { blockId } : {}),
      ...(label ? { label } : {}),
      status: "editing",
      updatedAt: now,
      expiresAt: now + Math.max(1, ttlSeconds) * 1000,
    });
  } else {
    entries = entries.filter((e) => {
      if (!pageId && !frameId && !blockId) {
        return false;
      }
      if (pageId && e.pageId !== pageId) return true;
      if (frameId && e.frameId !== frameId) return true;
      if (blockId && e.blockId !== blockId) return true;
      return false;
    });
  }

  fs.writeFileSync(activityPath, JSON.stringify(entries, null, 2) + "\n");
  return { ok: true, count: entries.length };
}

export interface ParsedFramesHookTarget {
  projectRoot: string;
  pageId: string;
}

/**
 * Extracts `{ projectRoot, pageId }` from a raw file path or an agent hook JSON payload
 * (e.g. Claude Code / OpenCode / Antigravity `PreToolUse` / `PostToolUse` stdin JSON).
 * Returns null for non-`.frames/` paths, `_`-prefixed helpers, or non-TSX/JSX files.
 */
export function parseFramesHookInput(
  rawInput: string,
): ParsedFramesHookTarget | null {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return null;
  }

  let candidatePath: string | null = null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const toolInput =
        parsed.tool_input && typeof parsed.tool_input === "object"
          ? (parsed.tool_input as Record<string, unknown>)
          : parsed.input && typeof parsed.input === "object"
            ? (parsed.input as Record<string, unknown>)
            : parsed;
      for (const key of ["file_path", "filePath", "path", "Path", "target_file"]) {
        const val = toolInput[key];
        if (typeof val === "string" && val.length > 0) {
          candidatePath = val;
          break;
        }
      }
    } catch {
      return null;
    }
  } else {
    candidatePath = trimmed;
  }

  if (!candidatePath) {
    return null;
  }

  const normalized = candidatePath.replace(/\\/g, "/");
  const marker = "/.frames/";
  const idx = normalized.lastIndexOf(marker);
  if (idx === -1) {
    return null;
  }

  const projectRoot = normalized.slice(0, idx) || "/";
  const rel = normalized.slice(idx + marker.length);
  if (!/\.(tsx|jsx)$/.test(rel)) {
    return null;
  }
  if (rel.split("/").some((seg) => seg.startsWith("_") || seg.startsWith("."))) {
    return null;
  }

  return {
    projectRoot,
    pageId: rel.replace(/\.(tsx|jsx)$/, ""),
  };
}

export function runFramesHook(
  phase: "pre" | "post",
  rawInput: string,
): { matched: boolean; projectRoot?: string; pageId?: string } {
  const target = parseFramesHookInput(rawInput);
  if (!target) {
    return { matched: false };
  }
  updateFramesActivity(target.projectRoot, phase === "pre" ? "start" : "clear", {
    pageId: target.pageId,
    label: phase === "pre" ? "Editing…" : undefined,
    ttlSeconds: 20,
  });
  return {
    matched: true,
    projectRoot: target.projectRoot,
    pageId: target.pageId,
  };
}

export interface StartedFramesServer {
  server: ViteDevServer;
  url: string;
  port: number;
  projectName: string;
  projectRoot: string;
  framesDir: string;
  close: () => Promise<void>;
}

export async function startFramesServer(
  projectDir: string,
  options?: {
    port?: number;
    silent?: boolean;
    engineRoot?: string;
    framesRepoRoot?: string;
  },
): Promise<StartedFramesServer> {
  const defaults = resolveDefaultRoots();
  const engineRoot = options?.engineRoot ?? defaults.engineRoot;
  const framesRepoRoot = options?.framesRepoRoot ?? defaults.framesRepoRoot;
  const config = resolveFramesConfig(projectDir);
  const port = options?.port || (await findFreePort());

  const reactDir = resolvePackageDir("react", config.projectRoot, framesRepoRoot);
  const reactDomDir = resolvePackageDir(
    "react-dom",
    config.projectRoot,
    framesRepoRoot,
  );

  const aliasEntries: Array<{ find: string | RegExp; replacement: string }> = [
    ...config.aliases,
  ];
  if (reactDir) {
    aliasEntries.push({ find: /^react$/, replacement: reactDir });
    aliasEntries.push({ find: /^react\//, replacement: reactDir + path.sep });
  }
  if (reactDomDir) {
    aliasEntries.push({ find: /^react-dom$/, replacement: reactDomDir });
    aliasEntries.push({
      find: /^react-dom\//,
      replacement: reactDomDir + path.sep,
    });
  }

  const projectHash = crypto
    .createHash("sha1")
    .update(
      [config.projectRoot, engineRoot, reactDir ?? "", reactDomDir ?? ""].join("\n"),
    )
    .digest("hex")
    .slice(0, 12);
  const cacheDir = path.join(os.tmpdir(), "frames-vite-cache", projectHash);

  const server = await createServer({
    root: engineRoot,
    cacheDir,
    configFile: false,
    logLevel: options?.silent ? "silent" : "info",
    clearScreen: false,
    esbuild: {
      jsx: "automatic",
      sourcemap: false,
    },
    css: {
      postcss: {
        plugins: [],
      },
    },
    plugins: [framesVitePlugin(config)],
    resolve: {
      alias: aliasEntries,
      dedupe: ["react", "react-dom"],
    },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: Boolean(options?.port),
      hmr: {
        overlay: false,
      },
      warmup: {
        clientFiles: ["./ui/main.tsx", "./ui/frames-app.tsx"],
      },
      fs: {
        strict: false,
        allow: [framesRepoRoot, engineRoot, config.projectRoot],
      },
    },
    optimizeDeps: {
      entries: [
        "./ui/main.tsx",
        "./ui/capture-main.tsx",
        ...discoverFrameFiles(config.framesDir),
        ...(findProvidersFile(config.framesDir)
          ? [findProvidersFile(config.framesDir)!]
          : []),
      ],
      include: ["react", "react-dom", "react-dom/client", "motion/react"],
      holdUntilCrawlEnd: true,
    },
  });

  await server.listen();
  const address = server.httpServer?.address();
  const actualPort =
    address && typeof address === "object" ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}`;

  // Warm the virtual manifest in the background during Electron BrowserWindow creation
  // without contending with the initial HTML/main.tsx fetch.
  void server.warmupRequest("/@id/__x00__virtual:frames-manifest");

  return {
    server,
    url,
    port: actualPort,
    projectName: config.projectName,
    projectRoot: config.projectRoot,
    framesDir: config.framesDir,
    close: async () => {
      await server.close();
    },
  };
}
