import { createElement } from "react";
import type {
  DiscoveredPage,
  FrameDefinition,
  SerializedPageSummary,
} from "../types.ts";
import type { ZoomStore } from "../chrome/zoom-menu.tsx";

export function normalizeFrames(page: DiscoveredPage): FrameDefinition[] {
  const mod = page.module;
  const list = mod.frames ?? mod.boards;
  if (Array.isArray(list) && list.length > 0) {
    return list;
  }
  if (typeof mod.default === "function") {
    const DefaultComp = mod.default;
    return [
      {
        id: "default",
        title: mod.title ?? page.fallbackTitle,
        width: 1280,
        render: () => createElement(DefaultComp),
      },
    ];
  }
  return [];
}

export function getPageTitle(page: DiscoveredPage): string {
  return page.module.title?.trim() || page.staticTitle?.trim() || page.fallbackTitle;
}

export function buildPageSummaries(
  pages: DiscoveredPage[],
): SerializedPageSummary[] {
  return pages.map((page) => {
    const list = page.loaded === false ? [] : normalizeFrames(page);
    return {
      id: page.id,
      title: getPageTitle(page),
      folder: page.folder,
      relPath: page.relPath,
      frameCount: page.loaded === false ? (page.staticFrameCount ?? 0) : list.length,
      frames: list.map((f) => ({
        id: f.id,
        title: f.title,
        width: f.width ?? 1280,
        height: f.height ?? null,
      })),
    };
  });
}

/**
 * External store for zoom percentage so continuous 120fps zooming
 * never re-renders FramesApp or FrameCards.
 */
export function createZoomStore(): ZoomStore {
  let value = 100;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next) => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}
