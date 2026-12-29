import fs from "node:fs";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import type { ResolvedFramesConfig } from "./config.ts";

const VIRTUAL_MANIFEST_ID = "virtual:frames-manifest";
const RESOLVED_MANIFEST_ID = "\0" + VIRTUAL_MANIFEST_ID;

const VIRTUAL_PROJECT_CSS_ID = "virtual:frames-project.css";

function discoverFrameFiles(framesDir: string): string[] {
  if (!fs.existsSync(framesDir)) {
    return [];
  }

  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(tsx|jsx)$/.test(entry.name) && !/\.test\.(tsx|jsx)$/.test(entry.name)) {
        files.push(fullPath);
      }
    }
  }

  walk(framesDir);
  files.sort((a, b) => a.localeCompare(b));
  return files;
}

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

function generateManifestModule(config: ResolvedFramesConfig): string {
  const files = discoverFrameFiles(config.framesDir);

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

if (import.meta.hot) {
  import.meta.hot.accept();
}
`;
}

function generateProjectCss(config: ResolvedFramesConfig): string {
  const lines: string[] = [];

  if (config.cssEntries.length > 0) {
    for (const cssPath of config.cssEntries) {
      lines.push(`@import ${JSON.stringify(cssPath)};`);
    }
  } else {
    lines.push(`@import "tailwindcss";`);
  }

  for (const sourceDir of config.tailwindSources) {
    lines.push(`@source ${JSON.stringify(sourceDir)};`);
  }

  return lines.join("\n") + "\n";
}

export function framesVitePlugin(config: ResolvedFramesConfig): Plugin {
  // PostCSS / Tailwind v4 passes CSS file IDs to Node fs APIs which reject `\0` null bytes.
  const resolvedProjectCssId = path.join(config.projectRoot, "__frames_project__.css");
  let server: ViteDevServer | null = null;

  function invalidateManifest() {
    if (!server) {
      return;
    }
    const mod = server.moduleGraph.getModuleById(RESOLVED_MANIFEST_ID);
    if (mod) {
      server.moduleGraph.invalidateModule(mod);
    }
    server.ws.send({ type: "full-reload" });
  }

  return {
    name: "frames-engine",
    enforce: "pre",

    configureServer(devServer) {
      server = devServer;
      devServer.watcher.add(config.framesDir);

      const handleFsEvent = (changedPath: string) => {
        if (!changedPath.startsWith(config.framesDir)) {
          return;
        }
        if (/\.(tsx|jsx)$/.test(changedPath)) {
          invalidateManifest();
        }
      };

      devServer.watcher.on("add", handleFsEvent);
      devServer.watcher.on("unlink", handleFsEvent);
    },

    async resolveId(id, importer, options) {
      if (id === VIRTUAL_MANIFEST_ID) {
        return RESOLVED_MANIFEST_ID;
      }
      if (id === VIRTUAL_PROJECT_CSS_ID) {
        return resolvedProjectCssId;
      }
      // In isolated monorepos (Bun / pnpm), workspace deps live in `apps/web/node_modules`
      // rather than `<root>/node_modules`. Fall back to resolving bare specifiers from
      // `config.resolveFrom` when imported from `.frames/`.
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
        try {
          const bunGlobal = (
            globalThis as {
              Bun?: { resolveSync?: (spec: string, from: string) => string };
            }
          ).Bun;
          if (bunGlobal?.resolveSync) {
            return bunGlobal.resolveSync(id, config.resolveFrom);
          }
          return null;
        } catch {
          return null;
        }
      }
      return null;
    },

    load(id) {
      if (id === RESOLVED_MANIFEST_ID) {
        return generateManifestModule(config);
      }
      if (id === resolvedProjectCssId) {
        return generateProjectCss(config);
      }
      return null;
    },
  };
}
