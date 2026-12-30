import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { ReviewNote } from "../feedback/feedback.ts";
import { getCurrentStageZoom, hitTestFrameAt } from "./stage-camera.ts";
import type { FrameHitTarget } from "./stage-camera.ts";

interface NotePinsLayerProps {
  notes: Array<{ note: ReviewNote; number: number }>;
  activeNoteId: string | null;
  onOpenNote?: (note: ReviewNote, clientX: number, clientY: number) => void;
  onMoveNote?: (noteId: string, hit: FrameHitTarget) => void;
}

export function NotePinsLayer({
  notes,
  activeNoteId,
  onOpenNote,
  onMoveNote,
}: NotePinsLayerProps): ReactElement | null {
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (notes.length > 0 && layerRef.current) {
      layerRef.current.style.setProperty("--fr-zoom", String(getCurrentStageZoom()));
    }
  }, [notes.length]);

  if (notes.length === 0) {
    return null;
  }

  return (
    <div ref={layerRef} className="fr-note-pin-layer">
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
              if (hit) onMoveNote?.(note.id, hit);
            };

            const cleanup = () => {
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
            };

            const handleEnd = (ev: PointerEvent) => {
              if (ev.pointerId !== pointerId) return;
              cleanup();
              if (!moved) {
                onOpenNote?.(note, ev.clientX, ev.clientY);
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
  );
}
