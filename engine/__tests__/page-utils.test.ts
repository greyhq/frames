import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { getFramesContext } from "../server/project-context.ts";
import { formatRelativeTime, pickMostRecentPage } from "../ui/app/page-utils.ts";
import type { DiscoveredPage } from "../ui/types.ts";

function makePage(id: string, mtimeMs: number): DiscoveredPage {
  return {
    id,
    relPath: `${id}.tsx`,
    folder: "",
    fallbackTitle: id,
    mtimeMs,
    module: {},
  };
}

describe("page selection & recency helpers", () => {
  it("picks the most recently modified page instead of alphabetical first", () => {
    const pages = [
      makePage("chrome-page", 1_000),
      makePage("landing-redesign", 5_000),
      makePage("pricing", 3_000),
    ];
    assert.equal(pickMostRecentPage(pages)?.id, "landing-redesign");
    assert.equal(pickMostRecentPage([]), null);
  });

  it("formats relative timestamps concisely", () => {
    const now = 1_700_000_000_000;
    assert.equal(formatRelativeTime(now - 10_000, now), "just now");
    assert.equal(formatRelativeTime(now - 5 * 60_000, now), "5m ago");
    assert.equal(formatRelativeTime(now - 3 * 3600_000, now), "3h ago");
    assert.equal(formatRelativeTime(now - 4 * 86400_000, now), "4d ago");
    assert.equal(formatRelativeTime(0, now), "");
  });
});

describe("getFramesContext filtering & compact mode", () => {
  it("filters by --page and omits bulky uiComponents/conventions in --compact mode", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "frames-ctx-test-"));
    const framesDir = path.join(root, ".frames");
    fs.mkdirSync(framesDir, { recursive: true });
    fs.writeFileSync(
      path.join(framesDir, "alpha.tsx"),
      'export const title = "Alpha"; export const frames = [{ id: "one", title: "One", render: () => null }];\n',
    );
    fs.writeFileSync(
      path.join(framesDir, "beta.tsx"),
      'export const title = "Beta"; export const frames = [{ id: "two", title: "Two", render: () => null }];\n',
    );
    try {
      const full = getFramesContext(root);
      assert.equal(full.pages.length, 2);
      assert.ok(Array.isArray(full.uiComponents));
      assert.ok(full.conventions);

      const compact = getFramesContext(root, { pageId: "beta", compact: true });
      assert.equal(compact.pages.length, 1);
      assert.equal(compact.pages[0]?.id, "beta");
      assert.equal(compact.uiComponents, undefined);
      assert.equal(compact.conventions, undefined);
      assert.ok(compact.commands.screenshotBatch.includes("--sheet"));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
