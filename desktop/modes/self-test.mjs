import { app, BrowserWindow, clipboard, ipcMain, nativeTheme } from "electron";
import fs from "node:fs";
import path from "node:path";
import { copyFramePngToClipboard } from "../lib/clipboard-capture.mjs";
import { sleep, startEngine } from "../lib/engine-bridge.mjs";
import { getPreloadPath } from "../lib/paths.mjs";
import {
  CMD_PAN_AND_MENU_SCRIPT,
  COPY_PNG_CLICK_SCRIPT,
  DRAG_CHECK_SCRIPT,
  FEEDBACK_CHECK_SCRIPT,
  FIT_CHECK_SCRIPT,
  PAN_SENSITIVITY_SCRIPT,
  ZOOM_REPORT_SCRIPT,
} from "./self-test-scripts.mjs";

export async function runSelfTestMode(cli) {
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
        preload: getPreloadPath(),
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

    const captureClip = async (clip, filename) => {
      const img = await win.webContents.capturePage(clip);
      const outPath = path.join(cli.outputDir, filename);
      fs.writeFileSync(outPath, img.toPNG());
      return outPath;
    };

    let fitCheck = null;
    for (let i = 0; i < 80; i += 1) {
      try {
        fitCheck = await win.webContents.executeJavaScript(FIT_CHECK_SCRIPT);
      } catch {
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

    await sleep(120);
    const windowShot = await captureClip(
      { x: 0, y: 0, width: 1440, height: 900 },
      "electron-window-initial.png",
    );

    const panSensitivity = await win.webContents.executeJavaScript(PAN_SENSITIVITY_SCRIPT);
    const zoomReport = await win.webContents.executeJavaScript(ZOOM_REPORT_SCRIPT);

    await win.webContents.executeJavaScript(`(async () => {
      window.__frames.panBy(-80, 0);
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => setTimeout(r, 150));
    })()`);
    const zoomShot = await captureClip(
      { x: 260, y: 190, width: 920, height: 520 },
      "chromium-zoom-250.png",
    );

    const dragResult = await win.webContents.executeJavaScript(DRAG_CHECK_SCRIPT);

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
        return Boolean(
          document.querySelector('[data-frame-id="controls"][data-edit-status="editing"]') &&
          document.querySelector('.fr-block-ring')
        );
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

    await win.webContents.executeJavaScript(`document.querySelector('.fr-title-trigger')?.click()`);
    await sleep(850);
    const popoverShot = await captureClip(
      { x: 60, y: 0, width: 400, height: 280 },
      "chromium-title-popover.png",
    );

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

    const feedbackCheck = await win.webContents.executeJavaScript(FEEDBACK_CHECK_SCRIPT);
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

    await clipboard.clear();
    const copyPngAndCmdPan = await win.webContents.executeJavaScript(CMD_PAN_AND_MENU_SCRIPT);
    await sleep(140);
    if (copyPngAndCmdPan.menuRect) {
      await captureClip(copyPngAndCmdPan.menuRect, "chromium-context-menu.png");
    }
    copyPngAndCmdPan.finalToast = await win.webContents.executeJavaScript(COPY_PNG_CLICK_SCRIPT);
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

    process.stdout.write(
      JSON.stringify(
        {
          ok,
          chromiumVersion: process.versions.chrome,
          electronVersion: process.versions.electron,
          fitCentering: fitCheck,
          panSensitivity,
          zoomAt250: zoomReport,
          dragAndSelect: dragResult,
          liveIndicatorOk,
          feedbackCheck,
          pngCopyAndCmdPan: { ...copyPngAndCmdPan, clipboardHasPng, ok: pngCopyOk },
          artifacts: { windowShot, zoomShot, liveShot, popoverShot, darkModeShot, feedbackShot },
        },
        null,
        2,
      ) + "\n",
    );
    win.destroy();
    await engine.stop();
    app.exit(ok ? 0 : 1);
  } catch (err) {
    if (engine) await engine.stop();
    process.stderr.write(`[frames self-test] ${err.message}\n`);
    app.exit(1);
  }
}
