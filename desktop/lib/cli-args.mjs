import path from "node:path";

export function parseCliArgs(argv, mainEntryTs = Date.now()) {
  // Strip executable and optional script path when run via `electron desktop/main.mjs`.
  const args = [];
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (i === 1 && (arg.endsWith("main.mjs") || arg === ".")) {
      continue;
    }
    if (arg.startsWith("-psn_")) {
      continue;
    }
    args.push(arg);
  }

  let mode = "app";
  let projectDir = null;
  let newWindow = false;
  let outputDir = "/tmp/frames-e2e";
  let outputPath = "";
  let outDir = "";
  let sheetPath = "";
  let sheetCols = 0;
  let pageId = "";
  let frameId = "";
  let frames = [];
  let allFrames = false;
  let blockId = "";
  let selector = "";
  let pad = 16;
  let theme = "light";
  let themes = [];
  let waitMs = 0;
  let scale = 2;
  let scaleExplicit = false;
  let spawnTs = mainEntryTs;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--self-test") {
      mode = "self-test";
      if (args[i + 1] && !args[i + 1].startsWith("-")) projectDir = args[++i];
    } else if (arg === "--perf") {
      mode = "perf";
      if (args[i + 1] && !args[i + 1].startsWith("-")) projectDir = args[++i];
    } else if (arg === "--spawn-ts" && args[i + 1]) {
      spawnTs = Number.parseFloat(args[++i]) || mainEntryTs;
    } else if (arg === "--screenshot") {
      mode = "screenshot";
      if (args[i + 1] && !args[i + 1].startsWith("-")) projectDir = args[++i];
    } else if (arg === "--frames-inspect") {
      mode = "inspect";
      if (args[i + 1] && !args[i + 1].startsWith("-")) projectDir = args[++i];
    } else if (arg === "--new") {
      newWindow = true;
    } else if (arg === "--project" && args[i + 1]) {
      projectDir = args[++i];
    } else if (arg === "--output-dir" && args[i + 1]) {
      outputDir = args[++i];
    } else if (arg === "--out-dir" && args[i + 1]) {
      outDir = args[++i];
    } else if (arg === "--sheet" && args[i + 1]) {
      sheetPath = args[++i];
    } else if (arg === "--sheet-cols" && args[i + 1]) {
      sheetCols = Number.parseInt(args[++i], 10) || 0;
    } else if ((arg === "--output" || arg === "-o") && args[i + 1]) {
      outputPath = args[++i];
    } else if (arg === "--page" && args[i + 1]) {
      pageId = args[++i];
    } else if (arg === "--frame" && args[i + 1]) {
      frameId = args[++i];
    } else if (arg === "--frames" && args[i + 1]) {
      frames = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg === "--all") {
      allFrames = true;
    } else if (arg === "--block" && args[i + 1]) {
      blockId = args[++i];
    } else if (arg === "--selector" && args[i + 1]) {
      selector = args[++i];
    } else if (arg === "--pad" && args[i + 1]) {
      const parsedPad = Number.parseInt(args[++i], 10);
      if (Number.isFinite(parsedPad) && parsedPad >= 0) pad = parsedPad;
    } else if (arg === "--theme" && args[i + 1]) {
      theme = args[++i];
    } else if (arg === "--themes" && args[i + 1]) {
      themes = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg === "--wait" && args[i + 1]) {
      waitMs = Math.max(0, Number.parseInt(args[++i], 10) || 0);
    } else if (arg === "--scale" && args[i + 1]) {
      scale = Number.parseFloat(args[++i]) || 2;
      scaleExplicit = true;
    } else if (!arg.startsWith("-") && !projectDir) {
      projectDir = arg;
    }
  }

  // Default to 3x Retina for zoomed-in block/selector close-up captures unless --scale was passed.
  if (!scaleExplicit && (blockId || selector)) {
    scale = 3;
  }

  if (!projectDir && process.env.FRAMES_PROJECT_DIR) {
    projectDir = process.env.FRAMES_PROJECT_DIR;
  }

  return {
    mode,
    projectDir: projectDir ? path.resolve(projectDir) : null,
    newWindow,
    outputDir: path.resolve(outputDir),
    outputPath: outputPath ? path.resolve(outputPath) : "",
    outDir: outDir ? path.resolve(outDir) : "",
    sheetPath: sheetPath ? path.resolve(sheetPath) : "",
    sheetCols,
    pageId,
    frameId,
    frames,
    allFrames,
    blockId,
    selector,
    pad,
    theme: theme === "dark" ? "dark" : "light",
    themes,
    waitMs,
    scale,
    spawnTs,
  };
}
