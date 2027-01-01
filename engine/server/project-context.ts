import fs from "node:fs";
import path from "node:path";
import {
  discoverFrameFiles,
  ensureGitExcluded,
  findProvidersFile,
  resolveFramesConfig,
} from "./config.ts";
import { validateFrameDefinitions, validatePageId } from "../ui/canvas/validate.ts";
import type { NamingIssue } from "../ui/canvas/validate.ts";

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
    const relPath = path.relative(config.framesDir, full).split(path.sep).join("/");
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
        if (!subpath.startsWith("./components/") || subpath.endsWith(".css")) continue;
        if (subpath === "./components/*" && typeof target === "string") {
          const targetDir = path.resolve(pkgDir, target.replace(/\/\*.*$/, ""));
          if (fs.existsSync(targetDir)) {
            for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
              if (
                entry.isFile() &&
                /\.(tsx|ts)$/.test(entry.name) &&
                !entry.name.endsWith(".test.tsx")
              ) {
                specs.add(`${pkgName}/components/${entry.name.replace(/\.(tsx|ts)$/, "")}`);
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

function parsePageMetaFromSource(filePath: string) {
  try {
    const src = fs.readFileSync(filePath, "utf8");
    const title = src.match(/export\s+const\s+title\s*=\s*["'`]([^"'`]+)["'`]/)?.[1] ?? null;
    const frames: Array<{ id: string; title: string | null }> = [];
    const framesBlock = src.match(/export\s+const\s+(?:frames|boards)\s*=\s*\[([\s\S]*?)\];/);
    if (framesBlock?.[1]) {
      const idRegex = /id\s*:\s*["'`]([^"'`]+)["'`](?:[\s\S]{0,180}?title\s*:\s*["'`]([^"'`]+)["'`])?/g;
      for (const m of framesBlock[1].matchAll(idRegex)) {
        if (m[1]) frames.push({ id: m[1], title: m[2] ?? null });
      }
    }
    return { title, frames };
  } catch {
    return { title: null, frames: [] };
  }
}

export interface FramesContextOptions {
  pageId?: string;
  compact?: boolean;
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
  uiComponents?: string[];
  namingIssues?: NamingIssue[];
  conventions?: {
    naming: string;
    sharedHelpers: string;
    providersWrapper: string;
    blockHighlightAttr: string;
  };
  commands: {
    screenshot: string;
    screenshotBatch: string;
    screenshotBlock: string;
    inspect: string;
  };
}

export function getFramesContext(
  projectDir: string,
  options: FramesContextOptions = {},
): FramesContextResult {
  const config = resolveFramesConfig(projectDir);
  const files = discoverFrameFiles(config.framesDir);
  const allPages = files.map((full) => {
    const relPath = path.relative(config.framesDir, full).split(path.sep).join("/");
    const id = relPath.replace(/\.(tsx|jsx)$/, "");
    const meta = parsePageMetaFromSource(full);
    return { id, relPath, title: meta.title, frames: meta.frames };
  });
  const pages = options.pageId
    ? allPages.filter((p) => p.id === options.pageId)
    : allPages;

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

  const compact = Boolean(options.compact);
  return {
    projectName: config.projectName,
    projectRoot: config.projectRoot,
    framesDir: config.framesDir,
    rootClassName: config.rootClassName,
    hasProviders: findProvidersFile(config.framesDir) !== null,
    pages,
    sharedFiles: listSharedFrameFiles(config.framesDir),
    ...(!compact ? { uiComponents: discoverUiComponentSpecifiers(config.projectRoot) } : {}),
    ...(namingIssues.length > 0 ? { namingIssues } : {}),
    ...(!compact
      ? {
          conventions: {
            naming: "Use unique kebab-case IDs for page filenames (.frames/<kebab-case>.tsx), frame.id, and data-frame-block (enforced by frames screenshot/inspect).",
            sharedHelpers: "Put reusable exploration components/fixtures in .frames/_components/ or _-prefixed files (ignored by page switcher).",
            providersWrapper: "Optional .frames/_providers.tsx default export automatically wraps every frame.",
            blockHighlightAttr: 'Add data-frame-block="<kebab-case-id>" on sections for HMR glow, close-up --block captures, and frames inspect.',
          },
        }
      : {}),
    commands: {
      screenshot: `frames screenshot ${config.projectRoot} --page <pageId> --frame <frameId> --theme light -o /tmp/frame.png`,
      screenshotBatch: `frames screenshot ${config.projectRoot} --page <pageId> --frames <id1,id2> --themes light,dark --sheet /tmp/sheet.png`,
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
