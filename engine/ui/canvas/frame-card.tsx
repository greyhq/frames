import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";
import type { FrameDefinition, LiveActivityEntry } from "../types.ts";
import type { ReviewNote } from "../feedback/feedback.ts";
import type { FrameHitTarget } from "./stage-camera.ts";
import { FrameErrorBoundary, measureRelativeRect } from "./frame-error-boundary.tsx";
import { NotePinsLayer } from "./note-pins.tsx";
import { validateBlockIds } from "./validate.ts";
import type { NamingIssue } from "./validate.ts";

export { FrameErrorBoundary };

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
  Providers?: ComponentType<{ children: ReactNode }> | null;
  activities?: LiveActivityEntry[];
  notes?: Array<{ note: ReviewNote; number: number }>;
  activeNoteId?: string | null;
  namingIssues?: NamingIssue[];
  onOpenNote?: (note: ReviewNote, clientX: number, clientY: number) => void;
  onMoveNote?: (noteId: string, hit: FrameHitTarget) => void;
}

const AUTO_DIFF_TTL_MS = 3200;
const EMPTY_ACTIVITIES: LiveActivityEntry[] = [];
const EMPTY_NOTES: Array<{ note: ReviewNote; number: number }> = [];
const EMPTY_ISSUES: NamingIssue[] = [];

export function FrameCard({
  frame,
  appearance,
  rootClassName,
  showAppearanceBadge,
  Providers = null,
  activities = EMPTY_ACTIVITIES,
  notes = EMPTY_NOTES,
  activeNoteId = null,
  namingIssues = EMPTY_ISSUES,
  onOpenNote,
  onMoveNote,
}: FrameCardProps): ReactElement {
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

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    const renderChanged = frame.render !== prevRenderRef.current;
    prevRenderRef.current = frame.render;

    const currentSig = surface.innerHTML;
    const blockEls = Array.from(surface.querySelectorAll<HTMLElement>("[data-frame-block]"));
    const nextBlockSigs = new Map<string, string>();
    const changedBlocks: string[] = [];
    const rawBlockIds: string[] = [];

    for (const el of blockEls) {
      const id = el.getAttribute("data-frame-block") ?? "";
      rawBlockIds.push(id);
      if (!id) continue;
      const sig = el.innerHTML;
      nextBlockSigs.set(id, sig);
      const prev = prevBlockSigsRef.current.get(id);
      if (renderChanged && prev !== undefined && prev !== sig) {
        changedBlocks.push(id);
      }
    }

    const nextIssues = validateBlockIds(rawBlockIds, frame.id);
    setBlockNamingIssues((prev) =>
      prev.length === 0 && nextIssues.length === 0 ? prev : nextIssues,
    );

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

    const imgs = surface.getElementsByTagName("img");
    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
      if (img && !img.hasAttribute("decoding")) img.decoding = "async";
    }
  }, [frame.render]);

  useEffect(() => {
    return () => {
      if (autoClearTimerRef.current !== null) {
        window.clearTimeout(autoClearTimerRef.current);
      }
    };
  }, []);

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

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      setBlockRects((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const targets = new Map<string, { label: string; status: "editing" | "updated" }>();
    for (const blockId of autoChangedBlockIds) {
      targets.set(blockId, { label: `Editing · ${blockId}`, status: "editing" });
    }
    for (const act of activities) {
      if (act.blockId) {
        targets.set(act.blockId, {
          label:
            act.label ||
            (act.status === "editing"
              ? `Editing · ${act.blockId}`
              : `Updated · ${act.blockId}`),
          status: act.status,
        });
      }
    }

    if (targets.size === 0) {
      setBlockRects((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const rects: HighlightedBlockRect[] = [];
    for (const [blockId, meta] of targets) {
      const el = surface.querySelector<HTMLElement>(
        `[data-frame-block="${CSS.escape(blockId)}"]`,
      );
      if (!el) continue;
      rects.push({
        key: `${blockId}-${meta.status}`,
        label: meta.label,
        status: meta.status,
        ...measureRelativeRect(el, surface),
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
      issue.suggestion ? `${issue.message} → ${issue.suggestion}` : issue.message,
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

        <NotePinsLayer
          notes={notes}
          activeNoteId={activeNoteId}
          onOpenNote={onOpenNote}
          onMoveNote={onMoveNote}
        />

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
