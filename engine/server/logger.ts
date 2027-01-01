import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_LOG_BYTES = 2 * 1024 * 1024;

export function getLogFilePath(): string {
  if (process.env.FRAMES_LOG_FILE) return path.resolve(process.env.FRAMES_LOG_FILE);
  return path.join(os.homedir(), ".frames", "logs", "frames.jsonl");
}

export function appendStructuredLog(
  level: "debug" | "info" | "warn" | "error",
  event: string,
  data: Record<string, unknown> = {},
): void {
  try {
    const logPath = getLogFilePath();
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    try {
      const stat = fs.statSync(logPath);
      if (stat.size >= MAX_LOG_BYTES) {
        fs.renameSync(logPath, logPath.replace(/\.jsonl$/, ".prev.jsonl"));
      }
    } catch {
      // first write
    }
    const entry = {
      ts: new Date().toISOString(),
      pid: process.pid,
      level,
      event,
      ...data,
    };
    fs.appendFileSync(logPath, JSON.stringify(entry) + "\n", "utf8");
  } catch {
    // never fail caller on logging error
  }
}
