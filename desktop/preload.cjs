const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("framesDesktop", {
  isDesktop: true,
  platform: process.platform,
  openProjectDialog: () => ipcRenderer.invoke("frames:open-project-dialog"),
  revealFramesFolder: () => ipcRenderer.invoke("frames:reveal-frames-folder"),
  openProjectPath: (dirPath) =>
    ipcRenderer.invoke("frames:open-project-path", dirPath),
  checkForUpdates: () => ipcRenderer.invoke("frames:check-for-updates"),
  installUpdate: () => ipcRenderer.invoke("frames:install-update"),
  copyFramePng: (opts) => ipcRenderer.invoke("frames:copy-frame-png", opts),
  copyText: (text) => ipcRenderer.invoke("frames:copy-text", text),
  setThemeTone: (tone) => ipcRenderer.send("frames:set-theme-tone", tone),
  onCommand: (listener) => {
    const handler = (_event, command) => listener(command);
    ipcRenderer.on("frames:command", handler);
    return () => ipcRenderer.removeListener("frames:command", handler);
  },
  onUpdateStatus: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("frames:update-status", handler);
    return () => ipcRenderer.removeListener("frames:update-status", handler);
  },
});
