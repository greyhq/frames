import fs from "node:fs";
import {
  getFramesContext,
  initFramesProject,
  listFramesPages,
  runFramesHook,
  startFramesServer,
  updateFramesActivity,
} from "./runtime.ts";

function parseArgs(argv: string[]) {
  let projectDir = process.cwd();
  let port = 0;
  let jsonMode = false;
  let listMode = false;
  let initMode = false;
  let contextMode = false;
  let compactMode = false;
  let activityAction: "start" | "clear" | null = null;
  let hookPhase: "pre" | "post" | null = null;
  let hookFilePath: string | undefined;
  let pageId: string | undefined;
  let frameId: string | undefined;
  let blockId: string | undefined;
  let label: string | undefined;
  let ttlSeconds = 30;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) {
      port = Number.parseInt(argv[i + 1]!, 10) || 0;
      i += 1;
    } else if (arg === "--json") {
      jsonMode = true;
    } else if (arg === "--list") {
      listMode = true;
    } else if (arg === "--init") {
      initMode = true;
    } else if (arg === "--context") {
      contextMode = true;
    } else if (arg === "--compact") {
      compactMode = true;
    } else if (
      arg === "--activity" &&
      (argv[i + 1] === "start" || argv[i + 1] === "clear")
    ) {
      activityAction = argv[i + 1] as "start" | "clear";
      i += 1;
    } else if (
      arg === "--hook" &&
      (argv[i + 1] === "pre" || argv[i + 1] === "post")
    ) {
      hookPhase = argv[i + 1] as "pre" | "post";
      i += 1;
      if (argv[i + 1] && !argv[i + 1]!.startsWith("-")) {
        hookFilePath = argv[i + 1];
        i += 1;
      }
    } else if (arg === "--page" && argv[i + 1]) {
      pageId = argv[i + 1];
      i += 1;
    } else if (arg === "--frame" && argv[i + 1]) {
      frameId = argv[i + 1];
      i += 1;
    } else if (arg === "--block" && argv[i + 1]) {
      blockId = argv[i + 1];
      i += 1;
    } else if (arg === "--label" && argv[i + 1]) {
      label = argv[i + 1];
      i += 1;
    } else if (arg === "--ttl" && argv[i + 1]) {
      ttlSeconds = Math.max(1, Number.parseInt(argv[i + 1]!, 10) || 30);
      i += 1;
    } else if (arg && !arg.startsWith("-")) {
      projectDir = arg;
    }
  }

  return {
    projectDir,
    port,
    jsonMode,
    listMode,
    initMode,
    contextMode,
    compactMode,
    activityAction,
    hookPhase,
    hookFilePath,
    pageId,
    frameId,
    blockId,
    label,
    ttlSeconds,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.initMode) {
    const result = initFramesProject(args.projectDir);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }

  if (args.contextMode) {
    const result = getFramesContext(args.projectDir, {
      pageId: args.pageId,
      compact: args.compactMode,
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }

  if (args.hookPhase) {
    let rawInput = args.hookFilePath ?? "";
    if (!rawInput && !process.stdin.isTTY) {
      try {
        rawInput = fs.readFileSync(0, "utf8");
      } catch {
        rawInput = "";
      }
    }
    runFramesHook(args.hookPhase, rawInput);
    return;
  }

  if (args.activityAction) {
    const result = updateFramesActivity(args.projectDir, args.activityAction, {
      pageId: args.pageId,
      frameId: args.frameId,
      blockId: args.blockId,
      label: args.label,
      ttlSeconds: args.ttlSeconds,
    });
    process.stdout.write(JSON.stringify(result) + "\n");
    return;
  }

  if (args.listMode) {
    const result = listFramesPages(args.projectDir);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }

  const started = await startFramesServer(args.projectDir, {
    port: args.port,
    silent: args.jsonMode,
  });

  if (args.jsonMode) {
    process.stdout.write(
      JSON.stringify({
        event: "ready",
        url: started.url,
        port: started.port,
        projectName: started.projectName,
        projectRoot: started.projectRoot,
        framesDir: started.framesDir,
      }) + "\n",
    );
  } else {
    console.log(`\n  Frames ready for ${started.projectName}`);
    console.log(`  Canvas:  ${started.url}`);
    console.log(`  Folder:  ${started.framesDir}\n`);
  }

  const shutdown = async () => {
    await started.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  console.error("[frames] failed to start engine:", error);
  process.exit(1);
});
