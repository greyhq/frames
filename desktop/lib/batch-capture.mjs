import fs from "node:fs";
import path from "node:path";
import { stitchContactSheet } from "./contact-sheet.mjs";
import { logEvent } from "./logger.mjs";

export function isBatchRequest(opts) {
  return Boolean(
    opts.allFrames ||
      (Array.isArray(opts.frames) && opts.frames.length > 0) ||
      (Array.isArray(opts.themes) && opts.themes.length > 1) ||
      opts.sheetPath ||
      opts.outDir,
  );
}

/**
 * Captures multiple `(frame, theme)` targets in a single warm Electron pass,
 * optionally writing individual PNGs to `outDir` and/or stitching a labeled
 * contact sheet PNG to `sheetPath`.
 */
export async function executeBatchScreenshot(opts, { warmWindow, capturePngBuffer }) {
  const t0 = Date.now();
  const pageId = opts.pageId || "";
  const themes =
    Array.isArray(opts.themes) && opts.themes.length > 0
      ? opts.themes.map((t) => (t === "dark" ? "dark" : "light"))
      : [opts.theme === "dark" ? "dark" : "light"];

  let frameIds = Array.isArray(opts.frames) && opts.frames.length > 0
    ? opts.frames
    : opts.frameId
      ? [opts.frameId]
      : [];

  const win = await warmWindow.ensure();
  if (opts.allFrames || (frameIds.length === 1 && frameIds[0] === "*")) {
    const listed = await win.webContents.executeJavaScript(
      `window.__framesCapture.listFrames(${JSON.stringify(pageId)})`,
    );
    if (!listed?.found) {
      return {
        ok: false,
        kind: "page-not-found",
        error: `Page "${pageId || "(first)"}" not found`,
        availablePages: listed?.availablePages ?? [],
      };
    }
    if (listed.compileError) {
      return {
        ok: false,
        kind: "compile-error",
        error: listed.compileError.message,
        file: listed.compileError.file,
        ...(listed.compileError.line ? { line: listed.compileError.line } : {}),
        ...(listed.compileError.column ? { column: listed.compileError.column } : {}),
      };
    }
    frameIds = listed.frames;
    if (!Array.isArray(frameIds) || frameIds.length === 0) {
      return {
        ok: false,
        kind: "frame-not-found",
        error: `No frames found on page "${pageId || "(first)"}"`,
        availableFrames: [],
        availablePages: listed.availablePages ?? [],
      };
    }
  }
  if (frameIds.length === 0) {
    frameIds = [""];
  }

  const outDir = opts.outDir || "";
  const sheetPath = opts.sheetPath || "";
  if (!outDir && !sheetPath) {
    return {
      ok: false,
      error: "Batch screenshot requires --out-dir <dir> and/or --sheet <path.png>",
    };
  }
  if (outDir) fs.mkdirSync(outDir, { recursive: true });

  const outputs = [];
  const tiles = [];

  for (const frameId of frameIds) {
    for (const theme of themes) {
      const res = await capturePngBuffer({
        pageId,
        frameId,
        blockId: opts.blockId || "",
        selector: opts.selector || "",
        pad: opts.pad ?? 16,
        theme,
        scale: opts.scale || 2,
        waitMs: opts.waitMs || 0,
        strict: opts.strict !== false,
      });
      if (!res.ok) {
        logEvent("warn", "capture.batch.error", {
          pageId,
          frameId,
          theme,
          error: res.error,
        });
        return { ...res, frame: frameId || undefined, theme };
      }
      const nameBase = frameId || pageId || "page";
      const filePath = outDir
        ? path.join(outDir, `${nameBase}-${theme}.png`)
        : undefined;
      if (filePath) {
        fs.writeFileSync(filePath, res.png);
      }
      outputs.push({
        frame: frameId || undefined,
        theme,
        ...(filePath ? { output: filePath } : {}),
        width: res.box.width,
        height: res.box.height,
        scale: opts.scale || 2,
      });
      if (sheetPath) {
        tiles.push({
          label: `${nameBase} · ${theme}`,
          png: res.png,
        });
      }
    }
  }

  let sheetMeta = null;
  if (sheetPath && tiles.length > 0) {
    const activeWin = await warmWindow.ensure();
    const defaultCols =
      opts.sheetCols > 0
        ? opts.sheetCols
        : themes.length === 2 && frameIds.length > 1
          ? 2
          : Math.min(4, Math.ceil(Math.sqrt(tiles.length)));
    const stitched = await stitchContactSheet(activeWin, tiles, {
      columns: defaultCols,
      dark: themes.length === 1 && themes[0] === "dark",
    });
    fs.mkdirSync(path.dirname(sheetPath), { recursive: true });
    fs.writeFileSync(sheetPath, stitched.png);
    sheetMeta = {
      sheet: sheetPath,
      sheetWidth: stitched.width,
      sheetHeight: stitched.height,
    };
  }

  const durationMs = Date.now() - t0;
  logEvent("info", "capture.batch.done", {
    pageId,
    count: outputs.length,
    themes: themes.join(","),
    hasSheet: Boolean(sheetMeta),
    durationMs,
  });

  return {
    ok: true,
    page: pageId || undefined,
    count: outputs.length,
    durationMs,
    ...(sheetMeta ?? {}),
    outputs,
  };
}
