import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import {
  executeBatchScreenshot,
  isBatchRequest,
} from "../lib/batch-capture.mjs";
import { makeSubtargetJs } from "../lib/capture-scripts.mjs";
import {
  captureRegionPng,
  createWarmCaptureWindow,
} from "../lib/capture-window.mjs";
import { startEngine } from "../lib/engine-bridge.mjs";
import {
  formatHeadlessErrorPayload,
  loadHeadlessCapturePage,
} from "./headless-loader.mjs";

export async function runScreenshotMode(cli, prestartedEnginePromise) {
  if (isBatchRequest(cli)) {
    let engine = null;
    let warmWindow = null;
    try {
      const projectDir = cli.projectDir ?? process.cwd();
      engine = prestartedEnginePromise
        ? await prestartedEnginePromise
        : await startEngine(projectDir);
      warmWindow = createWarmCaptureWindow(engine.ready.url);
      const capturePngBuffer = async (opts) => {
        const { win, state, pageErrors } = await warmWindow.render(opts);
        if (!state) return { ok: false, error: pageErrors[0] || "Could not find #frames-capture-target in canvas" };
        if (state.errorState) return formatHeadlessErrorPayload(state, pageErrors);
        let box = state.targetBox;
        if (opts.blockId || opts.selector) {
          const sub = await win.webContents.executeJavaScript(
            makeSubtargetJs(opts.blockId, opts.selector, opts.pad),
          );
          if (sub.error) return { ok: false, kind: "target-not-found", error: sub.error, availableBlocks: sub.availableBlocks };
          box = sub.box;
        }
        const png = await captureRegionPng(win, box, state.targetBox, opts.scale || 2);
        return { ok: true, box, png };
      };
      const out = await executeBatchScreenshot(cli, { warmWindow, capturePngBuffer });
      warmWindow.reset();
      await engine.stop();
      (out.ok ? process.stdout : process.stderr).write(JSON.stringify(out) + "\n");
      app.exit(out.ok ? 0 : 1);
      return;
    } catch (err) {
      warmWindow?.reset();
      if (engine) await engine.stop();
      process.stderr.write(
        JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) + "\n",
      );
      app.exit(1);
      return;
    }
  }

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
      const sub = await win.webContents.executeJavaScript(
        makeSubtargetJs(cli.blockId, cli.selector, cli.pad),
      );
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

    const png = await captureRegionPng(win, box, fullBox, cli.scale || 2);
    fs.mkdirSync(path.dirname(cli.outputPath), { recursive: true });
    fs.writeFileSync(cli.outputPath, png);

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
