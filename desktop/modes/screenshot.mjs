import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { sleep } from "../lib/engine-bridge.mjs";
import {
  formatHeadlessErrorPayload,
  loadHeadlessCapturePage,
} from "./headless-loader.mjs";

export async function runScreenshotMode(cli, prestartedEnginePromise) {
  if (!cli.outputPath) {
    process.stderr.write(
      JSON.stringify({ ok: false, error: "Missing --output <path.png>" }) + "\n",
    );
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
            ...(Array.isArray(sub.availableBlocks)
              ? { availableBlocks: sub.availableBlocks }
              : {}),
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
