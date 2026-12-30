import fs from "node:fs";
import path from "node:path";
import {
  DESKTOP_DIR,
  resolveEngineRoot,
  resolveFramesRepoRoot,
} from "./paths.mjs";

let cachedRuntimePromise = null;

export function loadEngineRuntime() {
  if (!cachedRuntimePromise) {
    const bundledRuntime = path.join(DESKTOP_DIR, "engine-runtime.mjs");
    if (fs.existsSync(bundledRuntime)) {
      cachedRuntimePromise = import(bundledRuntime);
    } else {
      cachedRuntimePromise = import(path.join(resolveEngineRoot(), "runtime.ts"));
    }
  }
  return cachedRuntimePromise;
}

export async function startEngine(projectDir) {
  const tImport0 = Date.now();
  const runtime = await loadEngineRuntime();
  const tImport1 = Date.now();
  const started = await runtime.startFramesServer(projectDir, {
    silent: true,
    engineRoot: resolveEngineRoot(),
    framesRepoRoot: resolveFramesRepoRoot(),
  });
  const tListen1 = Date.now();
  return {
    ready: {
      url: started.url,
      port: started.port,
      projectName: started.projectName,
      projectRoot: started.projectRoot,
      framesDir: started.framesDir,
    },
    timings: {
      runtimeImportMs: tImport1 - tImport0,
      viteListenMs: tListen1 - tImport1,
      engineTotalMs: tListen1 - tImport0,
      engineReadyTs: tListen1,
    },
    stop: () => started.close(),
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
