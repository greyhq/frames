import { useEffect, useImperativeHandle, useRef } from "react";
import type { ReactNode, Ref } from "react";

export interface InfiniteStageHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  zoomToFit: () => void;
}

interface InfiniteStageProps {
  children: ReactNode;
  pageKey: string;
  zoomLabelRef: React.RefObject<HTMLSpanElement | null>;
  ref?: Ref<InfiniteStageHandle>;
}

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

/**
 * 120fps GPU-composited infinite canvas stage.
 *
 * Camera transforms live strictly in mutable refs and flush via
 * requestAnimationFrame directly onto the stage element, avoiding React
 * re-renders during trackpad pan, pinch, and scroll gestures.
 */
export function InfiniteStage({
  children,
  pageKey,
  zoomLabelRef,
  ref,
}: InfiniteStageProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const rafRef = useRef<number | null>(null);
  const spaceHeldRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  function flushTransform() {
    rafRef.current = null;
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const { x, y, zoom } = cameraRef.current;
    const snapX = zoom === 1 ? Math.round(x) : x;
    const snapY = zoom === 1 ? Math.round(y) : y;
    stage.style.transform = `translate3d(${snapX}px, ${snapY}px, 0) scale(${zoom})`;

    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(zoom * 100)}%`;
    }
  }

  function scheduleFlush() {
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(flushTransform);
    }
  }

  function zoomAroundPoint(nextZoomRaw: number, clientX: number, clientY: number) {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    const cam = cameraRef.current;
    const nextZoom = clampZoom(nextZoomRaw);
    const ratio = nextZoom / cam.zoom;

    cam.x = px - (px - cam.x) * ratio;
    cam.y = py - (py - cam.y) * ratio;
    cam.zoom = nextZoom;
    scheduleFlush();
  }

  function zoomAroundCenter(factor: number) {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    zoomAroundPoint(
      cameraRef.current.zoom * factor,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
  }

  function zoomToFit() {
    const viewport = viewportRef.current;
    const stage = stageRef.current;
    if (!viewport || !stage) {
      return;
    }

    const contentWidth = stage.scrollWidth;
    const contentHeight = stage.scrollHeight;
    if (contentWidth === 0 || contentHeight === 0) {
      cameraRef.current = { x: 0, y: 0, zoom: 1 };
      scheduleFlush();
      return;
    }

    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const topHudMargin = 56;
    const padding = 48;

    const availableW = Math.max(200, vw - padding * 2);
    const availableH = Math.max(200, vh - topHudMargin - padding * 2);
    const fitZoom = clampZoom(
      Math.min(availableW / contentWidth, availableH / contentHeight, 1),
    );

    const x = (vw - contentWidth * fitZoom) / 2;
    const y = topHudMargin + (vh - topHudMargin - contentHeight * fitZoom) / 2;

    cameraRef.current = {
      x,
      y: Math.max(topHudMargin, y),
      zoom: fitZoom,
    };
    scheduleFlush();
  }

  function zoomReset() {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const rect = viewport.getBoundingClientRect();
    zoomAroundPoint(1, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomAroundCenter(1.2),
    zoomOut: () => zoomAroundCenter(1 / 1.2),
    zoomReset,
    zoomToFit,
  }));

  // Fit whenever the user switches to a different page.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      zoomToFit();
    });
    return () => cancelAnimationFrame(frame);
  }, [pageKey]);

  // Attach non-passive wheel + Safari trackpad gesture listeners directly.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    let gestureBaseZoom = 1;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();

      if (event.ctrlKey || event.metaKey) {
        // Trackpad pinch-to-zoom on macOS arrives as wheel with ctrlKey=true.
        const sensitivity = event.deltaMode === 1 ? 0.05 : 0.008;
        const factor = Math.exp(-event.deltaY * sensitivity);
        zoomAroundPoint(
          cameraRef.current.zoom * factor,
          event.clientX,
          event.clientY,
        );
      } else {
        // Two-finger trackpad scroll pans directly at 120Hz with native momentum.
        cameraRef.current.x -= event.deltaX;
        cameraRef.current.y -= event.deltaY;
        scheduleFlush();
      }
    };

    // Safari / WKWebView native trackpad gesture events (prevents page zoom bounce).
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gestureBaseZoom = cameraRef.current.zoom;
    };

    const onGestureChange = (event: Event) => {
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
        zoomAroundPoint(gestureBaseZoom * ge.scale, cx, cy);
      }
    };

    const onGestureEnd = (event: Event) => {
      event.preventDefault();
    };

    const onKeyDown = (event: KeyboardEvent) => {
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

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        spaceHeldRef.current = false;
        delete viewport.dataset.space;
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const isMiddle = event.button === 1;
      const isSpaceDrag = event.button === 0 && spaceHeldRef.current;
      if (!isMiddle && !isSpaceDrag) {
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

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) {
        return;
      }
      cameraRef.current.x = drag.originX + (event.clientX - drag.startX);
      cameraRef.current.y = drag.originY + (event.clientY - drag.startY);
      scheduleFlush();
    };

    const endDrag = (event: PointerEvent) => {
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

    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("gesturestart", onGestureStart, { passive: false });
    viewport.addEventListener("gesturechange", onGestureChange, { passive: false });
    viewport.addEventListener("gestureend", onGestureEnd, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", endDrag);
    viewport.addEventListener("pointercancel", endDrag);

    return () => {
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("gesturestart", onGestureStart);
      viewport.removeEventListener("gesturechange", onGestureChange);
      viewport.removeEventListener("gestureend", onGestureEnd);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", endDrag);
      viewport.removeEventListener("pointercancel", endDrag);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  return (
    <div ref={viewportRef} className="fr-viewport">
      <div ref={stageRef} className="fr-stage">
        {children}
      </div>
    </div>
  );
}
