import { Component, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType, ErrorInfo, ReactElement, ReactNode } from "react";
import type { FrameDefinition, LiveActivityEntry } from "./types.ts";
import type { ReviewNote } from "./feedback.ts";
import { hitTestFrameAt } from "./infinite-stage.tsx";
import type { FrameHitTarget } from "./infinite-stage.tsx";
import { validateBlockIds } from "./validate.ts";
import type { NamingIssue } from "./validate.ts";

interface ErrorBoundaryState {
  error: Error | null;
}

export class FrameErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Rendered inline inside the frame surface.
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="fr-frame-error">
          <strong>Frame render error</strong>
          {"\n\n"}
          {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

interface HighlightedBlockRect {
  key: string;
  label: string;
  status: "editing" | "updated";
  left: number;
  top: number;
  width: number;
  height: number;
}

interface FrameCardProps {
  frame: FrameDefinition;
  appearance: "light" | "dark";
  rootClassName: string;
  showAppearanceBadge: boolean;
  /** Optional shared `.frames/_providers.tsx` wrapper. */
  Providers?: ComponentType<{ children: ReactNode }> | null;
  /** Active live-editing entries targeting this frame or blocks inside it. */
  activities?: LiveActivityEntry[];
  /** Local review notes pinned to this frame. */
  notes?: Array<{ note: ReviewNote; number: number }>;
  activeNoteId?: string | null;
  /** Optional page/frame-level naming convention warnings (non-blocking on canvas). */
  namingIssues?: NamingIssue[];
  onOpenNote?: (note: ReviewNote, clientX: number, clientY: number) => void;
  onMoveNote?: (noteId: string, hit: FrameHitTarget) => void;
}

const AUTO_DIFF_TTL_MS = 3200;

function measureRelativeRect(
  el: HTMLElement,
  container: HTMLElement,
): { left: number; top: number; width: number; height: number } {
  const er = el.getBoundingClientRect();
  const cr = container.getBoundingClientRect();
  const scaleX = container.offsetWidth > 0 ? cr.width / container.offsetWidth : 1;
  const scaleY =
    container.offsetHeight > 0 ? cr.height / container.offsetHeight : 1;
  const pad = 4;
  return {
    left: (er.left - cr.left) / scaleX - pad,
    top: (er.top - cr.top) / scaleY - pad,
    width: er.width / scaleX + pad * 2,
    height: er.height / scaleY + pad * 2,
  };
}

export function FrameCard({
  frame,
  appearance,
  rootClassName,
  showAppearanceBadge,
  Providers = null,
  activities = [],
  notes = [],
  activeNoteId = null,
  namingIssues = [],
  onOpenNote,
  onMoveNote,
}: FrameCardProps): ReactElement {
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const prevRenderRef = useRef<FrameDefinition["render"]>(frame.render);
  const prevFrameSigRef = useRef<string | null>(null);
  const prevBlockSigsRef = useRef<Map<string, string>>(new Map());
  const autoClearTimerRef = useRef<number | null>(null);

  const [autoFrameUpdated, setAutoFrameUpdated] = useState(false);
  const [autoChangedBlockIds, setAutoChangedBlockIds] = useState<string[]>([]);
  const [blockRects, setBlockRects] = useState<HighlightedBlockRect[]>([]);
  const [blockNamingIssues, setBlockNamingIssues] = useState<NamingIssue[]>([]);

  const width = frame.width ?? 1280;
  const heightLabel = frame.height ? `${width} × ${frame.height}` : `${width}px`;
  const surfaceClasses = [
    "fr-frame-surface",
    rootClassName,
    appearance === "dark" ? "dark" : "",
  ]
    .filter(Boolean)
    .join(" ");

  // Auto-detect live HMR edits to this frame and any `[data-frame-block]` inside it.
  // Only compare when `frame.render` actually changed (HMR module swap), so initial
  // mount hydration (e.g. Base UI Tabs indicator) never false-triggers "Updated".
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      return;
    }

    const renderChanged = frame.render !== prevRenderRef.current;
    prevRenderRef.current = frame.render;

    const currentSig = surface.innerHTML;
    const blockEls = Array.from(
      surface.querySelectorAll<HTMLElement>("[data-frame-block]"),
    );
    const nextBlockSigs = new Map<string, string>();
    const changedBlocks: string[] = [];
    const rawBlockIds: string[] = [];

    for (const el of blockEls) {
      const id = el.getAttribute("data-frame-block") ?? "";
      rawBlockIds.push(id);
      if (!id) {
        continue;
      }
      const sig = el.innerHTML;
      nextBlockSigs.set(id, sig);
      const prev = prevBlockSigsRef.current.get(id);
      if (renderChanged && prev !== undefined && prev !== sig) {
        changedBlocks.push(id);
      }
    }

    setBlockNamingIssues(validateBlockIds(rawBlockIds, frame.id));

    if (
      renderChanged &&
      prevFrameSigRef.current !== null &&
      prevFrameSigRef.current !== currentSig
    ) {
      setAutoFrameUpdated(true);
      setAutoChangedBlockIds(changedBlocks);
      if (autoClearTimerRef.current !== null) {
        window.clearTimeout(autoClearTimerRef.current);
      }
      autoClearTimerRef.current = window.setTimeout(() => {
        setAutoFrameUpdated(false);
        setAutoChangedBlockIds([]);
        autoClearTimerRef.current = null;
      }, AUTO_DIFF_TTL_MS);
    }

    prevFrameSigRef.current = currentSig;
    prevBlockSigsRef.current = nextBlockSigs;
  }, [frame.render]);

  useEffect(() => {
    return () => {
      if (autoClearTimerRef.current !== null) {
        window.clearTimeout(autoClearTimerRef.current);
      }
    };
  }, []);

  // Derive frame-level status & badge label (explicit live activity takes precedence over auto-diff).
  const frameActivity =
    activities.find((a) => a.status === "editing") ??
    activities.find((a) => a.status === "updated") ??
    null;

  const editStatus: "editing" | "updated" | null = frameActivity
    ? frameActivity.status
    : autoFrameUpdated
      ? "editing"
      : null;

  const editLabel = frameActivity?.label
    ? frameActivity.label
    : editStatus === "editing"
      ? "Editing"
      : editStatus === "updated"
        ? "Updated"
        : null;

  // Measure overlay rects for active block indicators + auto-changed blocks.
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      setBlockRects([]);
      return;
    }

    const targets = new Map<
      string,
      { label: string; status: "editing" | "updated" }
    >();

    for (const blockId of autoChangedBlockIds) {
      targets.set(blockId, { label: `Editing · ${blockId}`, status: "editing" });
    }
    for (const act of activities) {
      if (act.blockId) {
        targets.set(act.blockId, {
          label: act.label || (act.status === "editing" ? `Editing · ${act.blockId}` : `Updated · ${act.blockId}`),
          status: act.status,
        });
      }
    }

    if (targets.size === 0) {
      setBlockRects([]);
      return;
    }

    const rects: HighlightedBlockRect[] = [];
    for (const [blockId, meta] of targets) {
      const el = surface.querySelector<HTMLElement>(
        `[data-frame-block="${CSS.escape(blockId)}"]`,
      );
      if (!el) {
        continue;
      }
      const box = measureRelativeRect(el, surface);
      rects.push({
        key: `${blockId}-${meta.status}`,
        label: meta.label,
        status: meta.status,
        ...box,
      });
    }
    setBlockRects(rects);
  }, [activities, autoChangedBlockIds, frame]);

  const allNamingIssues =
    namingIssues.length > 0 || blockNamingIssues.length > 0
      ? [...namingIssues, ...blockNamingIssues]
      : [];
  const namingTooltip = allNamingIssues
    .map((issue) =>
      issue.suggestion
        ? `${issue.message} → ${issue.suggestion}`
        : issue.message,
    )
    .join("\n");

  return (
    <section
      className="fr-frame"
      data-frame-id={frame.id}
      data-edit-status={editStatus ?? undefined}
    >
      <header className="fr-frame-header">
        <div className="fr-frame-title-group">
          <span className="fr-frame-title">{frame.title}</span>
          {allNamingIssues.length > 0 ? (
            <span className="fr-naming-badge" title={namingTooltip}>
              {allNamingIssues.length === 1
                ? "Naming"
                : `${allNamingIssues.length} naming`}
            </span>
          ) : null}
          {editStatus && editLabel ? (
            <span className="fr-edit-caption">{editLabel}</span>
          ) : null}
        </div>
        <span className="fr-frame-meta">
          {showAppearanceBadge ? (
            <span>{appearance === "dark" ? "Dark" : "Light"}</span>
          ) : null}
          <span>{heightLabel}</span>
        </span>
      </header>

      <div className="fr-frame-surface-wrap">
        <div
          ref={surfaceRef}
          className={surfaceClasses}
          style={{
            width: `${width}px`,
            height: frame.height ? `${frame.height}px` : undefined,
            padding: frame.padding ? `${frame.padding}px` : undefined,
          }}
        >
          <FrameErrorBoundary key={`${frame.id}-${appearance}`}>
            {Providers ? <Providers>{frame.render()}</Providers> : frame.render()}
          </FrameErrorBoundary>
        </div>

        {blockRects.length > 0 ? (
          <div className="fr-block-overlay-layer" aria-hidden="true">
            {blockRects.map((rect) => (
              <div
                key={rect.key}
                className="fr-block-ring"
                data-status={rect.status}
                style={{
                  left: `${rect.left}px`,
                  top: `${rect.top}px`,
                  width: `${rect.width}px`,
                  height: `${rect.height}px`,
                }}
              />
            ))}
          </div>
        ) : null}

        {notes.length > 0 ? (
          <div className="fr-note-pin-layer">
            {notes.map(({ note, number }) => (
              <button
                key={note.id}
                type="button"
                className="fr-note-pin"
                data-active={activeNoteId === note.id ? "true" : "false"}
                data-dragging={draggingNoteId === note.id ? "true" : "false"}
                style={{ left: `${note.x}px`, top: `${note.y}px` }}
                title={note.text ? `${note.text} (drag to move)` : "Edit note (drag to move)"}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.stopPropagation();
                  const btn = event.currentTarget;
                  const pointerId = event.pointerId;
                  const startX = event.clientX;
                  const startY = event.clientY;
                  let moved = false;
                  try {
                    btn.setPointerCapture(pointerId);
                  } catch {
                    // synthetic or released pointer
                  }

                  const handleMove = (ev: PointerEvent) => {
                    if (ev.pointerId !== pointerId) return;
                    if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) {
                      return;
                    }
                    if (!moved) {
                      moved = true;
                      setDraggingNoteId(note.id);
                    }
                    const hit = hitTestFrameAt(ev.clientX, ev.clientY);
                    if (hit) {
                      onMoveNote?.(note.id, hit);
                    }
                  };

                  const handleEnd = (ev: PointerEvent) => {
                    if (ev.pointerId !== pointerId) return;
                    window.removeEventListener("pointermove", handleMove);
                    window.removeEventListener("pointerup", handleEnd);
                    window.removeEventListener("pointercancel", handleEnd);
                    try {
                      if (btn.hasPointerCapture(pointerId)) {
                        btn.releasePointerCapture(pointerId);
                      }
                    } catch {
                      // ignore
                    }
                    setDraggingNoteId(null);
                    if (!moved) {
                      const r = btn.getBoundingClientRect();
                      onOpenNote?.(note, r.right, r.top + r.height / 2);
                    }
                  };

                  window.addEventListener("pointermove", handleMove);
                  window.addEventListener("pointerup", handleEnd);
                  window.addEventListener("pointercancel", handleEnd);
                }}
              >
                {number}
              </button>
            ))}
          </div>
        ) : null}

        {editStatus ? (
          <div
            className="fr-frame-inner-glow"
            data-status={editStatus}
            aria-hidden="true"
          />
        ) : null}
      </div>

      {frame.note ? <p className="fr-frame-note">{frame.note}</p> : null}
    </section>
  );
}
