import fs from "node:fs";
import path from "node:path";
import { resolveFramesConfig } from "./config.ts";

export interface ActivityUpdateOptions {
  pageId?: string;
  frameId?: string;
  blockId?: string;
  label?: string;
  ttlSeconds?: number;
}

export function updateFramesActivity(
  projectDir: string,
  action: "start" | "clear",
  opts: ActivityUpdateOptions = {},
): { ok: true; count: number } {
  const config = resolveFramesConfig(projectDir);
  const activityPath = path.join(config.framesDir, ".activity.json");
  fs.mkdirSync(config.framesDir, { recursive: true });

  let entries: Array<Record<string, unknown>> = [];
  if (fs.existsSync(activityPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(activityPath, "utf8"));
      if (Array.isArray(parsed)) entries = parsed;
    } catch {
      entries = [];
    }
  }

  const now = Date.now();
  entries = entries.filter(
    (e) => typeof e.expiresAt === "number" && e.expiresAt > now,
  );

  const { pageId, frameId, blockId, label, ttlSeconds = 30 } = opts;
  const entryId = [pageId ?? "*", frameId ?? "*", blockId ?? "*"].join(":");

  if (action === "start") {
    entries = entries.filter((e) => e.id !== entryId);
    entries.push({
      id: entryId,
      ...(pageId ? { pageId } : {}),
      ...(frameId ? { frameId } : {}),
      ...(blockId ? { blockId } : {}),
      ...(label ? { label } : {}),
      status: "editing",
      updatedAt: now,
      expiresAt: now + Math.max(1, ttlSeconds) * 1000,
    });
  } else {
    entries = entries.filter((e) => {
      if (!pageId && !frameId && !blockId) return false;
      if (pageId && e.pageId !== pageId) return true;
      if (frameId && e.frameId !== frameId) return true;
      if (blockId && e.blockId !== blockId) return true;
      return false;
    });
  }

  fs.writeFileSync(activityPath, JSON.stringify(entries, null, 2) + "\n");
  return { ok: true, count: entries.length };
}

export interface ParsedFramesHookTarget {
  projectRoot: string;
  pageId: string;
}

export function parseFramesHookInput(
  rawInput: string,
): ParsedFramesHookTarget | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let candidatePath: string | null = null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const toolInput =
        parsed.tool_input && typeof parsed.tool_input === "object"
          ? (parsed.tool_input as Record<string, unknown>)
          : parsed.input && typeof parsed.input === "object"
            ? (parsed.input as Record<string, unknown>)
            : parsed;
      for (const key of ["file_path", "filePath", "path", "Path", "target_file"]) {
        const val = toolInput[key];
        if (typeof val === "string" && val.length > 0) {
          candidatePath = val;
          break;
        }
      }
    } catch {
      return null;
    }
  } else {
    candidatePath = trimmed;
  }

  if (!candidatePath) return null;

  const normalized = candidatePath.replace(/\\/g, "/");
  const marker = "/.frames/";
  const idx = normalized.lastIndexOf(marker);
  if (idx === -1) return null;

  const projectRoot = normalized.slice(0, idx) || "/";
  const rel = normalized.slice(idx + marker.length);
  if (!/\.(tsx|jsx)$/.test(rel)) return null;
  if (rel.split("/").some((seg) => seg.startsWith("_") || seg.startsWith("."))) {
    return null;
  }

  return { projectRoot, pageId: rel.replace(/\.(tsx|jsx)$/, "") };
}

export function runFramesHook(
  phase: "pre" | "post",
  rawInput: string,
): { matched: boolean; projectRoot?: string; pageId?: string } {
  const target = parseFramesHookInput(rawInput);
  if (!target) return { matched: false };

  updateFramesActivity(target.projectRoot, phase === "pre" ? "start" : "clear", {
    pageId: target.pageId,
    label: phase === "pre" ? "Editing…" : undefined,
    ttlSeconds: 20,
  });
  return {
    matched: true,
    projectRoot: target.projectRoot,
    pageId: target.pageId,
  };
}
