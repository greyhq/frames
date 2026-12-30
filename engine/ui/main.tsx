import "virtual:frames-project.css";
import "./styles/index.css";
import { StrictMode } from "react";
import type { ComponentType, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import * as manifest from "virtual:frames-manifest";
import type { DiscoveredPage, ProjectInfo } from "./types.ts";
import { FramesApp } from "./app/frames-app.tsx";

interface ManifestPageSpec {
  id: string;
  relPath: string;
  folder: string;
  fallbackTitle: string;
  mtimeMs: number;
  importUrl: string;
}

interface ManifestProvidersSpec {
  relPath: string;
  importUrl: string;
}

interface PagesUpdatePayload {
  pages: ManifestPageSpec[];
  providers: ManifestProvidersSpec | null;
}

const rootEl = document.getElementById("frames-root");
const root = rootEl ? createRoot(rootEl) : null;

const loadedPageCache = new Map<string, { importUrl: string; page: DiscoveredPage }>();
manifest.pages.forEach((page, idx) => {
  const spec = manifest.pageSpecs[idx];
  if (spec) {
    loadedPageCache.set(page.id, { importUrl: spec.importUrl, page });
  }
});

let currentProvidersUrl: string | null = manifest.providersSpec?.importUrl ?? null;
let currentProviders: ComponentType<{ children: ReactNode }> | null = manifest.Providers;
let updateSeq = 0;

function render(state: {
  project: ProjectInfo;
  pages: DiscoveredPage[];
  Providers: ComponentType<{ children: ReactNode }> | null;
}): void {
  root?.render(
    <StrictMode>
      <FramesApp
        project={state.project}
        pages={state.pages}
        Providers={state.Providers}
      />
    </StrictMode>,
  );
}

render({
  project: manifest.project,
  pages: manifest.pages,
  Providers: manifest.Providers,
});

if (import.meta.hot) {
  import.meta.hot.on("frames:css-update", (payload: { css?: string }) => {
    if (typeof payload?.css !== "string") {
      return;
    }
    const existing = document.querySelector<HTMLStyleElement>(
      'style[data-vite-dev-id*="__frames_project__.css"]',
    );
    if (existing) {
      existing.textContent = payload.css;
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
    fallback.textContent = payload.css;
  });

  import.meta.hot.on("frames:pages-update", async (payload: PagesUpdatePayload) => {
    if (!payload || !Array.isArray(payload.pages)) {
      return;
    }
    const mySeq = ++updateSeq;

    let nextProviders = currentProviders;
    const nextProvidersUrl = payload.providers?.importUrl ?? null;
    if (nextProvidersUrl !== currentProvidersUrl) {
      if (payload.providers) {
        const loaded = await manifest.safeLoadModule(
          payload.providers.importUrl,
          payload.providers.relPath,
        );
        nextProviders =
          (loaded.module?.default as ComponentType<{ children: ReactNode }> | null) ??
          null;
      } else {
        nextProviders = null;
      }
    }

    const nextPages = await Promise.all(
      payload.pages.map(async (spec): Promise<DiscoveredPage> => {
        const cached = loadedPageCache.get(spec.id);
        if (cached && cached.importUrl === spec.importUrl) {
          return cached.page;
        }
        const loaded = await manifest.safeLoadModule(spec.importUrl, spec.relPath);
        return {
          id: spec.id,
          relPath: spec.relPath,
          folder: spec.folder,
          fallbackTitle: spec.fallbackTitle,
          mtimeMs: spec.mtimeMs,
          module: loaded.module,
          compileError: loaded.compileError,
        };
      }),
    );

    if (mySeq !== updateSeq) {
      return;
    }

    loadedPageCache.clear();
    payload.pages.forEach((spec, idx) => {
      const page = nextPages[idx];
      if (page) {
        loadedPageCache.set(spec.id, { importUrl: spec.importUrl, page });
      }
    });
    currentProvidersUrl = nextProvidersUrl;
    currentProviders = nextProviders;

    render({
      project: manifest.project,
      pages: nextPages,
      Providers: nextProviders,
    });
  });

  import.meta.hot.accept("virtual:frames-manifest", (next) => {
    if (next && "project" in next && Array.isArray(next.pages)) {
      const mod = next as unknown as typeof manifest;
      render({
        project: mod.project,
        pages: mod.pages,
        Providers: mod.Providers,
      });
    }
  });
}
