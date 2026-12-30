import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  formatFeedbackForAgent,
  formatFrameReference,
} from "../ui/feedback/feedback.ts";

describe("feedback formatting", () => {
  test("formatFrameReference formats file, frame, block, and title cleanly", () => {
    assert.equal(
      formatFrameReference({
        relPath: "screener-exploration.tsx",
        frameId: "option-b",
        blockId: "filters",
        frameTitle: "Option B · Filter strip",
      }),
      ".frames/screener-exploration.tsx → option-b (filters) — Option B · Filter strip",
    );

    assert.equal(
      formatFrameReference({
        relPath: ".frames/pricing.tsx",
        frameId: "tier-a",
      }),
      ".frames/pricing.tsx → tier-a",
    );
  });

  test("formatFeedbackForAgent outputs compact markdown with numbered notes", () => {
    const md = formatFeedbackForAgent({
      relPath: "screener-exploration.tsx",
      notes: [
        {
          id: "n1",
          pageId: "screener-exploration",
          frameId: "option-b",
          frameTitle: "Option B · Filter strip",
          blockId: "filters",
          x: 120,
          y: 44,
          text: "  Tighten gap between pills  ",
          createdAt: 1,
        },
        {
          id: "n2",
          pageId: "screener-exploration",
          frameId: "option-a",
          frameTitle: "Option A",
          x: 40,
          y: 20,
          text: "Keep primary button label shorter",
          createdAt: 2,
        },
        {
          id: "n3",
          pageId: "screener-exploration",
          frameId: "option-a",
          frameTitle: "Option A",
          x: 10,
          y: 10,
          text: "   ",
          createdAt: 3,
        },
      ],
    });

    assert.equal(
      md,
      [
        "Feedback on `.frames/screener-exploration.tsx`:",
        "- **1. `option-b` → `filters`:** Tighten gap between pills",
        "- **2. `option-a`:** Keep primary button label shorter",
      ].join("\n"),
    );
  });
});
