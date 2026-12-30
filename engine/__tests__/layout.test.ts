import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { FrameDefinition } from "../ui/types.ts";
import { layoutFrameRows } from "../ui/canvas/layout.ts";

function makeFrame(
  id: string,
  opts: { width?: number; group?: string } = {},
): FrameDefinition {
  return {
    id,
    title: id,
    ...(opts.width !== undefined ? { width: opts.width } : {}),
    ...(opts.group !== undefined ? { group: opts.group } : {}),
    render: () => null,
  };
}

describe("layoutFrameRows", () => {
  test("keeps three default 1280px frames on a single row and wraps the fourth", () => {
    const frames = [
      makeFrame("a"),
      makeFrame("b"),
      makeFrame("c"),
      makeFrame("d"),
    ];
    const groups = layoutFrameRows(frames);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.groupLabel, undefined);
    assert.deepEqual(
      groups[0]!.rows.map((r) => r.map((f) => f.id)),
      [["a", "b", "c"], ["d"]],
    );
  });

  test("packs narrow cards densely before wrapping", () => {
    const frames = Array.from({ length: 10 }, (_, i) =>
      makeFrame(`card-${i + 1}`, { width: 420 }),
    );
    const groups = layoutFrameRows(frames);
    assert.equal(groups.length, 1);
    // 8 * 420 + 7 * 72 = 3864 <= 4000; 9th overflows to row 2
    assert.deepEqual(
      groups[0]!.rows.map((r) => r.length),
      [8, 2],
    );
  });

  test("collects frames by group label in first-seen order and wraps within each group", () => {
    const frames = [
      makeFrame("h1", { width: 1400, group: "Headers" }),
      makeFrame("h2", { width: 1400, group: "Headers" }),
      makeFrame("c1", { width: 420, group: "Cards" }),
      makeFrame("h3", { width: 1400, group: "Headers" }),
      makeFrame("c2", { width: 420, group: "Cards" }),
    ];
    const groups = layoutFrameRows(frames);
    assert.deepEqual(
      groups.map((g) => ({
        label: g.groupLabel,
        rows: g.rows.map((r) => r.map((f) => f.id)),
      })),
      [
        {
          label: "Headers",
          rows: [["h1", "h2"], ["h3"]],
        },
        {
          label: "Cards",
          rows: [["c1", "c2"]],
        },
      ],
    );
  });

  test("respects explicit columns override", () => {
    const frames = [
      makeFrame("a", { width: 400 }),
      makeFrame("b", { width: 400 }),
      makeFrame("c", { width: 400 }),
      makeFrame("d", { width: 400 }),
      makeFrame("e", { width: 400 }),
    ];
    const groups = layoutFrameRows(frames, { columns: 2 });
    assert.deepEqual(
      groups[0]!.rows.map((r) => r.map((f) => f.id)),
      [["a", "b"], ["c", "d"], ["e"]],
    );
  });

  test("places oversized single frame on its own row without dropping it", () => {
    const frames = [
      makeFrame("wide", { width: 5200 }),
      makeFrame("next", { width: 1200 }),
    ];
    const groups = layoutFrameRows(frames);
    assert.deepEqual(
      groups[0]!.rows.map((r) => r.map((f) => f.id)),
      [["wide"], ["next"]],
    );
  });
});
