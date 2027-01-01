import { BrowserWindow } from "electron";
import { sleep, startEngine } from "../lib/engine-bridge.mjs";

export async function loadHeadlessCapturePage(cli, prestartedEnginePromise) {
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
    ...(cli.waitMs > 0 ? { wait: String(cli.waitMs) } : {}),
  });
  await win.loadURL(`${engine.ready.url}/?${params.toString()}`);

  let state = null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    state = await win.webContents.executeJavaScript(`(async () => {
      if (document.documentElement.dataset.captureReady !== '1') {
        return null;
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

export function formatHeadlessErrorPayload(state, pageErrors) {
  const errState = state.errorState;
  const details =
    errState?.details && typeof errState.details === "object"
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
    ...(Array.isArray(details.availableFrames)
      ? { availableFrames: details.availableFrames }
      : {}),
    ...(Array.isArray(details.availablePages)
      ? { availablePages: details.availablePages }
      : {}),
    ...(pageErrors.length > 0 ? { pageErrors } : {}),
  };
}
