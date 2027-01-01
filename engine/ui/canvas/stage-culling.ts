import type { ViewportSnapshot } from "../types.ts";

interface CachedSurfaceBox {
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  culled: boolean;
}

const SCREEN_OVERSCAN_PX = 480;

function measureOffsetRelativeTo(el: HTMLElement, ancestor: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== ancestor) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return { x, y };
}

/**
 * Keeps heavy multi-frame boards fast during pan/zoom by:
 * 1. Frustum-culling off-screen `.fr-frame-surface` subtrees with `content-visibility: hidden`
 *    (zero React unmount, zero layout shift via locked height/intrinsic-size).
 * 2. Pausing running WAAPI/CSS animations inside frames only while actively gesturing,
 *    then resuming them immediately once the camera settles.
 */
export function createStagePerformanceController(
  viewport: HTMLElement,
  stage: HTMLElement,
  grid: HTMLElement,
) {
  let boxes: CachedSurfaceBox[] = [];
  let boxesDirty = true;
  const liveSurfaces = stage.getElementsByClassName("fr-frame-surface");
  const pausedAnimations = new Set<Animation>();

  const invalidateBoxes = () => {
    boxesDirty = true;
  };

  const rebuildBoxes = () => {
    // Restore any culled nodes before measuring so heights are exact.
    for (const box of boxes) {
      if (box.culled && box.el.isConnected) {
        box.el.style.contentVisibility = "";
        box.el.style.minHeight = "";
        box.culled = false;
      }
    }
    const next: CachedSurfaceBox[] = [];
    for (let i = 0; i < liveSurfaces.length; i += 1) {
      const el = liveSurfaces[i] as HTMLElement;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w <= 0 || h <= 0) continue;
      const pos = measureOffsetRelativeTo(el, stage);
      el.style.containIntrinsicSize = `${w}px ${h}px`;
      next.push({ el, x: pos.x, y: pos.y, w, h, culled: false });
    }
    boxes = next;
    boxesDirty = false;
  };

  const updateCulling = (camera: ViewportSnapshot, allowCull = true) => {
    if (
      boxesDirty ||
      boxes.length !== liveSurfaces.length ||
      (boxes.length > 0 && !boxes[0]!.el.isConnected)
    ) {
      rebuildBoxes();
    }
    if (boxes.length === 0) return;

    const vw = viewport.clientWidth || window.innerWidth;
    const vh = viewport.clientHeight || window.innerHeight;
    const zoom = Math.max(0.05, camera.zoom);
    const minX = (-camera.x - SCREEN_OVERSCAN_PX) / zoom;
    const maxX = (vw - camera.x + SCREEN_OVERSCAN_PX) / zoom;
    const minY = (-camera.y - SCREEN_OVERSCAN_PX) / zoom;
    const maxY = (vh - camera.y + SCREEN_OVERSCAN_PX) / zoom;

    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]!;
      const visible =
        box.x + box.w >= minX &&
        box.x <= maxX &&
        box.y + box.h >= minY &&
        box.y <= maxY;
      const shouldCull = !visible;
      if (shouldCull === box.culled) continue;
      // Avoid evicting GPU tiles mid-gesture (which causes stutter if zooming back out);
      // uncull immediately as frames enter view, and cull off-screen frames once settled.
      if (shouldCull && !allowCull) continue;
      box.culled = shouldCull;
      if (shouldCull) {
        box.el.style.minHeight = `${box.h}px`;
        box.el.style.contentVisibility = "hidden";
      } else {
        box.el.style.contentVisibility = "";
        box.el.style.minHeight = "";
      }
    }
  };

  const pauseAnimationsForGesture = () => {
    if (typeof stage.getAnimations !== "function") return;
    const running = stage.getAnimations({ subtree: true });
    for (let i = 0; i < running.length; i += 1) {
      const anim = running[i]!;
      if (anim.playState === "running") {
        try {
          anim.pause();
          pausedAnimations.add(anim);
        } catch {
          // ignore
        }
      }
    }
  };

  const resumeAnimationsAfterGesture = () => {
    if (pausedAnimations.size === 0) return;
    for (const anim of pausedAnimations) {
      try {
        const target = (anim.effect as KeyframeEffect | null)?.target;
        if (!target || (target instanceof Node && target.isConnected)) {
          anim.play();
        }
      } catch {
        // ignore
      }
    }
    pausedAnimations.clear();
  };

  const ro = new ResizeObserver(() => invalidateBoxes());
  ro.observe(grid);

  const dispose = () => {
    ro.disconnect();
    resumeAnimationsAfterGesture();
    for (const box of boxes) {
      if (box.culled) {
        box.el.style.contentVisibility = "";
        box.el.style.minHeight = "";
      }
    }
    boxes = [];
  };

  return {
    updateCulling,
    invalidateBoxes,
    pauseAnimationsForGesture,
    resumeAnimationsAfterGesture,
    dispose,
  };
}
