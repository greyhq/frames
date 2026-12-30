import type { FrameDefinition } from "../types.ts";

export const FRAME_GAP_PX = 72;
export const DEFAULT_FRAME_WIDTH = 1280;
/**
 * Default horizontal budget before wrapping frames to a new row.
 * Fits three default 1280px desktop frames (3 × 1280 + 2 × 72 = 3984px) on one row,
 * then wraps cleanly so multi-variant pages never collapse into an ultra-wide strip.
 */
export const DEFAULT_MAX_ROW_WIDTH = 4000;

export interface FrameRowGroup {
  key: string;
  groupLabel?: string;
  rows: FrameDefinition[][];
}

export interface LayoutFramesOptions {
  /** Optional fixed number of frames per row (overrides width-based wrapping). */
  columns?: number;
  /** Maximum horizontal width per row in px when auto-wrapping (default 4000). */
  maxRowWidth?: number;
}

function wrapIntoRows(
  frames: FrameDefinition[],
  opts: LayoutFramesOptions,
): FrameDefinition[][] {
  if (frames.length === 0) {
    return [];
  }

  const columns =
    typeof opts.columns === "number" &&
    Number.isFinite(opts.columns) &&
    opts.columns >= 1
      ? Math.floor(opts.columns)
      : null;

  if (columns !== null) {
    const rows: FrameDefinition[][] = [];
    for (let i = 0; i < frames.length; i += columns) {
      rows.push(frames.slice(i, i + columns));
    }
    return rows;
  }

  const maxRowWidth =
    typeof opts.maxRowWidth === "number" && opts.maxRowWidth > 0
      ? opts.maxRowWidth
      : DEFAULT_MAX_ROW_WIDTH;

  const rows: FrameDefinition[][] = [];
  let currentRow: FrameDefinition[] = [];
  let currentWidth = 0;

  for (const frame of frames) {
    const w = frame.width ?? DEFAULT_FRAME_WIDTH;
    const nextWidth =
      currentRow.length === 0 ? w : currentWidth + FRAME_GAP_PX + w;

    if (currentRow.length > 0 && nextWidth > maxRowWidth) {
      rows.push(currentRow);
      currentRow = [frame];
      currentWidth = w;
    } else {
      currentRow.push(frame);
      currentWidth = nextWidth;
    }
  }

  if (currentRow.length > 0) {
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Organizes a flat list of frames into ordered visual groups and wrapped horizontal rows.
 * - Frames with a `group` string are collected together under that section label (in first-seen order).
 * - Ungrouped frames stay together in an unlabeled section (or one per contiguous ungrouped run if interleaved).
 * - Within each group, frames wrap automatically by width (`DEFAULT_MAX_ROW_WIDTH`) or by `columns`.
 */
export function layoutFrameRows(
  frames: FrameDefinition[],
  opts: LayoutFramesOptions = {},
): FrameRowGroup[] {
  if (frames.length === 0) {
    return [];
  }

  const buckets: Array<{
    key: string;
    groupLabel?: string;
    items: FrameDefinition[];
  }> = [];
  const namedMap = new Map<string, (typeof buckets)[number]>();
  let ungroupedRun = 0;
  let currentUngrouped: (typeof buckets)[number] | null = null;

  for (const frame of frames) {
    const rawGroup = typeof frame.group === "string" ? frame.group.trim() : "";
    if (rawGroup) {
      currentUngrouped = null;
      let bucket = namedMap.get(rawGroup);
      if (!bucket) {
        bucket = {
          key: `group:${rawGroup}`,
          groupLabel: rawGroup,
          items: [],
        };
        namedMap.set(rawGroup, bucket);
        buckets.push(bucket);
      }
      bucket.items.push(frame);
    } else {
      if (!currentUngrouped) {
        ungroupedRun += 1;
        currentUngrouped = {
          key: `ungrouped:${ungroupedRun}`,
          items: [],
        };
        buckets.push(currentUngrouped);
      }
      currentUngrouped.items.push(frame);
    }
  }

  return buckets.map((bucket) => ({
    key: bucket.key,
    ...(bucket.groupLabel ? { groupLabel: bucket.groupLabel } : {}),
    rows: wrapIntoRows(bucket.items, opts),
  }));
}
