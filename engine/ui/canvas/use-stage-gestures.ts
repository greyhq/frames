import { useEffect } from "react";
import type { MutableRefObject, RefObject } from "react";
import type { ViewportSnapshot } from "../types.ts";
import { clampZoom, computeZoomTarget, hitTestFrameAt } from "./stage-camera.ts";
import type { FrameHitTarget } from "./stage-camera.ts";
import { normalizeWheel } from "./normalize-wheel.ts";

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
  scheduleCameraFlush: () => void;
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
  scheduleCameraFlush,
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
      scheduleCameraFlush();
    };

    const handlePointerEnd = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) return;
      activePointerId = null;
      delete viewport.dataset.panning;
      scheduleCameraFlush();
      if (viewport.hasPointerCapture(event.pointerId)) {
        viewport.releasePointerCapture(event.pointerId);
      }
    };

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      hasUserAdjustedRef.current = true;
      const wheel = normalizeWheel(event);

      if (wheel.kind === "zoom") {
        if (wheel.zoomFactor === 1) return;
        if (animRafRef.current !== null) {
          cancelAnimationFrame(animRafRef.current);
          animRafRef.current = null;
        }
        if (!wheel.isDiscreteMouseWheel) {
          // Trackpad pinch, Magic Mouse, and smooth Cmd+scroll: direct 1:1 response
          // with zero spring lag (matches tldraw / Figma / Paper).
          targetRef.current = null;
          cameraRef.current = computeZoomTarget(
            cameraRef.current,
            cameraRef.current.zoom * wheel.zoomFactor,
            event.clientX,
            event.clientY,
          );
          scheduleCameraFlush();
          return;
        }
        // Notched mouse wheel: short crisp ease toward ±10% target step.
        const base = targetRef.current ?? { ...cameraRef.current };
        const nextZoom = clampZoom(base.zoom * wheel.zoomFactor);
        targetRef.current = computeZoomTarget(base, nextZoom, event.clientX, event.clientY);
        startSpringLoop();
        return;
      }

      if (wheel.panX === 0 && wheel.panY === 0) return;
      if (animRafRef.current !== null) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
      targetRef.current = null;
      cameraRef.current.x += wheel.panX;
      cameraRef.current.y += wheel.panY;
      scheduleCameraFlush();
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
