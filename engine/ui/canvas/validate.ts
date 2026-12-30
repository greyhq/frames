export const KEBAB_CASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface NamingIssue {
  target: "page" | "frame" | "block";
  pageId?: string;
  frameId?: string;
  value: string;
  message: string;
  suggestion?: string;
}

export function isKebabCase(value: string): boolean {
  return KEBAB_CASE_RE.test(value);
}

export function toKebabCase(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "item";
}

export function validatePageId(pageId: string): NamingIssue[] {
  if (!pageId) {
    return [];
  }
  const segments = pageId.split("/");
  const invalid = segments.filter((seg) => !isKebabCase(seg));
  if (invalid.length === 0) {
    return [];
  }
  const suggested = segments.map(toKebabCase).join("/");
  return [
    {
      target: "page",
      pageId,
      value: pageId,
      message: `Page filename ".frames/${pageId}.tsx" must be kebab-case`,
      suggestion: `.frames/${suggested}.tsx`,
    },
  ];
}

export function validateFrameDefinitions(
  frames: ReadonlyArray<{ id: string; title: string }>,
  pageId?: string,
): NamingIssue[] {
  const issues: NamingIssue[] = [];
  const seenCounts = new Map<string, number>();

  for (const frame of frames) {
    const id = typeof frame.id === "string" ? frame.id : "";
    if (!id || !isKebabCase(id)) {
      const suggestion = toKebabCase(id || frame.title || "frame");
      issues.push({
        target: "frame",
        ...(pageId ? { pageId } : {}),
        frameId: id || undefined,
        value: id,
        message: id
          ? `Frame id "${id}" must be kebab-case`
          : "Frame id must be a non-empty kebab-case string",
        suggestion,
      });
    } else {
      const count = (seenCounts.get(id) ?? 0) + 1;
      seenCounts.set(id, count);
      if (count > 1) {
        issues.push({
          target: "frame",
          ...(pageId ? { pageId } : {}),
          frameId: id,
          value: id,
          message: `Duplicate frame id "${id}" on page${pageId ? ` "${pageId}"` : ""}`,
          suggestion: `${id}-${count}`,
        });
      }
    }

    if (typeof frame.title !== "string" || frame.title.trim().length === 0) {
      issues.push({
        target: "frame",
        ...(pageId ? { pageId } : {}),
        frameId: id || undefined,
        value: "",
        message: `Frame "${id || "(unnamed)"}" must have a non-empty title`,
      });
    }
  }

  return issues;
}

export function validateBlockIds(
  blockIds: readonly string[],
  frameId: string,
  pageId?: string,
): NamingIssue[] {
  const issues: NamingIssue[] = [];
  const seenCounts = new Map<string, number>();

  for (const raw of blockIds) {
    const id = typeof raw === "string" ? raw : "";
    if (!id || !isKebabCase(id)) {
      const suggestion = toKebabCase(id || "block");
      issues.push({
        target: "block",
        ...(pageId ? { pageId } : {}),
        frameId,
        value: id,
        message: id
          ? `Block data-frame-block="${id}" in frame "${frameId}" must be kebab-case`
          : `Empty data-frame-block attribute in frame "${frameId}"`,
        suggestion,
      });
      continue;
    }

    const count = (seenCounts.get(id) ?? 0) + 1;
    seenCounts.set(id, count);
    if (count > 1) {
      issues.push({
        target: "block",
        ...(pageId ? { pageId } : {}),
        frameId,
        value: id,
        message: `Duplicate data-frame-block="${id}" in frame "${frameId}"`,
        suggestion: `${id}-${count}`,
      });
    }
  }

  return issues;
}

export function formatNamingSummary(issues: readonly NamingIssue[]): string {
  if (issues.length === 0) {
    return "";
  }
  const first = issues[0]!;
  const hint = first.suggestion ? ` (try "${first.suggestion}")` : "";
  if (issues.length === 1) {
    return `${first.message}${hint}`;
  }
  return `${first.message}${hint} (+${issues.length - 1} more naming ${issues.length - 1 === 1 ? "issue" : "issues"})`;
}
