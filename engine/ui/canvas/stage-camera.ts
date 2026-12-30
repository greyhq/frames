import type { SafeInsets, ViewportSnapshot } from "../types.ts";

export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 6.0;

let latestStageZoom = 1;

export function getCurrentStageZoom(): number {
  return latestStageZoom;
}

export function setCurrentStageZoom(zoom: number): void {
  latestStageZoom = zoom;
}

export interface InfiniteStageHandle {
  zoomBy: (factor: number, clientX: number, clientY: number) => void;
  zoomTo: (
    targetZoom: number,
    clientX?: number,
    clientY?: number,
    animated?: boolean,
  ) => void;
  panBy: (dx: number, dy: number) => void;
  fitToContent: (animated?: boolean) => void;
  setSafeInsets: (insets: SafeInsets) => void;
  getSafeInsets: () => SafeInsets;
  getViewport: () => ViewportSnapshot;
}

export interface FrameHitTarget {
  frameId: string;
  appearance: "light" | "dark";
  blockId?: string;
  localX: number;
  localY: number;
  clientX: number;
  clientY: number;
}

export function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

export function computeVisibleCenter(
  vw: number,
  vh: number,
  insets: SafeInsets,
): { cx: number; cy: number; usableW: number; usableH: number } {
  const usableW = Math.max(200, vw - insets.leading - insets.trailing);
  const usableH = Math.max(200, vh - insets.top - insets.bottom);
  return {
    cx: insets.leading + usableW / 2,
    cy: insets.top + usableH / 2,
    usableW,
    usableH,
  };
}

export function computeFitTarget(
  contentW: number,
  contentH: number,
  vw: number,
  vh: number,
  insets: SafeInsets,
): ViewportSnapshot {
  const { cx, cy, usableW, usableH } = computeVisibleCenter(vw, vh, insets);
  const fitZoom = clampZoom(
    Math.min((usableW - 80) / contentW, (usableH - 80) / contentH, 1.0),
  );
  return {
    x: cx - (contentW * fitZoom) / 2,
    y: cy - (contentH * fitZoom) / 2,
    zoom: fitZoom,
  };
}

export function computeZoomTarget(
  cam: ViewportSnapshot,
  targetZoom: number,
  anchorX: number,
  anchorY: number,
): ViewportSnapshot {
  const nextZoom = clampZoom(targetZoom);
  const ratio = nextZoom / cam.zoom;
  return {
    x: anchorX - (anchorX - cam.x) * ratio,
    y: anchorY - (anchorY - cam.y) * ratio,
    zoom: nextZoom,
  };
}

export function hitTestFrameAt(
  clientX: number,
  clientY: number,
): FrameHitTarget | null {
  const frames = document.querySelectorAll<HTMLElement>(".fr-frame");
  for (const frameEl of frames) {
    const surface = frameEl.querySelector<HTMLElement>(".fr-frame-surface");
    if (!surface) continue;
    const rect = surface.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const frameId = frameEl.dataset.frameId;
      if (!frameId) continue;
      const scaleX = surface.offsetWidth > 0 ? rect.width / surface.offsetWidth : 1;
      const scaleY = surface.offsetHeight > 0 ? rect.height / surface.offsetHeight : 1;
      const localX = Math.round((clientX - rect.left) / scaleX);
      const localY = Math.round((clientY - rect.top) / scaleY);

      let blockId: string | undefined;
      let smallestArea = Infinity;
      const blocks = surface.querySelectorAll<HTMLElement>("[data-frame-block]");
      for (const el of blocks) {
        const br = el.getBoundingClientRect();
        if (
          clientX >= br.left &&
          clientX <= br.right &&
          clientY >= br.top &&
          clientY <= br.bottom
        ) {
          const area = br.width * br.height;
          if (area < smallestArea && el.dataset.frameBlock) {
            smallestArea = area;
            blockId = el.dataset.frameBlock;
          }
        }
      }

      return {
        frameId,
        appearance: surface.classList.contains("dark") ? "dark" : "light",
        blockId,
        localX,
        localY,
        clientX,
        clientY,
      };
    }
  }
  return null;
}
