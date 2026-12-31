import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import postcss from "postcss";
import tailwindcssPostcss from "@tailwindcss/postcss";
import type { ResolvedFramesConfig } from "./config.ts";

export interface CssCompileStats {
  ms: number;
  cacheHit: boolean;
  bytes: number;
}

export function generateProjectCss(config: ResolvedFramesConfig): string {
  const lines: string[] = [];

  if (config.cssEntries.length > 0) {
    for (const cssPath of config.cssEntries) {
      lines.push(`@import ${JSON.stringify(cssPath)};`);
    }
  } else {
    let tailwindCssPath = "tailwindcss";
    try {
      const req = createRequire(import.meta.url);
      tailwindCssPath = req.resolve("tailwindcss/index.css");
    } catch {
      // fall back to bare specifier
    }
    lines.push(`@import ${JSON.stringify(tailwindCssPath)};`);
  }

  for (const sourceDir of config.tailwindSources) {
    lines.push(`@source ${JSON.stringify(sourceDir)};`);
  }

  return lines.join("\n") + "\n";
}

const tokenDigestCache = new Map<string, { sig: string; digest: string }>();

function extractTailwindTokenDigest(filePath: string): string {
  try {
    const stat = fs.statSync(filePath);
    const sig = `${stat.size}:${Math.trunc(stat.mtimeMs)}`;
    const cached = tokenDigestCache.get(filePath);
    if (cached && cached.sig === sig) {
      return cached.digest;
    }
    const content = fs.readFileSync(filePath, "utf8");
    const tokens = new Set<string>();
    const stringRe = /(["'`])(?:\\.|(?!\1)[^\\])*\1/g;
    for (const match of content.matchAll(stringRe)) {
      const inner = match[0].slice(1, -1);
      for (const tok of inner.split(/\s+/)) {
        if (tok.length > 0 && tok.length <= 80 && !tok.includes("${")) {
          tokens.add(tok);
        }
      }
    }
    const sorted = Array.from(tokens).sort();
    const digest = crypto.createHash("sha1").update(sorted.join(" ")).digest("hex");
    tokenDigestCache.set(filePath, { sig, digest });
    return digest;
  } catch {
    tokenDigestCache.delete(filePath);
    return "missing";
  }
}

export function rewriteRelativeCssUrls(css: string, baseDir: string): string {
  return css.replace(
    /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/g,
    (full, dbl: string | undefined, sgl: string | undefined, bare: string | undefined) => {
      const raw = (dbl ?? sgl ?? bare ?? "").trim();
      if (
        !raw ||
        raw.startsWith("/") ||
        raw.startsWith("#") ||
        /^(?:data:|https?:|blob:|about:)/i.test(raw)
      ) {
        return full;
      }
      const suffixMatch = raw.match(/([?#].*)$/);
      const suffix = suffixMatch ? suffixMatch[1] : "";
      const pathname = suffix ? raw.slice(0, -suffix.length) : raw;
      if (!pathname) return full;
      const absPath = path.resolve(baseDir, pathname);
      if (!fs.existsSync(absPath)) return full;
      return `url("/@fs${absPath.split(path.sep).join("/")}${suffix}")`;
    },
  );
}

export function computeProjectCssCacheKey(config: ResolvedFramesConfig): string {
  const hash = crypto.createHash("sha1");
  hash.update("frames-css-v3\n");
  hash.update(config.projectRoot + "\n");
  hash.update(config.tailwindSources.join(",") + "\n");

  const allFrameFiles: string[] = [];
  if (fs.existsSync(config.framesDir)) {
    const walkAll = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkAll(full);
        else if (/\.(tsx|jsx|ts|js)$/.test(entry.name)) allFrameFiles.push(full);
      }
    };
    walkAll(config.framesDir);
  }

  const staticFilesToStat: string[] = [...config.cssEntries];
  if (config.configFilePath) {
    staticFilesToStat.push(config.configFilePath);
  }
  for (const cssFile of config.cssEntries) {
    const dir = path.dirname(cssFile);
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (entry.endsWith(".css")) {
          staticFilesToStat.push(path.join(dir, entry));
        }
      }
    } catch {
      // ignore
    }
  }

  staticFilesToStat.sort();
  for (const file of staticFilesToStat) {
    try {
      const stat = fs.statSync(file);
      hash.update(`${file}:${stat.size}:${Math.trunc(stat.mtimeMs)}\n`);
    } catch {
      hash.update(`${file}:missing\n`);
    }
  }

  allFrameFiles.sort();
  for (const file of allFrameFiles) {
    hash.update(`frame:${file}:${extractTailwindTokenDigest(file)}\n`);
  }
  return hash.digest("hex");
}

function getCssCachePath(config: ResolvedFramesConfig): string {
  const projectHash = crypto
    .createHash("sha1")
    .update(config.projectRoot)
    .digest("hex")
    .slice(0, 12);
  return path.join(os.tmpdir(), "frames-css-cache", `${projectHash}.json`);
}

export async function compileProjectCss(
  config: ResolvedFramesConfig,
  resolvedProjectCssId: string,
  onStats?: (stats: CssCompileStats) => void,
): Promise<string> {
  const t0 = performance.now();
  const cacheKey = computeProjectCssCacheKey(config);
  const cachePath = getCssCachePath(config);

  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
        key?: string;
        css?: string;
      };
      if (cached.key === cacheKey && typeof cached.css === "string") {
        onStats?.({
          ms: Number((performance.now() - t0).toFixed(2)),
          cacheHit: true,
          bytes: cached.css.length,
        });
        return cached.css;
      }
    } catch {
      // cache corrupt, recompile cleanly
    }
  }

  const rawCss = generateProjectCss(config);
  const result = await postcss([
    tailwindcssPostcss({
      base: config.framesDir,
    }),
  ]).process(rawCss, { from: resolvedProjectCssId });
  // Rewrite relative asset URLs (e.g. @font-face .woff2) to /@fs/ so live CSS pushes
  // injected directly into <style> resolve identically to initial Vite-transformed loads.
  const finalCss = rewriteRelativeCssUrls(result.css, path.dirname(resolvedProjectCssId));

  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(
      cachePath,
      JSON.stringify({ key: cacheKey, css: finalCss }),
    );
  } catch {
    // non-fatal if tmp cache cannot be written
  }

  onStats?.({
    ms: Number((performance.now() - t0).toFixed(2)),
    cacheHit: false,
    bytes: finalCss.length,
  });
  return finalCss;
}
