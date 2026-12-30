import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  shell,
} from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkGithubRelease,
  downloadAndInstallMacUpdate,
  resolveGithubRepo,
} from "./updater.mjs";

const MAIN_ENTRY_TS = Date.now();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveFramesRepoRoot() {
  if (process.env.FRAMES_REPO_ROOT && fs.existsSync(process.env.FRAMES_REPO_ROOT)) {
    return process.env.FRAMES_REPO_ROOT;
  }
  if (fs.existsSync(path.join(__dirname, "engine", "index.html"))) {
    return __dirname;
  }
  const bundledMeta = path.join(__dirname, "repo-root.txt");
  if (fs.existsSync(bundledMeta)) {
    const candidate = fs.readFileSync(bundledMeta, "utf8").trim();
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return path.resolve(__dirname, "..");
}

function resolveEngineRoot() {
  const bundled = path.join(__dirname, "engine");
  if (fs.existsSync(path.join(bundled, "index.html"))) {
    return bundled;
  }
  return path.join(resolveFramesRepoRoot(), "engine");
}

let cachedRuntimePromise = null;
function loadEngineRuntime() {
  if (!cachedRuntimePromise) {
    const bundledRuntime = path.join(__dirname, "engine-runtime.mjs");
    if (fs.existsSync(bundledRuntime)) {
      cachedRuntimePromise = import(bundledRuntime);
    } else {
      cachedRuntimePromise = import(path.join(resolveEngineRoot(), "runtime.ts"));
    }
  }
  return cachedRuntimePromise;
}

function resolveCurrentAppBundlePath() {
  const marker = ".app/Contents/MacOS/";
  const idx = process.execPath.indexOf(marker);
  if (idx === -1) {
    return null;
  }
  return process.execPath.slice(0, idx + 4);
}

function installCliCommandInPath() {
  const appPath = resolveCurrentAppBundlePath();
  const repoRoot = resolveFramesRepoRoot();
  const bundledCli = appPath
    ? path.join(appPath, "Contents", "Resources", "bin", "frames")
    : null;
  const sourceCli =
    bundledCli && fs.existsSync(bundledCli)
      ? bundledCli
      : path.join(repoRoot, "bin", "frames");

  if (!fs.existsSync(sourceCli)) {
    throw new Error(`CLI binary not found at ${sourceCli}`);
  }

  const candidateDirs = [
    "/usr/local/bin",
    "/opt/homebrew/bin",
    path.join(os.homedir(), ".local", "bin"),
  ];

  for (const dir of candidateDirs) {
    try {
      if (!fs.existsSync(dir)) {
        if (dir.startsWith(os.homedir())) {
          fs.mkdirSync(dir, { recursive: true });
        } else {
          continue;
        }
      }
      fs.accessSync(dir, fs.constants.W_OK);
      const target = path.join(dir, "frames");
      try {
        fs.unlinkSync(target);
      } catch {
        // ignore if missing
      }
      fs.symlinkSync(sourceCli, target);
      return { target, sourceCli, inUserLocal: dir.startsWith(os.homedir()) };
    } catch {
      // try next candidate dir
    }
  }

  throw new Error(
    "Could not find a writable bin directory (/usr/local/bin, /opt/homebrew/bin, or ~/.local/bin).",
  );
}

function getLastProjectFile() {
  return path.join(app.getPath("userData"), "last-project.txt");
}

function readLastProject() {
  try {
    const p = fs.readFileSync(getLastProjectFile(), "utf8").trim();
    if (p && fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      return p;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeLastProject(projectRoot) {
  try {
    fs.mkdirSync(path.dirname(getLastProjectFile()), { recursive: true });
    fs.writeFileSync(getLastProjectFile(), projectRoot + "\n");
  } catch {
    // ignore
  }
}

function parseCliArgs(argv) {
  // Strip executable and optional script path when run via `electron desktop/main.mjs`.
  const args = [];
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (i === 1 && (arg.endsWith("main.mjs") || arg === ".")) {
      continue;
    }
    if (arg.startsWith("-psn_")) {
      continue;
    }
    args.push(arg);
  }

  let mode = "app";
  let projectDir = null;
  let newWindow = false;
  let outputDir = "/tmp/frames-e2e";
  let outputPath = "";
  let pageId = "";
  let frameId = "";
  let blockId = "";
  let selector = "";
  let pad = 16;
  let theme = "light";
  let scale = 2;
  let scaleExplicit = false;
  let spawnTs = MAIN_ENTRY_TS;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--self-test") {
      mode = "self-test";
      if (args[i + 1] && !args[i + 1].startsWith("-")) {
        projectDir = args[++i];
      }
    } else if (arg === "--perf") {
      mode = "perf";
      if (args[i + 1] && !args[i + 1].startsWith("-")) {
        projectDir = args[++i];
      }
    } else if (arg === "--spawn-ts" && args[i + 1]) {
      spawnTs = Number.parseFloat(args[++i]) || MAIN_ENTRY_TS;
    } else if (arg === "--screenshot") {
      mode = "screenshot";
      if (args[i + 1] && !args[i + 1].startsWith("-")) {
        projectDir = args[++i];
      }
    } else if (arg === "--frames-inspect") {
      mode = "inspect";
      if (args[i + 1] && !args[i + 1].startsWith("-")) {
        projectDir = args[++i];
      }
    } else if (arg === "--new") {
      newWindow = true;
    } else if (arg === "--project" && args[i + 1]) {
      projectDir = args[++i];
    } else if (arg === "--output-dir" && args[i + 1]) {
      outputDir = args[++i];
    } else if ((arg === "--output" || arg === "-o") && args[i + 1]) {
      outputPath = args[++i];
    } else if (arg === "--page" && args[i + 1]) {
      pageId = args[++i];
    } else if (arg === "--frame" && args[i + 1]) {
      frameId = args[++i];
    } else if (arg === "--block" && args[i + 1]) {
      blockId = args[++i];
    } else if (arg === "--selector" && args[i + 1]) {
      selector = args[++i];
    } else if (arg === "--pad" && args[i + 1]) {
      const parsedPad = Number.parseInt(args[++i], 10);
      if (Number.isFinite(parsedPad) && parsedPad >= 0) {
        pad = parsedPad;
      }
    } else if (arg === "--theme" && args[i + 1]) {
      theme = args[++i];
    } else if (arg === "--scale" && args[i + 1]) {
      scale = Number.parseFloat(args[++i]) || 2;
      scaleExplicit = true;
    } else if (!arg.startsWith("-") && !projectDir) {
      projectDir = arg;
    }
  }

  // Default to 3x Retina for zoomed-in block/selector close-up captures unless --scale was passed.
  if (!scaleExplicit && (blockId || selector)) {
    scale = 3;
  }

  if (!projectDir && process.env.FRAMES_PROJECT_DIR) {
    projectDir = process.env.FRAMES_PROJECT_DIR;
  }

  return {
    mode,
    projectDir: projectDir ? path.resolve(projectDir) : null,
    newWindow,
    outputDir: path.resolve(outputDir),
    outputPath: outputPath ? path.resolve(outputPath) : "",
    pageId,
    frameId,
    blockId,
    selector,
    pad,
    theme: theme === "dark" ? "dark" : "light",
    scale,
    spawnTs,
  };
}

async function startEngine(projectDir) {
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function copyFramePngToClipboard(engineUrl, opts) {
  if (!engineUrl || !opts || typeof opts !== "object") {
    return { ok: false, error: "Engine not ready" };
  }
  const pageId = typeof opts.pageId === "string" ? opts.pageId : "";
  const frameId = typeof opts.frameId === "string" ? opts.frameId : "";
  const theme = opts.theme === "dark" ? "dark" : "light";
  const params = new URLSearchParams({
    capture: "1",
    page: pageId,
    frame: frameId,
    theme,
    strict: "0",
  });
  const captureWin = new BrowserWindow({
    width: 1600,
    height: 1200,
    show: false,
    paintWhenInitiallyHidden: true,
    enableLargerThanScreen: true,
    backgroundColor: theme === "dark" ? "#0b0b0d" : "#dcdce1",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  try {
    captureWin.webContents.setFrameRate(60);
    await captureWin.loadURL(`${engineUrl}/?${params.toString()}`);
    let box = null;
    for (let i = 0; i < 150; i += 1) {
      box = await captureWin.webContents.executeJavaScript(`(async () => {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        const el = document.getElementById('frames-capture-target');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) };
      })()`);
      if (box) break;
      await sleep(15);
    }
    if (!box) {
      return { ok: false, error: "Could not capture frame" };
    }
    if (box.x + box.width > 1600 || box.y + box.height > 1200) {
      captureWin.setContentSize(Math.max(box.x + box.width, 1), Math.max(box.y + box.height, 1));
      await sleep(160);
    } else {
      await captureWin.webContents.executeJavaScript(
        `new Promise((r) => requestAnimationFrame(r))`,
      );
    }
    const img = await captureWin.webContents.capturePage({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    });
    if (img.isEmpty()) {
      return { ok: false, error: "Captured image was empty" };
    }
    const png = img.toPNG();
    await clipboard.write([
      new ClipboardItem({
        "image/png": new Blob([png], { type: "image/png" }),
      }),
    ]);
    return { ok: true, width: box.width, height: box.height, bytes: png.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (!captureWin.isDestroyed()) {
      captureWin.destroy();
    }
  }
}

async function loadHeadlessCapturePage(cli, prestartedEnginePromise) {
  const projectDir = cli.projectDir ?? process.cwd();
  const win = new BrowserWindow({
    width: 1600,
    height: 1200,
    show: false,
    paintWhenInitiallyHidden: true,
    enableLargerThanScreen: true,
    backgroundColor: cli.theme === "dark" ? "#0b0b0d" : "#dcdce1",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      offscreen: true,
    },
  });

  const pageErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") {
      pageErrors.push(event.message);
    }
  });

  win.webContents.setFrameRate(60);

  const engine = prestartedEnginePromise
    ? await prestartedEnginePromise
    : await startEngine(projectDir);
  const params = new URLSearchParams({
    capture: "1",
    page: cli.pageId,
    frame: cli.frameId,
    theme: cli.theme,
  });
  const url = `${engine.ready.url}/?${params.toString()}`;
  await win.loadURL(url);

  let state = null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    state = await win.webContents.executeJavaScript(`(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      const errEl = document.querySelector('.fr-frame-error');
      if (errEl) {
        const rawJson = errEl.getAttribute('data-error-json');
        const kind = errEl.getAttribute('data-error-kind') || 'render-error';
        let parsed = null;
        if (rawJson) {
          try { parsed = JSON.parse(rawJson); } catch {}
        }
        return {
          errorState: {
            kind,
            message: errEl.textContent?.trim() || 'Frame render error',
            details: parsed,
          },
        };
      }
      const el = document.getElementById('frames-capture-target');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return {
        targetBox: {
          x: Math.floor(r.left),
          y: Math.floor(r.top),
          width: Math.ceil(r.width),
          height: Math.ceil(r.height),
        },
      };
    })()`);
    if (state) break;
    await sleep(15);
  }

  return { win, engine, state, pageErrors };
}

function formatHeadlessErrorPayload(state, pageErrors) {
  const errState = state.errorState;
  const details = errState?.details && typeof errState.details === "object"
    ? errState.details
    : {};
  return {
    ok: false,
    kind: errState?.kind || "render-error",
    error: details.message || details.error || errState?.message || "Frame error",
    ...(details.file ? { file: details.file } : {}),
    ...(typeof details.line === "number" ? { line: details.line } : {}),
    ...(typeof details.column === "number" ? { column: details.column } : {}),
    ...(details.frame ? { frame: details.frame } : {}),
    ...(Array.isArray(details.issues) ? { issues: details.issues } : {}),
    ...(Array.isArray(details.availableFrames) ? { availableFrames: details.availableFrames } : {}),
    ...(pageErrors.length > 0 ? { pageErrors } : {}),
  };
}

async function runScreenshotMode(cli, prestartedEnginePromise) {
  if (!cli.outputPath) {
    process.stderr.write(JSON.stringify({ ok: false, error: "Missing --output <path.png>" }) + "\n");
    app.exit(1);
    return;
  }

  let engine = null;
  let win = null;
  try {
    const loaded = await loadHeadlessCapturePage(cli, prestartedEnginePromise);
    win = loaded.win;
    engine = loaded.engine;
    const { state, pageErrors } = loaded;

    if (!state) {
      throw new Error(
        pageErrors.length > 0
          ? `Page failed to render: ${pageErrors.join(" | ")}`
          : "Could not find #frames-capture-target in canvas",
      );
    }

    if (state.errorState) {
      process.stderr.write(
        JSON.stringify(formatHeadlessErrorPayload(state, pageErrors)) + "\n",
      );
      win.destroy();
      await engine.stop();
      app.exit(1);
      return;
    }

    let box = state.targetBox;
    const fullBox = state.targetBox;

    // Optional zoomed-in close-up crop on a specific [data-frame-block] or CSS selector.
    if (cli.blockId || cli.selector) {
      const sub = await win.webContents.executeJavaScript(`(() => {
        const root = document.getElementById('frames-capture-target');
        if (!root) return { error: 'Missing capture root' };
        const blockId = ${JSON.stringify(cli.blockId)};
        const selector = ${JSON.stringify(cli.selector)};
        const pad = ${JSON.stringify(cli.pad)};
        const rootRect = root.getBoundingClientRect();
        const availableBlocks = Array.from(root.querySelectorAll('[data-frame-block]'))
          .map((n) => n.getAttribute('data-frame-block'))
          .filter(Boolean);
        let el = null;
        try {
          el = blockId
            ? root.querySelector('[data-frame-block="' + CSS.escape(blockId) + '"]')
            : root.querySelector(selector);
        } catch (err) {
          return { error: 'Invalid selector: ' + (err instanceof Error ? err.message : String(err)), availableBlocks };
        }
        if (!el) {
          return {
            error: blockId
              ? 'Block "' + blockId + '" not found in frame'
              : 'Selector "' + selector + '" matched no element in frame',
            availableBlocks,
          };
        }
        const r = el.getBoundingClientRect();
        const left = Math.max(Math.floor(rootRect.left), Math.floor(r.left - pad));
        const top = Math.max(Math.floor(rootRect.top), Math.floor(r.top - pad));
        const right = Math.min(Math.ceil(rootRect.right), Math.ceil(r.right + pad));
        const bottom = Math.min(Math.ceil(rootRect.bottom), Math.ceil(r.bottom + pad));
        return {
          box: {
            x: left,
            y: top,
            width: Math.max(1, right - left),
            height: Math.max(1, bottom - top),
          },
        };
      })()`);

      if (sub.error) {
        process.stderr.write(
          JSON.stringify({
            ok: false,
            kind: "target-not-found",
            error: sub.error,
            ...(Array.isArray(sub.availableBlocks) ? { availableBlocks: sub.availableBlocks } : {}),
          }) + "\n",
        );
        win.destroy();
        await engine.stop();
        app.exit(1);
        return;
      }
      box = sub.box;
    }

    if (fullBox.x + fullBox.width > 1600 || fullBox.y + fullBox.height > 1200) {
      win.setContentSize(
        Math.max(fullBox.x + fullBox.width, 1),
        Math.max(fullBox.y + fullBox.height, 1),
      );
      await sleep(160);
    } else {
      await win.webContents.executeJavaScript(
        `new Promise((r) => requestAnimationFrame(r))`,
      );
    }

    const img = await win.webContents.capturePage({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    });

    fs.mkdirSync(path.dirname(cli.outputPath), { recursive: true });
    fs.writeFileSync(cli.outputPath, img.toPNG());

    process.stdout.write(
      JSON.stringify({
        ok: true,
        output: cli.outputPath,
        width: box.width,
        height: box.height,
        scale: cli.scale,
        ...(cli.blockId ? { block: cli.blockId } : {}),
        ...(cli.selector ? { selector: cli.selector } : {}),
      }) + "\n",
    );

    win.destroy();
    await engine.stop();
    app.exit(0);
  } catch (err) {
    if (win && !win.isDestroyed()) win.destroy();
    if (engine) await engine.stop();
    process.stderr.write(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }) + "\n",
    );
    app.exit(1);
  }
}

async function runInspectMode(cli, prestartedEnginePromise) {
  let engine = null;
  let win = null;
  try {
    const loaded = await loadHeadlessCapturePage(cli, prestartedEnginePromise);
    win = loaded.win;
    engine = loaded.engine;
    const { state, pageErrors } = loaded;

    if (!state) {
      throw new Error(
        pageErrors.length > 0
          ? `Page failed to render: ${pageErrors.join(" | ")}`
          : "Could not find #frames-capture-target in canvas",
      );
    }

    if (state.errorState) {
      process.stderr.write(
        JSON.stringify(formatHeadlessErrorPayload(state, pageErrors)) + "\n",
      );
      win.destroy();
      await engine.stop();
      app.exit(1);
      return;
    }

    const data = await win.webContents.executeJavaScript(`(() => {
      const root = document.getElementById('frames-capture-target');
      const surface = root?.querySelector('.fr-frame-surface') || root;
      const sr = surface.getBoundingClientRect();
      const round = (n) => Math.round(n * 2) / 2;

      const measure = (el) => {
        const r = el.getBoundingClientRect();
        const x = round(r.left - sr.left);
        const y = round(r.top - sr.top);
        const width = round(r.width);
        const height = round(r.height);
        const right = round(x + width);
        const bottom = round(y + height);
        return {
          x,
          y,
          width,
          height,
          right,
          bottom,
          centerX: round(x + width / 2),
          centerY: round(y + height / 2),
          overflowsFrame:
            x < -0.5 || y < -0.5 || right > sr.width + 0.5 || bottom > sr.height + 0.5,
        };
      };

      const blocks = Array.from(surface.querySelectorAll('[data-frame-block]')).map((el) => ({
        id: el.getAttribute('data-frame-block'),
        ...measure(el),
      }));

      const selector = ${JSON.stringify(cli.selector)};
      let matches = null;
      let selectorError = null;
      if (selector) {
        try {
          const els = Array.from(surface.querySelectorAll(selector)).slice(0, 60);
          matches = els.map((el, idx) => {
            const box = measure(el);
            const prev = idx > 0 ? measure(els[idx - 1]) : null;
            const text = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
            return {
              index: idx,
              tag: el.tagName.toLowerCase(),
              ...(text ? { text } : {}),
              ...box,
              ...(prev ? {
                gapFromPrevY: round(box.y - prev.bottom),
                stepFromPrevY: round(box.y - prev.y),
                gapFromPrevX: round(box.x - prev.right),
              } : {}),
            };
          });
        } catch (err) {
          selectorError = err instanceof Error ? err.message : String(err);
        }
      }

      return {
        size: { width: round(sr.width), height: round(sr.height) },
        blocks,
        ...(matches !== null ? { matches } : {}),
        ...(selectorError ? { selectorError } : {}),
      };
    })()`);

    process.stdout.write(
      JSON.stringify(
        {
          ok: !data.selectorError,
          page: cli.pageId,
          frame: cli.frameId || undefined,
          theme: cli.theme,
          ...data,
        },
        null,
        2,
      ) + "\n",
    );

    win.destroy();
    await engine.stop();
    app.exit(data.selectorError ? 1 : 0);
  } catch (err) {
    if (win && !win.isDestroyed()) win.destroy();
    if (engine) await engine.stop();
    process.stderr.write(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }) + "\n",
    );
    app.exit(1);
  }
}

async function runSelfTestMode(cli) {
  nativeTheme.themeSource = "light";
  const projectDir = cli.projectDir ?? process.cwd();
  fs.mkdirSync(cli.outputDir, { recursive: true });
  let engine = null;

  try {
    engine = await startEngine(projectDir);
    ipcMain.handle("frames:copy-text", async (_e, text) => {
      if (typeof text === "string") {
        await clipboard.writeText(text);
        return { ok: true };
      }
      return { ok: false };
    });
    ipcMain.handle("frames:copy-frame-png", (_e, opts) =>
      copyFramePngToClipboard(engine.ready.url, opts),
    );
    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      show: false,
      paintWhenInitiallyHidden: true,
      backgroundColor: "#ececee",
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: true,
      },
    });

    win.webContents.setFrameRate(60);
    const consoleErrors = [];
    win.webContents.on("console-message", (event) => {
      if (event.level === "error" || event.level === "warning") {
        consoleErrors.push(`[${event.level}] ${event.message}`);
      }
    });
    await win.loadURL(engine.ready.url);

    async function captureClip(clip, filename) {
      const img = await win.webContents.capturePage(clip);
      const outPath = path.join(cli.outputDir, filename);
      fs.writeFileSync(outPath, img.toPNG());
      return outPath;
    }

    // 1. Wait for React + Tailwind + fonts + initial fit (tolerating Vite dep-optimization reloads).
    let fitCheck = null;
    for (let i = 0; i < 80; i += 1) {
      try {
        fitCheck = await win.webContents.executeJavaScript(`(async () => {
          if (document.fonts && document.fonts.ready) {
            await document.fonts.ready;
          }
          if (!window.__frames) return null;
          let sw = document.querySelector('[data-slot="switch"]');
          if (!sw) {
            window.__frames.selectPage('screener-exploration');
            return null;
          }
          window.__frames.zoomToFit(false);
          const grid = document.querySelector('.fr-board-grid');
          const r = grid.getBoundingClientRect();
          const insets = window.__frames.getSafeInsets();
          const usableW = window.innerWidth - insets.leading - insets.trailing;
          const usableH = window.innerHeight - insets.top - insets.bottom;
          const targetCx = insets.leading + usableW / 2;
          const targetCy = insets.top + usableH / 2;
          const driftX = Math.abs((r.left + r.width / 2) - targetCx);
          const driftY = Math.abs((r.top + r.height / 2) - targetCy);
          return {
            fitZoom: Number(window.__frames.getViewport().zoom.toFixed(3)),
            driftX: Number(driftX.toFixed(2)),
            driftY: Number(driftY.toFixed(2)),
            notClippedBySidebar: r.left >= insets.leading - 1,
            centered: driftX < 3 && driftY < 3,
          };
        })()`);
      } catch {
        // Vite may trigger a one-time dep-optimizer reload on first load of a new package.
        fitCheck = null;
      }
      if (fitCheck) break;
      await sleep(100);
    }
    if (!fitCheck) {
      throw new Error(
        `Could not find [data-slot='switch'] or __frames bridge. Console:\n${consoleErrors.join("\n")}`,
      );
    }

    // Capture full initial window chrome + centered artboards.
    await sleep(120);
    const windowShot = await captureClip(
      { x: 0, y: 0, width: 1440, height: 900 },
      "electron-window-initial.png",
    );

    // 2. Constant 1:1 screen-pixel pan sensitivity at 0.35x, 1.0x, 2.5x.
    const panSensitivity = await win.webContents.executeJavaScript(`(() => {
      const sw = document.querySelector('[data-slot="switch"]');
      const vp = document.querySelector('.fr-viewport');
      const results = {};
      for (const z of [0.35, 1.0, 2.5]) {
        window.__frames.zoomTo(z, window.innerWidth / 2, window.innerHeight / 2, false);
        const before = sw.getBoundingClientRect().left;
        vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 100, deltaY: 0 }));
        const after = sw.getBoundingClientRect().left;
        results[String(z)] = Number((before - after).toFixed(2));
      }
      const ok = Math.abs(results['0.35'] - 100) < 1 && Math.abs(results['1'] - 100) < 1 && Math.abs(results['2.5'] - 100) < 1;
      return { ok, screenPxPer100Wheel: results };
    })()`);

    // 3. Verify granular wheel zoom (1 notched wheel tick changes zoom by <= 15%, NOT 100%+)
    //    AND rapid 20-step cursor-anchored zoom burst (1.0 -> 2.5 -> 0.45 -> 2.5).
    const zoomReport = await win.webContents.executeJavaScript(`(async () => {
      const sw = document.querySelector('[data-slot="switch"]');
      const vp = document.querySelector('.fr-viewport');
      window.__frames.zoomTo(1.0, window.innerWidth / 2, window.innerHeight / 2, false);

      // Single discrete mouse wheel tick with Cmd held; wait for rAF spring to settle.
      vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, metaKey: true, deltaY: -100, clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 }));
      let prevSpringZ = 1.0;
      let stableFrames = 0;
      for (let f = 0; f < 90; f += 1) {
        await new Promise((r) => requestAnimationFrame(r));
        const curZ = window.__frames.getViewport().zoom;
        if (Math.abs(curZ - prevSpringZ) < 0.0005 && curZ > 1.001) {
          stableFrames += 1;
          if (stableFrames >= 2) break;
        } else {
          stableFrames = 0;
        }
        prevSpringZ = curZ;
      }
      const afterOneNotch = Number(window.__frames.getViewport().zoom.toFixed(3));
      const granularWheelOk = afterOneNotch > 1.06 && afterOneNotch <= 1.25;

      // Verify toggling Light -> Dark -> Light preserves exact camera position & zoom (never resets to center).
      window.__frames.zoomTo(1.75, 420, 310, false);
      window.__frames.panBy(140, -90);
      const vpBeforeTheme = window.__frames.getViewport();
      window.__frames.setTheme("dark");
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      const vpAfterDark = window.__frames.getViewport();
      window.__frames.setTheme("light");
      await new Promise((r) => requestAnimationFrame(r));
      const themePreservesViewport =
        Math.abs(vpAfterDark.x - vpBeforeTheme.x) < 0.5 &&
        Math.abs(vpAfterDark.y - vpBeforeTheme.y) < 0.5 &&
        Math.abs(vpAfterDark.zoom - vpBeforeTheme.zoom) < 0.001;

      // Center on Switch at 1.0x and run rapid 20-step pinch burst (re-query Switch after theme toggle remount):
      const swLive = document.querySelector('[data-slot="switch"]');
      window.__frames.zoomTo(1.0, window.innerWidth / 2, window.innerHeight / 2, false);
      const r0 = swLive.getBoundingClientRect();
      window.__frames.panBy(window.innerWidth / 2 - (r0.left + r0.width / 2), window.innerHeight / 2 - (r0.top + r0.height / 2));

      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      const seq = [
        1.15, 1.32, 1.55, 1.85, 2.20, 2.50,
        2.10, 1.65, 1.20, 0.85, 0.60, 0.45,
        0.70, 1.05, 1.40, 1.75, 2.05, 2.25, 2.40, 2.50,
      ];
      let prevZ = 1.0;
      const jsDurations = [];
      for (const targetZ of seq) {
        const t0 = performance.now();
        window.__frames.zoomBy(targetZ / prevZ, cx, cy);
        jsDurations.push(performance.now() - t0);
        prevZ = targetZ;
        await new Promise((r) => requestAnimationFrame(r));
      }

      const sr = swLive.getBoundingClientRect();
      const thumb = document.querySelector('[data-slot="switch-thumb"]');
      const tr = thumb.getBoundingClientRect();
      const driftX = Math.abs((sr.left + sr.width / 2) - cx);
      const driftY = Math.abs((sr.top + sr.height / 2) - cy);
      const avgZoomJsMs = jsDurations.reduce((a, b) => a + b, 0) / jsDurations.length;

      return {
        afterOneNotch,
        granularWheelOk,
        themePreservesViewport,
        finalZoom: Number(window.__frames.getViewport().zoom.toFixed(3)),
        burstSteps: seq.length,
        driftX: Number(driftX.toFixed(2)),
        driftY: Number(driftY.toFixed(2)),
        centeredWithoutJump: driftX < 1 && driftY < 1,
        thumbInsideSwitch: tr.left >= sr.left - 3 && tr.right <= sr.right + 3 && tr.top >= sr.top - 3 && tr.bottom <= sr.bottom + 3,
        avgZoomJsMs: Number(avgZoomJsMs.toFixed(3)),
      };
    })()`);

    // 4. Pan sideways at 2.5x and capture REAL Chromium/Skia Retina screenshot.
    await win.webContents.executeJavaScript(`(async () => {
      window.__frames.panBy(-80, 0);
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => setTimeout(r, 150));
    })()`);
    const zoomShot = await captureClip(
      { x: 260, y: 190, width: 920, height: 520 },
      "chromium-zoom-250.png",
    );

    // 5. Non-interactive drag over Switch (1:1 screen movement, 0 selection, Switch unchanged).
    const dragResult = await win.webContents.executeJavaScript(`(async () => {
      const vp = document.querySelector('.fr-viewport');
      const sw = document.querySelector('[data-slot="switch"]');
      const beforeChecked = sw.getAttribute('aria-checked');
      const beforeLeft = sw.getBoundingClientRect().left;
      const r = sw.getBoundingClientRect();

      vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: r.left + 10, clientY: r.top + 10 }));
      for (let i = 1; i <= 30; i++) {
        vp.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientX: r.left + 10 + i * 4, clientY: r.top + 10 + i * 2 }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      vp.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: r.left + 130, clientY: r.top + 70 }));

      return {
        movedScreenX: Number((sw.getBoundingClientRect().left - beforeLeft).toFixed(1)),
        selectionLength: (window.getSelection()?.toString() ?? '').length,
        switchUnchanged: sw.getAttribute('aria-checked') === beforeChecked,
      };
    })()`);

    // 6. Real-time frame + block editing indicator over Vite HMR WebSocket.
    const activityPath = path.join(engine.ready.framesDir, ".activity.json");
    const nowMs = Date.now();
    fs.writeFileSync(
      activityPath,
      JSON.stringify(
        [
          {
            id: "e2e:controls:buttons",
            frameId: "controls",
            blockId: "buttons",
            label: "Refining buttons…",
            status: "editing",
            updatedAt: nowMs,
            expiresAt: nowMs + 15_000,
          },
        ],
        null,
        2,
      ),
    );

    let liveIndicatorOk = false;
    for (let i = 0; i < 40; i += 1) {
      liveIndicatorOk = await win.webContents.executeJavaScript(`(() => {
        window.__frames.zoomTo(1.0, window.innerWidth / 2, window.innerHeight / 2, false);
        const card = document.querySelector('[data-frame-id="controls"]');
        if (card) {
          const r = card.getBoundingClientRect();
          window.__frames.panBy(window.innerWidth / 2 - (r.left + r.width / 2), window.innerHeight / 2 - (r.top + r.height / 2));
        }
        const editingFrame = document.querySelector('[data-frame-id="controls"][data-edit-status="editing"]');
        const blockRing = document.querySelector('.fr-block-ring');
        return Boolean(editingFrame && blockRing);
      })()`);
      if (liveIndicatorOk) break;
      await sleep(100);
    }

    let liveShot = "";
    if (liveIndicatorOk) {
      await sleep(150);
      liveShot = await captureClip(
        { x: 120, y: 170, width: 1200, height: 560 },
        "chromium-live-editing.png",
      );
    }

    // Open the title morphing select while live activity is active so we verify menu editing glow + settled melt.
    await win.webContents.executeJavaScript(`document.querySelector('.fr-title-trigger')?.click()`);
    await sleep(850);
    const popoverShot = await captureClip(
      { x: 60, y: 0, width: 400, height: 280 },
      "chromium-title-popover.png",
    );

    // Switch to dark mode + open zoom menu as well so we visually verify dark Liquid Glass on every surface.
    await win.webContents.executeJavaScript(`(async () => {
      window.__frames.setTheme("dark");
      window.__frames.zoomToFit(false);
      await new Promise((r) => requestAnimationFrame(r));
      document.querySelector('.fr-zoom-btn')?.click();
    })()`);
    await sleep(850);
    const darkModeShot = await captureClip(
      { x: 0, y: 0, width: 1440, height: 900 },
      "chromium-dark-mode.png",
    );
    await win.webContents.executeJavaScript(`(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      window.__frames.setTheme("light");
    })()`);

    // Verify right-click context menu, drag-to-move pin, dark-mode note composer text color, and yellow Copy feedback pill.
    const feedbackCheck = await win.webContents.executeJavaScript(`(async () => {
      window.__frames.setTheme("dark");
      window.__frames.zoomToFit(false);
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      const surface = document.querySelector('[data-frame-id="controls"] .fr-frame-surface');
      if (!surface) return { ok: false };
      const r = surface.getBoundingClientRect();
      const cx = Math.round(r.left + r.width * 0.35);
      const cy = Math.round(r.top + r.height * 0.45);
      const vp = document.querySelector('.fr-viewport');
      vp.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
      await new Promise((r) => requestAnimationFrame(r));
      const menuVisible = Boolean(document.querySelector('.fr-context-menu-anchor'));
      const addNoteBtn = Array.from(document.querySelectorAll('.fr-context-menu-item')).find((el) => el.textContent?.includes('Add Note'));
      addNoteBtn?.click();
      await new Promise((r) => requestAnimationFrame(r));
      const textarea = document.querySelector('.fr-note-textarea');
      if (textarea) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        setter?.call(textarea, 'Tighten spacing between filter pills');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((r) => requestAnimationFrame(r));
      // Save note once so Copy feedback pill appears, drag pin by +60px, then reopen composer to verify dark text & yellow pill!
      document.querySelector('.fr-note-action-btn--primary')?.click();
      await new Promise((r) => requestAnimationFrame(r));
      const pin = document.querySelector('.fr-note-pin');
      const leftBefore = pin ? parseFloat(pin.style.left) : 0;
      if (pin) {
        const pr = pin.getBoundingClientRect();
        pin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: pr.left + 10, clientY: pr.top + 10 }));
        pin.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: pr.left + 70, clientY: pr.top + 10 }));
        pin.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: pr.left + 70, clientY: pr.top + 10 }));
      }
      await new Promise((r) => requestAnimationFrame(r));
      const leftAfter = document.querySelector('.fr-note-pin') ? parseFloat(document.querySelector('.fr-note-pin').style.left) : 0;
      const pinMoved = leftAfter > leftBefore + 20;
      // Re-open composer on the moved pin via click
      const movedPin = document.querySelector('.fr-note-pin');
      if (movedPin) {
        const pr = movedPin.getBoundingClientRect();
        movedPin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: pr.left + 10, clientY: pr.top + 10 }));
        movedPin.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: pr.left + 10, clientY: pr.top + 10 }));
      }
      await new Promise((r) => requestAnimationFrame(r));
      const taColor = document.querySelector('.fr-note-textarea') ? getComputedStyle(document.querySelector('.fr-note-textarea')).color : '';
      const hasCopyPill = Boolean(document.querySelector('.fr-feedback-copy-btn'));
      return {
        ok: Boolean(menuVisible && pinMoved && hasCopyPill && taColor && !taColor.startsWith('rgb(0, 0, 0')),
        menuVisible,
        pinMoved,
        hasCopyPill,
        taColor,
      };
    })()`);
    await sleep(200);
    const feedbackShot = await captureClip(
      { x: 0, y: 0, width: 1440, height: 900 },
      "chromium-feedback-ui.png",
    );
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('.fr-note-action-btn--primary')?.click();
      document.querySelector('.fr-feedback-clear-btn')?.click();
      window.__frames.setTheme("light");
    })()`);

    // Verify Copy Frame PNG (2x) via right-click context menu actually writes image/png to clipboard,
    // and verify Cmd+drag pans cleanly without auto-copying or showing a toast.
    await clipboard.clear();
    const copyPngAndCmdPan = await win.webContents.executeJavaScript(`(async () => {
      await new Promise((r) => requestAnimationFrame(r));
      const surface = document.querySelector('[data-frame-id="controls"] .fr-frame-surface');
      if (!surface) return { ok: false, reason: 'no-surface' };
      const vp = document.querySelector('.fr-viewport');
      const r0 = surface.getBoundingClientRect();

      // Cmd+drag over frame must pan (not auto-copy)
      vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, metaKey: true, pointerId: 21, clientX: r0.left + 30, clientY: r0.top + 30 }));
      vp.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, metaKey: true, pointerId: 21, clientX: r0.left + 110, clientY: r0.top + 30 }));
      vp.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, metaKey: true, pointerId: 21, clientX: r0.left + 110, clientY: r0.top + 30 }));
      await new Promise((r) => requestAnimationFrame(r));
      const r1 = surface.getBoundingClientRect();
      const cmdDragDeltaX = Number((r1.left - r0.left).toFixed(1));
      const toastAfterCmdDrag = document.querySelector('[role="status"]')?.textContent ?? '';

      // Right-click -> open context menu
      vp.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r1.left + 40), clientY: Math.round(r1.top + 40) }));
      await new Promise((r) => requestAnimationFrame(r));
      const menuRect = document.querySelector('.fr-context-menu-anchor')?.getBoundingClientRect();
      return {
        cmdDragDeltaX,
        cmdDragNoCopyToast: toastAfterCmdDrag === '' || !toastAfterCmdDrag.includes('Copied'),
        menuRect: menuRect ? { x: Math.max(0, Math.floor(menuRect.left - 16)), y: Math.max(0, Math.floor(menuRect.top - 16)), width: Math.ceil(menuRect.width + 32), height: Math.ceil(menuRect.height + 32) } : null,
      };
    })()`);
    await sleep(140);
    const contextMenuShot = copyPngAndCmdPan.menuRect
      ? await captureClip(copyPngAndCmdPan.menuRect, "chromium-context-menu.png")
      : "";
    const pngCopyToast = await win.webContents.executeJavaScript(`(async () => {
      const pngBtn = Array.from(document.querySelectorAll('.fr-context-menu-item')).find((el) => el.textContent?.includes('Copy Frame PNG'));
      pngBtn?.click();

      let finalToast = '';
      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 80));
        const txt = document.querySelector('[role="status"]')?.textContent ?? '';
        if (txt && txt.includes('PNG') && txt !== 'Copying PNG…') {
          finalToast = txt;
          break;
        }
      }
      return finalToast;
    })()`);
    copyPngAndCmdPan.finalToast = pngCopyToast;
    const clipboardHasPng = await clipboard.has("image/png");
    const pngCopyOk =
      clipboardHasPng &&
      copyPngAndCmdPan.finalToast.includes("Copied") &&
      Math.abs(copyPngAndCmdPan.cmdDragDeltaX - 80) < 2 &&
      copyPngAndCmdPan.cmdDragNoCopyToast;

    try {
      fs.unlinkSync(activityPath);
    } catch {
      // ignore
    }

    const ok = Boolean(
      fitCheck.centered &&
        fitCheck.notClippedBySidebar &&
        panSensitivity.ok &&
        zoomReport.granularWheelOk &&
        zoomReport.themePreservesViewport &&
        zoomReport.centeredWithoutJump &&
        zoomReport.thumbInsideSwitch &&
        Math.abs(dragResult.movedScreenX - 120) < 2 &&
        dragResult.selectionLength === 0 &&
        dragResult.switchUnchanged &&
        liveIndicatorOk &&
        feedbackCheck.ok &&
        pngCopyOk,
    );

    const report = {
      ok,
      chromiumVersion: process.versions.chrome,
      electronVersion: process.versions.electron,
      fitCentering: fitCheck,
      panSensitivity,
      zoomAt250: zoomReport,
      dragAndSelect: dragResult,
      liveIndicatorOk,
      feedbackCheck,
      pngCopyAndCmdPan: {
        ...copyPngAndCmdPan,
        clipboardHasPng,
        ok: pngCopyOk,
      },
      artifacts: {
        windowShot,
        zoomShot,
        liveShot,
        popoverShot,
        darkModeShot,
        feedbackShot,
      },
    };

    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    win.destroy();
    await engine.stop();
    app.exit(ok ? 0 : 1);
  } catch (err) {
    if (engine) await engine.stop();
    process.stderr.write(`[frames self-test] ${err.message}\n`);
    app.exit(1);
  }
}

async function runPerfMode(cli, prestartedEnginePromise, appReadyTs) {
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
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: true,
      },
    });

    const consoleErrors = [];
    win.webContents.on("console-message", (event) => {
      if (event.level === "error") {
        consoleErrors.push(event.message);
      }
    });

    let domReadyTs = 0;
    win.webContents.once("dom-ready", () => {
      domReadyTs = Date.now();
    });

    win.webContents.setFrameRate(120);
    const loadStartTs = Date.now();
    await win.loadURL(engine.ready.url);

    // Wait for first artboard painted + __frames bridge ready.
    let firstArtboardTs = 0;
    for (let i = 0; i < 200; i += 1) {
      const ready = await win.webContents.executeJavaScript(`Boolean(
        document.querySelector('[data-slot="switch"]') && window.__frames
      )`);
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

    // Wait for fonts & settle initial paint.
    await win.webContents.executeJavaScript(`document.fonts?.ready`);
    const fontsReadyTs = Date.now();

    // Measure interactive frame pacing across all key workloads inside Chromium.
    const interactive = await win.webContents.executeJavaScript(`(async () => {
      const summarize = (deltas, jsTimes) => {
        const sorted = [...deltas].sort((a, b) => a - b);
        const pick = (p) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(2));
        const avg = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);
        const avgJs = jsTimes.reduce((s, v) => s + v, 0) / Math.max(1, jsTimes.length);
        return {
          frames: deltas.length,
          p50Ms: pick(0.5),
          p95Ms: pick(0.95),
          maxMs: pick(1),
          fps: Number((1000 / Math.max(1, avg)).toFixed(1)),
          over8ms: deltas.filter((d) => d > 9.0).length,
          over16ms: deltas.filter((d) => d > 17.5).length,
          avgJsMs: Number(avgJs.toFixed(2)),
        };
      };

      const runFrames = async (count, fn) => {
        const deltas = [];
        const jsTimes = [];
        await new Promise((r) => requestAnimationFrame(r));
        let prev = performance.now();
        for (let i = 0; i < count; i += 1) {
          const t0 = performance.now();
          fn(i);
          jsTimes.push(performance.now() - t0);
          const now = await new Promise((r) => requestAnimationFrame(r));
          deltas.push(now - prev);
          prev = now;
        }
        return summarize(deltas, jsTimes);
      };

      const vp = document.querySelector('.fr-viewport');

      // 1. Pan over clear canvas (artboards centered below toolbar)
      window.__frames.zoomToFit(false);
      await new Promise((r) => requestAnimationFrame(r));
      const panClear = await runFrames(60, (i) => {
        vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i < 30 ? 12 : -12, deltaY: 0 }));
      });

      // 2. Pan WITH complex artboard positioned DIRECTLY UNDER the topbar Liquid Glass pills
      window.__frames.zoomTo(1.2, window.innerWidth / 2, window.innerHeight / 2, false);
      const card = document.querySelector('[data-frame-id="controls"]');
      if (card) {
        const r = card.getBoundingClientRect();
        // Move card up so its header + colored buttons sit right behind y=0..60 topbar!
        window.__frames.panBy(100 - r.left, -r.top - 20);
      }
      await new Promise((r) => requestAnimationFrame(r));
      const panUnderGlass = await runFrames(60, (i) => {
        vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i < 30 ? 8 : -8, deltaY: i % 2 === 0 ? 1 : -1 }));
      });

      // 3. Rapid pinch-zoom stream while artboard is directly under the topbar glass pills
      const zoomUnderGlass = await runFrames(40, (i) => {
        const deltaY = i < 20 ? -8 : 8;
        vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: 300, clientY: 80 }));
      });

      // 4. Liquid Glass morphing Page Select open + close
      const trigger = document.querySelector('.fr-title-trigger');
      trigger?.click();
      const selectMorphOpen = await runFrames(30, () => {});
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      const selectMorphClose = await runFrames(30, () => {});

      // 5. Idle observation (1000ms after settling) — check GlassSurface canvas draw activity & JS heap
      window.__frames.zoomToFit(false);
      await new Promise((r) => setTimeout(r, 400));
      let idleGlassDraws = 0;
      let idleFirstStack = "";
      const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function(...args) {
        idleGlassDraws += 1;
        if (!idleFirstStack) {
          idleFirstStack = (new Error().stack || "").split("\\n").slice(1, 6).join(" | ");
        }
        return origDrawImage.apply(this, args);
      };
      await new Promise((r) => setTimeout(r, 1000));
      CanvasRenderingContext2D.prototype.drawImage = origDrawImage;

      // Top slowest renderer resource timings
      const resources = performance
        .getEntriesByType('resource')
        .map((e) => ({
          name: e.name.replace(/^https?:\\/\\/[^/]+/, '').slice(0, 110),
          durationMs: Number(e.duration.toFixed(2)),
          transferBytes: e.transferSize || 0,
          encodedBytes: e.encodedBodySize || 0,
        }))
        .sort((a, b) => b.durationMs - a.durationMs);

      const mem = performance.memory
        ? {
            usedHeapMB: Number((performance.memory.usedJSHeapSize / 1048576).toFixed(1)),
            totalHeapMB: Number((performance.memory.totalJSHeapSize / 1048576).toFixed(1)),
          }
        : null;

      return {
        panClear,
        panUnderGlass,
        zoomUnderGlass,
        selectMorphOpen,
        selectMorphClose,
        idle1000ms: {
          canvas2dDrawImageCalls: idleGlassDraws,
          firstStack: idleFirstStack,
          memory: mem,
        },
        rendererResources: {
          count: resources.length,
          totalEncodedKB: Number((resources.reduce((s, r) => s + r.encodedBytes, 0) / 1024).toFixed(1)),
          topSlowest: resources.slice(0, 12),
        },
      };
    })()`);

    // 6. Measure real HMR edit latency on a `.frames/*.tsx` file (reversible comment/marker change)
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

    // Fetch Vite server-side timings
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
        spawnToMainEntryMs: MAIN_ENTRY_TS - cli.spawnTs,
        mainToAppReadyMs: appReadyTs - MAIN_ENTRY_TS,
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

async function runDesktopAppMode(cli, prestartedEnginePromise) {
  let activeEngine = null;
  let activeProjectRoot = null;
  let activeFramesDir = null;
  let mainWindow = null;
  let availableUpdate = null;

  const repoRoot = resolveFramesRepoRoot();
  const githubRepo = resolveGithubRepo(__dirname, repoRoot);
  const currentVersion = app.getVersion();

  function sendCommand(command) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("frames:command", command);
    }
  }

  function sendUpdateStatus(payload) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("frames:update-status", payload);
    }
  }

  async function installAvailableUpdate() {
    if (!availableUpdate || availableUpdate.status !== "available") {
      return { ok: false, reason: "no-update" };
    }
    const appPath = resolveCurrentAppBundlePath();
    if (!appPath) {
      if (availableUpdate.releaseUrl) {
        await shell.openExternal(availableUpdate.releaseUrl);
      }
      return { ok: true, openedReleasePage: true };
    }

    sendUpdateStatus({
      status: "downloading",
      latestVersion: availableUpdate.latestVersion,
    });
    try {
      await downloadAndInstallMacUpdate({
        update: availableUpdate,
        currentAppPath: appPath,
        currentPid: process.pid,
      });
      if (activeEngine) {
        await activeEngine.stop();
        activeEngine = null;
      }
      app.exit(0);
      return { ok: true };
    } catch (err) {
      sendUpdateStatus({
        status: "available",
        latestVersion: availableUpdate.latestVersion,
        error: err.message,
      });
      await dialog.showMessageBox(mainWindow ?? undefined, {
        type: "error",
        title: "Update Failed",
        message: `Could not install Frames ${availableUpdate.latestVersion}`,
        detail: err.message,
      });
      return { ok: false, error: err.message };
    }
  }

  async function runUpdateCheck({ interactive = false } = {}) {
    try {
      const result = await checkGithubRelease({
        repo: githubRepo,
        currentVersion,
      });

      if (result.status === "available") {
        availableUpdate = result;
        sendUpdateStatus({
          status: "available",
          latestVersion: result.latestVersion,
          releaseUrl: result.releaseUrl,
        });

        if (interactive) {
          const choice = await dialog.showMessageBox(mainWindow ?? undefined, {
            type: "info",
            title: "Update Available",
            message: `Frames ${result.latestVersion} is available (you have ${currentVersion}).`,
            detail: result.notes ? result.notes.slice(0, 600) : "Install the latest build from GitHub Releases?",
            buttons: ["Install & Restart", "Release Notes", "Later"],
            defaultId: 0,
            cancelId: 2,
          });
          if (choice.response === 0) {
            await installAvailableUpdate();
          } else if (choice.response === 1 && result.releaseUrl) {
            await shell.openExternal(result.releaseUrl);
          }
        }
        return result;
      }

      if (interactive) {
        if (result.status === "unconfigured") {
          await dialog.showMessageBox(mainWindow ?? undefined, {
            type: "info",
            title: "Updates Not Configured",
            message: "No GitHub repository is configured for updates yet.",
            detail: "Set `repository` in package.json or FRAMES_UPDATE_REPO=owner/repo.",
          });
        } else if (result.status === "manual-only") {
          const choice = await dialog.showMessageBox(mainWindow ?? undefined, {
            type: "info",
            title: "Update Available",
            message: `Frames ${result.latestVersion} is available.`,
            buttons: ["Open Releases", "Later"],
            defaultId: 0,
          });
          if (choice.response === 0 && result.releaseUrl) {
            await shell.openExternal(result.releaseUrl);
          }
        } else {
          await dialog.showMessageBox(mainWindow ?? undefined, {
            type: "info",
            title: "Up to Date",
            message: `Frames ${currentVersion} is the latest version.`,
          });
        }
      }
      return result;
    } catch (err) {
      if (interactive) {
        await dialog.showMessageBox(mainWindow ?? undefined, {
          type: "error",
          title: "Update Check Failed",
          message: "Could not check GitHub Releases for updates.",
          detail: err.message,
        });
      }
      return { status: "error", error: err.message };
    }
  }

  async function attachStartedEngine(started) {
    if (activeEngine && activeEngine !== started) {
      await activeEngine.stop();
    }
    activeEngine = started;
    activeProjectRoot = started.ready.projectRoot;
    activeFramesDir = started.ready.framesDir;
    writeLastProject(activeProjectRoot);

    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(started.ready.url);
    }
  }

  function focusMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  }

  async function openProject(dirPath) {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return;
    }
    if (activeProjectRoot === resolved && activeEngine) {
      focusMainWindow();
      return;
    }

    if (activeEngine) {
      await activeEngine.stop();
      activeEngine = null;
    }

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
  ipcMain.handle("frames:check-for-updates", () => runUpdateCheck({ interactive: true }));
  ipcMain.handle("frames:install-update", () => installAvailableUpdate());
  ipcMain.handle("frames:copy-text", async (_e, text) => {
    if (typeof text === "string") {
      await clipboard.writeText(text);
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle("frames:copy-frame-png", (_e, opts) =>
    copyFramePngToClipboard(activeEngine?.ready?.url, opts),
  );
  ipcMain.handle("frames:reveal-frames-folder", () => {
    const target = activeFramesDir || activeProjectRoot;
    if (target && fs.existsSync(target)) {
      shell.showItemInFolder(target);
    }
  });
  ipcMain.on("frames:set-theme-tone", (_e, tone) => {
    nativeTheme.themeSource = tone === "dark" ? "dark" : tone === "light" ? "light" : "system";
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(tone === "dark" ? "#0b0b0d" : "#dcdce1");
    }
  });

  const menuTemplate = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        {
          label: "Check for Updates…",
          click: () => void runUpdateCheck({ interactive: true }),
        },
        {
          label: "Install 'frames' Command in PATH…",
          click: async () => {
            try {
              const res = installCliCommandInPath();
              await dialog.showMessageBox(mainWindow ?? undefined, {
                type: "info",
                title: "CLI Installed",
                message: `Installed 'frames' at ${res.target}`,
                detail: res.inUserLocal
                  ? "Make sure ~/.local/bin is in your shell PATH."
                  : "Run `frames /path/to/repo` from any terminal.",
              });
            } catch (err) {
              await dialog.showMessageBox(mainWindow ?? undefined, {
                type: "error",
                title: "Could Not Install CLI",
                message: err.message,
              });
            }
          },
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "Open Project…",
          accelerator: "CmdOrCtrl+O",
          click: () => void promptForProjectFolder(),
        },
        {
          label: "Reveal .frames in Finder",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => {
            const target = activeFramesDir || activeProjectRoot;
            if (target) shell.showItemInFolder(target);
          },
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "Canvas",
      submenu: [
        {
          label: "Switch Exploration…",
          accelerator: "CmdOrCtrl+K",
          click: () => sendCommand("togglePageMenu"),
        },
        {
          label: "Toggle Interact Mode",
          accelerator: "I",
          click: () => sendCommand("toggleInteractive"),
        },
        {
          label: "Toggle Note Mode",
          accelerator: "N",
          click: () => sendCommand("toggleNoteMode"),
        },
        { type: "separator" },
        {
          label: "Zoom In",
          accelerator: "CmdOrCtrl+=",
          click: () => sendCommand("zoomIn"),
        },
        {
          label: "Zoom Out",
          accelerator: "CmdOrCtrl+-",
          click: () => sendCommand("zoomOut"),
        },
        {
          label: "Actual Size (100%)",
          accelerator: "CmdOrCtrl+0",
          click: () => sendCommand("zoomReset"),
        },
        {
          label: "Zoom to Fit",
          accelerator: "CmdOrCtrl+1",
          click: () => sendCommand("zoomToFit"),
        },
        { type: "separator" },
        {
          label: "Cycle Theme (Light / Dark / Both)",
          accelerator: "CmdOrCtrl+Shift+A",
          click: () => sendCommand("cycleTheme"),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "front" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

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
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  app.on("before-quit", () => {
    if (activeEngine) {
      void activeEngine.stop();
      activeEngine = null;
    }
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
    if (nextCli.projectDir) {
      void openProject(nextCli.projectDir);
    }
  });

  if (pendingOpenFilePath) {
    const dir = pendingOpenFilePath;
    pendingOpenFilePath = null;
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
    if (started) {
      await attachStartedEngine(started);
    } else if (cli.projectDir) {
      await openProject(cli.projectDir);
    }
  } else {
    const initialDir = cli.projectDir || readLastProject();
    if (initialDir) {
      await openProject(initialDir);
    } else {
      mainWindow.show();
      await promptForProjectFolder();
    }
  }

  // Quiet background update check 4s after launch (0ms boot impact).
  if (!process.env.FRAMES_CAPTURE_WINDOW && githubRepo) {
    const updateTimer = setTimeout(() => {
      void runUpdateCheck({ interactive: false });
    }, 4000);
    updateTimer.unref?.();
  }

  const captureWindowPath = process.env.FRAMES_CAPTURE_WINDOW;
  if (captureWindowPath && mainWindow && !mainWindow.isDestroyed()) {
    // Wait deterministically until first frame mounts rather than sleeping a fixed 1200ms.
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
    if (activeEngine) {
      await activeEngine.stop();
    }
    app.quit();
  }
}

const cli = parseCliArgs(process.argv);

let pendingOpenFilePath = null;
if (cli.mode === "app") {
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    pendingOpenFilePath = filePath;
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
      await runPerfMode(cli, prestartedEnginePromise, appReadyTs);
    } else {
      await runDesktopAppMode(cli, prestartedEnginePromise);
    }
  });
}
