import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcssPostcss from "@tailwindcss/postcss";
import { resolveFramesConfig } from "./config.ts";
import { framesVitePlugin } from "./vite-plugin-frames.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const framesRepoRoot = path.resolve(__dirname, "..");

function parseArgs(argv: string[]) {
  let projectDir = process.cwd();
  let port = 0;
  let jsonMode = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) {
      port = Number.parseInt(argv[i + 1]!, 10) || 0;
      i += 1;
    } else if (arg === "--json") {
      jsonMode = true;
    } else if (arg && !arg.startsWith("-")) {
      projectDir = arg;
    }
  }

  return { projectDir, port, jsonMode };
}

/**
 * Resolves a package from the target project first (so we never end up with
 * duplicate React instances between Frames and the opened repo), falling back
 * to Frames's own dependencies.
 */
function resolvePackageDir(pkgName: string, projectRoot: string): string | null {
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

async function main() {
  const { projectDir, port: requestedPort, jsonMode } = parseArgs(
    process.argv.slice(2),
  );
  const port = requestedPort || (await findFreePort());
  const config = resolveFramesConfig(projectDir);

  const reactDir = resolvePackageDir("react", config.projectRoot);
  const reactDomDir = resolvePackageDir("react-dom", config.projectRoot);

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

  const server = await createServer({
    root: __dirname,
    configFile: false,
    logLevel: jsonMode ? "silent" : "info",
    clearScreen: false,
    plugins: [framesVitePlugin(config), react()],
    css: {
      postcss: {
        plugins: [
          tailwindcssPostcss({
            base: config.projectRoot,
          }),
        ],
      },
    },
    resolve: {
      alias: aliasEntries,
      dedupe: ["react", "react-dom"],
    },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: port !== 0,
      fs: {
        strict: false,
        allow: [framesRepoRoot, config.projectRoot],
      },
    },
    optimizeDeps: {
      // Ensure React is pre-bundled cleanly from the single resolved copy.
      include: ["react", "react-dom", "react-dom/client"],
    },
  });

  await server.listen();
  const address = server.httpServer?.address();
  const actualPort =
    address && typeof address === "object" ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}`;

  if (jsonMode) {
    process.stdout.write(
      JSON.stringify({
        event: "ready",
        url,
        port: actualPort,
        projectName: config.projectName,
        projectRoot: config.projectRoot,
        framesDir: config.framesDir,
      }) + "\n",
    );
  } else {
    console.log(`\n  Frames ready for ${config.projectName}`);
    console.log(`  Canvas:  ${url}`);
    console.log(`  Folder:  ${config.framesDir}\n`);
  }

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  console.error("[frames] failed to start engine:", error);
  process.exit(1);
});
