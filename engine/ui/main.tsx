import "virtual:frames-project.css";
import "./styles/base.css";
import "./styles/frame-card.css";
import "./styles/chrome.css";
import "./styles/select.css";
import "./styles/feedback.css";
import "./styles/overlays.css";
import type { ComponentType, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import * as manifest from "virtual:frames-manifest";
import type { VirtualPageSpec } from "virtual:frames-manifest";
import type { DiscoveredPage } from "./types.ts";
import { FramesApp } from "./app/frames-app.tsx";

interface PagesUpdatePayload {
  pages: VirtualPageSpec[];
  providers: { relPath: string; importUrl: string } | null;
}

const rootEl = document.getElementById("frames-root");
const root = rootEl ? createRoot(rootEl) : null;

let currentSpecs: VirtualPageSpec[] = [...manifest.pageSpecs];
const loadedPageCache = new Map<string, { importUrl: string; page: DiscoveredPage }>();
const pendingLoads = new Set<string>();
let currentProvidersUrl: string | null = manifest.providersSpec?.importUrl ?? null;
let currentProviders: ComponentType<{ children: ReactNode }> | null = manifest.Providers;
let updateSeq = 0;

function makePlaceholder(spec: VirtualPageSpec): DiscoveredPage {
  return {
    id: spec.id,
    relPath: spec.relPath,
    folder: spec.folder,
    fallbackTitle: spec.fallbackTitle,
    staticTitle: spec.staticTitle,
    staticFrameCount: spec.staticFrameCount,
    loaded: false,
    mtimeMs: spec.mtimeMs,
    module: {},
    compileError: null,
  };
}

function buildCurrentPages(): DiscoveredPage[] {
  return currentSpecs.map((spec) => {
    const cached = loadedPageCache.get(spec.id);
    return cached ? cached.page : makePlaceholder(spec);
  });
}

function render(): void {
  root?.render(
    <FramesApp
      project={manifest.project}
      pages={buildCurrentPages()}
      Providers={currentProviders}
      onRequestPage={requestPageLoad}
    />,
  );
}

function requestPageLoad(pageId: string): void {
  const spec = currentSpecs.find((s) => s.id === pageId);
  if (!spec) return;
  const cached = loadedPageCache.get(spec.id);
  if (cached && cached.importUrl === spec.importUrl) return;
  if (pendingLoads.has(spec.importUrl)) return;

  pendingLoads.add(spec.importUrl);
  void manifest.loadPageSpec(spec).then((page) => {
    pendingLoads.delete(spec.importUrl);
    const latestSpec = currentSpecs.find((s) => s.id === spec.id);
    if (!latestSpec) return;
    if (latestSpec.importUrl !== spec.importUrl) {
      // A newer revision arrived while loading; re-request the latest revision.
      requestPageLoad(spec.id);
      return;
    }
    loadedPageCache.set(spec.id, { importUrl: spec.importUrl, page });
    render();
  });
}

function pickMostRecentSpec(specs: VirtualPageSpec[]): VirtualPageSpec | null {
  if (specs.length === 0) return null;
  let best = specs[0]!;
  for (const spec of specs) {
    if (spec.mtimeMs > best.mtimeMs) best = spec;
  }
  return best;
}

// Pick ONLY the initial active page (from URL capture param, localStorage, or most recently edited)
// so startup never blocks on compiling dozens of untouched .frames/*.tsx files.
const urlParams = new URLSearchParams(window.location.search);
const savedPageId =
  urlParams.get("capture") === "1"
    ? (urlParams.get("page") ?? "")
    : (window.localStorage.getItem(`frames:page:${manifest.project.root}`) ?? "");
const initialSpec =
  currentSpecs.find((s) => s.id === savedPageId) ?? pickMostRecentSpec(currentSpecs);

if (initialSpec) {
  const initialPage = await manifest.loadPageSpec(initialSpec);
  loadedPageCache.set(initialSpec.id, {
    importUrl: initialSpec.importUrl,
    page: initialPage,
  });
}

render();

if (import.meta.hot) {
  // Frames handles all .frames/ additions, edits, deletes, and CSS updates over custom WS
  // events; suppress Vite full-reloads so background agent file ops never reload or flash the canvas.
  import.meta.hot.on("vite:beforeFullReload", (payload: { path?: string }) => {
    if (payload && typeof payload === "object") {
      payload.path = "/__frames_no_reload__.html";
    }
  });

  import.meta.hot.on("frames:css-update", (payload: { css?: string }) => {
    if (typeof payload?.css !== "string") return;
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
    if (!payload || !Array.isArray(payload.pages)) return;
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

    // Only reload the currently selected page eagerly; evict stale cached modules for
    // other pages so they compile lazily only if switched to (never compile throwaway pages).
    const activeId = window.localStorage.getItem(`frames:page:${manifest.project.root}`) ?? "";
    const specsToReload = payload.pages.filter((spec) => {
      if (spec.id !== activeId) return false;
      const cached = loadedPageCache.get(spec.id);
      return !cached || cached.importUrl !== spec.importUrl;
    });

    const reloaded = await Promise.all(
      specsToReload.map(async (spec) => ({
        spec,
        page: await manifest.loadPageSpec(spec),
      })),
    );
    if (mySeq !== updateSeq) return;

    const specById = new Map(payload.pages.map((s) => [s.id, s]));
    for (const [id, entry] of Array.from(loadedPageCache.entries())) {
      const nextSpec = specById.get(id);
      if (!nextSpec || entry.importUrl !== nextSpec.importUrl) {
        loadedPageCache.delete(id);
      }
    }
    for (const { spec, page } of reloaded) {
      loadedPageCache.set(spec.id, { importUrl: spec.importUrl, page });
    }
    currentSpecs = payload.pages;
    currentProvidersUrl = nextProvidersUrl;
    currentProviders = nextProviders;
    render();
  });
}
