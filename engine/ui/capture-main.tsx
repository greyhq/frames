import "virtual:frames-project.css";
import "./styles/base.css";
import "./styles/frame-card.css";
import "./styles/overlays.css";
import type { ComponentType, ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import * as manifest from "virtual:frames-manifest";
import type { VirtualPageSpec } from "virtual:frames-manifest";
import type { DiscoveredPage } from "./types.ts";
import { CaptureView } from "./app/capture-view.tsx";

interface CaptureRenderRequest {
  pageId: string;
  frameId: string;
  theme: "light" | "dark";
  strict: boolean;
  waitMs?: number;
}

interface SyncManifestResponse {
  pages: VirtualPageSpec[];
  providers: { relPath: string; importUrl: string } | null;
  css?: string;
}

declare global {
  interface Window {
    __framesCapture?: {
      render: (req: CaptureRenderRequest) => Promise<void>;
      listFrames: (pageId: string) => Promise<{
        found: boolean;
        frames: string[];
        availablePages: string[];
        compileError?: DiscoveredPage["compileError"];
      }>;
    };
  }
}

function applyLiveCss(css: string): void {
  const existing = document.querySelector<HTMLStyleElement>(
    'style[data-vite-dev-id*="__frames_project__.css"]',
  );
  if (existing) {
    existing.textContent = css;
    return;
  }
  let fallback = document.getElementById(
    "frames-live-project-css",
  ) as HTMLStyleElement | null;
  if (!fallback) {
    fallback = document.createElement("style");
    fallback.id = "frames-live-project-css";
    document.head.appendChild(fallback);
  }
  fallback.textContent = css;
}

async function waitForImages(container: HTMLElement, timeoutMs = 4000): Promise<void> {
  // Yield one tick so Chromium transitions freshly mounted <img> elements out of the
  // initial (complete === true, naturalWidth === 0) state and starts their fetches.
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  const imgs = Array.from(container.querySelectorAll<HTMLImageElement>("img")).filter((img) =>
    Boolean(img.getAttribute("src") || img.currentSrc),
  );
  if (imgs.length === 0) return;
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(finish, timeoutMs);
          const decodeAndFinish = () => {
            if (img.naturalWidth > 0 && typeof img.decode === "function") {
              img.decode().then(finish, finish);
            } else {
              finish();
            }
          };
          if (img.complete && img.naturalWidth > 0) {
            decodeAndFinish();
            return;
          }
          img.addEventListener("load", decodeAndFinish, { once: true });
          img.addEventListener("error", finish, { once: true });
        }),
    ),
  );
}

const rootEl = document.getElementById("frames-root");
if (rootEl) {
  let root = createRoot(rootEl);
  let renderSeq = 0;
  let currentSpecs: VirtualPageSpec[] = [...manifest.pageSpecs];
  const pageCache = new Map<string, { importUrl: string; page: DiscoveredPage }>();
  let currentProvidersUrl: string | null = manifest.providersSpec?.importUrl ?? null;
  let currentProviders: ComponentType<{ children: ReactNode }> | null = manifest.Providers;

  async function syncAndRender(req: CaptureRenderRequest, syncServer: boolean): Promise<void> {
    document.documentElement.dataset.captureReady = "0";
    if (syncServer) {
      const res = await fetch("/__frames/sync-manifest");
      if (res.ok) {
        const data = (await res.json()) as SyncManifestResponse;
        if (typeof data.css === "string") applyLiveCss(data.css);
        if (Array.isArray(data.pages)) currentSpecs = data.pages;
        const nextProvUrl = data.providers?.importUrl ?? null;
        if (nextProvUrl !== currentProvidersUrl) {
          if (data.providers) {
            const loaded = await manifest.safeLoadModule(
              data.providers.importUrl,
              data.providers.relPath,
            );
            currentProviders =
              (loaded.module?.default as ComponentType<{ children: ReactNode }> | null) ??
              null;
          } else {
            currentProviders = null;
          }
          currentProvidersUrl = nextProvUrl;
        }
      }
    }

    const targetSpec = req.pageId
      ? currentSpecs.find((s) => s.id === req.pageId) ?? null
      : currentSpecs[0] ?? null;
    let loadedPages: DiscoveredPage[] = [];
    if (targetSpec) {
      const cached = pageCache.get(targetSpec.id);
      if (cached && cached.importUrl === targetSpec.importUrl) {
        loadedPages = [cached.page];
      } else {
        const page = await manifest.loadPageSpec(targetSpec);
        pageCache.set(targetSpec.id, { importUrl: targetSpec.importUrl, page });
        loadedPages = [page];
      }
    }

    document.documentElement.dataset.canvasTone = req.theme;
    renderSeq += 1;
    const renderView = () =>
      flushSync(() => {
        root.render(
          <CaptureView
            key={renderSeq}
            project={manifest.project}
            pages={loadedPages}
            availablePageIds={currentSpecs.map((s) => s.id)}
            Providers={currentProviders}
            pageId={req.pageId}
            frameId={req.frameId}
            theme={req.theme}
            strict={req.strict}
          />,
        );
      });
    try {
      renderView();
    } catch (err) {
      // Recreate root so a catastrophic render error outside FrameErrorBoundary
      // cannot poison subsequent captures in this warm window.
      try {
        root.unmount();
      } catch {
        // ignore
      }
      root = createRoot(rootEl!);
      throw err;
    }

    await waitForImages(rootEl!);
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    const waitMs = Math.min(10_000, Math.max(0, Number(req.waitMs) || 0));
    if (waitMs > 0) {
      await new Promise<void>((r) => window.setTimeout(r, waitMs));
    }
    await new Promise<void>((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => r())),
    );
    document.documentElement.dataset.captureReady = "1";
  }

  async function listPageFrames(pageId: string) {
    const res = await fetch("/__frames/sync-manifest");
    if (res.ok) {
      const data = (await res.json()) as SyncManifestResponse;
      if (Array.isArray(data.pages)) currentSpecs = data.pages;
    }
    const availablePages = currentSpecs.map((s) => s.id);
    const targetSpec = pageId
      ? currentSpecs.find((s) => s.id === pageId) ?? null
      : currentSpecs[0] ?? null;
    if (!targetSpec) return { found: false, frames: [], availablePages };
    const page = await manifest.loadPageSpec(targetSpec);
    pageCache.set(targetSpec.id, { importUrl: targetSpec.importUrl, page });
    if (page.compileError) {
      return { found: true, frames: [], availablePages, compileError: page.compileError };
    }
    const mod = page.module;
    const list = mod.frames ?? mod.boards;
    const frames =
      Array.isArray(list) && list.length > 0
        ? list.map((f) => f.id)
        : typeof mod.default === "function"
          ? ["default"]
          : [];
    return { found: true, frames, availablePages };
  }

  window.__framesCapture = {
    render: (req) => syncAndRender(req, true),
    listFrames: (pageId) => listPageFrames(pageId),
  };

  if (import.meta.hot) {
    // Warm capture syncs manifests and modules explicitly on each render() call;
    // block Vite full-reloads so editing/deleting files never destroys WebFrame mid-capture.
    import.meta.hot.on("vite:beforeFullReload", (payload: { path?: string }) => {
      if (payload && typeof payload === "object") {
        payload.path = "/__frames_capture_no_reload__.html";
      }
    });
    import.meta.hot.on("frames:css-update", (payload: { css?: string }) => {
      if (typeof payload?.css === "string") applyLiveCss(payload.css);
    });
    import.meta.hot.on("frames:pages-update", (payload: { pages?: VirtualPageSpec[] }) => {
      if (Array.isArray(payload?.pages)) currentSpecs = payload.pages;
    });
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get("warm") !== "1") {
    void syncAndRender(
      {
        pageId: params.get("page") ?? "",
        frameId: params.get("frame") ?? "",
        theme: params.get("theme") === "dark" ? "dark" : "light",
        strict: params.get("strict") !== "0",
        waitMs: Number(params.get("wait") ?? "0") || 0,
      },
      false,
    );
  }
}
