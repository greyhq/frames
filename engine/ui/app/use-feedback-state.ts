import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DiscoveredPage, FrameDefinition } from "../types.ts";
import type { FrameHitTarget } from "../canvas/stage-camera.ts";
import {
  formatFeedbackForAgent,
  formatFrameReference,
  loadStoredFeedback,
  saveStoredFeedback,
} from "../feedback/feedback.ts";
import type { ReviewNote, StoredFeedback } from "../feedback/feedback.ts";
import type { FrameContextMenuState } from "../feedback/context-menu.tsx";
import { getPageTitle } from "./page-utils.ts";

export interface EditingNoteState {
  noteId: string;
  anchorX: number;
  anchorY: number;
}

export function useFeedbackState({
  projectRoot,
  activePage,
  activeFrames,
}: {
  projectRoot: string;
  activePage: DiscoveredPage | null;
  activeFrames: FrameDefinition[];
}) {
  const feedbackStorageKey = `frames:feedback:${projectRoot}`;
  const [feedback, setFeedback] = useState<StoredFeedback>(() =>
    loadStoredFeedback(feedbackStorageKey),
  );
  const [contextMenu, setContextMenu] = useState<FrameContextMenuState | null>(null);
  const [editingNote, setEditingNote] = useState<EditingNoteState | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [feedbackCopied, setFeedbackCopied] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 1800);
  }, []);

  const copyPlainText = useCallback(async (text: string) => {
    if (window.framesDesktop?.copyText) {
      await window.framesDesktop.copyText(text);
      return;
    }
    await navigator.clipboard.writeText(text);
  }, []);

  useEffect(() => {
    saveStoredFeedback(feedbackStorageKey, feedback);
  }, [feedback, feedbackStorageKey]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const activePageNotes = useMemo(() => {
    if (!activePage) return [];
    return feedback.notes.filter((n) => n.pageId === activePage.id);
  }, [activePage, feedback.notes]);

  const activeFeedbackCount = activePageNotes.filter((n) => n.text.trim().length > 0).length;

  const findFrameTitle = useCallback(
    (frameId: string): string =>
      activeFrames.find((f) => f.id === frameId)?.title ?? frameId,
    [activeFrames],
  );

  const addNoteAtHit = useCallback(
    (hit: FrameHitTarget) => {
      if (!activePage) return;
      const newNote: ReviewNote = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        pageId: activePage.id,
        frameId: hit.frameId,
        frameTitle: findFrameTitle(hit.frameId),
        ...(hit.blockId ? { blockId: hit.blockId } : {}),
        x: hit.localX,
        y: hit.localY,
        text: "",
        createdAt: Date.now(),
      };
      setFeedback((prev) => ({ ...prev, notes: [...prev.notes, newNote] }));
      setEditingNote({ noteId: newNote.id, anchorX: hit.clientX, anchorY: hit.clientY });
    },
    [activePage, findFrameTitle],
  );

  const handleFrameMetaClick = useCallback(
    (hit: FrameHitTarget) => {
      if (!activePage) return;
      const refText = formatFrameReference({
        relPath: activePage.relPath,
        frameId: hit.frameId,
        frameTitle: findFrameTitle(hit.frameId),
        blockId: hit.blockId,
      });
      void copyPlainText(refText).then(() => {
        showToast(`Copied ${hit.frameId}${hit.blockId ? ` (${hit.blockId})` : ""}`);
      });
    },
    [activePage, copyPlainText, findFrameTitle, showToast],
  );

  const handleFrameContextMenu = useCallback(
    (hit: FrameHitTarget) => {
      setEditingNote(null);
      setContextMenu({
        clientX: hit.clientX,
        clientY: hit.clientY,
        frameId: hit.frameId,
        frameTitle: findFrameTitle(hit.frameId),
        appearance: hit.appearance,
        blockId: hit.blockId,
        localX: hit.localX,
        localY: hit.localY,
      });
    },
    [findFrameTitle],
  );

  const handleCopyFramePng = useCallback(
    async (frameId: string, appearance: "light" | "dark") => {
      if (!activePage || !window.framesDesktop?.copyFramePng) return;
      showToast("Copying PNG…");
      const res = await window.framesDesktop.copyFramePng({
        pageId: activePage.id,
        frameId,
        theme: appearance,
      });
      if (res.ok) showToast(`Copied ${frameId} PNG (2×)`);
      else showToast(res.error ? `PNG failed: ${res.error}` : "Could not copy PNG");
    },
    [activePage, showToast],
  );

  const handleSaveNote = useCallback((noteId: string, text: string) => {
    setFeedback((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === noteId ? { ...n, text } : n)),
    }));
  }, []);

  const handleDeleteNote = useCallback((noteId: string) => {
    setFeedback((prev) => ({
      ...prev,
      notes: prev.notes.filter((n) => n.id !== noteId),
    }));
  }, []);

  const handleMoveNote = useCallback(
    (noteId: string, hit: FrameHitTarget) => {
      setFeedback((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId
            ? {
                ...n,
                frameId: hit.frameId,
                frameTitle: findFrameTitle(hit.frameId),
                blockId: hit.blockId,
                x: hit.localX,
                y: hit.localY,
              }
            : n,
        ),
      }));
      setEditingNote((prev) =>
        prev?.noteId === noteId
          ? { noteId, anchorX: hit.clientX, anchorY: hit.clientY }
          : prev,
      );
    },
    [findFrameTitle],
  );

  const handleCopyFeedback = useCallback(() => {
    if (!activePage) return;
    const md = formatFeedbackForAgent({
      relPath: activePage.relPath,
      pageTitle: getPageTitle(activePage),
      notes: activePageNotes,
    });
    void copyPlainText(md).then(() => {
      setFeedbackCopied(true);
      showToast("Copied feedback for agent");
      window.setTimeout(() => setFeedbackCopied(false), 1600);
    });
  }, [activePage, activePageNotes, copyPlainText, showToast]);

  const handleClearFeedback = useCallback(() => {
    if (!activePage) return;
    setEditingNote(null);
    setFeedback((prev) => ({
      notes: prev.notes.filter((n) => n.pageId !== activePage.id),
    }));
    showToast("Cleared page notes");
  }, [activePage, showToast]);

  const editingNoteObj = editingNote
    ? (activePageNotes.find((n) => n.id === editingNote.noteId) ?? null)
    : null;
  const editingNoteNumber = editingNoteObj
    ? activePageNotes.findIndex((n) => n.id === editingNoteObj.id) + 1
    : 0;

  const getFrameNotes = (frameId: string) =>
    activePageNotes
      .map((note, idx) => ({ note, number: idx + 1 }))
      .filter((item) => item.note.frameId === frameId);

  return {
    contextMenu,
    setContextMenu,
    editingNote,
    setEditingNote,
    editingNoteObj,
    editingNoteNumber,
    toastMessage,
    feedbackCopied,
    activeFeedbackCount,
    getFrameNotes,
    addNoteAtHit,
    handleFrameMetaClick,
    handleFrameContextMenu,
    handleCopyFramePng,
    handleSaveNote,
    handleDeleteNote,
    handleMoveNote,
    handleCopyFeedback,
    handleClearFeedback,
  };
}
