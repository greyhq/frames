import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { createWarmCaptureService } from "../lib/capture-service.mjs";
import { parseCliArgs } from "../lib/cli-args.mjs";
import { copyFramePngToClipboard } from "../lib/clipboard-capture.mjs";
import { sleep, startEngine } from "../lib/engine-bridge.mjs";
import { logEvent } from "../lib/logger.mjs";
import {
  DESKTOP_DIR,
  getPreloadPath,
  readLastProject,
  resolveFramesRepoRoot,
  writeLastProject,
} from "../lib/paths.mjs";
import { resolveGithubRepo } from "../lib/updater.mjs";
import { installApplicationMenu } from "./app-menu.mjs";
import { createAppUpdater } from "./app-updates.mjs";

export async function runDesktopAppMode(cli, prestartedEnginePromise, pendingOpen) {
  let activeEngine = null;
  let activeCaptureService = null;
  let activeProjectRoot = null;
  let activeFramesDir = null;
  let mainWindow = null;

  const repoRoot = resolveFramesRepoRoot();
  const githubRepo = resolveGithubRepo(DESKTOP_DIR, repoRoot);
  const currentVersion = app.getVersion();

  const sendCommand = (command) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("frames:command", command);
    }
  };

  const sendUpdateStatus = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("frames:update-status", payload);
    }
  };

  const stopActiveEngine = async () => {
    if (activeCaptureService) {
      await activeCaptureService.close();
      activeCaptureService = null;
    }
    if (activeEngine) {
      await activeEngine.stop();
      activeEngine = null;
    }
  };

  const updater = createAppUpdater({
    githubRepo,
    currentVersion,
    getMainWindow: () => mainWindow,
    sendUpdateStatus,
    stopActiveEngine,
  });

  async function attachStartedEngine(started) {
    if (activeCaptureService) {
      await activeCaptureService.close();
      activeCaptureService = null;
    }
    if (activeEngine && activeEngine !== started) {
      await activeEngine.stop();
    }
    activeEngine = started;
    activeProjectRoot = started.ready.projectRoot;
    activeFramesDir = started.ready.framesDir;
    writeLastProject(activeProjectRoot);
    logEvent("info", "desktop.engine.attached", {
      project: activeProjectRoot,
      url: started.ready.url,
      version: currentVersion,
    });
    activeCaptureService = createWarmCaptureService({
      engineUrl: started.ready.url,
      projectRoot: activeProjectRoot,
    });

    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(started.ready.url);
    }
  }

  function focusMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }

  async function openProject(dirPath) {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return;
    if (activeProjectRoot === resolved && activeEngine) {
      focusMainWindow();
      return;
    }
    await stopActiveEngine();
    const started = await startEngine(resolved);
    await attachStartedEngine(started);
    focusMainWindow();
  }

  async function promptForProjectFolder() {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: "Open Project in Frames",
      message: "Choose a repository folder to explore designs in.",
      properties: ["openDirectory"],
    });
    if (!result.canceled && result.filePaths[0]) {
      await openProject(result.filePaths[0]);
      return result.filePaths[0];
    }
    return null;
  }

  ipcMain.handle("frames:open-project-dialog", () => promptForProjectFolder());
  ipcMain.handle("frames:open-project-path", (_e, dirPath) => openProject(dirPath));
  ipcMain.handle("frames:check-for-updates", () => updater.runUpdateCheck({ interactive: true }));
  ipcMain.handle("frames:install-update", () => updater.installAvailableUpdate());
  ipcMain.handle("frames:copy-text", async (_e, text) => {
    if (typeof text === "string") {
      await clipboard.writeText(text);
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle("frames:copy-frame-png", (_e, opts) =>
    activeCaptureService
      ? activeCaptureService.copyFramePng(opts)
      : copyFramePngToClipboard(activeEngine?.ready?.url, opts),
  );
  ipcMain.handle("frames:reveal-frames-folder", () => {
    const target = activeFramesDir || activeProjectRoot;
    if (target && fs.existsSync(target)) shell.showItemInFolder(target);
  });
  ipcMain.on("frames:set-theme-tone", (_e, tone) => {
    nativeTheme.themeSource = tone === "dark" ? "dark" : tone === "light" ? "light" : "system";
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(tone === "dark" ? "#0b0b0d" : "#dcdce1");
    }
  });

  installApplicationMenu({
    getMainWindow: () => mainWindow,
    getRevealTarget: () => activeFramesDir || activeProjectRoot,
    sendCommand,
    promptForProjectFolder,
    onCheckForUpdates: () => updater.runUpdateCheck({ interactive: true }),
  });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 820,
    minHeight: 540,
    show: false,
    title: "Frames",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 20 },
    vibrancy: "under-window",
    visualEffectState: "active",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0b0b0d" : "#dcdce1",
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    logEvent("error", "desktop.renderer.crash", {
      project: activeProjectRoot,
      reason: details?.reason,
      exitCode: details?.exitCode,
    });
    if (mainWindow && !mainWindow.isDestroyed() && activeEngine?.ready?.url) {
      void mainWindow.loadURL(activeEngine.ready.url);
    }
  });
  mainWindow.on("unresponsive", () => {
    logEvent("warn", "desktop.renderer.unresponsive", { project: activeProjectRoot });
  });
  mainWindow.webContents.on("console-message", (event) => {
    if (event.level === "error") {
      logEvent("error", "desktop.renderer.console", {
        project: activeProjectRoot,
        message: String(event.message || "").slice(0, 500),
      });
    }
  });

  app.on("before-quit", () => {
    void stopActiveEngine();
  });
  app.on("window-all-closed", () => {
    app.quit();
  });
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    void openProject(filePath);
  });
  app.on("second-instance", (_event, argv) => {
    focusMainWindow();
    const nextCli = parseCliArgs(argv);
    if (nextCli.projectDir) void openProject(nextCli.projectDir);
  });

  if (pendingOpen.path) {
    const dir = pendingOpen.path;
    pendingOpen.path = null;
    if (prestartedEnginePromise) {
      const pre = await prestartedEnginePromise;
      if (pre && pre.ready.projectRoot === path.resolve(dir)) {
        await attachStartedEngine(pre);
      } else {
        if (pre) await pre.stop();
        await openProject(dir);
      }
    } else {
      await openProject(dir);
    }
  } else if (prestartedEnginePromise) {
    const started = await prestartedEnginePromise;
    if (started) await attachStartedEngine(started);
    else if (cli.projectDir) await openProject(cli.projectDir);
  } else {
    const initialDir = cli.projectDir || readLastProject();
    if (initialDir) {
      await openProject(initialDir);
    } else {
      mainWindow.show();
      await promptForProjectFolder();
    }
  }

  if (!process.env.FRAMES_CAPTURE_WINDOW && githubRepo) {
    const updateTimer = setTimeout(() => {
      void updater.runUpdateCheck({ interactive: false });
    }, 4000);
    updateTimer.unref?.();
  }

  const captureWindowPath = process.env.FRAMES_CAPTURE_WINDOW;
  if (captureWindowPath && mainWindow && !mainWindow.isDestroyed()) {
    for (let i = 0; i < 60; i += 1) {
      const ready = await mainWindow.webContents.executeJavaScript(
        `Boolean(document.querySelector('.fr-frame-surface') && window.__frames)`,
      );
      if (ready) break;
      await sleep(40);
    }
    await sleep(120);
    const img = await mainWindow.webContents.capturePage();
    fs.mkdirSync(path.dirname(captureWindowPath), { recursive: true });
    fs.writeFileSync(captureWindowPath, img.toPNG());
    await stopActiveEngine();
    app.quit();
  }
}
