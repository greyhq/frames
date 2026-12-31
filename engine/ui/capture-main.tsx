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

    const targetSpec =
      currentSpecs.find((s) => s.id === req.pageId) ?? currentSpecs[0] ?? null;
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
    await new Promise<void>((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => r())),
    );
    document.documentElement.dataset.captureReady = "1";
  }

  window.__framesCapture = {
    render: (req) => syncAndRender(req, true),
  };

  if (import.meta.hot) {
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
      },
      false,
    );
  }
}
