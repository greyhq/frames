import { app } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DESKTOP_DIR = path.resolve(__dirname, "..");

export function resolveFramesRepoRoot() {
  if (process.env.FRAMES_REPO_ROOT && fs.existsSync(process.env.FRAMES_REPO_ROOT)) {
    return process.env.FRAMES_REPO_ROOT;
  }
  if (fs.existsSync(path.join(DESKTOP_DIR, "engine", "index.html"))) {
    return DESKTOP_DIR;
  }
  const bundledMeta = path.join(DESKTOP_DIR, "repo-root.txt");
  if (fs.existsSync(bundledMeta)) {
    const candidate = fs.readFileSync(bundledMeta, "utf8").trim();
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return path.resolve(DESKTOP_DIR, "..");
}

export function resolveEngineRoot() {
  const bundled = path.join(DESKTOP_DIR, "engine");
  if (fs.existsSync(path.join(bundled, "index.html"))) {
    return bundled;
  }
  return path.join(resolveFramesRepoRoot(), "engine");
}

export function getPreloadPath() {
  return path.join(DESKTOP_DIR, "preload.cjs");
}

export function resolveCurrentAppBundlePath() {
  const marker = ".app/Contents/MacOS/";
  const idx = process.execPath.indexOf(marker);
  if (idx === -1) {
    return null;
  }
  return process.execPath.slice(0, idx + 4);
}

export function installCliCommandInPath() {
  const appPath = resolveCurrentAppBundlePath();
  const repoRoot = resolveFramesRepoRoot();
  const bundledCli = appPath
    ? path.join(appPath, "Contents", "Resources", "bin", "frames")
    : null;
  const sourceCli =
    bundledCli && fs.existsSync(bundledCli)
      ? bundledCli
      : path.join(repoRoot, "bin", "frames");

  if (!fs.existsSync(sourceCli)) {
    throw new Error(`CLI binary not found at ${sourceCli}`);
  }

  const candidateDirs = [
    "/usr/local/bin",
    "/opt/homebrew/bin",
    path.join(os.homedir(), ".local", "bin"),
  ];

  for (const dir of candidateDirs) {
    try {
      if (!fs.existsSync(dir)) {
        if (dir.startsWith(os.homedir())) {
          fs.mkdirSync(dir, { recursive: true });
        } else {
          continue;
        }
      }
      fs.accessSync(dir, fs.constants.W_OK);
      const target = path.join(dir, "frames");
      try {
        fs.unlinkSync(target);
      } catch {
        // ignore if missing
      }
      fs.symlinkSync(sourceCli, target);
      return { target, sourceCli, inUserLocal: dir.startsWith(os.homedir()) };
    } catch {
      // try next candidate dir
    }
  }

  throw new Error(
    "Could not find a writable bin directory (/usr/local/bin, /opt/homebrew/bin, or ~/.local/bin).",
  );
}

function getLastProjectFile() {
  return path.join(app.getPath("userData"), "last-project.txt");
}

export function readLastProject() {
  try {
    const p = fs.readFileSync(getLastProjectFile(), "utf8").trim();
    if (p && fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      return p;
    }
  } catch {
    // ignore
  }
  return null;
}

export function writeLastProject(projectRoot) {
  try {
    fs.mkdirSync(path.dirname(getLastProjectFile()), { recursive: true });
    fs.writeFileSync(getLastProjectFile(), projectRoot + "\n");
  } catch {
    // ignore
  }
}
