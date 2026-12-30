export interface ReviewNote {
  id: string;
  pageId: string;
  frameId: string;
  frameTitle: string;
  blockId?: string;
  /** Frame-local X coordinate (unscaled px relative to `.fr-frame-surface`). */
  x: number;
  /** Frame-local Y coordinate (unscaled px relative to `.fr-frame-surface`). */
  y: number;
  text: string;
  createdAt: number;
}

export interface StoredFeedback {
  notes: ReviewNote[];
}

export function formatFrameReference(opts: {
  relPath: string;
  frameId: string;
  frameTitle?: string;
  blockId?: string;
}): string {
  const file = opts.relPath.startsWith(".frames/")
    ? opts.relPath
    : `.frames/${opts.relPath}`;
  const blockPart = opts.blockId ? ` (${opts.blockId})` : "";
  const titlePart = opts.frameTitle ? ` — ${opts.frameTitle}` : "";
  return `${file} → ${opts.frameId}${blockPart}${titlePart}`;
}

export function formatFeedbackForAgent(opts: {
  relPath: string;
  pageTitle?: string;
  notes: ReviewNote[];
}): string {
  const file = opts.relPath.startsWith(".frames/")
    ? opts.relPath
    : `.frames/${opts.relPath}`;
  const lines: string[] = [`Feedback on \`${file}\`:`];

  const trimmedNotes = opts.notes.filter((n) => n.text.trim().length > 0);
  trimmedNotes.forEach((note, index) => {
    const target = note.blockId
      ? `\`${note.frameId}\` → \`${note.blockId}\``
      : `\`${note.frameId}\``;
    lines.push(`- **${index + 1}. ${target}:** ${note.text.trim()}`);
  });

  return lines.join("\n");
}

export function loadStoredFeedback(storageKey: string): StoredFeedback {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return { notes: [] };
    }
    const parsed = JSON.parse(raw) as Partial<StoredFeedback>;
    return {
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    };
  } catch {
    return { notes: [] };
  }
}

export function saveStoredFeedback(
  storageKey: string,
  feedback: StoredFeedback,
): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(feedback));
  } catch {
    // ignore storage quota errors
  }
}
