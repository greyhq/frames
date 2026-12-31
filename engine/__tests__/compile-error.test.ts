import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseRuntimeErrorLocation } from "../server/manifest-builder.ts";

describe("parseRuntimeErrorLocation", () => {
  test("extracts exact .frames helper file, line, and column from Vite /@fs stack trace", () => {
    const stack = [
      "TypeError: Cannot destructure property 'visual' of 'watchlist.changesCard' as it is undefined.",
      "    at http://127.0.0.1:58619/@fs/repo/my-app/.frames/_components/home-watchlist.tsx?t=1234:16:15",
      "    at http://127.0.0.1:58619/@fs/repo/my-app/.frames/home-layouts.tsx?t=1234&r=0:9:1",
    ].join("\n");

    const loc = parseRuntimeErrorLocation(stack, "/repo/my-app", "home-layouts.tsx");
    assert.deepEqual(loc, {
      file: ".frames/_components/home-watchlist.tsx",
      line: 16,
      column: 15,
    });
  });

  test("skips node_modules frames and falls back cleanly when stack has no project frame", () => {
    const stack = "TypeError: boom\n    at http://127.0.0.1:58619/@fs/repo/my-app/node_modules/pkg/index.js:4:2";
    const loc = parseRuntimeErrorLocation(stack, "/repo/my-app", "demo.tsx");
    assert.deepEqual(loc, { file: ".frames/demo.tsx" });
  });
});
