import { clipboard, ClipboardItem } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { makeInspectJs, makeSubtargetJs } from "./capture-scripts.mjs";
import {
  executeBatchScreenshot,
  isBatchRequest,
} from "./batch-capture.mjs";
import {
  captureRegionPng,
  createWarmCaptureWindow,
} from "./capture-window.mjs";
import { logEvent } from "./logger.mjs";
import { formatHeadlessErrorPayload } from "../modes/headless-loader.mjs";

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
  const warmWindow = createWarmCaptureWindow(engineUrl);
  let queue = Promise.resolve();
  let server = null;
  const socketPath = getControlSocketPath(projectRoot);

  async function capturePngBuffer({
    pageId,
    frameId,
    blockId = "",
    selector = "",
    pad = 16,
    theme = "light",
    scale = 2,
    waitMs = 0,
    strict = true,
  }) {
    const { win: w, state, pageErrors } = await warmWindow.render({
      pageId,
      frameId,
      theme,
      waitMs,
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

    const png = await captureRegionPng(w, box, fullBox, scale || 2);
    if (!png || png.length === 0) return { ok: false, error: "Captured image was empty" };
    return { ok: true, box, png };
  }

  const enqueue = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.then(() => {}, () => {});
    return run;
  };

  async function handleScreenshot(opts) {
    if (isBatchRequest(opts)) {
      return executeBatchScreenshot(opts, { warmWindow, capturePngBuffer });
    }
    if (!opts.outputPath) return { ok: false, error: "Missing --output <path.png>" };
    const t0 = Date.now();
    const res = await capturePngBuffer(opts);
    if (!res.ok) return res;
    fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
    fs.writeFileSync(opts.outputPath, res.png);
    logEvent("info", "capture.screenshot.done", {
      pageId: opts.pageId || "",
      frameId: opts.frameId || "",
      theme: opts.theme || "light",
      durationMs: Date.now() - t0,
    });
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
    const { win: w, state, pageErrors } = await warmWindow.render({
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
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
              ...(Array.isArray(err?.pageErrors) && err.pageErrors.length > 0
                ? { pageErrors: err.pageErrors }
                : {}),
            }) + "\n",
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
    void enqueue(() => warmWindow.ensure().catch(() => {}));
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
      warmWindow.reset();
    },
  };
}
