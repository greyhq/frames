import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  discoverFrameFiles,
  ensureGitExcluded,
  findProvidersFile,
  resolveFramesConfig,
} from "../server/config.ts";
import {
  getFramesContext,
  initFramesProject,
  parseFramesHookInput,
  runFramesHook,
} from "../runtime.ts";

const tmpDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "frames-config-test-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, ".git", "info"), { recursive: true });
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("frames project onboarding", () => {
  test("ensureGitExcluded appends .frames/ to .git/info/exclude once without touching .gitignore", () => {
    const repo = makeTempRepo();
    const framesDir = path.join(repo, ".frames");
    fs.mkdirSync(framesDir, { recursive: true });

    assert.equal(ensureGitExcluded(repo, framesDir), true);
    assert.equal(ensureGitExcluded(repo, framesDir), false);

    const exclude = fs.readFileSync(
      path.join(repo, ".git", "info", "exclude"),
      "utf8",
    );
    assert.equal(exclude.trim(), ".frames/");
    assert.equal(fs.existsSync(path.join(repo, ".gitignore")), false);
  });

  test("ensureGitExcluded respects existing .gitignore entry", () => {
    const repo = makeTempRepo();
    fs.writeFileSync(path.join(repo, ".gitignore"), ".frames/\n");
    const framesDir = path.join(repo, ".frames");

    assert.equal(ensureGitExcluded(repo, framesDir), false);
  });

  test("initFramesProject scaffolds starter example and excludes .frames/ locally", () => {
    const repo = makeTempRepo();
    const result = initFramesProject(repo);

    assert.equal(result.ok, true);
    assert.equal(result.addedToGitExclude, true);
    assert.equal(result.createdExample, path.join(repo, ".frames", "example.tsx"));
    assert.equal(fs.existsSync(result.createdExample!), true);

    const second = initFramesProject(repo);
    assert.equal(second.createdExample, null);
  });

  test("ignores _-prefixed helpers/providers in page discovery and reports them in getFramesContext", () => {
    const repo = makeTempRepo();
    const framesDir = path.join(repo, ".frames");
    fs.mkdirSync(path.join(framesDir, "_components"), { recursive: true });
    fs.writeFileSync(
      path.join(framesDir, "_components", "shared-row.tsx"),
      "export function SharedRow() { return null; }\n",
    );
    fs.writeFileSync(
      path.join(framesDir, "_providers.tsx"),
      "export default function Providers({ children }: any) { return children; }\n",
    );
    fs.writeFileSync(
      path.join(framesDir, "pricing.tsx"),
      `export const title = "Pricing";\nexport const frames = [{ id: "tier-a", title: "Option A", render: () => null }];\n`,
    );

    // Simulate a workspace UI package with wildcard + explicit exports
    const uiDir = path.join(repo, "packages", "ui");
    fs.mkdirSync(path.join(uiDir, "src", "components"), { recursive: true });
    fs.writeFileSync(
      path.join(uiDir, "package.json"),
      JSON.stringify({
        name: "@workspace/ui",
        exports: {
          "./components/button": "./src/components/button.tsx",
          "./components/*": "./src/components/*.tsx",
        },
      }),
    );
    fs.writeFileSync(path.join(uiDir, "src", "components", "badge.tsx"), "");

    const pages = discoverFrameFiles(framesDir);
    assert.equal(pages.length, 1);
    assert.equal(path.basename(pages[0]!), "pricing.tsx");
    assert.equal(findProvidersFile(framesDir), path.join(framesDir, "_providers.tsx"));

    const ctx = getFramesContext(repo);
    assert.equal(ctx.hasProviders, true);
    assert.deepEqual(ctx.sharedFiles, ["_components/shared-row.tsx", "_providers.tsx"]);
    assert.equal(ctx.pages.length, 1);
    assert.equal(ctx.pages[0]?.id, "pricing");
    assert.equal(ctx.pages[0]?.title, "Pricing");
    assert.deepEqual(ctx.pages[0]?.frames, [{ id: "tier-a", title: "Option A" }]);
    assert.deepEqual(ctx.uiComponents, [
      "@workspace/ui/components/badge",
      "@workspace/ui/components/button",
    ]);
  });

  test("parseFramesHookInput and runFramesHook highlight .frames page edits and ignore non-frame paths", () => {
    const repo = makeTempRepo();
    fs.mkdirSync(path.join(repo, ".frames", "billing"), { recursive: true });

    const targetPath = path.join(repo, ".frames", "billing", "pricing.tsx");
    const hookJson = JSON.stringify({
      tool_name: "Edit",
      tool_input: { file_path: targetPath },
    });

    assert.deepEqual(parseFramesHookInput(hookJson), {
      projectRoot: repo,
      pageId: "billing/pricing",
    });
    assert.equal(
      parseFramesHookInput(
        JSON.stringify({ tool_input: { file_path: path.join(repo, ".frames", "_components", "row.tsx") } }),
      ),
      null,
    );
    assert.equal(
      parseFramesHookInput(
        JSON.stringify({ tool_input: { file_path: path.join(repo, "src", "app.tsx") } }),
      ),
      null,
    );

    const pre = runFramesHook("pre", hookJson);
    assert.equal(pre.matched, true);
    assert.equal(pre.pageId, "billing/pricing");

    const activityPath = path.join(repo, ".frames", ".activity.json");
    const afterPre = JSON.parse(fs.readFileSync(activityPath, "utf8")) as Array<{
      pageId?: string;
      status?: string;
    }>;
    assert.equal(afterPre.length, 1);
    assert.equal(afterPre[0]?.pageId, "billing/pricing");
    assert.equal(afterPre[0]?.status, "editing");

    const post = runFramesHook("post", hookJson);
    assert.equal(post.matched, true);
    const afterPost = JSON.parse(fs.readFileSync(activityPath, "utf8")) as unknown[];
    assert.equal(afterPost.length, 0);
  });

  test("resolveFramesConfig auto-discovers Tailwind CSS, extended tsconfig aliases, and workspace sources", () => {
    const repo = makeTempRepo();
    fs.mkdirSync(path.join(repo, "apps", "dashboard", "src", "styles"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(repo, "packages", "design-system", "src"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repo, "apps", "dashboard", "src", "styles", "app.css"),
      '@import "tailwindcss";\n@theme { --color-brand: #007aff; }\n',
    );
    fs.writeFileSync(
      path.join(repo, "apps", "dashboard", "src", "styles", "fonts.css"),
      "@font-face { font-family: 'Custom'; }\n",
    );
    fs.writeFileSync(
      path.join(repo, "tsconfig.base.json"),
      JSON.stringify({
        compilerOptions: {
          paths: { "@design/*": ["./packages/design-system/src/*"] },
        },
      }),
    );
    fs.writeFileSync(
      path.join(repo, "apps", "dashboard", "tsconfig.json"),
      JSON.stringify({
        extends: "../../tsconfig.base.json",
        compilerOptions: {
          paths: { "~/*": ["./src/*"] },
        },
      }),
    );

    const cfg = resolveFramesConfig(repo);
    assert.equal(
      cfg.cssEntries.includes(
        path.join(repo, "apps", "dashboard", "src", "styles", "app.css"),
      ),
      true,
    );
    assert.equal(
      cfg.cssEntries.includes(
        path.join(repo, "apps", "dashboard", "src", "styles", "fonts.css"),
      ),
      true,
    );
    assert.equal(
      cfg.aliases.some((a) => a.find === "~/" && a.replacement.endsWith(`apps${path.sep}dashboard${path.sep}src${path.sep}`)),
      true,
    );
    assert.equal(
      cfg.aliases.some((a) => a.find === "@design/" && a.replacement.endsWith(`packages${path.sep}design-system${path.sep}src${path.sep}`)),
      true,
    );
    assert.equal(
      cfg.tailwindSources.includes(path.join(repo, "packages", "design-system", "src")),
      true,
    );
  });
});
