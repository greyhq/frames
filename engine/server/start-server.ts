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
  findProvidersFile,
  resolveFramesConfig,
} from "./config.ts";
import { framesVitePlugin } from "./vite-plugin.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDefaultRoots(): { engineRoot: string; framesRepoRoot: string } {
  // When bundled to `Contents/Resources/app/engine-runtime.mjs`, `__dirname` is `app/`.
  if (fs.existsSync(path.join(__dirname, "index.html"))) {
    return { engineRoot: __dirname, framesRepoRoot: path.resolve(__dirname, "..") };
  }
  const parentDir = path.resolve(__dirname, "..");
  if (fs.existsSync(path.join(parentDir, "index.html"))) {
    return { engineRoot: parentDir, framesRepoRoot: path.resolve(parentDir, "..") };
  }
  const bundledEngine = path.join(__dirname, "engine");
  if (fs.existsSync(path.join(bundledEngine, "index.html"))) {
    return { engineRoot: bundledEngine, framesRepoRoot: __dirname };
  }
  const repoRootFile = path.join(__dirname, "repo-root.txt");
  if (fs.existsSync(repoRootFile)) {
    const repoRoot = fs.readFileSync(repoRootFile, "utf8").trim();
    if (repoRoot && fs.existsSync(path.join(repoRoot, "engine", "index.html"))) {
      return { engineRoot: path.join(repoRoot, "engine"), framesRepoRoot: repoRoot };
    }
  }
  return { engineRoot: parentDir, framesRepoRoot: path.resolve(parentDir, "..") };
}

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
    if (!fs.existsSync(pkgJson)) continue;
    try {
      const resolved = createRequire(pkgJson).resolve(`${pkgName}/package.json`);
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
  const reactDomDir = resolvePackageDir("react-dom", config.projectRoot, framesRepoRoot);

  const aliasEntries: Array<{ find: string | RegExp; replacement: string }> = [
    ...config.aliases,
  ];
  if (reactDir) {
    aliasEntries.push({ find: /^react$/, replacement: reactDir });
    aliasEntries.push({ find: /^react\//, replacement: reactDir + path.sep });
  }
  if (reactDomDir) {
    aliasEntries.push({ find: /^react-dom$/, replacement: reactDomDir });
    aliasEntries.push({ find: /^react-dom\//, replacement: reactDomDir + path.sep });
  }

  const projectHash = crypto
    .createHash("sha1")
    .update([config.projectRoot, engineRoot, reactDir ?? "", reactDomDir ?? ""].join("\n"))
    .digest("hex")
    .slice(0, 12);
  const cacheDir = path.join(os.tmpdir(), "frames-vite-cache", projectHash);

  const server = await createServer({
    root: engineRoot,
    cacheDir,
    configFile: false,
    logLevel: options?.silent ? "silent" : "info",
    clearScreen: false,
    esbuild: { jsx: "automatic", sourcemap: false },
    css: { postcss: { plugins: [] } },
    plugins: [framesVitePlugin(config)],
    resolve: { alias: aliasEntries, dedupe: ["react", "react-dom"] },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: Boolean(options?.port),
      hmr: { overlay: false },
      warmup: { clientFiles: ["./ui/main.tsx", "./ui/app/frames-app.tsx"] },
      fs: { strict: false, allow: [framesRepoRoot, engineRoot, config.projectRoot] },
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
  const actualPort = address && typeof address === "object" ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}`;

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
