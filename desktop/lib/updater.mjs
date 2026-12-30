import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Pure semver comparison (major.minor.patch, ignoring leading `v` or prerelease suffix).
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareVersions(a, b) {
  const parse = (raw) =>
    String(raw ?? "")
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/**
 * Selects the matching macOS zip asset for the current CPU architecture from a GitHub Release.
 */
export function selectReleaseAsset(assets, arch = process.arch) {
  if (!Array.isArray(assets)) {
    return null;
  }
  const archTokens = arch === "arm64" ? ["arm64", "aarch64"] : ["x64", "x86_64", "amd64"];

  const zipAssets = assets.filter(
    (a) =>
      a &&
      typeof a.name === "string" &&
      typeof a.browser_download_url === "string" &&
      a.name.endsWith(".zip"),
  );

  // Prefer explicit darwin + arch match, then arch match, then universal darwin zip.
  return (
    zipAssets.find(
      (a) =>
        a.name.toLowerCase().includes("darwin") &&
        archTokens.some((tok) => a.name.toLowerCase().includes(tok)),
    ) ??
    zipAssets.find((a) =>
      archTokens.some((tok) => a.name.toLowerCase().includes(tok)),
    ) ??
    zipAssets.find((a) => a.name.toLowerCase().includes("universal")) ??
    null
  );
}

/**
 * Parses a standard `SHA256SUMS.txt` (`<hex>  <filename>`) into a filename -> sha256 map.
 */
export function parseSha256Sums(content) {
  const map = new Map();
  for (const line of String(content ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match) {
      map.set(path.basename(match[2].trim()), match[1].toLowerCase());
    }
  }
  return map;
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

/**
 * Resolves the `owner/repo` GitHub slug from env override, bundled metadata, or package.json.
 */
export function resolveGithubRepo(appResourceDir, fallbackRepoRoot) {
  if (process.env.FRAMES_UPDATE_REPO) {
    return process.env.FRAMES_UPDATE_REPO.trim();
  }
  const candidates = [
    path.join(appResourceDir, "package.json"),
    fallbackRepoRoot ? path.join(fallbackRepoRoot, "package.json") : null,
  ].filter(Boolean);

  for (const pkgPath of candidates) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const rawRepo =
        typeof pkg.repository === "string"
          ? pkg.repository
          : pkg.repository?.url ?? pkg.frames?.githubRepo;
      if (typeof rawRepo === "string" && rawRepo.trim()) {
        const cleaned = rawRepo
          .trim()
          .replace(/^git\+/, "")
          .replace(/^https?:\/\/github\.com\//, "")
          .replace(/^git@github\.com:/, "")
          .replace(/\.git$/, "")
          .replace(/^\/+|\/+$/g, "");
        if (/^[^/]+\/[^/]+$/.test(cleaned)) {
          return cleaned;
        }
      }
    } catch {
      // ignore invalid package.json
    }
  }
  return null;
}

/**
 * Checks GitHub Releases API for a newer version than `currentVersion`.
 */
export async function checkGithubRelease({
  repo,
  currentVersion,
  arch = process.arch,
  fetchImpl = fetch,
}) {
  if (!repo) {
    return { status: "unconfigured" };
  }

  const res = await fetchImpl(
    `https://api.github.com/repos/${repo}/releases/latest`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Frames/${currentVersion}`,
      },
    },
  );

  if (res.status === 404) {
    return { status: "up-to-date", currentVersion };
  }
  if (!res.ok) {
    throw new Error(`GitHub Releases check failed (${res.status})`);
  }

  const release = await res.json();
  const latestVersion = String(release.tag_name ?? release.name ?? "").replace(
    /^v/i,
    "",
  );
  if (!latestVersion || compareVersions(latestVersion, currentVersion) <= 0) {
    return { status: "up-to-date", currentVersion, latestVersion };
  }

  const asset = selectReleaseAsset(release.assets, arch);
  if (!asset) {
    return {
      status: "manual-only",
      currentVersion,
      latestVersion,
      releaseUrl: release.html_url ?? `https://github.com/${repo}/releases/latest`,
    };
  }

  const checksumsAsset = (release.assets ?? []).find(
    (a) => a && typeof a.name === "string" && a.name === "SHA256SUMS.txt",
  );

  return {
    status: "available",
    currentVersion,
    latestVersion,
    assetName: asset.name,
    downloadUrl: asset.browser_download_url,
    checksumsUrl: checksumsAsset?.browser_download_url ?? null,
    releaseUrl: release.html_url ?? `https://github.com/${repo}/releases/latest`,
    notes: typeof release.body === "string" ? release.body : "",
  };
}

/**
 * Downloads the macOS `.zip` release asset, verifies optional SHA-256 checksum,
 * unpacks the `.app` bundle, and spawns a detached handoff script to atomically
 * replace the running `Frames.app` bundle and relaunch.
 */
export async function downloadAndInstallMacUpdate({
  update,
  currentAppPath,
  currentPid = process.pid,
  fetchImpl = fetch,
}) {
  if (!currentAppPath || !currentAppPath.endsWith(".app")) {
    throw new Error("Auto-install is only supported when running from Frames.app");
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "frames-update-"));
  const zipPath = path.join(workDir, update.assetName);
  const unpackDir = path.join(workDir, "unpacked");
  fs.mkdirSync(unpackDir, { recursive: true });

  const zipRes = await fetchImpl(update.downloadUrl, {
    headers: { "User-Agent": `Frames/${update.currentVersion}` },
  });
  if (!zipRes.ok) {
    throw new Error(`Download failed (${zipRes.status})`);
  }
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  fs.writeFileSync(zipPath, zipBuf);

  if (update.checksumsUrl) {
    const sumRes = await fetchImpl(update.checksumsUrl, {
      headers: { "User-Agent": `Frames/${update.currentVersion}` },
    });
    if (sumRes.ok) {
      const sums = parseSha256Sums(await sumRes.text());
      const expected = sums.get(update.assetName);
      if (expected) {
        const actual = sha256File(zipPath);
        if (actual !== expected) {
          throw new Error(
            `Checksum mismatch for ${update.assetName}: expected ${expected}, got ${actual}`,
          );
        }
      }
    }
  }

  await new Promise((resolve, reject) => {
    const proc = spawn("ditto", ["-xk", zipPath, unpackDir], { stdio: "pipe" });
    let err = "";
    proc.stderr.on("data", (d) => (err += d.toString("utf8")));
    proc.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Unpack failed: ${err.trim()}`)),
    );
  });

  const unpackedEntries = fs.readdirSync(unpackDir);
  const appEntry = unpackedEntries.find((name) => name.endsWith(".app"));
  if (!appEntry) {
    throw new Error("Downloaded archive did not contain a .app bundle");
  }
  const newAppPath = path.join(unpackDir, appEntry);

  const scriptPath = path.join(workDir, "apply-update.sh");
  const script = `#!/usr/bin/env bash
set -euo pipefail
TARGET_APP=${JSON.stringify(currentAppPath)}
NEW_APP=${JSON.stringify(newAppPath)}
WORK_DIR=${JSON.stringify(workDir)}
OLD_PID=${Number(currentPid)}

for _ in $(seq 1 60); do
  if ! kill -0 "$OLD_PID" 2>/dev/null; then
    break
  fi
  sleep 0.2
done

BACKUP_APP="\${TARGET_APP}.backup"
rm -rf "$BACKUP_APP"
mv "$TARGET_APP" "$BACKUP_APP"
if mv "$NEW_APP" "$TARGET_APP"; then
  rm -rf "$BACKUP_APP"
else
  mv "$BACKUP_APP" "$TARGET_APP"
  exit 1
fi
xattr -cr "$TARGET_APP" 2>/dev/null || true
open -n "$TARGET_APP"
rm -rf "$WORK_DIR"
`;
  fs.writeFileSync(scriptPath, script, { mode: 0o755 });

  const child = spawn("bash", [scriptPath], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  return { newAppPath, workDir };
}
