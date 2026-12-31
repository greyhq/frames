/**
 * Normalizes WheelEvent deltas across trackpads, Magic Mouse, notched mice,
 * and browsers (modeled on tldraw's `normalizeWheel` + Facebook's pixel/line
 * conversion).
 */

const LINE_HEIGHT_PX = 18;
const PAGE_HEIGHT_PX = 800;
/** Caps per-event zoom delta to ±10% (matches tldraw's MAX_ZOOM_STEP = 10). */
export const MAX_ZOOM_STEP = 10;

export interface NormalizedWheelInput {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface NormalizedWheelResult {
  kind: "zoom" | "pan";
  /** Pan deltas in screen pixels (already negated so adding moves content naturally). */
  panX: number;
  panY: number;
  /** Multiplicative zoom factor (e.g. `1.04` to zoom in 4%, `0.90` to zoom out 10%). */
  zoomFactor: number;
  /** True for discrete notched mouse wheels that benefit from short easing. */
  isDiscreteMouseWheel: boolean;
}

export function normalizeWheel(event: NormalizedWheelInput): NormalizedWheelResult {
  let dx = Number.isFinite(event.deltaX) ? event.deltaX : 0;
  let dy = Number.isFinite(event.deltaY) ? event.deltaY : 0;

  if (event.deltaMode === 1) {
    dx *= LINE_HEIGHT_PX;
    dy *= LINE_HEIGHT_PX;
  } else if (event.deltaMode === 2) {
    dx *= PAGE_HEIGHT_PX;
    dy *= PAGE_HEIGHT_PX;
  }

  const isZoom = event.ctrlKey || event.metaKey;
  if (isZoom) {
    const absY = Math.abs(dy);
    const isDiscreteMouseWheel =
      event.deltaMode !== 0 || (event.metaKey && !event.ctrlKey && absY >= 40) || absY >= 48;

    // Fine trackpad pinches & smooth scrolls stay strictly proportional (`deltaY / 100`),
    // while coarse mouse notches cap cleanly at ±MAX_ZOOM_STEP (~±10% per tick).
    const clampedStep = absY > MAX_ZOOM_STEP ? MAX_ZOOM_STEP * Math.sign(dy) : dy;
    const zoomFactor = Math.exp(-clampedStep / 100);

    return {
      kind: "zoom",
      panX: 0,
      panY: 0,
      zoomFactor,
      isDiscreteMouseWheel,
    };
  }

  // Shift + vertical wheel pans horizontally when the OS hasn't already swapped axes.
  if (event.shiftKey && dx === 0 && dy !== 0) {
    dx = dy;
    dy = 0;
  }

  return {
    kind: "pan",
    panX: dx === 0 ? 0 : -dx,
    panY: dy === 0 ? 0 : -dy,
    zoomFactor: 1,
    isDiscreteMouseWheel: event.deltaMode !== 0,
  };
}
