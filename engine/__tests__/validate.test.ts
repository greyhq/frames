import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  formatNamingSummary,
  isKebabCase,
  toKebabCase,
  validateBlockIds,
  validateFrameDefinitions,
  validatePageId,
} from "../ui/canvas/validate.ts";

describe("frames naming validation", () => {
  test("isKebabCase and toKebabCase validate and suggest clean replacements", () => {
    assert.equal(isKebabCase("option-a-mapping"), true);
    assert.equal(isKebabCase("controls"), true);
    assert.equal(isKebabCase("v2-header"), true);

    assert.equal(isKebabCase("OptionA"), false);
    assert.equal(isKebabCase("header_row"), false);
    assert.equal(isKebabCase("my block"), false);
    assert.equal(isKebabCase("-leading"), false);
    assert.equal(isKebabCase("double--dash"), false);
    assert.equal(isKebabCase(""), false);

    assert.equal(toKebabCase("OptionA"), "option-a");
    assert.equal(toKebabCase("header_row"), "header-row");
    assert.equal(toKebabCase("HTTPHeader"), "http-header");
    assert.equal(toKebabCase("Hero Card 2"), "hero-card-2");
  });

  test("validatePageId flags non-kebab page filenames and nested segments", () => {
    assert.deepEqual(validatePageId("company-quick-preview"), []);
    assert.deepEqual(validatePageId("billing/plan-upgrade"), []);

    const issues = validatePageId("Billing/PlanUpgrade");
    assert.equal(issues.length, 1);
    assert.equal(issues[0]?.target, "page");
    assert.equal(issues[0]?.suggestion, ".frames/billing/plan-upgrade.tsx");
  });

  test("validateFrameDefinitions flags non-kebab IDs, duplicates, and empty titles", () => {
    const valid = validateFrameDefinitions(
      [
        { id: "option-a", title: "Option A" },
        { id: "option-b", title: "Option B" },
      ],
      "billing",
    );
    assert.deepEqual(valid, []);

    const issues = validateFrameDefinitions(
      [
        { id: "OptionA", title: "Option A" },
        { id: "header", title: "Header 1" },
        { id: "header", title: "  " },
      ],
      "billing",
    );
    assert.equal(issues.length, 3);
    assert.equal(issues[0]?.suggestion, "option-a");
    assert.equal(issues[1]?.suggestion, "header-2");
    assert.match(issues[2]?.message ?? "", /non-empty title/);
  });

  test("validateBlockIds flags non-kebab and duplicate data-frame-block IDs within a frame", () => {
    assert.deepEqual(
      validateBlockIds(["header", "metrics-grid", "actions"], "option-a"),
      [],
    );

    const issues = validateBlockIds(
      ["headerRow", "row", "row", ""],
      "option-a",
      "billing",
    );
    assert.equal(issues.length, 3);
    assert.equal(issues[0]?.suggestion, "header-row");
    assert.equal(issues[1]?.suggestion, "row-2");
    assert.equal(issues[2]?.suggestion, "block");
    assert.match(formatNamingSummary(issues), /try "header-row".*\+2 more naming issues/);
  });
});
