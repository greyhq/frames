import { BrowserWindow, clipboard, ClipboardItem } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { sleep } from "./engine-bridge.mjs";
import {
  makeInspectJs,
  makeSubtargetJs,
  READ_CAPTURE_STATE_JS,
} from "./capture-scripts.mjs";
import { formatHeadlessErrorPayload } from "../modes/headless-loader.mjs";

const BASE_W = 1600;
const BASE_H = 1200;

export function getControlSocketPath(projectRoot) {
  let canonical = path.resolve(projectRoot);
  try {
    canonical = fs.realpathSync(canonical);
  } catch {
    // keep resolved path
  }
  const hash = crypto.createHash("sha1").update(canonical).digest("hex").slice(0, 12);
  return `/tmp/frames-ctl-${hash}.sock`;
}

export function createWarmCaptureService({ engineUrl, projectRoot }) {
  let win = null;
  let readyPromise = null;
  let queue = Promise.resolve();
  let server = null;
  const socketPath = getControlSocketPath(projectRoot);

  async function ensureWarmWindow() {
    if (win && !win.isDestroyed() && readyPromise) {
      await readyPromise;
      return win;
    }
    win = new BrowserWindow({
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
    win.webContents.setFrameRate(60);
    readyPromise = (async () => {
      await win.loadURL(`${engineUrl}/?capture=1&warm=1`);
      for (let i = 0; i < 150; i += 1) {
        const ready = await win.webContents.executeJavaScript(`Boolean(window.__framesCapture)`);
        if (ready) break;
        await sleep(10);
      }
    })();
    await readyPromise;
    return win;
  }

  async function renderInWarmWindow({ pageId, frameId, theme, strict }) {
    const w = await ensureWarmWindow();
    const pageErrors = [];
    const onConsole = (event) => {
      if (event.level === "error") pageErrors.push(event.message);
    };
    w.webContents.on("console-message", onConsole);
    try {
      await w.webContents.executeJavaScript(
        `window.__framesCapture.render(${JSON.stringify({ pageId, frameId, theme, strict })})`,
      );
      const state = await w.webContents.executeJavaScript(READ_CAPTURE_STATE_JS);
      return { win: w, state, pageErrors };
    } finally {
      w.webContents.removeListener("console-message", onConsole);
    }
  }

  async function capturePngBuffer({
    pageId,
    frameId,
    blockId = "",
    selector = "",
    pad = 16,
    theme = "light",
    scale = 2,
    strict = true,
  }) {
    const { win: w, state, pageErrors } = await renderInWarmWindow({
      pageId,
      frameId,
      theme,
      strict,
    });
    if (!state) {
      return { ok: false, error: pageErrors[0] || "Could not find #frames-capture-target in canvas" };
    }
    if (state.errorState) {
      return formatHeadlessErrorPayload(state, pageErrors);
    }
    let box = state.targetBox;
    const fullBox = state.targetBox;
    if (blockId || selector) {
      const sub = await w.webContents.executeJavaScript(makeSubtargetJs(blockId, selector, pad));
      if (sub.error) {
        return {
          ok: false,
          kind: "target-not-found",
          error: sub.error,
          ...(sub.availableBlocks ? { availableBlocks: sub.availableBlocks } : {}),
        };
      }
      box = sub.box;
    }

    const needW = Math.max(BASE_W, fullBox.x + fullBox.width);
    const needH = Math.max(BASE_H, fullBox.y + fullBox.height);
    const [curW, curH] = w.getContentSize();
    if (needW > curW || needH > curH) {
      w.setContentSize(needW, needH);
      await sleep(80);
    }

    let cdpScaled = false;
    if (scale && scale !== 2) {
      try {
        if (!w.webContents.debugger.isAttached()) w.webContents.debugger.attach("1.3");
        await w.webContents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", {
          width: needW,
          height: needH,
          deviceScaleFactor: scale,
          mobile: false,
        });
        cdpScaled = true;
        await w.webContents.executeJavaScript(`new Promise((r) => requestAnimationFrame(r))`);
      } catch {
        // fall back to default 2x scale
      }
    }

    const img = await w.webContents.capturePage({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    });
    if (cdpScaled) {
      try {
        await w.webContents.debugger.sendCommand("Emulation.clearDeviceMetricsOverride");
      } catch {
        // ignore
      }
    }
    if (img.isEmpty()) return { ok: false, error: "Captured image was empty" };
    return { ok: true, box, png: img.toPNG() };
  }

  const enqueue = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.then(() => {}, () => {});
    return run;
  };

  async function handleScreenshot(opts) {
    if (!opts.outputPath) return { ok: false, error: "Missing --output <path.png>" };
    const res = await capturePngBuffer(opts);
    if (!res.ok) return res;
    fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
    fs.writeFileSync(opts.outputPath, res.png);
    return {
      ok: true,
      output: opts.outputPath,
      width: res.box.width,
      height: res.box.height,
      scale: opts.scale || 2,
      ...(opts.blockId ? { block: opts.blockId } : {}),
      ...(opts.selector ? { selector: opts.selector } : {}),
    };
  }

  async function handleInspect(opts) {
    const { win: w, state, pageErrors } = await renderInWarmWindow({
      pageId: opts.pageId || "",
      frameId: opts.frameId || "",
      theme: opts.theme === "dark" ? "dark" : "light",
      strict: true,
    });
    if (!state) {
      return { ok: false, error: pageErrors[0] || "Could not find #frames-capture-target in canvas" };
    }
    if (state.errorState) return formatHeadlessErrorPayload(state, pageErrors);
    const data = await w.webContents.executeJavaScript(makeInspectJs(opts.selector || ""));
    return {
      ok: !data.selectorError,
      page: opts.pageId || "",
      frame: opts.frameId || undefined,
      theme: opts.theme === "dark" ? "dark" : "light",
      ...data,
    };
  }

  async function copyFramePng(opts) {
    return enqueue(async () => {
      const res = await capturePngBuffer({
        pageId: typeof opts?.pageId === "string" ? opts.pageId : "",
        frameId: typeof opts?.frameId === "string" ? opts.frameId : "",
        theme: opts?.theme === "dark" ? "dark" : "light",
        scale: 2,
        strict: false,
      });
      if (!res.ok) return { ok: false, error: res.error || "Could not copy PNG" };
      await clipboard.write([
        new ClipboardItem({ "image/png": new Blob([res.png], { type: "image/png" }) }),
      ]);
      return { ok: true, width: res.box.width, height: res.box.height, bytes: res.png.length };
    });
  }

  try { fs.unlinkSync(socketPath); } catch {}
  server = http.createServer((req, res) => {
    if (req.method !== "POST") {
      res.statusCode = 405;
      return res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      void enqueue(async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          const out =
            req.url === "/inspect" ? await handleInspect(body) : await handleScreenshot(body);
          res.statusCode = out.ok ? 200 : 400;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(out) + "\n");
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) +
              "\n",
          );
        }
      });
    });
  });
  server.listen(socketPath, () => {
    try { fs.chmodSync(socketPath, 0o600); } catch {}
  });
  server.on("error", () => {});

  const warmTimer = setTimeout(() => {
    void enqueue(() => ensureWarmWindow().catch(() => {}));
  }, 600);
  warmTimer.unref?.();

  return {
    socketPath,
    copyFramePng,
    async close() {
      clearTimeout(warmTimer);
      if (server) {
        try { server.close(); } catch {}
        server = null;
      }
      try { fs.unlinkSync(socketPath); } catch {}
      if (win && !win.isDestroyed()) {
        win.destroy();
        win = null;
      }
    },
  };
}
