#!/usr/bin/env bun
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = path.resolve(import.meta.dir, "..");
const targetProject = path.resolve(process.argv[2] ?? process.cwd());
const warmRuns = Number.parseInt(process.argv[3] ?? "5", 10) || 5;
const framesBin = path.join(repoRoot, "dist", "Frames.app", "Contents", "MacOS", "Frames");

if (!fs.existsSync(framesBin)) {
  console.error(`Missing ${framesBin}. Run 'bun run build:desktop' first.`);
  process.exit(1);
}

function clearCaches() {
  for (const dir of [
    path.join(os.tmpdir(), "frames-vite-cache"),
    path.join(os.tmpdir(), "frames-css-cache"),
  ]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function extractJson(stdout: string) {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error(`No JSON in stdout:\n${stdout}`);
  }
  return JSON.parse(stdout.slice(start, end + 1));
}

function runPerfOnce() {
  const spawnTs = Date.now();
  const res = spawnSync(
    framesBin,
    ["--perf", "--project", targetProject, "--spawn-ts", String(spawnTs)],
    {
      encoding: "utf8",
      env: { ...process.env, FRAMES_PERF: "1" },
      timeout: 45_000,
    },
  );
  if (res.status !== 0) {
    throw new Error(`--perf exited ${res.status}:\n${res.stderr}\n${res.stdout}`);
  }
  return extractJson(res.stdout);
}

function runScreenshotOnce() {
  const outPng = path.join(os.tmpdir(), `frames-perf-shot-${Date.now()}.png`);
  const t0 = Date.now();
  const res = spawnSync(
    framesBin,
    [
      "--screenshot",
      "--project",
      targetProject,
      "--page",
      "screener-exploration",
      "--frame",
      "controls",
      "--output",
      outPng,
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  const ms = Date.now() - t0;
  try {
    fs.unlinkSync(outPng);
  } catch {
    // ignore
  }
  if (res.status !== 0) {
    throw new Error(`--screenshot exited ${res.status}: ${res.stderr}`);
  }
  return ms;
}

function stats(values: number[]) {
  if (values.length === 0) {
    return { min: null, median: null, max: null, all: [] as number[] };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[mid]!
      : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return {
    min: Number(sorted[0]!.toFixed(1)),
    median: Number(median.toFixed(1)),
    max: Number(sorted[sorted.length - 1]!.toFixed(1)),
    all: values.map((v) => Number(v.toFixed(1))),
  };
}

console.log(`Benchmarking Frames against ${targetProject} (1 cold + ${warmRuns} warm + 3 screenshot runs)…\n`);

// 1. Cold cache run
clearCaches();
const cold = runPerfOnce();

// 2. Warm runs
const warms = [];
for (let i = 0; i < warmRuns; i += 1) {
  warms.push(runPerfOnce());
}

// 3. Agent screenshot runs
const shotTimes: number[] = [];
for (let i = 0; i < 3; i += 1) {
  shotTimes.push(runScreenshotOnce());
}

const summary = {
  targetProject,
  errors: {
    cold: cold.consoleErrorCount,
    warmTotal: warms.reduce((s, w) => s + w.consoleErrorCount, 0),
  },
  coldStartup: cold.startup,
  coldCssCompiles: cold.serverPerf?.cssCompiles ?? [],
  warmStartup: {
    totalStartupMs: stats(warms.map((w) => w.startup.totalStartupMs)),
    spawnToMainEntryMs: stats(warms.map((w) => w.startup.spawnToMainEntryMs)),
    mainToAppReadyMs: stats(warms.map((w) => w.startup.mainToAppReadyMs)),
    runtimeImportMs: stats(warms.map((w) => w.startup.runtimeImportMs)),
    viteListenMs: stats(warms.map((w) => w.startup.viteListenMs)),
    loadUrlToDomReadyMs: stats(warms.map((w) => w.startup.loadUrlToDomReadyMs)),
    loadUrlToFirstArtboardMs: stats(warms.map((w) => w.startup.loadUrlToFirstArtboardMs)),
  },
  hmrEditMs: stats(warms.map((w) => w.hmrEditMs).filter((v): v is number => typeof v === "number")),
  agentScreenshotMs: stats(shotTimes),
  interactiveWarmMedian: {
    panClear: {
      p50Ms: stats(warms.map((w) => w.interactive.panClear.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.panClear.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.panClear.maxMs)).median,
      over16ms: stats(warms.map((w) => w.interactive.panClear.over16ms)).median,
      avgJsMs: stats(warms.map((w) => w.interactive.panClear.avgJsMs)).median,
    },
    panUnderGlass: {
      p50Ms: stats(warms.map((w) => w.interactive.panUnderGlass.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.panUnderGlass.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.panUnderGlass.maxMs)).median,
      over16ms: stats(warms.map((w) => w.interactive.panUnderGlass.over16ms)).median,
      avgJsMs: stats(warms.map((w) => w.interactive.panUnderGlass.avgJsMs)).median,
    },
    zoomUnderGlass: {
      p50Ms: stats(warms.map((w) => w.interactive.zoomUnderGlass.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.zoomUnderGlass.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.zoomUnderGlass.maxMs)).median,
      over16ms: stats(warms.map((w) => w.interactive.zoomUnderGlass.over16ms)).median,
      avgJsMs: stats(warms.map((w) => w.interactive.zoomUnderGlass.avgJsMs)).median,
    },
    selectMorphOpen: {
      p50Ms: stats(warms.map((w) => w.interactive.selectMorphOpen.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.selectMorphOpen.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.selectMorphOpen.maxMs)).median,
      over16ms: stats(warms.map((w) => w.interactive.selectMorphOpen.over16ms)).median,
    },
    lazyPageSwitch: warms[0]?.interactive.lazyPageSwitch
      ? {
          switchedMs: stats(warms.map((w) => w.interactive.lazyPageSwitch.switchedMs).filter((v): v is number => typeof v === "number")).median,
          p50Ms: stats(warms.map((w) => w.interactive.lazyPageSwitch.p50Ms)).median,
          p95Ms: stats(warms.map((w) => w.interactive.lazyPageSwitch.p95Ms)).median,
          maxMs: stats(warms.map((w) => w.interactive.lazyPageSwitch.maxMs)).median,
        }
      : null,
    zoomMenuOpen: {
      p50Ms: stats(warms.map((w) => w.interactive.zoomMenuOpen.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.zoomMenuOpen.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.zoomMenuOpen.maxMs)).median,
    },
    themeToDark: {
      commitMs: stats(warms.map((w) => w.interactive.themeToDark.commitMs)).median,
      p50Ms: stats(warms.map((w) => w.interactive.themeToDark.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.themeToDark.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.themeToDark.maxMs)).median,
    },
    themeToBoth: {
      commitMs: stats(warms.map((w) => w.interactive.themeToBoth.commitMs)).median,
      p50Ms: stats(warms.map((w) => w.interactive.themeToBoth.p50Ms)).median,
      p95Ms: stats(warms.map((w) => w.interactive.themeToBoth.p95Ms)).median,
      maxMs: stats(warms.map((w) => w.interactive.themeToBoth.maxMs)).median,
    },
    notePinDrag: warms[0]?.interactive.notePinDrag
      ? {
          p50Ms: stats(warms.map((w) => w.interactive.notePinDrag.p50Ms)).median,
          p95Ms: stats(warms.map((w) => w.interactive.notePinDrag.p95Ms)).median,
          maxMs: stats(warms.map((w) => w.interactive.notePinDrag.maxMs)).median,
        }
      : null,
    interactClick: warms[0]?.interactive.interactClick
      ? {
          toggleMs: stats(warms.map((w) => w.interactive.interactClick.toggleMs)).median,
          allFlipped: warms.every((w) => w.interactive.interactClick?.flipped === true),
        }
      : null,
    idle1000msDraws: stats(warms.map((w) => w.interactive.idle1000ms.canvas2dDrawImageCalls)),
    usedHeapMB: stats(
      warms
        .map((w) => w.interactive.idle1000ms.memory?.usedHeapMB)
        .filter((v): v is number => typeof v === "number"),
    ),
  },
  sampleWarmServerTopRequests: warms[0]?.serverPerf?.topRequests ?? [],
  sampleWarmCssCompiles: warms[0]?.serverPerf?.cssCompiles ?? [],
  sampleWarmRendererTopResources: warms[0]?.interactive?.rendererResources?.topSlowest ?? [],
  sampleWarmRendererSummary: {
    count: warms[0]?.interactive?.rendererResources?.count,
    totalEncodedKB: warms[0]?.interactive?.rendererResources?.totalEncodedKB,
  },
};

console.log(JSON.stringify(summary, null, 2));
