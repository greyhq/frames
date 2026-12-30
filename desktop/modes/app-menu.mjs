import { app, dialog, Menu, shell } from "electron";
import { installCliCommandInPath } from "../lib/paths.mjs";

export function installApplicationMenu({
  getMainWindow,
  getRevealTarget,
  sendCommand,
  promptForProjectFolder,
  onCheckForUpdates,
}) {
  const menuTemplate = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        {
          label: "Check for Updates…",
          click: () => void onCheckForUpdates(),
        },
        {
          label: "Install 'frames' Command in PATH…",
          click: async () => {
            try {
              const res = installCliCommandInPath();
              await dialog.showMessageBox(getMainWindow() ?? undefined, {
                type: "info",
                title: "CLI Installed",
                message: `Installed 'frames' at ${res.target}`,
                detail: res.inUserLocal
                  ? "Make sure ~/.local/bin is in your shell PATH."
                  : "Run `frames /path/to/repo` from any terminal.",
              });
            } catch (err) {
              await dialog.showMessageBox(getMainWindow() ?? undefined, {
                type: "error",
                title: "Could Not Install CLI",
                message: err.message,
              });
            }
          },
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "Open Project…",
          accelerator: "CmdOrCtrl+O",
          click: () => void promptForProjectFolder(),
        },
        {
          label: "Reveal .frames in Finder",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => {
            const target = getRevealTarget();
            if (target) shell.showItemInFolder(target);
          },
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "Canvas",
      submenu: [
        {
          label: "Switch Exploration…",
          accelerator: "CmdOrCtrl+K",
          click: () => sendCommand("togglePageMenu"),
        },
        {
          label: "Toggle Interact Mode",
          accelerator: "I",
          click: () => sendCommand("toggleInteractive"),
        },
        {
          label: "Toggle Note Mode",
          accelerator: "N",
          click: () => sendCommand("toggleNoteMode"),
        },
        { type: "separator" },
        {
          label: "Zoom In",
          accelerator: "CmdOrCtrl+=",
          click: () => sendCommand("zoomIn"),
        },
        {
          label: "Zoom Out",
          accelerator: "CmdOrCtrl+-",
          click: () => sendCommand("zoomOut"),
        },
        {
          label: "Actual Size (100%)",
          accelerator: "CmdOrCtrl+0",
          click: () => sendCommand("zoomReset"),
        },
        {
          label: "Zoom to Fit",
          accelerator: "CmdOrCtrl+1",
          click: () => sendCommand("zoomToFit"),
        },
        { type: "separator" },
        {
          label: "Cycle Theme (Light / Dark / Both)",
          accelerator: "CmdOrCtrl+Shift+A",
          click: () => sendCommand("cycleTheme"),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "front" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));
}
