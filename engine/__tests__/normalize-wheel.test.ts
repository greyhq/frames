import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MAX_ZOOM_STEP, normalizeWheel } from "../ui/canvas/normalize-wheel.ts";

describe("normalizeWheel", () => {
  test("keeps fine trackpad pinch proportional and immediate", () => {
    const res = normalizeWheel({
      deltaX: 0,
      deltaY: -4,
      deltaMode: 0,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
    });
    assert.equal(res.kind, "zoom");
    assert.equal(res.isDiscreteMouseWheel, false);
    assert.ok(Math.abs(res.zoomFactor - Math.exp(4 / 100)) < 1e-6);
  });

  test("treats smooth Cmd+trackpad scroll as immediate proportional zoom", () => {
    const res = normalizeWheel({
      deltaX: 0,
      deltaY: 3.5,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: true,
      shiftKey: false,
    });
    assert.equal(res.kind, "zoom");
    assert.equal(res.isDiscreteMouseWheel, false);
    assert.ok(Math.abs(res.zoomFactor - Math.exp(-3.5 / 100)) < 1e-6);
  });

  test("caps coarse notched mouse wheel ticks to MAX_ZOOM_STEP (~10%) and marks discrete", () => {
    const res = normalizeWheel({
      deltaX: 0,
      deltaY: -120,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: true,
      shiftKey: false,
    });
    assert.equal(res.kind, "zoom");
    assert.equal(res.isDiscreteMouseWheel, true);
    assert.ok(Math.abs(res.zoomFactor - Math.exp(MAX_ZOOM_STEP / 100)) < 1e-6);
  });

  test("normalizes line-mode mouse wheels and maps Shift+wheel to horizontal pan", () => {
    const pan = normalizeWheel({
      deltaX: 0,
      deltaY: 3,
      deltaMode: 1,
      ctrlKey: false,
      metaKey: false,
      shiftKey: true,
    });
    assert.equal(pan.kind, "pan");
    assert.equal(pan.panX, -54);
    assert.equal(pan.panY, 0);
  });

  test("sanitizes non-finite deltas safely", () => {
    const res = normalizeWheel({
      deltaX: Number.NaN,
      deltaY: Number.POSITIVE_INFINITY,
      deltaMode: 0,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
    });
    assert.equal(res.zoomFactor, 1);
    assert.equal(res.panX, 0);
    assert.equal(res.panY, 0);
  });
});
