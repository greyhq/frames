import { useEffect, useImperativeHandle, useRef } from "react";
import type { ReactElement, ReactNode, Ref } from "react";
import type { CanvasToolMode } from "./types.ts";

export interface InfiniteStageHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  zoomToFit: () => void;
}

interface InfiniteStageProps {
  children: ReactNode;
  pageKey: string;
  toolMode: CanvasToolMode;
  zoomLabelRef: React.RefObject<HTMLSpanElement | null>;
  onZoomPercentChange?: (percent: number) => void;
  ref?: Ref<InfiniteStageHandle>;
}

interface CameraState {
  x: number;
  y: number;
  effectiveZoom: number;
  committedZoom: number;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
const ZOOM_COMMIT_DELAY_MS = 85;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

/**
 * 120fps infinite canvas with Retina-crisp text at any zoom level.
 *
 * - Panning translates `.fr-pan` via `translate3d` inside `requestAnimationFrame`
 *   with zero React re-renders.
 * - Active pinch/wheel zooms temporarily apply `scale(effectiveZoom / committedZoom)`
 *   for 120fps fluidity, then commit `zoom: effectiveZoom` on `.fr-zoom` after
 *   85ms idle so WebKit/Blink re-rasterizes vector text and 1px borders sharply
 *   at full native Retina DPI (eliminating scaled-texture blur).
 * - Dragging empty canvas background always pans; Hand tool (`H`) or holding
 *   `Space` pans even when dragging over interactive frames.
 */
export function InfiniteStage({
  children,
  pageKey,
  toolMode,
  zoomLabelRef,
  onZoomPercentChange,
  ref,
}: InfiniteStageProps): ReactElement {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef<HTMLDivElement | null>(null);

  const cameraRef = useRef<CameraState>({
    x: 0,
    y: 0,
    effectiveZoom: 1,
    committedZoom: 1,
  });

  const toolModeRef = useRef<CanvasToolMode>(toolMode);
  toolModeRef.current = toolMode;

  const onZoomChangeRef = useRef(onZoomPercentChange);
  onZoomChangeRef.current = onZoomPercentChange;

  const rafRef = useRef<number | null>(null);
  const commitTimerRef = useRef<number | null>(null);
  const lastReportedPercentRef = useRef<number>(100);
  const spaceHeldRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  function flushTransform(): void {
    rafRef.current = null;
    const panEl = panRef.current;
    const zoomEl = zoomRef.current;
    if (!panEl || !zoomEl) {
      return;
    }

    const cam = cameraRef.current;
    const ratio = cam.effectiveZoom / cam.committedZoom;
    const snapX = Math.abs(ratio - 1) < 0.0005 ? Math.round(cam.x) : cam.x;
    const snapY = Math.abs(ratio - 1) < 0.0005 ? Math.round(cam.y) : cam.y;

    if (Math.abs(ratio - 1) < 0.0005) {
      panEl.style.transform = `translate3d(${snapX}px, ${snapY}px, 0)`;
    } else {
      panEl.style.transform = `translate3d(${snapX}px, ${snapY}px, 0) scale(${ratio})`;
    }

    const percent = Math.round(cam.effectiveZoom * 100);
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${percent}%`;
    }
    if (percent !== lastReportedPercentRef.current) {
      lastReportedPercentRef.current = percent;
      onZoomChangeRef.current?.(percent);
    }
  }

  function scheduleFlush(): void {
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(flushTransform);
    }
  }

  function commitZoomNow(): void {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const zoomEl = zoomRef.current;
    const panEl = panRef.current;
    if (!zoomEl || !panEl) {
      return;
    }
    const cam = cameraRef.current;
    cam.committedZoom = cam.effectiveZoom;
    zoomEl.style.zoom = String(cam.committedZoom);
    panEl.style.transform = `translate3d(${Math.round(cam.x)}px, ${Math.round(cam.y)}px, 0)`;
  }

  function scheduleZoomCommit(): void {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
    }
    commitTimerRef.current = window.setTimeout(commitZoomNow, ZOOM_COMMIT_DELAY_MS);
  }

  function zoomAroundPoint(
    nextZoomRaw: number,
    clientX: number,
    clientY: number,
    immediateCommit: boolean,
  ): void {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    const cam = cameraRef.current;
    const nextZoom = clampZoom(nextZoomRaw);
    const ratio = nextZoom / cam.effectiveZoom;

    cam.x = px - (px - cam.x) * ratio;
    cam.y = py - (py - cam.y) * ratio;
    cam.effectiveZoom = nextZoom;

    if (immediateCommit) {
      commitZoomNow();
      scheduleFlush();
    } else {
      scheduleFlush();
      scheduleZoomCommit();
    }
  }

  function zoomAroundCenter(factor: number): void {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    zoomAroundPoint(
      cameraRef.current.effectiveZoom * factor,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      true,
    );
  }

  function zoomToFit(): void {
    const viewport = viewportRef.current;
    const zoomEl = zoomRef.current;
    if (!viewport || !zoomEl) {
      return;
    }

    // Measure unzoomed logical dimensions cleanly.
    const currentCommitted = cameraRef.current.committedZoom || 1;
    const contentWidth = zoomEl.offsetWidth;
    const contentHeight = zoomEl.offsetHeight;
    if (contentWidth === 0 || contentHeight === 0) {
      cameraRef.current = { x: 0, y: 0, effectiveZoom: 1, committedZoom: 1 };
      commitZoomNow();
      scheduleFlush();
      return;
    }

    const logicalW = contentWidth * (zoomEl.style.zoom ? 1 : currentCommitted);
    const logicalH = contentHeight * (zoomEl.style.zoom ? 1 : currentCommitted);
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const padding = 36;

    const availableW = Math.max(200, vw - padding * 2);
    const availableH = Math.max(200, vh - padding * 2);
    const fitZoom = clampZoom(Math.min(availableW / logicalW, availableH / logicalH, 1));

    const x = (vw - logicalW * fitZoom) / 2;
    const y = (vh - logicalH * fitZoom) / 2;

    cameraRef.current = {
      x,
      y: Math.max(24, y),
      effectiveZoom: fitZoom,
      committedZoom: fitZoom,
    };
    commitZoomNow();
    scheduleFlush();
  }

  function zoomReset(): void {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    zoomAroundPoint(
      1,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      true,
    );
  }

  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomAroundCenter(1.25),
    zoomOut: () => zoomAroundCenter(1 / 1.25),
    zoomReset,
    zoomToFit,
  }));

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      zoomToFit();
    });
    return () => cancelAnimationFrame(frame);
  }, [pageKey]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    let gestureBaseZoom = 1;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();

      if (event.ctrlKey || event.metaKey) {
        const sensitivity = event.deltaMode === 1 ? 0.05 : 0.008;
        const factor = Math.exp(-event.deltaY * sensitivity);
        zoomAroundPoint(
          cameraRef.current.effectiveZoom * factor,
          event.clientX,
          event.clientY,
          false,
        );
      } else {
        cameraRef.current.x -= event.deltaX;
        cameraRef.current.y -= event.deltaY;
        scheduleFlush();
      }
    };

    const handleGestureStart = (event: Event) => {
      event.preventDefault();
      gestureBaseZoom = cameraRef.current.effectiveZoom;
    };

    const handleGestureChange = (event: Event) => {
      event.preventDefault();
      const ge = event as unknown as {
        scale?: number;
        clientX?: number;
        clientY?: number;
      };
      if (typeof ge.scale === "number") {
        const rect = viewport.getBoundingClientRect();
        const cx = ge.clientX ?? rect.left + rect.width / 2;
        const cy = ge.clientY ?? rect.top + rect.height / 2;
        zoomAroundPoint(gestureBaseZoom * ge.scale, cx, cy, false);
      }
    };

    const handleGestureEnd = (event: Event) => {
      event.preventDefault();
      commitZoomNow();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.code === "Space" &&
        !event.repeat &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement)
      ) {
        spaceHeldRef.current = true;
        viewport.dataset.space = "true";
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        spaceHeldRef.current = false;
        delete viewport.dataset.space;
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const targetEl = event.target as HTMLElement | null;
      const clickedInsideFrame = Boolean(targetEl?.closest(".fr-frame-surface"));

      const isMiddle = event.button === 1;
      const isLeft = event.button === 0;
      const shouldPan =
        isMiddle ||
        (isLeft &&
          (toolModeRef.current === "hand" ||
            spaceHeldRef.current ||
            !clickedInsideFrame));

      if (!shouldPan) {
        return;
      }

      event.preventDefault();
      viewport.setPointerCapture(event.pointerId);
      viewport.dataset.panning = "true";
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: cameraRef.current.x,
        originY: cameraRef.current.y,
      };
    };

    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      cameraRef.current.x = drag.originX + (event.clientX - drag.startX);
      cameraRef.current.y = drag.originY + (event.clientY - drag.startY);
      scheduleFlush();
    };

    const handlePointerEnd = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      dragRef.current = null;
      delete viewport.dataset.panning;
      if (viewport.hasPointerCapture(event.pointerId)) {
        viewport.releasePointerCapture(event.pointerId);
      }
    };

    viewport.addEventListener("wheel", handleWheel, { passive: false });
    viewport.addEventListener("gesturestart", handleGestureStart, { passive: false });
    viewport.addEventListener("gesturechange", handleGestureChange, { passive: false });
    viewport.addEventListener("gestureend", handleGestureEnd, { passive: false });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    viewport.addEventListener("pointerdown", handlePointerDown);
    viewport.addEventListener("pointermove", handlePointerMove);
    viewport.addEventListener("pointerup", handlePointerEnd);
    viewport.addEventListener("pointercancel", handlePointerEnd);

    return () => {
      viewport.removeEventListener("wheel", handleWheel);
      viewport.removeEventListener("gesturestart", handleGestureStart);
      viewport.removeEventListener("gesturechange", handleGestureChange);
      viewport.removeEventListener("gestureend", handleGestureEnd);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      viewport.removeEventListener("pointerdown", handlePointerDown);
      viewport.removeEventListener("pointermove", handlePointerMove);
      viewport.removeEventListener("pointerup", handlePointerEnd);
      viewport.removeEventListener("pointercancel", handlePointerEnd);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
    };
  }, []);

  return (
    <div ref={viewportRef} className="fr-viewport" data-tool={toolMode}>
      <div ref={panRef} className="fr-pan">
        <div ref={zoomRef} className="fr-zoom">
          {children}
        </div>
      </div>
    </div>
  );
}
