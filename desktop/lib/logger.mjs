import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_LOG_BYTES = 2 * 1024 * 1024;

export function getLogFilePath() {
  if (process.env.FRAMES_LOG_FILE) return path.resolve(process.env.FRAMES_LOG_FILE);
  return path.join(os.homedir(), ".frames", "logs", "frames.jsonl");
}

function rotateIfNeeded(logPath) {
  try {
    const stat = fs.statSync(logPath);
    if (stat.size >= MAX_LOG_BYTES) {
      const prevPath = logPath.replace(/\.jsonl$/, ".prev.jsonl");
      fs.renameSync(logPath, prevPath);
    }
  } catch {
    // file does not exist yet
  }
}

/**
 * Append a structured JSONL event to `~/.frames/logs/frames.jsonl`.
 * Never throws so logging cannot interrupt capture or UI flows.
 */
export function logEvent(level, event, data = {}) {
  try {
    const logPath = getLogFilePath();
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    rotateIfNeeded(logPath);
    const entry = {
      ts: new Date().toISOString(),
      pid: process.pid,
      level,
      event,
      ...data,
    };
    fs.appendFileSync(logPath, JSON.stringify(entry) + "\n", "utf8");
  } catch {
    // never crash on logging failure
  }
}

export function readRecentLogs(tail = 80) {
  const logPath = getLogFilePath();
  if (!fs.existsSync(logPath)) return [];
  const raw = fs.readFileSync(logPath, "utf8");
  const lines = raw.split("\n").filter(Boolean);
  return lines.slice(-Math.max(1, tail));
}
