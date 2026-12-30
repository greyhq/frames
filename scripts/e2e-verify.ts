import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const appBundle = path.join(repoRoot, "dist", "Frames.app");
const appBin = path.join(appBundle, "Contents", "MacOS", "Frames");
const targetProject = path.resolve(process.argv[2] ?? process.cwd());
const outputDir = path.resolve(process.argv[3] ?? path.join(repoRoot, "dist", "e2e-artifacts"));

fs.mkdirSync(outputDir, { recursive: true });

async function runCmd(
  cmd: string[],
  opts?: { cwd?: string; env?: Record<string, string | undefined> },
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, {
    cwd: opts?.cwd ?? repoRoot,
    env: opts?.env ? { ...process.env, ...opts.env } : process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

console.log("1. Checking Frames.app bundle & AppIcon assets…");
if (!fs.existsSync(appBin)) {
  console.error("FAIL: Missing", appBin);
  process.exit(1);
}
const hasIcon =
  fs.existsSync(path.join(appBundle, "Contents", "Resources", "Assets.car")) ||
  fs.existsSync(path.join(appBundle, "Contents", "Resources", "AppIcon.icns"));
if (!hasIcon) {
  console.error("FAIL: Missing compiled Liquid Glass AppIcon assets");
  process.exit(1);
}
console.log("   OK: Frames.app bundle & Liquid Glass icon assets present");

console.log("2. Running Chromium/Skia --self-test (fit, 1:1 pan, granular zoom, 250% Switch + sideways pan, live edit rings)…");
const selfTest = await runCmd([
  appBin,
  "--self-test",
  targetProject,
  "--output-dir",
  outputDir,
]);
if (selfTest.code !== 0) {
  console.error("FAIL: --self-test exited", selfTest.code, selfTest.stderr, selfTest.stdout);
  process.exit(1);
}
const report = JSON.parse(selfTest.stdout);
console.log(
  "   OK:",
  JSON.stringify(
    {
      chromium: report.chromiumVersion,
      electron: report.electronVersion,
      fitZoom: report.fitCentering.fitZoom,
      fitCentered: report.fitCentering.centered,
      notClippedBySidebar: report.fitCentering.notClippedBySidebar,
      panSensitivity1to1: report.panSensitivity,
      afterOneWheelNotch: report.zoomAt250.afterOneNotch,
      granularWheelOk: report.zoomAt250.granularWheelOk,
      driftAt250: [report.zoomAt250.driftX, report.zoomAt250.driftY],
      avgZoomJsMs: report.zoomAt250.avgZoomJsMs,
      thumbInsideSwitch: report.zoomAt250.thumbInsideSwitch,
      movedScreenX: report.dragAndSelect.movedScreenX,
      selectionLength: report.dragAndSelect.selectionLength,
      switchUnchanged: report.dragAndSelect.switchUnchanged,
      liveIndicatorOk: report.liveIndicatorOk,
    },
    null,
    2,
  ),
);

console.log("3. Checking agent CLI (frames list + frames screenshot)…");
const listRes = await runCmd([path.join(repoRoot, "bin", "frames"), "list", targetProject]);
if (listRes.code !== 0) {
  console.error("FAIL: frames list failed:", listRes.stderr);
  process.exit(1);
}
const listJson = JSON.parse(listRes.stdout);
console.log(`   OK: discovered ${listJson.pages.length} page(s) in ${listJson.projectName}`);

const preferredPage =
  listJson.pages.find((p: { id: string }) => p.id === "screener-exploration") ??
  listJson.pages[0];

const shotPath = path.join(outputDir, "agent-screenshot.png");
const shotRes = await runCmd([
  path.join(repoRoot, "bin", "frames"),
  "screenshot",
  targetProject,
  "--page",
  preferredPage?.id ?? "",
  ...(preferredPage?.id === "screener-exploration" ? ["--frame", "controls"] : []),
  "--theme",
  "light",
  "--output",
  shotPath,
]);
if (shotRes.code !== 0) {
  console.error("FAIL: frames screenshot failed:", shotRes.stderr);
  process.exit(1);
}
if (shotRes.stderr.trim()) {
  console.error("FAIL: frames screenshot printed unexpected stderr noise:", shotRes.stderr);
  process.exit(1);
}
console.log("   OK:", shotRes.stdout.trim());

console.log("4. Verifying live macOS Frames.app desktop window launch…");
const liveWindowShot = path.join(outputDir, "live-electron-window.png");
if (fs.existsSync(liveWindowShot)) {
  fs.unlinkSync(liveWindowShot);
}

const launchRes = await runCmd([
  "open",
  "-n",
  "--env",
  `FRAMES_CAPTURE_WINDOW=${liveWindowShot}`,
  appBundle,
  "--args",
  "--project",
  targetProject,
]);
if (launchRes.code !== 0) {
  console.error("FAIL: could not launch Frames.app:", launchRes.stderr);
  process.exit(1);
}

for (let attempt = 0; attempt < 40; attempt += 1) {
  await Bun.sleep(250);
  if (fs.existsSync(liveWindowShot)) {
    break;
  }
}

if (!fs.existsSync(liveWindowShot)) {
  console.error("FAIL: live Electron window did not finish loading & capture");
  process.exit(1);
}
console.log("   OK: captured live Chromium desktop window to", liveWindowShot);
console.log("\nAll E2E checks passed.");
