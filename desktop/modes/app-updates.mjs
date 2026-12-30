import { app, dialog, shell } from "electron";
import { resolveCurrentAppBundlePath } from "../lib/paths.mjs";
import {
  checkGithubRelease,
  downloadAndInstallMacUpdate,
} from "../lib/updater.mjs";

export function createAppUpdater({
  githubRepo,
  currentVersion,
  getMainWindow,
  sendUpdateStatus,
  stopActiveEngine,
}) {
  let availableUpdate = null;

  async function installAvailableUpdate() {
    if (!availableUpdate || availableUpdate.status !== "available") {
      return { ok: false, reason: "no-update" };
    }
    const appPath = resolveCurrentAppBundlePath();
    if (!appPath) {
      if (availableUpdate.releaseUrl) {
        await shell.openExternal(availableUpdate.releaseUrl);
      }
      return { ok: true, openedReleasePage: true };
    }

    sendUpdateStatus({
      status: "downloading",
      latestVersion: availableUpdate.latestVersion,
    });
    try {
      await downloadAndInstallMacUpdate({
        update: availableUpdate,
        currentAppPath: appPath,
        currentPid: process.pid,
      });
      await stopActiveEngine();
      app.exit(0);
      return { ok: true };
    } catch (err) {
      sendUpdateStatus({
        status: "available",
        latestVersion: availableUpdate.latestVersion,
        error: err.message,
      });
      await dialog.showMessageBox(getMainWindow() ?? undefined, {
        type: "error",
        title: "Update Failed",
        message: `Could not install Frames ${availableUpdate.latestVersion}`,
        detail: err.message,
      });
      return { ok: false, error: err.message };
    }
  }

  async function runUpdateCheck({ interactive = false } = {}) {
    try {
      const result = await checkGithubRelease({
        repo: githubRepo,
        currentVersion,
      });

      if (result.status === "available") {
        availableUpdate = result;
        sendUpdateStatus({
          status: "available",
          latestVersion: result.latestVersion,
          releaseUrl: result.releaseUrl,
        });

        if (interactive) {
          const choice = await dialog.showMessageBox(getMainWindow() ?? undefined, {
            type: "info",
            title: "Update Available",
            message: `Frames ${result.latestVersion} is available (you have ${currentVersion}).`,
            detail: result.notes
              ? result.notes.slice(0, 600)
              : "Install the latest build from GitHub Releases?",
            buttons: ["Install & Restart", "Release Notes", "Later"],
            defaultId: 0,
            cancelId: 2,
          });
          if (choice.response === 0) {
            await installAvailableUpdate();
          } else if (choice.response === 1 && result.releaseUrl) {
            await shell.openExternal(result.releaseUrl);
          }
        }
        return result;
      }

      if (interactive) {
        if (result.status === "unconfigured") {
          await dialog.showMessageBox(getMainWindow() ?? undefined, {
            type: "info",
            title: "Updates Not Configured",
            message: "No GitHub repository is configured for updates yet.",
            detail: "Set `repository` in package.json or FRAMES_UPDATE_REPO=owner/repo.",
          });
        } else if (result.status === "manual-only") {
          const choice = await dialog.showMessageBox(getMainWindow() ?? undefined, {
            type: "info",
            title: "Update Available",
            message: `Frames ${result.latestVersion} is available.`,
            buttons: ["Open Releases", "Later"],
            defaultId: 0,
          });
          if (choice.response === 0 && result.releaseUrl) {
            await shell.openExternal(result.releaseUrl);
          }
        } else {
          await dialog.showMessageBox(getMainWindow() ?? undefined, {
            type: "info",
            title: "Up to Date",
            message: `Frames ${currentVersion} is the latest version.`,
          });
        }
      }
      return result;
    } catch (err) {
      if (interactive) {
        await dialog.showMessageBox(getMainWindow() ?? undefined, {
          type: "error",
          title: "Update Check Failed",
          message: "Could not check GitHub Releases for updates.",
          detail: err.message,
        });
      }
      return { status: "error", error: err.message };
    }
  }

  return { runUpdateCheck, installAvailableUpdate };
}
