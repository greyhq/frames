import { useEffect } from "react";
import type { MutableRefObject, RefObject } from "react";
import type { ViewportSnapshot } from "../types.ts";
import { clampZoom, computeZoomTarget, hitTestFrameAt } from "./stage-camera.ts";
import type { FrameHitTarget } from "./stage-camera.ts";

interface StageGestureOptions {
  viewportRef: RefObject<HTMLDivElement | null>;
  cameraRef: MutableRefObject<ViewportSnapshot>;
  targetRef: MutableRefObject<ViewportSnapshot | null>;
  interactiveRef: MutableRefObject<boolean>;
  noteModeRef: MutableRefObject<boolean>;
  hasUserAdjustedRef: MutableRefObject<boolean>;
  animRafRef: MutableRefObject<number | null>;
  callbacksRef: MutableRefObject<{
    onFrameNoteClick?: (hit: FrameHitTarget) => void;
    onFrameContextMenu?: (hit: FrameHitTarget) => void;
  }>;
  cancelAnimations: () => void;
  applyCameraToDom: (snapPixels?: boolean) => void;
  zoomToPoint: (targetZoom: number, clientX?: number, clientY?: number, animated?: boolean) => void;
  startSpringLoop: () => void;
}

export function useStageGestures({
  viewportRef,
  cameraRef,
  targetRef,
  interactiveRef,
  noteModeRef,
  hasUserAdjustedRef,
  animRafRef,
  callbacksRef,
  cancelAnimations,
  applyCameraToDom,
  zoomToPoint,
  startSpringLoop,
}: StageGestureOptions): void {
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    let activePointerId: number | null = null;
    let lastClientX = 0;
    let lastClientY = 0;

    const handlePointerDown = (event: PointerEvent) => {
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest(".fr-note-pin")) return;

      if (event.button === 0 && noteModeRef.current && !event.metaKey && !event.ctrlKey) {
        const hit = hitTestFrameAt(event.clientX, event.clientY);
        if (hit && callbacksRef.current.onFrameNoteClick) {
          event.preventDefault();
          callbacksRef.current.onFrameNoteClick(hit);
          return;
        }
      }

      const insideFrame = Boolean(targetEl?.closest(".fr-frame-surface"));
      const shouldPan =
        event.button === 1 ||
        (event.button === 0 && (!interactiveRef.current || !insideFrame || event.metaKey));
      if (!shouldPan) return;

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
      if (activePointerId !== event.pointerId) return;
      cameraRef.current.x += event.clientX - lastClientX;
      cameraRef.current.y += event.clientY - lastClientY;
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      applyCameraToDom(false);
    };

    const handlePointerEnd = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) return;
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
        const isTrackpadPinch = event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < 40;
        if (isTrackpadPinch) {
          cancelAnimations();
          zoomToPoint(
            cameraRef.current.zoom * Math.exp(-event.deltaY * 0.012),
            event.clientX,
            event.clientY,
            false,
          );
          return;
        }
        const base = targetRef.current ?? { ...cameraRef.current };
        const rawDelta = event.deltaMode === 1 ? event.deltaY * 18 : event.deltaY;
        const clamped = Math.max(-65, Math.min(65, rawDelta));
        const nextZoom = clampZoom(base.zoom * Math.exp(-clamped * 0.0028));
        targetRef.current = computeZoomTarget(base, nextZoom, event.clientX, event.clientY);
        if (animRafRef.current !== null) {
          cancelAnimationFrame(animRafRef.current);
          animRafRef.current = null;
        }
        startSpringLoop();
        return;
      }
      cancelAnimations();
      cameraRef.current.x -= event.deltaX;
      cameraRef.current.y -= event.deltaY;
      applyCameraToDom(false);
    };

    const handleContextMenu = (event: MouseEvent) => {
      const hit = hitTestFrameAt(event.clientX, event.clientY);
      if (!hit || !callbacksRef.current.onFrameContextMenu) return;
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
}
