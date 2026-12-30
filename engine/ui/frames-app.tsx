import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";
import type {
  DiscoveredPage,
  FrameDefinition,
  FrameThemeMode,
  LiveActivityEntry,
  ProjectInfo,
  SerializedPageSummary,
  UpdateStatusPayload,
} from "./types.ts";
import { DesktopChrome } from "./desktop-chrome.tsx";
import type { ZoomStore } from "./desktop-chrome.tsx";
import { FrameCard, FrameErrorBoundary } from "./frame-card.tsx";
import {
  formatFeedbackForAgent,
  formatFrameReference,
  loadStoredFeedback,
  saveStoredFeedback,
} from "./feedback.ts";
import type { ReviewNote, StoredFeedback } from "./feedback.ts";
import {
  FeedbackToast,
  FrameContextMenu,
  NoteComposerPopover,
} from "./feedback-overlays.tsx";
import type { FrameContextMenuState } from "./feedback-overlays.tsx";
import GlassSurface from "./glass-surface.tsx";
import { InfiniteStage } from "./infinite-stage.tsx";
import type { FrameHitTarget, InfiniteStageHandle } from "./infinite-stage.tsx";
import { layoutFrameRows } from "./layout.ts";
import { validateFrameDefinitions, validatePageId } from "./validate.ts";

interface FramesAppProps {
  project: ProjectInfo;
  pages: DiscoveredPage[];
  Providers?: ComponentType<{ children: ReactNode }> | null;
}

function normalizeFrames(page: DiscoveredPage): FrameDefinition[] {
  const mod = page.module;
  const list = mod.frames ?? mod.boards;
  if (Array.isArray(list) && list.length > 0) {
    return list;
  }
  if (typeof mod.default === "function") {
    const DefaultComp = mod.default;
    return [
      {
        id: "default",
        title: mod.title ?? page.fallbackTitle,
        width: 1280,
        render: () => <DefaultComp />,
      },
    ];
  }
  return [];
}

function getPageTitle(page: DiscoveredPage): string {
  return page.module.title?.trim() || page.fallbackTitle;
}

const SAMPLE_SNIPPET = `// .frames/hero-exploration.tsx
import { Button } from "@workspace/ui/components/button";

export const title = "Hero exploration";

export const frames = [
  {
    id: "option-a",
    title: "Option A · Centered",
    width: 1280,
    padding: 48,
    render: () => (
      <div data-frame-block="cta">
        <Button variant="raised" tone="primary">Get started</Button>
      </div>
    ),
  },
];`;

export function FramesApp({
  project,
  pages,
  Providers = null,
}: FramesAppProps): ReactElement {
  const stageHandleRef = useRef<InfiniteStageHandle | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const captureParams = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("capture") !== "1") {
      return null;
    }
    return {
      pageId: params.get("page") ?? "",
      frameId: params.get("frame") ?? "",
      theme: (params.get("theme") === "dark" ? "dark" : "light") as
        | "light"
        | "dark",
    };
  }, []);

  const [selectedPageId, setSelectedPageId] = useState<string>(() => {
    const saved = window.localStorage.getItem(`frames:page:${project.root}`);
    if (saved && pages.some((p) => p.id === saved)) {
      return saved;
    }
    return pages[0]?.id ?? "";
  });

  const [themeMode, setThemeMode] = useState<FrameThemeMode>(() => {
    const saved = window.localStorage.getItem(`frames:theme:${project.root}`);
    if (saved === "light" || saved === "dark" || saved === "both") {
      return saved;
    }
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ) {
      return "dark";
    }
    return "light";
  });

  // Auto-switch to newly created pages in `.frames/` during live sessions.
  const knownPageIdsRef = useRef<Set<string>>(new Set(pages.map((p) => p.id)));
  useEffect(() => {
    const known = knownPageIdsRef.current;
    const added = pages.filter((p) => !known.has(p.id));
    knownPageIdsRef.current = new Set(pages.map((p) => p.id));
    if (added.length > 0) {
      setSelectedPageId(added[added.length - 1]!.id);
    }
  }, [pages]);

  // Frames are non-interactive by default so dragging never clicks buttons or selects text.
  const [interactive, setInteractive] = useState(false);
  const [noteMode, setNoteMode] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [activities, setActivities] = useState<LiveActivityEntry[]>([]);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusPayload | null>(
    null,
  );

  const feedbackStorageKey = `frames:feedback:${project.root}`;
  const [feedback, setFeedback] = useState<StoredFeedback>(() =>
    loadStoredFeedback(feedbackStorageKey),
  );
  const [contextMenu, setContextMenu] = useState<FrameContextMenuState | null>(
    null,
  );
  const [editingNote, setEditingNote] = useState<{
    noteId: string;
    anchorX: number;
    anchorY: number;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [feedbackCopied, setFeedbackCopied] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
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
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // External store for zoom percentage so continuous 120fps zooming never re-renders FramesApp or FrameCards.
  const zoomStore = useMemo<ZoomStore>(() => {
    let value = 100;
    const listeners = new Set<() => void>();
    return {
      getSnapshot: () => value,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      set: (next) => {
        if (next === value) return;
        value = next;
        for (const listener of listeners) listener();
      },
    };
  }, []);

  const activePage = useMemo(() => {
    if (pages.length === 0) {
      return null;
    }
    return pages.find((p) => p.id === selectedPageId) ?? pages[0]!;
  }, [pages, selectedPageId]);

  const activeFrames = useMemo(
    () => (activePage ? normalizeFrames(activePage) : []),
    [activePage],
  );

  const pageSummaries = useMemo<SerializedPageSummary[]>(
    () =>
      pages.map((page) => {
        const list = normalizeFrames(page);
        return {
          id: page.id,
          title: getPageTitle(page),
          folder: page.folder,
          relPath: page.relPath,
          frameCount: list.length,
          frames: list.map((f) => ({
            id: f.id,
            title: f.title,
            width: f.width ?? 1280,
            height: f.height ?? null,
          })),
        };
      }),
    [pages],
  );

  const editingPageIds = useMemo(() => {
    const ids = new Set<string>();
    for (const act of activities) {
      if (act.status !== "editing") {
        continue;
      }
      if (act.pageId) {
        ids.add(act.pageId);
      } else if (activePage) {
        ids.add(activePage.id);
      }
    }
    return ids;
  }, [activities, activePage]);

  const canvasTone = themeMode === "dark" ? "dark" : "light";

  useEffect(() => {
    document.documentElement.dataset.canvasTone = canvasTone;
    window.framesDesktop?.setThemeTone(canvasTone);
  }, [canvasTone]);

  // Keep top toolbar safe inset synced (full-bleed width, zero sidebar).
  useEffect(() => {
    if (captureParams) {
      return;
    }
    stageHandleRef.current?.setSafeInsets({
      top: 54,
      leading: 0,
      bottom: 0,
      trailing: 0,
    });
  }, [captureParams]);

  // Fetch initial live activity & subscribe to real-time Vite HMR `frames:activity` updates.
  useEffect(() => {
    if (captureParams) {
      return;
    }
    let cancelled = false;
    void fetch("/__frames/activity")
      .then((res) => (res.ok ? res.json() : { entries: [] }))
      .then((data: { entries?: LiveActivityEntry[] }) => {
        if (!cancelled && Array.isArray(data.entries)) {
          setActivities(data.entries);
        }
      })
      .catch(() => {
        // Ignore transient startup errors.
      });

    const hot = import.meta.hot;
    const onActivity = (payload: { entries?: LiveActivityEntry[] }) => {
      if (Array.isArray(payload?.entries)) {
        setActivities(payload.entries);
      }
    };
    hot?.on("frames:activity", onActivity);

    const interval = window.setInterval(() => {
      const now = Date.now();
      setActivities((prev) => {
        const next = prev.filter((e) => e.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 500);

    return () => {
      cancelled = true;
      hot?.off("frames:activity", onActivity);
      window.clearInterval(interval);
    };
  }, [captureParams]);

  // Fit artboards cleanly on initial page load, page switch, or recovery from a compile error
  // (never reset on theme toggle or normal HMR edit).
  const activePageIdForFit = activePage?.id ?? "";
  const hasActiveCanvas = Boolean(
    activePage && !activePage.compileError && activeFrames.length > 0,
  );
  useEffect(() => {
    if (captureParams || !activePageIdForFit || !hasActiveCanvas) {
      return;
    }
    let cancelled = false;
    const doFit = () => {
      if (!cancelled) {
        stageHandleRef.current?.fitToContent(false);
      }
    };
    const raf = requestAnimationFrame(() => {
      doFit();
      void document.fonts?.ready.then(() => {
        requestAnimationFrame(doFit);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [activePageIdForFit, captureParams, hasActiveCanvas]);

  useEffect(() => {
    if (activePage) {
      window.localStorage.setItem(`frames:page:${project.root}`, activePage.id);
    }
  }, [activePage, project.root]);

  useEffect(() => {
    window.localStorage.setItem(`frames:theme:${project.root}`, themeMode);
  }, [themeMode, project.root]);

  const handleZoomIn = useCallback(() => {
    const cur = stageHandleRef.current?.getViewport().zoom ?? 1;
    stageHandleRef.current?.zoomTo(cur * 1.18, undefined, undefined, true);
  }, []);

  const handleZoomOut = useCallback(() => {
    const cur = stageHandleRef.current?.getViewport().zoom ?? 1;
    stageHandleRef.current?.zoomTo(cur / 1.18, undefined, undefined, true);
  }, []);

  const handleZoomReset = useCallback(() => {
    stageHandleRef.current?.zoomTo(1.0, undefined, undefined, true);
  }, []);

  const handleZoomToFit = useCallback(() => {
    stageHandleRef.current?.fitToContent(true);
  }, []);

  const cycleTheme = useCallback(() => {
    setThemeMode((prev) =>
      prev === "light" ? "dark" : prev === "dark" ? "both" : "light",
    );
  }, []);

  // Subscribe to native macOS Electron menu accelerators & auto-update status.
  useEffect(() => {
    const unsubCmd = window.framesDesktop?.onCommand((cmd) => {
      switch (cmd) {
        case "zoomIn":
          handleZoomIn();
          break;
        case "zoomOut":
          handleZoomOut();
          break;
        case "zoomReset":
          handleZoomReset();
          break;
        case "zoomToFit":
          handleZoomToFit();
          break;
        case "toggleInteractive":
          setInteractive((v) => {
            const next = !v;
            if (next) setNoteMode(false);
            return next;
          });
          break;
        case "toggleNoteMode":
          setNoteMode((v) => {
            const next = !v;
            if (next) setInteractive(false);
            return next;
          });
          break;
        case "cycleTheme":
          cycleTheme();
          break;
        case "togglePageMenu":
          setPageMenuOpen((v) => !v);
          break;
        default:
          break;
      }
    });
    const unsubUpdate = window.framesDesktop?.onUpdateStatus((payload) => {
      setUpdateStatus(payload);
    });
    return () => {
      unsubCmd?.();
      unsubUpdate?.();
    };
  }, [cycleTheme, handleZoomIn, handleZoomOut, handleZoomReset, handleZoomToFit]);

  // Web-mode keyboard shortcuts when running outside Electron.
  useEffect(() => {
    if (window.framesDesktop?.isDesktop || captureParams) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!event.metaKey && !event.ctrlKey && event.key.toLowerCase() === "i") {
        setInteractive((v) => {
          const next = !v;
          if (next) setNoteMode(false);
          return next;
        });
        return;
      }
      if (!event.metaKey && !event.ctrlKey && event.key.toLowerCase() === "n") {
        setNoteMode((v) => {
          const next = !v;
          if (next) setInteractive(false);
          return next;
        });
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        if (event.key === "=" || event.key === "+") {
          event.preventDefault();
          handleZoomIn();
        } else if (event.key === "-") {
          event.preventDefault();
          handleZoomOut();
        } else if (event.key === "0") {
          event.preventDefault();
          handleZoomReset();
        } else if (event.key === "1") {
          event.preventDefault();
          handleZoomToFit();
        } else if (event.key.toLowerCase() === "k" || event.key.toLowerCase() === "p") {
          event.preventDefault();
          setPageMenuOpen((v) => !v);
        } else if (event.shiftKey && event.key.toLowerCase() === "a") {
          event.preventDefault();
          cycleTheme();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    captureParams,
    cycleTheme,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
    handleZoomToFit,
  ]);

  // Expose deterministic bridge for E2E verification & external automation.
  useEffect(() => {
    window.__frames = {
      setTheme: (mode) => setThemeMode(mode),
      cycleTheme,
      selectPage: (pageId) => setSelectedPageId(pageId),
      setInteractive: (enabled) => setInteractive(enabled),
      setSafeInsets: (insets) => stageHandleRef.current?.setSafeInsets(insets),
      getSafeInsets: () =>
        stageHandleRef.current?.getSafeInsets() ?? {
          top: 54,
          leading: 0,
          bottom: 0,
          trailing: 0,
        },
      zoomBy: (factor, clientX, clientY) =>
        stageHandleRef.current?.zoomBy(factor, clientX, clientY),
      zoomTo: (targetZoom, clientX, clientY, animated) =>
        stageHandleRef.current?.zoomTo(targetZoom, clientX, clientY, animated),
      zoomIn: handleZoomIn,
      zoomOut: handleZoomOut,
      zoomReset: handleZoomReset,
      zoomToFit: (animated = true) =>
        stageHandleRef.current?.fitToContent(animated),
      panBy: (dx, dy) => stageHandleRef.current?.panBy(dx, dy),
      getViewport: () =>
        stageHandleRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 },
    };

    return () => {
      delete window.__frames;
    };
  }, [
    cycleTheme,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
  ]);

  const activePageNotes = useMemo(() => {
    if (!activePage) return [];
    return feedback.notes.filter((n) => n.pageId === activePage.id);
  }, [activePage, feedback.notes]);

  const activeFeedbackCount = activePageNotes.filter(
    (n) => n.text.trim().length > 0,
  ).length;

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
      setFeedback((prev) => ({
        ...prev,
        notes: [...prev.notes, newNote],
      }));
      setEditingNote({
        noteId: newNote.id,
        anchorX: hit.clientX,
        anchorY: hit.clientY,
      });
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
      if (res.ok) {
        showToast(`Copied ${frameId} PNG (2×)`);
      } else {
        showToast(res.error ? `PNG failed: ${res.error}` : "Could not copy PNG");
      }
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
  }, [
    activePage,
    activePageNotes,
    copyPlainText,
    showToast,
  ]);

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

  const getFrameActivities = (frameId: string): LiveActivityEntry[] => {
    if (!activePage || activities.length === 0) {
      return [];
    }
    return activities.filter((entry) => {
      if (entry.scope === "page") {
        return false;
      }
      if (entry.pageId && entry.pageId !== activePage.id) {
        return false;
      }
      if (entry.frameId && entry.frameId !== frameId) {
        return false;
      }
      return true;
    });
  };

  // Headless capture mode for `frames screenshot`
  if (captureParams) {
    const targetPage =
      pages.find((p) => p.id === captureParams.pageId) ?? pages[0] ?? null;
    const list = targetPage ? normalizeFrames(targetPage) : [];
    const targetFrame = captureParams.frameId
      ? list.find((f) => f.id === captureParams.frameId) ?? null
      : null;

    if (targetFrame) {
      const width = targetFrame.width ?? 1280;
      const surfaceClasses = [
        "fr-frame-surface",
        project.rootClassName,
        captureParams.theme === "dark" ? "dark" : "",
      ]
        .filter(Boolean)
        .join(" ");

      return (
        <div
          id="frames-capture-target"
          className="fr-capture-root"
          style={{ width: `${width}px` }}
        >
          <div
            className={surfaceClasses}
            style={{
              width: `${width}px`,
              height: targetFrame.height ? `${targetFrame.height}px` : undefined,
              padding: targetFrame.padding
                ? `${targetFrame.padding}px`
                : undefined,
              borderRadius: 0,
              boxShadow: "none",
            }}
          >
            <FrameErrorBoundary key={`${targetFrame.id}-${captureParams.theme}`}>
              {Providers ? (
                <Providers>{targetFrame.render()}</Providers>
              ) : (
                targetFrame.render()
              )}
            </FrameErrorBoundary>
          </div>
        </div>
      );
    }

    const captureGroups = layoutFrameRows(list, {
      columns: targetPage?.module.columns,
    });
    return (
      <div
        id="frames-capture-target"
        className="fr-capture-root"
        data-canvas-tone={captureParams.theme}
        style={{
          padding: 48,
          backgroundColor: captureParams.theme === "dark" ? "#0b0b0d" : "#dcdce1",
        }}
      >
        <div className="fr-board-grid">
          {captureGroups.map((group) => (
            <div key={group.key} className="fr-board-group">
              {group.groupLabel ? (
                <div className="fr-board-group-header">
                  <span className="fr-board-group-title">
                    {group.groupLabel}
                  </span>
                </div>
              ) : null}
              <div className="fr-board-group-rows">
                {group.rows.map((row, rowIdx) => (
                  <div key={`${group.key}-${rowIdx}`} className="fr-board-row">
                    {row.map((frame) => (
                      <FrameCard
                        key={frame.id}
                        frame={frame}
                        appearance={frame.theme ?? captureParams.theme}
                        rootClassName={project.rootClassName}
                        showAppearanceBadge={false}
                        Providers={Providers}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const frameGroups = layoutFrameRows(activeFrames, {
    columns: activePage?.module.columns,
  });

  const pageNamingIssues = activePage
    ? [
        ...validatePageId(activePage.id),
        ...validateFrameDefinitions(activeFrames, activePage.id),
      ]
    : [];

  const getFrameNamingIssues = (frameId: string) =>
    pageNamingIssues.filter(
      (issue) => issue.target === "page" || issue.frameId === frameId,
    );

  const renderThemeSection = (mode: "light" | "dark") => (
    <div className="fr-board-theme-section">
      {frameGroups.map((group) => (
        <div key={`${mode}-${group.key}`} className="fr-board-group">
          {group.groupLabel ? (
            <div className="fr-board-group-header">
              <span className="fr-board-group-title">{group.groupLabel}</span>
            </div>
          ) : null}
          <div className="fr-board-group-rows">
            {group.rows.map((row, rowIdx) => (
              <div
                key={`${mode}-${group.key}-${rowIdx}`}
                className="fr-board-row"
              >
                {row.map((frame) => (
                  <FrameCard
                    key={`${frame.id}-${mode}`}
                    frame={frame}
                    appearance={frame.theme ?? mode}
                    rootClassName={project.rootClassName}
                    showAppearanceBadge={themeMode === "both"}
                    Providers={Providers}
                    activities={getFrameActivities(frame.id)}
                    notes={
                      mode === "light" || themeMode === "dark"
                        ? getFrameNotes(frame.id)
                        : []
                    }
                    activeNoteId={editingNote?.noteId ?? null}
                    namingIssues={getFrameNamingIssues(frame.id)}
                    onOpenNote={(note, anchorX, anchorY) =>
                      setEditingNote({ noteId: note.id, anchorX, anchorY })
                    }
                    onMoveNote={handleMoveNote}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="fr-shell" data-canvas-tone={canvasTone}>
      <div
        ref={backdropRef}
        className="fr-canvas-backdrop"
        data-canvas-tone={canvasTone}
      >
        {activePage && !activePage.compileError && activeFrames.length > 0 ? (
          <InfiniteStage
            interactive={interactive}
            noteMode={noteMode}
            stageHandleRef={stageHandleRef}
            onZoomPercentChange={zoomStore.set}
            onFrameNoteClick={addNoteAtHit}
            onFrameContextMenu={handleFrameContextMenu}
          >
            {themeMode === "light" || themeMode === "both"
              ? renderThemeSection("light")
              : null}

            {themeMode === "dark" || themeMode === "both"
              ? renderThemeSection("dark")
              : null}
          </InfiniteStage>
        ) : (
          <div className="fr-empty-canvas" />
        )}
      </div>

      <DesktopChrome
        projectName={project.name}
        activePageTitle={activePage ? getPageTitle(activePage) : project.name}
        activePageId={activePage?.id ?? ""}
        pages={pageSummaries}
        editingPageIds={editingPageIds}
        pageMenuOpen={pageMenuOpen}
        themeMode={themeMode}
        interactive={interactive}
        noteMode={noteMode}
        feedbackCount={activeFeedbackCount}
        feedbackCopied={feedbackCopied}
        zoomStore={zoomStore}
        updateStatus={updateStatus}
        backdropRef={backdropRef}
        onSetPageMenuOpen={setPageMenuOpen}
        onSelectPage={setSelectedPageId}
        onChangeTheme={setThemeMode}
        onToggleInteractive={() =>
          setInteractive((v) => {
            const next = !v;
            if (next) setNoteMode(false);
            return next;
          })
        }
        onToggleNoteMode={() =>
          setNoteMode((v) => {
            const next = !v;
            if (next) setInteractive(false);
            return next;
          })
        }
        onCopyFeedback={handleCopyFeedback}
        onClearFeedback={handleClearFeedback}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomReset={handleZoomReset}
        onZoomToFit={handleZoomToFit}
        onOpenProject={() => {
          void window.framesDesktop?.openProjectDialog();
        }}
        onRevealFrames={() => {
          void window.framesDesktop?.revealFramesFolder();
        }}
        onCheckForUpdates={() => {
          void window.framesDesktop?.checkForUpdates();
        }}
        onInstallUpdate={() => {
          void window.framesDesktop?.installUpdate();
        }}
      />

      {contextMenu ? (
        <FrameContextMenu
          menu={contextMenu}
          isDesktop={window.framesDesktop?.isDesktop === true}
          backdropRef={backdropRef}
          onAddNote={() => addNoteAtHit(contextMenu)}
          onCopyRef={() => handleFrameMetaClick(contextMenu)}
          onCopyPng={() =>
            void handleCopyFramePng(contextMenu.frameId, contextMenu.appearance)
          }
          onClose={() => setContextMenu(null)}
        />
      ) : null}

      {editingNote && editingNoteObj ? (
        <NoteComposerPopover
          note={editingNoteObj}
          noteNumber={editingNoteNumber}
          anchorX={editingNote.anchorX}
          anchorY={editingNote.anchorY}
          backdropRef={backdropRef}
          onSave={handleSaveNote}
          onDelete={handleDeleteNote}
          onClose={() => setEditingNote(null)}
        />
      ) : null}

      {toastMessage ? (
        <FeedbackToast message={toastMessage} backdropRef={backdropRef} />
      ) : null}

      {activePage?.compileError ? (
        <div className="fr-empty">
          <GlassSurface
            width={620}
            height="auto"
            borderRadius={22}
            tint="auto"
            tintOpacity={0.78}
            frost={12}
            refraction={1}
            depth={20}
            shine={1}
            shadow={0.65}
            interactive={false}
            intro={false}
            backdrop={backdropRef}
            className="fr-empty-glass"
          >
            <div className="fr-compile-error-card">
              <div className="fr-compile-error-head">
                <span className="fr-compile-error-pill">Compile Error</span>
                <code className="fr-compile-error-file">
                  {activePage.compileError.file}
                  {activePage.compileError.line
                    ? `:${activePage.compileError.line}${
                        activePage.compileError.column
                          ? `:${activePage.compileError.column}`
                          : ""
                      }`
                    : ""}
                </code>
              </div>
              <p className="fr-compile-error-msg">
                {activePage.compileError.message}
              </p>
              {activePage.compileError.frame ? (
                <pre className="fr-compile-error-frame">
                  {activePage.compileError.frame}
                </pre>
              ) : null}
              <p className="fr-compile-error-hint">
                Save a fix to recover automatically — other pages remain available in the switcher.
              </p>
            </div>
          </GlassSurface>
        </div>
      ) : !activePage || activeFrames.length === 0 ? (
        <div className="fr-empty">
          <GlassSurface
            width={520}
            height="auto"
            borderRadius={22}
            tint="auto"
            tintOpacity={0.65}
            frost={12}
            refraction={1}
            depth={20}
            shine={1}
            shadow={0.6}
            interactive={false}
            intro={false}
            backdrop={backdropRef}
            className="fr-empty-glass"
          >
            <div className="fr-empty-card">
              <h2>Ready for explorations in {project.name}</h2>
              <p>
                Drop any <code>.tsx</code> file into <code>{project.framesDir}</code>{" "}
                using your project’s real components. New files appear automatically.
              </p>
              <pre className="fr-empty-code">{SAMPLE_SNIPPET}</pre>
            </div>
          </GlassSurface>
        </div>
      ) : null}
    </div>
  );
}
