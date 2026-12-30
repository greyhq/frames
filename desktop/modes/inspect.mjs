import { app } from "electron";
import {
  formatHeadlessErrorPayload,
  loadHeadlessCapturePage,
} from "./headless-loader.mjs";

export async function runInspectMode(cli, prestartedEnginePromise) {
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
