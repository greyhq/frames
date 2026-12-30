import { app } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCliArgs } from "./lib/cli-args.mjs";
import { startEngine } from "./lib/engine-bridge.mjs";
import { readLastProject } from "./lib/paths.mjs";
import { runDesktopAppMode } from "./modes/app.mjs";
import { runInspectMode } from "./modes/inspect.mjs";
import { runPerfMode } from "./modes/perf.mjs";
import { runScreenshotMode } from "./modes/screenshot.mjs";
import { runSelfTestMode } from "./modes/self-test.mjs";

const MAIN_ENTRY_TS = Date.now();
const cli = parseCliArgs(process.argv, MAIN_ENTRY_TS);

// Isolate headless Electron userData so CLI/test runs never contend on the live Frames.app
// Chromium profile lock (~800ms stall on NetworkService/Cache when both share userData).
let ephemeralUserData = null;
if (
  cli.mode === "screenshot" ||
  cli.mode === "inspect" ||
  cli.mode === "self-test" ||
  cli.mode === "perf"
) {
  ephemeralUserData = path.join(os.tmpdir(), `frames-headless-${process.pid}`);
  app.setPath("userData", ephemeralUserData);
  process.on("exit", () => {
    try {
      fs.rmSync(ephemeralUserData, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
}

const pendingOpen = { path: null };
if (cli.mode === "app") {
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    pendingOpen.path = filePath;
  });
}

// Single-instance reuse in desktop app mode (skipped in headless screenshot/test/perf or with --new).
let isDuplicateInstance = false;
if (cli.mode === "app" && !cli.newWindow && !process.env.FRAMES_CAPTURE_WINDOW) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    isDuplicateInstance = true;
    app.quit();
  }
}

if (
  cli.mode === "screenshot" ||
  cli.mode === "inspect" ||
  cli.mode === "self-test" ||
  cli.mode === "perf"
) {
  app.commandLine.appendSwitch(
    "force-device-scale-factor",
    String(cli.mode === "screenshot" ? cli.scale : 2),
  );
  app.dock?.hide();
}

// Kick off the Vite engine immediately in parallel with Electron startup!
let prestartedEnginePromise = null;
if (
  !isDuplicateInstance &&
  (cli.mode === "app" ||
    cli.mode === "perf" ||
    cli.mode === "screenshot" ||
    cli.mode === "inspect")
) {
  const earlyDir = cli.projectDir || readLastProject();
  if (earlyDir && fs.existsSync(earlyDir) && fs.statSync(earlyDir).isDirectory()) {
    prestartedEnginePromise = startEngine(earlyDir).catch(() => null);
  }
}

if (!isDuplicateInstance) {
  app.whenReady().then(async () => {
    const appReadyTs = Date.now();
    if (cli.mode === "screenshot") {
      await runScreenshotMode(cli, prestartedEnginePromise);
    } else if (cli.mode === "inspect") {
      await runInspectMode(cli, prestartedEnginePromise);
    } else if (cli.mode === "self-test") {
      await runSelfTestMode(cli);
    } else if (cli.mode === "perf") {
      await runPerfMode(cli, prestartedEnginePromise, appReadyTs, MAIN_ENTRY_TS);
    } else {
      await runDesktopAppMode(cli, prestartedEnginePromise, pendingOpen);
    }
  });
}
