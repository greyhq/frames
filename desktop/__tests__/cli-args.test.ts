import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseCliArgs } from "../lib/cli-args.mjs";
import { isBatchRequest } from "../lib/batch-capture.mjs";
import { logEvent, readRecentLogs } from "../lib/logger.mjs";

describe("desktop CLI batch args & logger", () => {
  it("parses batch screenshot flags (--frames, --themes, --sheet, --out-dir, --wait)", () => {
    const parsed = parseCliArgs([
      "electron",
      "desktop/main.mjs",
      "--screenshot",
      "/tmp/proj",
      "--page",
      "landing-redesign",
      "--frames",
      "hero-a, hero-b ,hero-c",
      "--themes",
      "light,dark",
      "--out-dir",
      "/tmp/shots",
      "--sheet",
      "/tmp/sheet.png",
      "--sheet-cols",
      "3",
      "--wait",
      "250",
    ]);

    assert.equal(parsed.mode, "screenshot");
    assert.equal(parsed.pageId, "landing-redesign");
    assert.deepEqual(parsed.frames, ["hero-a", "hero-b", "hero-c"]);
    assert.deepEqual(parsed.themes, ["light", "dark"]);
    assert.equal(parsed.outDir, path.resolve("/tmp/shots"));
    assert.equal(parsed.sheetPath, path.resolve("/tmp/sheet.png"));
    assert.equal(parsed.sheetCols, 3);
    assert.equal(parsed.waitMs, 250);
    assert.equal(isBatchRequest(parsed), true);
  });

  it("treats single-shot screenshot without batch flags as non-batch", () => {
    const parsed = parseCliArgs([
      "electron",
      "desktop/main.mjs",
      "--screenshot",
      "/tmp/proj",
      "--page",
      "landing-redesign",
      "--frame",
      "hero-a",
      "-o",
      "/tmp/hero.png",
    ]);
    assert.equal(isBatchRequest(parsed), false);
    assert.equal(parsed.scale, 2);
  });

  it("writes structured JSONL logs and reads recent entries", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "frames-log-test-"));
    const logPath = path.join(tmpDir, "frames.jsonl");
    const prevEnv = process.env.FRAMES_LOG_FILE;
    process.env.FRAMES_LOG_FILE = logPath;
    try {
      logEvent("info", "test.one", { count: 1 });
      logEvent("warn", "test.two", { pageId: "demo" });
      logEvent("error", "test.three", { error: "boom" });

      const recent = readRecentLogs(2).map((line) => JSON.parse(line));
      assert.equal(recent.length, 2);
      assert.equal(recent[0].event, "test.two");
      assert.equal(recent[0].level, "warn");
      assert.equal(recent[1].event, "test.three");
      assert.equal(recent[1].error, "boom");
    } finally {
      if (prevEnv === undefined) delete process.env.FRAMES_LOG_FILE;
      else process.env.FRAMES_LOG_FILE = prevEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
