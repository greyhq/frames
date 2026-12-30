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

const rootEl = document.getElementById("frames-root");
if (rootEl) {
  const root = createRoot(rootEl);
  let currentSpecs: VirtualPageSpec[] = [...manifest.pageSpecs];
  const pageCache = new Map<string, { importUrl: string; page: DiscoveredPage }>();
  let currentProvidersUrl: string | null = manifest.providersSpec?.importUrl ?? null;
  let currentProviders: ComponentType<{ children: ReactNode }> | null = manifest.Providers;

  async function syncAndRender(req: CaptureRenderRequest, syncServer: boolean): Promise<void> {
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
    flushSync(() => {
      root.render(
        <CaptureView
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
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    await new Promise((r) => requestAnimationFrame(r));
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
