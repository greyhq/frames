import { BrowserWindow } from "electron";
import { sleep } from "./engine-bridge.mjs";
import { logEvent } from "./logger.mjs";
import {
  makeWarmRenderJs,
  READ_CAPTURE_STATE_JS,
} from "./capture-scripts.mjs";

export const BASE_W = 1600;
export const BASE_H = 1200;

/**
 * Capture a region via CDP Page.captureScreenshot, which synchronizes with Chromium's
 * Viz compositor commit so freshly decoded large images never race with stale buffers.
 */
export async function captureRegionPng(win, box, fullBox, scale = 2) {
  const wc = win.webContents;
  const dbg = wc.debugger;
  if (!dbg.isAttached()) dbg.attach("1.3");

  const targetScale = scale || 2;
  const needW = Math.max(BASE_W, fullBox.x + fullBox.width);
  const needH = Math.max(BASE_H, fullBox.y + fullBox.height);
  const currentDpr = await wc.executeJavaScript(`window.devicePixelRatio || 1`);
  const needsMetrics = Math.abs(currentDpr - targetScale) > 0.01;

  if (needsMetrics) {
    await dbg.sendCommand("Emulation.setDeviceMetricsOverride", {
      width: needW,
      height: needH,
      deviceScaleFactor: targetScale,
      mobile: false,
    });
    await wc.executeJavaScript(
      `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`,
    );
  }

  try {
    const { data } = await dbg.sendCommand("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: true,
      clip: {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        scale: 1,
      },
    });
    return Buffer.from(data, "base64");
  } finally {
    if (needsMetrics && !win.isDestroyed()) {
      try {
        await dbg.sendCommand("Emulation.clearDeviceMetricsOverride");
      } catch {
        // ignore
      }
    }
  }
}

export function createWarmCaptureWindow(engineUrl) {
  let win = null;
  let readyPromise = null;

  function reset() {
    readyPromise = null;
    if (win) {
      const stale = win;
      win = null;
      if (!stale.isDestroyed()) {
        try {
          stale.destroy();
        } catch {
          // ignore
        }
      }
    }
  }

  async function ensure() {
    if (win && !win.isDestroyed() && readyPromise) {
      try {
        await readyPromise;
        if (win && !win.isDestroyed()) return win;
      } catch {
        reset();
      }
    }

    const created = new BrowserWindow({
      width: BASE_W,
      height: BASE_H,
      show: false,
      paintWhenInitiallyHidden: true,
      enableLargerThanScreen: true,
      backgroundColor: "#dcdce1",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: true,
      },
    });
    win = created;
    created.webContents.setFrameRate(60);
    created.webContents.on("render-process-gone", (_e, details) => {
      logEvent("error", "capture.warm.crash", {
        reason: details?.reason,
        exitCode: details?.exitCode,
      });
      if (win === created) reset();
    });
    created.on("closed", () => {
      if (win === created) {
        win = null;
        readyPromise = null;
      }
    });

    const bootErrors = [];
    const onBootConsole = (event) => {
      if (event.level === "error") bootErrors.push(event.message);
    };
    created.webContents.on("console-message", onBootConsole);

    const bootStartedAt = Date.now();
    readyPromise = (async () => {
      try {
        await created.loadURL(`${engineUrl}/?capture=1&warm=1`);
        for (let i = 0; i < 500; i += 1) {
          if (created.isDestroyed()) {
            throw new Error("Warm capture window closed during boot");
          }
          const ready = await created.webContents.executeJavaScript(
            `Boolean(window.__framesCapture && typeof window.__framesCapture.render === 'function')`,
          );
          if (ready) {
            logEvent("info", "capture.warm.boot", { durationMs: Date.now() - bootStartedAt });
            return;
          }
          await sleep(15);
        }
        const suffix = bootErrors.length > 0 ? `: ${bootErrors.join(" | ")}` : "";
        throw new Error(`Timed out waiting for warm capture runtime${suffix}`);
      } finally {
        if (!created.isDestroyed()) {
          created.webContents.removeListener("console-message", onBootConsole);
        }
      }
    })();

    try {
      await readyPromise;
    } catch (err) {
      if (win === created) reset();
      throw err;
    }
    return created;
  }

  async function renderOnce({ pageId, frameId, theme, strict, waitMs = 0 }) {
    const t0 = Date.now();
    const w = await ensure();
    const pageErrors = [];
    const onConsole = (event) => {
      if (event.level === "error") pageErrors.push(event.message);
    };
    w.webContents.on("console-message", onConsole);
    try {
      const renderRes = await w.webContents.executeJavaScript(
        makeWarmRenderJs({ pageId, frameId, theme, strict, waitMs }),
      );
      if (!renderRes?.ok) {
        const detail = renderRes?.error || pageErrors[0] || "Warm capture render failed";
        const err = new Error(detail);
        err.pageErrors = pageErrors;
        throw err;
      }
      const state = await w.webContents.executeJavaScript(READ_CAPTURE_STATE_JS);
      logEvent("info", "capture.warm.render", {
        pageId,
        frameId,
        theme,
        waitMs,
        durationMs: Date.now() - t0,
        hasTarget: Boolean(state?.targetBox),
        errorKind: state?.errorState?.kind || null,
      });
      return { win: w, state, pageErrors };
    } finally {
      if (!w.isDestroyed()) {
        w.webContents.removeListener("console-message", onConsole);
      }
    }
  }

  async function render(req) {
    try {
      return await renderOnce(req);
    } catch (err) {
      logEvent("warn", "capture.warm.recover", {
        pageId: req.pageId,
        frameId: req.frameId,
        error: err instanceof Error ? err.message : String(err),
      });
      // Auto-recover from stale Vite dep hashes, full reloads, or crashed offscreen renderers
      // by recreating the warm capture window cleanly once before surfacing any error.
      reset();
      return await renderOnce(req);
    }
  }

  return { ensure, render, reset };
}
