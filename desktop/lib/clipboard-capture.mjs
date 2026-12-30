import { BrowserWindow, clipboard, ClipboardItem } from "electron";
import { sleep } from "./engine-bridge.mjs";

export async function copyFramePngToClipboard(engineUrl, opts) {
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
      captureWin.setContentSize(
        Math.max(box.x + box.width, 1),
        Math.max(box.y + box.height, 1),
      );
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
