import { useEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import GlassSurface from "../vendor/react-bits/glass-surface.tsx";
import type { ReviewNote } from "./feedback.ts";

interface NoteComposerPopoverProps {
  note: ReviewNote;
  noteNumber: number;
  anchorX: number;
  anchorY: number;
  backdropRef: RefObject<HTMLElement | null>;
  onSave: (noteId: string, text: string) => void;
  onDelete: (noteId: string) => void;
  onClose: () => void;
}

export function NoteComposerPopover({
  note,
  noteNumber,
  anchorX,
  anchorY,
  backdropRef,
  onSave,
  onDelete,
  onClose,
}: NoteComposerPopoverProps): ReactElement {
  const [draft, setDraft] = useState(note.text);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(note.text);
  }, [note.id, note.text]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [note.id]);

  const commitAndClose = () => {
    const trimmed = draft.trim();
    if (trimmed) {
      onSave(note.id, trimmed);
    } else {
      onDelete(note.id);
    }
    onClose();
  };

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        const trimmed = draft.trim();
        if (trimmed) onSave(note.id, trimmed);
        else onDelete(note.id);
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [draft, note.id, onClose, onDelete, onSave]);

  const popW = 286;
  const popH = 166;
  const left = Math.max(12, Math.min(anchorX + 14, window.innerWidth - popW - 12));
  const top = Math.max(60, Math.min(anchorY - 18, window.innerHeight - popH - 12));

  return (
    <div
      ref={popoverRef}
      className="fr-note-popover-anchor"
      style={{ left, top }}
    >
      <GlassSurface
        width={popW}
        height="auto"
        borderRadius={18}
        tint="auto"
        tintOpacity={0.76}
        frost={12}
        refraction={1}
        depth={18}
        shine={1}
        shadow={0.65}
        interactive={false}
        intro={false}
        backdrop={backdropRef}
        className="fr-popover-glass"
      >
        <div className="fr-note-popover-inner">
          <div className="fr-note-popover-head">
            <span className="fr-note-popover-badge">{noteNumber}</span>
            <span className="fr-note-popover-target">
              {note.frameTitle}
              {note.blockId ? ` · ${note.blockId}` : ""}
            </span>
          </div>
          <textarea
            ref={inputRef}
            className="fr-note-textarea"
            rows={3}
            placeholder="Note for agent…"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                if (!note.text.trim()) onDelete(note.id);
                onClose();
              } else if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey || !event.shiftKey)
              ) {
                event.preventDefault();
                commitAndClose();
              }
            }}
          />
          <div className="fr-note-popover-actions">
            <button
              type="button"
              className="fr-note-action-btn fr-note-action-btn--danger"
              onClick={() => {
                onDelete(note.id);
                onClose();
              }}
            >
              Delete
            </button>
            <button
              type="button"
              className="fr-note-action-btn fr-note-action-btn--primary"
              onClick={commitAndClose}
            >
              Done
            </button>
          </div>
        </div>
      </GlassSurface>
    </div>
  );
}

export function FeedbackToast({
  message,
  backdropRef,
}: {
  message: string;
  backdropRef: RefObject<HTMLElement | null>;
}): ReactElement {
  return (
    <div className="fr-toast-anchor" role="status" aria-live="polite">
      <GlassSurface
        width="auto"
        height={34}
        borderRadius={17}
        tint="auto"
        tintOpacity={0.72}
        frost={10}
        refraction={1}
        depth={16}
        shine={1}
        shadow={0.55}
        interactive={false}
        intro={false}
        backdrop={backdropRef}
        className="fr-toast-glass"
      >
        <span className="fr-toast-text">{message}</span>
      </GlassSurface>
    </div>
  );
}
