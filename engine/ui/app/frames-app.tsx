import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";
import type {
  DiscoveredPage,
  FrameThemeMode,
  LiveActivityEntry,
  ProjectInfo,
} from "../types.ts";
import { DesktopChrome } from "../chrome/desktop-chrome.tsx";
import { FrameCard } from "../canvas/frame-card.tsx";
import { InfiniteStage } from "../canvas/infinite-stage.tsx";
import type { InfiniteStageHandle } from "../canvas/stage-camera.ts";
import { layoutFrameRows } from "../canvas/layout.ts";
import { validateFrameDefinitions, validatePageId } from "../canvas/validate.ts";
import { FrameContextMenu } from "../feedback/context-menu.tsx";
import { FeedbackToast, NoteComposerPopover } from "../feedback/note-popover.tsx";
import { CaptureView } from "./capture-view.tsx";
import { CompileErrorOverlay, EmptyCanvasOverlay } from "./empty-states.tsx";
import {
  buildPageSummaries,
  createZoomStore,
  getPageTitle,
  normalizeFrames,
} from "./page-utils.ts";
import { useFeedbackState } from "./use-feedback-state.ts";
import { useFramesRuntime } from "./use-frames-runtime.ts";

interface FramesAppProps {
  project: ProjectInfo;
  pages: DiscoveredPage[];
  Providers?: ComponentType<{ children: ReactNode }> | null;
  onRequestPage?: (pageId: string) => void;
}

export function FramesApp({
  project,
  pages,
  Providers = null,
  onRequestPage,
}: FramesAppProps): ReactElement {
  const stageHandleRef = useRef<InfiniteStageHandle | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const captureParams = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("capture") !== "1") return null;
    return {
      pageId: params.get("page") ?? "",
      frameId: params.get("frame") ?? "",
      theme: (params.get("theme") === "dark" ? "dark" : "light") as "light" | "dark",
      strict: params.get("strict") !== "0",
    };
  }, []);

  const [selectedPageId, setSelectedPageId] = useState<string>(() => {
    const saved = window.localStorage.getItem(`frames:page:${project.root}`);
    if (saved && pages.some((p) => p.id === saved)) return saved;
    return pages[0]?.id ?? "";
  });

  const [themeMode, setThemeMode] = useState<FrameThemeMode>(() => {
    const saved = window.localStorage.getItem(`frames:theme:${project.root}`);
    if (saved === "light" || saved === "dark" || saved === "both") return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  const [interactive, setInteractive] = useState(false);
  const [noteMode, setNoteMode] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const zoomStore = useMemo(() => createZoomStore(), []);

  const activePage = useMemo(
    () => (pages.length === 0 ? null : pages.find((p) => p.id === selectedPageId) ?? pages[0]!),
    [pages, selectedPageId],
  );
  useEffect(() => {
    if (activePage && activePage.loaded === false) {
      onRequestPage?.(activePage.id);
    }
  }, [activePage, onRequestPage]);
  const activeFrames = useMemo(
    () => (activePage && activePage.loaded !== false ? normalizeFrames(activePage) : []),
    [activePage],
  );
  const pageSummaries = useMemo(() => buildPageSummaries(pages), [pages]);

  const hasActiveCanvas = Boolean(
    activePage && !activePage.compileError && activeFrames.length > 0,
  );
  const showStage = Boolean(
    activePage &&
      !activePage.compileError &&
      (activeFrames.length > 0 || activePage.loaded === false),
  );

  const {
    activities,
    updateStatus,
    canvasTone,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
    handleZoomToFit,
    toggleInteractive,
    toggleNoteMode,
  } = useFramesRuntime({
    projectRoot: project.root,
    pages,
    activePage,
    hasActiveCanvas,
    disabled: Boolean(captureParams),
    stageHandleRef,
    setSelectedPageId,
    themeMode,
    setThemeMode,
    setInteractive,
    setNoteMode,
    setPageMenuOpen,
  });

  const fb = useFeedbackState({ projectRoot: project.root, activePage, activeFrames });

  const editingPageIds = useMemo(() => {
    const ids = new Set<string>();
    for (const act of activities) {
      if (act.status !== "editing") continue;
      if (act.pageId) ids.add(act.pageId);
      else if (activePage) ids.add(activePage.id);
    }
    return ids;
  }, [activities, activePage]);

  if (captureParams) {
    return (
      <CaptureView
        project={project}
        pages={pages}
        Providers={Providers}
        pageId={captureParams.pageId}
        frameId={captureParams.frameId}
        theme={captureParams.theme}
        strict={captureParams.strict}
      />
    );
  }

  const frameGroups = layoutFrameRows(activeFrames, { columns: activePage?.module.columns });
  const pageNamingIssues = activePage
    ? [...validatePageId(activePage.id), ...validateFrameDefinitions(activeFrames, activePage.id)]
    : [];

  const getFrameNamingIssues = (frameId: string) =>
    pageNamingIssues.filter((issue) => issue.target === "page" || issue.frameId === frameId);

  const getFrameActivities = (frameId: string): LiveActivityEntry[] => {
    if (!activePage || activities.length === 0) return [];
    return activities.filter(
      (entry) =>
        entry.scope !== "page" &&
        (!entry.pageId || entry.pageId === activePage.id) &&
        (!entry.frameId || entry.frameId === frameId),
    );
  };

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
              <div key={`${mode}-${group.key}-${rowIdx}`} className="fr-board-row">
                {row.map((frame) => (
                  <FrameCard
                    key={`${frame.id}-${mode}`}
                    frame={frame}
                    appearance={frame.theme ?? mode}
                    rootClassName={project.rootClassName}
                    showAppearanceBadge={themeMode === "both"}
                    Providers={Providers}
                    activities={getFrameActivities(frame.id)}
                    notes={mode === "light" || themeMode === "dark" ? fb.getFrameNotes(frame.id) : []}
                    activeNoteId={fb.editingNote?.noteId ?? null}
                    namingIssues={getFrameNamingIssues(frame.id)}
                    onOpenNote={(note, anchorX, anchorY) =>
                      fb.setEditingNote({ noteId: note.id, anchorX, anchorY })
                    }
                    onMoveNote={fb.handleMoveNote}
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
      <div ref={backdropRef} className="fr-canvas-backdrop" data-canvas-tone={canvasTone}>
        {showStage ? (
          <InfiniteStage
            interactive={interactive}
            noteMode={noteMode}
            stageHandleRef={stageHandleRef}
            onZoomPercentChange={zoomStore.set}
            onFrameNoteClick={fb.addNoteAtHit}
            onFrameContextMenu={fb.handleFrameContextMenu}
          >
            {themeMode === "light" || themeMode === "both" ? renderThemeSection("light") : null}
            {themeMode === "dark" || themeMode === "both" ? renderThemeSection("dark") : null}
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
        feedbackCount={fb.activeFeedbackCount}
        feedbackCopied={fb.feedbackCopied}
        zoomStore={zoomStore}
        updateStatus={updateStatus}
        backdropRef={backdropRef}
        onSetPageMenuOpen={setPageMenuOpen}
        onSelectPage={setSelectedPageId}
        onChangeTheme={setThemeMode}
        onToggleInteractive={toggleInteractive}
        onToggleNoteMode={toggleNoteMode}
        onCopyFeedback={fb.handleCopyFeedback}
        onClearFeedback={fb.handleClearFeedback}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomReset={handleZoomReset}
        onZoomToFit={handleZoomToFit}
        onOpenProject={() => { void window.framesDesktop?.openProjectDialog(); }}
        onRevealFrames={() => { void window.framesDesktop?.revealFramesFolder(); }}
        onCheckForUpdates={() => { void window.framesDesktop?.checkForUpdates(); }}
        onInstallUpdate={() => { void window.framesDesktop?.installUpdate(); }}
      />

      {fb.contextMenu ? (
        <FrameContextMenu
          menu={fb.contextMenu}
          isDesktop={window.framesDesktop?.isDesktop === true}
          backdropRef={backdropRef}
          onAddNote={() => fb.addNoteAtHit(fb.contextMenu!)}
          onCopyRef={() => fb.handleFrameMetaClick(fb.contextMenu!)}
          onCopyPng={() =>
            void fb.handleCopyFramePng(fb.contextMenu!.frameId, fb.contextMenu!.appearance)
          }
          onClose={() => fb.setContextMenu(null)}
        />
      ) : null}

      {fb.editingNote && fb.editingNoteObj ? (
        <NoteComposerPopover
          note={fb.editingNoteObj}
          noteNumber={fb.editingNoteNumber}
          anchorX={fb.editingNote.anchorX}
          anchorY={fb.editingNote.anchorY}
          backdropRef={backdropRef}
          onSave={fb.handleSaveNote}
          onDelete={fb.handleDeleteNote}
          onClose={() => fb.setEditingNote(null)}
        />
      ) : null}

      {fb.toastMessage ? (
        <FeedbackToast message={fb.toastMessage} backdropRef={backdropRef} />
      ) : null}

      {activePage?.compileError ? (
        <CompileErrorOverlay error={activePage.compileError} backdropRef={backdropRef} />
      ) : activePage?.loaded === false ? null : !activePage || activeFrames.length === 0 ? (
        <EmptyCanvasOverlay project={project} backdropRef={backdropRef} />
      ) : null}
    </div>
  );
}
