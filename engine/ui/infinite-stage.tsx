import { useEffect, useImperativeHandle, useRef } from "react";
import type { ReactElement, ReactNode } from "react";
import type { SafeInsets, ViewportSnapshot } from "./types.ts";

export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 6.0;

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

export function hitTestFrameAt(clientX: number, clientY: number): FrameHitTarget | null {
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

interface InfiniteStageProps {
  children: ReactNode;
  interactive: boolean;
  noteMode: boolean;
  stageHandleRef: React.RefObject<InfiniteStageHandle | null>;
  onZoomPercentChange: (percent: number) => void;
  onFrameNoteClick?: (hit: FrameHitTarget) => void;
  onFrameContextMenu?: (hit: FrameHitTarget) => void;
}

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

/**
 * True 120fps infinite canvas powered by a single atomic 2D CSS transform:
 * `translate(x, y) scale(z)` on Chromium/Skia (NO `will-change: transform`,
 * NO `translate3d`, NO document scrollbars).
 *
 * - Pan speed is strictly 1:1 in screen pixels at every zoom level.
 * - Trackpad pinch (`ctrlKey` wheel) applies hardware-smooth fractional deltas directly.
 * - Mouse wheel / Cmd+scroll uses granular steps (max ±12% per tick) with a smooth
 *   120fps rAF exponential spring so notched wheels glide cleanly.
 * - Settled translations snap to integer pixels so Chromium/Skia renders crisp stems.
 */
export function InfiniteStage({
  children,
  interactive,
  noteMode,
  stageHandleRef,
  onZoomPercentChange,
  onFrameNoteClick,
  onFrameContextMenu,
}: InfiniteStageProps): ReactElement {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const cameraRef = useRef<ViewportSnapshot>({ x: 0, y: 0, zoom: 1 });
  const targetRef = useRef<ViewportSnapshot | null>(null);
  const safeInsetsRef = useRef<SafeInsets>({
    top: 54,
    leading: 0,
    bottom: 0,
    trailing: 0,
  });
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const noteModeRef = useRef(noteMode);
  noteModeRef.current = noteMode;
  const callbacksRef = useRef({
    onFrameNoteClick,
    onFrameContextMenu,
  });
  callbacksRef.current = {
    onFrameNoteClick,
    onFrameContextMenu,
  };

  const onZoomChangeRef = useRef(onZoomPercentChange);
  onZoomChangeRef.current = onZoomPercentChange;
  const lastReportedPercentRef = useRef(100);
  const animRafRef = useRef<number | null>(null);
  const springRafRef = useRef<number | null>(null);
  const hasUserAdjustedRef = useRef(false);

  const cancelAnimations = () => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    if (springRafRef.current !== null) {
      cancelAnimationFrame(springRafRef.current);
      springRafRef.current = null;
    }
    targetRef.current = null;
  };

  const applyCameraToDom = (snapPixels = false) => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const { x, y, zoom } = cameraRef.current;
    const tx = snapPixels ? Math.round(x) : x;
    const ty = snapPixels ? Math.round(y) : y;
    stage.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    stage.style.setProperty("--fr-zoom", String(zoom));

    const percent = Math.round(zoom * 100);
    if (percent !== lastReportedPercentRef.current) {
      lastReportedPercentRef.current = percent;
      onZoomChangeRef.current(percent);
    }
  };

  const getVisibleCenter = () => {
    const vw = viewportRef.current?.clientWidth || window.innerWidth;
    const vh = viewportRef.current?.clientHeight || window.innerHeight;
    const { top, leading, bottom, trailing } = safeInsetsRef.current;
    const usableW = Math.max(200, vw - leading - trailing);
    const usableH = Math.max(200, vh - top - bottom);
    return {
      cx: leading + usableW / 2,
      cy: top + usableH / 2,
      usableW,
      usableH,
    };
  };

  const animateCameraTo = (target: ViewportSnapshot, durationMs = 160) => {
    cancelAnimations();
    const start = { ...cameraRef.current };
    const startTime = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      cameraRef.current = {
        x: start.x + (target.x - start.x) * eased,
        y: start.y + (target.y - start.y) * eased,
        zoom: start.zoom + (target.zoom - start.zoom) * eased,
      };
      applyCameraToDom(t >= 1);
      if (t < 1) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        animRafRef.current = null;
      }
    };

    animRafRef.current = requestAnimationFrame(tick);
  };

  const startSpringLoop = () => {
    if (springRafRef.current !== null) {
      return;
    }
    let lastTs = performance.now();
    const step = (now: number) => {
      const target = targetRef.current;
      if (!target) {
        springRafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      // Frame-rate independent exponential smoothing (feels identical at 60Hz & 120Hz).
      const alpha = 1 - Math.exp(-dt * 26);
      const cur = cameraRef.current;
      const nextX = cur.x + (target.x - cur.x) * alpha;
      const nextY = cur.y + (target.y - cur.y) * alpha;
      const nextZ = cur.zoom + (target.zoom - cur.zoom) * alpha;

      const settled =
        Math.abs(target.x - nextX) < 0.08 &&
        Math.abs(target.y - nextY) < 0.08 &&
        Math.abs(target.zoom - nextZ) < 0.0005;

      if (settled) {
        cameraRef.current = { ...target };
        targetRef.current = null;
        springRafRef.current = null;
        applyCameraToDom(true);
        return;
      }

      cameraRef.current = { x: nextX, y: nextY, zoom: nextZ };
      applyCameraToDom(false);
      springRafRef.current = requestAnimationFrame(step);
    };
    springRafRef.current = requestAnimationFrame(step);
  };

  const zoomToPoint = (
    targetZoom: number,
    clientX?: number,
    clientY?: number,
    animated = false,
  ) => {
    const cam = cameraRef.current;
    const nextZoom = clampZoom(targetZoom);
    const { cx, cy } = getVisibleCenter();
    const anchorX = clientX ?? cx;
    const anchorY = clientY ?? cy;
    const ratio = nextZoom / cam.zoom;
    const next: ViewportSnapshot = {
      x: anchorX - (anchorX - cam.x) * ratio,
      y: anchorY - (anchorY - cam.y) * ratio,
      zoom: nextZoom,
    };

    if (animated) {
      animateCameraTo(next);
    } else {
      cancelAnimations();
      cameraRef.current = next;
      applyCameraToDom(false);
    }
  };

  const fitToContent = (animated = false) => {
    const grid = gridRef.current;
    if (!grid) {
      return;
    }
    const contentW = grid.offsetWidth;
    const contentH = grid.offsetHeight;
    if (contentW <= 0 || contentH <= 0) {
      return;
    }

    const { cx, cy, usableW, usableH } = getVisibleCenter();
    const padX = 80;
    const padY = 80;
    const fitZoom = clampZoom(
      Math.min((usableW - padX) / contentW, (usableH - padY) / contentH, 1.0),
    );
    const target: ViewportSnapshot = {
      x: cx - (contentW * fitZoom) / 2,
      y: cy - (contentH * fitZoom) / 2,
      zoom: fitZoom,
    };

    if (animated) {
      animateCameraTo(target);
    } else {
      cancelAnimations();
      cameraRef.current = target;
      applyCameraToDom(true);
    }
  };

  useImperativeHandle(stageHandleRef, () => ({
    zoomBy: (factor, clientX, clientY) => {
      hasUserAdjustedRef.current = true;
      zoomToPoint(cameraRef.current.zoom * factor, clientX, clientY, false);
    },
    zoomTo: (targetZoom, clientX, clientY, animated = false) => {
      hasUserAdjustedRef.current = true;
      zoomToPoint(targetZoom, clientX, clientY, animated);
    },
    panBy: (dx, dy) => {
      hasUserAdjustedRef.current = true;
      cancelAnimations();
      cameraRef.current.x += dx;
      cameraRef.current.y += dy;
      applyCameraToDom(false);
    },
    fitToContent: (animated = false) => {
      fitToContent(animated);
    },
    setSafeInsets: (insets) => {
      const prev = safeInsetsRef.current;
      if (
        prev.top === insets.top &&
        prev.leading === insets.leading &&
        prev.bottom === insets.bottom &&
        prev.trailing === insets.trailing
      ) {
        return;
      }
      safeInsetsRef.current = insets;
      if (!hasUserAdjustedRef.current) {
        fitToContent(false);
      }
    },
    getSafeInsets: () => ({ ...safeInsetsRef.current }),
    getViewport: () => ({ ...cameraRef.current }),
  }));

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    let activePointerId: number | null = null;
    let lastClientX = 0;
    let lastClientY = 0;

    const handlePointerDown = (event: PointerEvent) => {
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest(".fr-note-pin")) {
        return;
      }

      // In Note Mode, clicking on a frame drops a review pin at that exact spot.
      if (event.button === 0 && noteModeRef.current && !event.metaKey && !event.ctrlKey) {
        const hit = hitTestFrameAt(event.clientX, event.clientY);
        if (hit && callbacksRef.current.onFrameNoteClick) {
          event.preventDefault();
          callbacksRef.current.onFrameNoteClick(hit);
          return;
        }
      }

      const insideFrame = Boolean(targetEl?.closest(".fr-frame-surface"));

      const isMiddle = event.button === 1;
      const isLeft = event.button === 0;
      const shouldPan =
        isMiddle ||
        (isLeft && (!interactiveRef.current || !insideFrame || event.metaKey));

      if (!shouldPan) {
        return;
      }

      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      cancelAnimations();
      hasUserAdjustedRef.current = true;

      activePointerId = event.pointerId;
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in automated tests may not have an active browser pointer.
      }
      viewport.dataset.panning = "true";
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) {
        return;
      }
      const dx = event.clientX - lastClientX;
      const dy = event.clientY - lastClientY;
      lastClientX = event.clientX;
      lastClientY = event.clientY;

      cameraRef.current.x += dx;
      cameraRef.current.y += dy;
      applyCameraToDom(false);
    };

    const handlePointerEnd = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) {
        return;
      }
      activePointerId = null;
      delete viewport.dataset.panning;
      applyCameraToDom(true);
      if (viewport.hasPointerCapture(event.pointerId)) {
        viewport.releasePointerCapture(event.pointerId);
      }
    };

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      hasUserAdjustedRef.current = true;

      if (event.ctrlKey || event.metaKey) {
        // Chromium sends trackpad pinch as high-frequency `ctrlKey` wheel events with small deltaY.
        const isTrackpadPinch =
          event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < 40;

        if (isTrackpadPinch) {
          cancelAnimations();
          const factor = Math.exp(-event.deltaY * 0.012);
          zoomToPoint(
            cameraRef.current.zoom * factor,
            event.clientX,
            event.clientY,
            false,
          );
          return;
        }

        // Smooth spring-interpolated zoom for Cmd+scroll and notched mouse wheels (~16–18% per notch).
        const base = targetRef.current ?? { ...cameraRef.current };
        const rawDelta = event.deltaMode === 1 ? event.deltaY * 18 : event.deltaY;
        const clamped = Math.max(-65, Math.min(65, rawDelta));
        const factor = Math.exp(-clamped * 0.0028);
        const nextZoom = clampZoom(base.zoom * factor);
        const ratio = nextZoom / base.zoom;

        targetRef.current = {
          x: event.clientX - (event.clientX - base.x) * ratio,
          y: event.clientY - (event.clientY - base.y) * ratio,
          zoom: nextZoom,
        };
        if (animRafRef.current !== null) {
          cancelAnimationFrame(animRafRef.current);
          animRafRef.current = null;
        }
        startSpringLoop();
        return;
      }

      // Two-finger trackpad pan / wheel scroll: strictly 1:1 in screen pixels at every zoom level.
      cancelAnimations();
      cameraRef.current.x -= event.deltaX;
      cameraRef.current.y -= event.deltaY;
      applyCameraToDom(false);
    };

    const handleContextMenu = (event: MouseEvent) => {
      const hit = hitTestFrameAt(event.clientX, event.clientY);
      if (!hit || !callbacksRef.current.onFrameContextMenu) {
        return;
      }
      event.preventDefault();
      callbacksRef.current.onFrameContextMenu(hit);
    };

    viewport.addEventListener("pointerdown", handlePointerDown);
    viewport.addEventListener("pointermove", handlePointerMove);
    viewport.addEventListener("pointerup", handlePointerEnd);
    viewport.addEventListener("pointercancel", handlePointerEnd);
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    viewport.addEventListener("contextmenu", handleContextMenu);

    return () => {
      cancelAnimations();
      viewport.removeEventListener("pointerdown", handlePointerDown);
      viewport.removeEventListener("pointermove", handlePointerMove);
      viewport.removeEventListener("pointerup", handlePointerEnd);
      viewport.removeEventListener("pointercancel", handlePointerEnd);
      viewport.removeEventListener("wheel", handleWheel);
      viewport.removeEventListener("contextmenu", handleContextMenu);
    };
  }, []);

  return (
    <div
      ref={viewportRef}
      className="fr-viewport"
      data-interactive={interactive ? "true" : "false"}
      data-note-mode={noteMode ? "true" : "false"}
    >
      <div ref={stageRef} className="fr-stage">
        <div ref={gridRef} className="fr-board-grid">
          {children}
        </div>
      </div>
    </div>
  );
}
