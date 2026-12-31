import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rewriteRelativeCssUrls } from "../server/project-css.ts";

describe("rewriteRelativeCssUrls", () => {
  test("rewrites existing relative font/asset URLs to /@fs/ and leaves data/http/absolute URLs intact", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "frames-css-url-"));
    try {
      const fontDir = path.join(tmp, "apps", "web", "fonts");
      fs.mkdirSync(fontDir, { recursive: true });
      const fontFile = path.join(fontDir, "geist.woff2");
      fs.writeFileSync(fontFile, "woff2");

      const input = [
        `@font-face { src: url("./apps/web/fonts/geist.woff2") format("woff2"); }`,
        `@font-face { src: url('./apps/web/fonts/geist.woff2?v=2#core') format("woff2"); }`,
        `.a { background: url(data:image/svg+xml,%3Csvg%3E); }`,
        `.b { background: url("https://example.com/x.png"); }`,
        `.c { background: url("/already-root.png"); }`,
        `.d { background: url("./does-not-exist.woff2"); }`,
      ].join("\n");

      const output = rewriteRelativeCssUrls(input, tmp);
      const expectedFs = `/@fs${fontFile.split(path.sep).join("/")}`;

      assert.ok(output.includes(`url("${expectedFs}")`));
      assert.ok(output.includes(`url("${expectedFs}?v=2#core")`));
      assert.ok(output.includes(`url(data:image/svg+xml,%3Csvg%3E)`));
      assert.ok(output.includes(`url("https://example.com/x.png")`));
      assert.ok(output.includes(`url("/already-root.png")`));
      assert.ok(output.includes(`url("./does-not-exist.woff2")`));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
