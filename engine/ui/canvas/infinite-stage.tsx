import { useEffect, useImperativeHandle, useRef } from "react";
import type { ReactElement, ReactNode } from "react";
import type { SafeInsets, ViewportSnapshot } from "../types.ts";
import {
  computeFitTarget,
  computeVisibleCenter,
  computeZoomTarget,
  hitTestFrameAt,
  setCurrentStageZoom,
} from "./stage-camera.ts";
import type { FrameHitTarget, InfiniteStageHandle } from "./stage-camera.ts";
import { createStagePerformanceController } from "./stage-culling.ts";
import { useStageGestures } from "./use-stage-gestures.ts";

export { hitTestFrameAt };
export type { FrameHitTarget, InfiniteStageHandle };

interface InfiniteStageProps {
  children: ReactNode;
  interactive: boolean;
  noteMode: boolean;
  stageHandleRef: React.RefObject<InfiniteStageHandle | null>;
  onZoomPercentChange: (percent: number) => void;
  onFrameNoteClick?: (hit: FrameHitTarget) => void;
  onFrameContextMenu?: (hit: FrameHitTarget) => void;
}

/**
 * 120fps infinite canvas powered by a single atomic 2D CSS transform (`translate(x, y) scale(z)`).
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
  const pinLayersRef = useRef<HTMLCollectionOf<Element> | null>(null);

  const cameraRef = useRef<ViewportSnapshot>({ x: 0, y: 0, zoom: 1 });
  const targetRef = useRef<ViewportSnapshot | null>(null);
  const safeInsetsRef = useRef<SafeInsets>({ top: 54, leading: 0, bottom: 0, trailing: 0 });
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const noteModeRef = useRef(noteMode);
  noteModeRef.current = noteMode;
  const callbacksRef = useRef({ onFrameNoteClick, onFrameContextMenu });
  callbacksRef.current = { onFrameNoteClick, onFrameContextMenu };
  const onZoomChangeRef = useRef(onZoomPercentChange);
  onZoomChangeRef.current = onZoomPercentChange;
  const lastReportedPercentRef = useRef(100);
  const animRafRef = useRef<number | null>(null);
  const springRafRef = useRef<number | null>(null);
  const flushRafRef = useRef<number | null>(null);
  const gestureTimerRef = useRef<number | null>(null);
  const gesturingRef = useRef(false);
  const hasUserAdjustedRef = useRef(false);
  const perfCtrlRef = useRef<ReturnType<typeof createStagePerformanceController> | null>(null);

  const endGesture = () => {
    if (gestureTimerRef.current !== null) {
      window.clearTimeout(gestureTimerRef.current);
      gestureTimerRef.current = null;
    }
    if (!gesturingRef.current) return;
    gesturingRef.current = false;
    if (stageRef.current) stageRef.current.style.willChange = "";
    perfCtrlRef.current?.updateCulling(cameraRef.current, true);
    perfCtrlRef.current?.resumeAnimationsAfterGesture();
  };

  const bumpGesture = () => {
    if (!gesturingRef.current && stageRef.current) {
      gesturingRef.current = true;
      stageRef.current.style.willChange = "transform";
      perfCtrlRef.current?.pauseAnimationsForGesture();
    }
    if (gestureTimerRef.current !== null) window.clearTimeout(gestureTimerRef.current);
    gestureTimerRef.current = window.setTimeout(endGesture, 140);
  };

  useEffect(() => {
    const vp = viewportRef.current, st = stageRef.current, gr = gridRef.current;
    if (vp && st && gr) perfCtrlRef.current = createStagePerformanceController(vp, st, gr);
    return () => {
      endGesture();
      perfCtrlRef.current?.dispose();
      perfCtrlRef.current = null;
      if (flushRafRef.current !== null) cancelAnimationFrame(flushRafRef.current);
    };
  }, []);

  const cancelAnimations = () => {
    if (animRafRef.current !== null) cancelAnimationFrame(animRafRef.current);
    if (springRafRef.current !== null) cancelAnimationFrame(springRafRef.current);
    if (flushRafRef.current !== null) cancelAnimationFrame(flushRafRef.current);
    animRafRef.current = null;
    springRafRef.current = null;
    flushRafRef.current = null;
    targetRef.current = null;
  };

  const applyCameraToDom = (snapPixels = false) => {
    const stage = stageRef.current;
    if (!stage) return;
    if (snapPixels) endGesture();
    else bumpGesture();
    const { x, y, zoom } = cameraRef.current;
    const tx = snapPixels ? Math.round(x) : x;
    const ty = snapPixels ? Math.round(y) : y;
    stage.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    setCurrentStageZoom(zoom);
    perfCtrlRef.current?.updateCulling(cameraRef.current, snapPixels);

    // Update --fr-zoom only on live note pin overlays (never on .fr-stage, where an
    // inherited custom property forces Blink style recalc across every frame node).
    const pinLayers =
      pinLayersRef.current ??
      (pinLayersRef.current = stage.getElementsByClassName("fr-note-pin-layer"));
    if (pinLayers.length > 0) {
      const zoomStr = String(zoom);
      for (let i = 0; i < pinLayers.length; i += 1) {
        (pinLayers[i] as HTMLElement).style.setProperty("--fr-zoom", zoomStr);
      }
    }

    const percent = Math.round(zoom * 100);
    if (percent !== lastReportedPercentRef.current) {
      lastReportedPercentRef.current = percent;
      onZoomChangeRef.current(percent);
    }
  };

  const scheduleCameraFlush = () => {
    bumpGesture();
    if (flushRafRef.current !== null) return;
    flushRafRef.current = requestAnimationFrame(() => {
      flushRafRef.current = null;
      applyCameraToDom(false);
    });
  };

  const getCenter = () =>
    computeVisibleCenter(
      viewportRef.current?.clientWidth || window.innerWidth,
      viewportRef.current?.clientHeight || window.innerHeight,
      safeInsetsRef.current,
    );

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
      animRafRef.current = t < 1 ? requestAnimationFrame(tick) : null;
    };
    animRafRef.current = requestAnimationFrame(tick);
  };

  const startSpringLoop = () => {
    if (springRafRef.current !== null) return;
    let lastTs = performance.now();
    const step = (now: number) => {
      const target = targetRef.current;
      if (!target) {
        springRafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const alpha = 1 - Math.exp(-dt * 34);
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
        applyCameraToDom(false);
        return;
      }
      cameraRef.current = { x: nextX, y: nextY, zoom: nextZ };
      applyCameraToDom(false);
      springRafRef.current = requestAnimationFrame(step);
    };
    springRafRef.current = requestAnimationFrame(step);
  };

  const zoomToPoint = (targetZoom: number, clientX?: number, clientY?: number, animated = false) => {
    const { cx, cy } = getCenter();
    const next = computeZoomTarget(cameraRef.current, targetZoom, clientX ?? cx, clientY ?? cy);
    if (animated) {
      animateCameraTo(next);
    } else {
      cancelAnimations();
      cameraRef.current = next;
      applyCameraToDom(true);
    }
  };

  const fitToContent = (animated = false) => {
    const grid = gridRef.current;
    if (!grid || grid.offsetWidth <= 0 || grid.offsetHeight <= 0) return;
    const target = computeFitTarget(
      grid.offsetWidth,
      grid.offsetHeight,
      viewportRef.current?.clientWidth || window.innerWidth,
      viewportRef.current?.clientHeight || window.innerHeight,
      safeInsetsRef.current,
    );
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
      hasUserAdjustedRef.current = false;
      fitToContent(animated);
    },
    setSafeInsets: (insets) => {
      const prev = safeInsetsRef.current;
      if (prev.top === insets.top && prev.leading === insets.leading && prev.bottom === insets.bottom && prev.trailing === insets.trailing) return;
      safeInsetsRef.current = { ...insets };
      if (!hasUserAdjustedRef.current) fitToContent(false);
    },
    getSafeInsets: () => ({ ...safeInsetsRef.current }),
    getViewport: () => ({ ...cameraRef.current }),
  }));

  useStageGestures({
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
  });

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
