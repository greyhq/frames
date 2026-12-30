import { app, BrowserWindow, nativeTheme } from "electron";
import fs from "node:fs";
import path from "node:path";
import { sleep, startEngine } from "../lib/engine-bridge.mjs";
import { getPreloadPath } from "../lib/paths.mjs";
import { INTERACTIVE_PERF_SCRIPT } from "./perf-scripts.mjs";

export async function runPerfMode(cli, prestartedEnginePromise, appReadyTs, mainEntryTs) {
  nativeTheme.themeSource = "light";
  const projectDir = cli.projectDir ?? process.cwd();
  let engine = null;
  try {
    engine = prestartedEnginePromise
      ? await prestartedEnginePromise
      : await startEngine(projectDir);

    const winCreateTs = Date.now();
    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      show: false,
      paintWhenInitiallyHidden: true,
      backgroundColor: "#ececee",
      webPreferences: {
        preload: getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: true,
      },
    });

    const consoleErrors = [];
    win.webContents.on("console-message", (event) => {
      if (event.level === "error") consoleErrors.push(event.message);
    });

    let domReadyTs = 0;
    win.webContents.once("dom-ready", () => {
      domReadyTs = Date.now();
    });

    win.webContents.setFrameRate(120);
    const loadStartTs = Date.now();
    await win.loadURL(engine.ready.url);

    let firstArtboardTs = 0;
    for (let i = 0; i < 200; i += 1) {
      const ready = await win.webContents.executeJavaScript(
        `Boolean(document.querySelector('[data-slot="switch"]') && window.__frames)`,
      );
      if (ready) {
        firstArtboardTs = Date.now();
        break;
      }
      await sleep(15);
    }
    if (!firstArtboardTs) {
      throw new Error(
        `Timed out waiting for first artboard. Errors: ${consoleErrors.join(" | ")}`,
      );
    }

    await win.webContents.executeJavaScript(`document.fonts?.ready`);
    const fontsReadyTs = Date.now();
    const interactive = await win.webContents.executeJavaScript(INTERACTIVE_PERF_SCRIPT);

    let hmrEditMs = null;
    const sampleFile = path.join(engine.ready.framesDir, "screener-exploration.tsx");
    if (fs.existsSync(sampleFile)) {
      const original = fs.readFileSync(sampleFile, "utf8");
      const marker = `frames-perf-${Date.now()}`;
      if (original.includes("Live Grey Components")) {
        try {
          const edited = original.replace(
            "Live Grey Components",
            `Live Grey Components ${marker}`,
          );
          const tEdit0 = Date.now();
          fs.writeFileSync(sampleFile, edited);
          for (let i = 0; i < 150; i += 1) {
            const seen = await win.webContents.executeJavaScript(
              `document.body.textContent?.includes(${JSON.stringify(marker)}) ?? false`,
            );
            if (seen) {
              hmrEditMs = Date.now() - tEdit0;
              break;
            }
            await sleep(10);
          }
        } finally {
          fs.writeFileSync(sampleFile, original);
          await sleep(120);
        }
      }
    }

    let serverPerf = null;
    try {
      const resp = await fetch(`${engine.ready.url}/__frames/perf`);
      if (resp.ok) serverPerf = await resp.json();
    } catch {
      // ignore
    }

    const report = {
      ok: consoleErrors.length === 0,
      consoleErrorCount: consoleErrors.length,
      consoleErrors,
      startup: {
        spawnToMainEntryMs: mainEntryTs - cli.spawnTs,
        mainToAppReadyMs: appReadyTs - mainEntryTs,
        runtimeImportMs: engine.timings.runtimeImportMs,
        viteListenMs: engine.timings.viteListenMs,
        engineTotalMs: engine.timings.engineTotalMs,
        winCreateToLoadStartMs: loadStartTs - winCreateTs,
        loadUrlToDomReadyMs: domReadyTs ? domReadyTs - loadStartTs : null,
        loadUrlToFirstArtboardMs: firstArtboardTs - loadStartTs,
        firstArtboardToFontsMs: fontsReadyTs - firstArtboardTs,
        totalStartupMs: firstArtboardTs - cli.spawnTs,
      },
      hmrEditMs,
      interactive,
      serverPerf,
    };

    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    win.destroy();
    await engine.stop();
    app.exit(report.ok ? 0 : 1);
  } catch (err) {
    if (engine) await engine.stop();
    process.stderr.write(`[frames perf] ${err.message}\n`);
    app.exit(1);
  }
}
