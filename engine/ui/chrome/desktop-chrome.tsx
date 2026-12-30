import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type {
  FrameThemeMode,
  SerializedPageSummary,
  UpdateStatusPayload,
} from "../types.ts";
import GlassSurface, { GlassGroup, GlassLens } from "../vendor/react-bits/glass-surface.tsx";
import {
  CloseSmallIcon,
  ContrastIcon,
  FinderIcon,
  FitToolbarIcon,
  InteractModeIcon,
  MoonIcon,
  NoteModeIcon,
  OpenProjectIcon,
  PageIcon,
  SelectChevrons,
  SunIcon,
  UpdateIcon,
} from "./chrome-icons.tsx";
import { GlassSelect } from "./glass-select.tsx";
import type { GlassSelectEntry } from "./glass-select.tsx";
import { ZoomMenuControl } from "./zoom-menu.tsx";
import type { ZoomStore } from "./zoom-menu.tsx";

export type { ZoomStore };

const THEME_MODES: readonly FrameThemeMode[] = ["light", "dark", "both"];

interface DesktopChromeProps {
  projectName: string;
  activePageTitle: string;
  activePageId: string;
  pages: SerializedPageSummary[];
  editingPageIds: Set<string>;
  pageMenuOpen: boolean;
  themeMode: FrameThemeMode;
  interactive: boolean;
  noteMode: boolean;
  feedbackCount: number;
  feedbackCopied: boolean;
  zoomStore: ZoomStore;
  updateStatus: UpdateStatusPayload | null;
  backdropRef: RefObject<HTMLElement | null>;
  onSetPageMenuOpen: (open: boolean) => void;
  onSelectPage: (pageId: string) => void;
  onChangeTheme: (mode: FrameThemeMode) => void;
  onToggleInteractive: () => void;
  onToggleNoteMode: () => void;
  onCopyFeedback: () => void;
  onClearFeedback: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomToFit: () => void;
  onOpenProject: () => void;
  onRevealFrames: () => void;
  onCheckForUpdates: () => void;
  onInstallUpdate: () => void;
}

export function DesktopChrome(props: DesktopChromeProps): ReactElement {
  const {
    projectName, activePageTitle, activePageId, pages, editingPageIds,
    pageMenuOpen, themeMode, interactive, noteMode, feedbackCount, feedbackCopied,
    zoomStore, updateStatus, backdropRef, onSetPageMenuOpen, onSelectPage,
    onChangeTheme, onToggleInteractive, onToggleNoteMode, onCopyFeedback,
    onClearFeedback, onZoomIn, onZoomOut, onZoomReset, onZoomToFit,
    onOpenProject, onRevealFrames, onCheckForUpdates, onInstallUpdate,
  } = props;
  const isMacDesktop =
    typeof window !== "undefined" &&
    window.framesDesktop?.isDesktop === true &&
    window.framesDesktop?.platform === "darwin";

  const titleSizerRef = useRef<HTMLSpanElement | null>(null);
  const [titleWidth, setTitleWidth] = useState(196);
  const themeIndex = Math.max(0, THEME_MODES.indexOf(themeMode));

  useLayoutEffect(() => {
    const node = titleSizerRef.current;
    if (!node) return;
    setTitleWidth(Math.max(108, Math.min(284, Math.ceil(node.getBoundingClientRect().width) + 44)));
  }, [activePageTitle]);

  useEffect(() => {
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (cancelled || !titleSizerRef.current) return;
      const measured = Math.ceil(titleSizerRef.current.getBoundingClientRect().width);
      setTitleWidth(Math.max(108, Math.min(284, measured + 44)));
    });
    return () => {
      cancelled = true;
    };
  }, [activePageTitle]);

  const pageEntries = useMemo<GlassSelectEntry[]>(() => {
    const grouped = new Map<string, SerializedPageSummary[]>();
    for (const page of pages) {
      const bucket = grouped.get(page.folder) ?? [];
      bucket.push(page);
      grouped.set(page.folder, bucket);
    }

    const list: GlassSelectEntry[] = [];
    for (const [folder, items] of grouped.entries()) {
      list.push({ kind: "section", id: `sec-${folder || "root"}`, label: folder || projectName });
      for (const page of items) {
        list.push({
          kind: "item",
          id: `page-${page.id}`,
          label: page.title,
          icon: <PageIcon />,
          badge: String(page.frameCount),
          selected: page.id === activePageId,
          editing: editingPageIds.has(page.id),
          onSelect: () => onSelectPage(page.id),
        });
      }
    }

    if (typeof window !== "undefined" && window.framesDesktop?.isDesktop) {
      if (list.length > 0) list.push({ kind: "separator", id: "sep-desktop" });
      list.push(
        { kind: "item", id: "reveal-frames", label: "Reveal .frames in Finder", icon: <FinderIcon />, shortcut: "⇧⌘R", onSelect: onRevealFrames },
        { kind: "item", id: "open-project", label: "Open Project…", icon: <OpenProjectIcon />, shortcut: "⌘O", onSelect: onOpenProject },
        { kind: "item", id: "check-updates", label: "Check for Updates…", icon: <UpdateIcon />, onSelect: onCheckForUpdates },
      );
    }
    return list;
  }, [activePageId, editingPageIds, onCheckForUpdates, onOpenProject, onRevealFrames, onSelectPage, pages, projectName]);

  const onSegmentKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const nextIdx = (themeIndex + step + THEME_MODES.length) % THEME_MODES.length;
    const next = THEME_MODES[nextIdx];
    if (next) onChangeTheme(next);
    event.currentTarget.querySelectorAll("button")[nextIdx]?.focus();
  };

  return (
    <header className="fr-topbar" data-mac-desktop={isMacDesktop ? "true" : "false"}>
      <span ref={titleSizerRef} className="fr-title-sizer" aria-hidden="true">
        {activePageTitle}
      </span>

      <div className="fr-topbar-left">
        <GlassSelect
          align="left"
          role="listbox"
          triggerClassName="fr-title-trigger"
          triggerAriaLabel={`${projectName} — Switch exploration`}
          triggerTitle={`${projectName} — Switch exploration (⌘K)`}
          triggerWidth={titleWidth}
          menuWidth={286}
          merge={20}
          open={pageMenuOpen}
          onOpenChange={onSetPageMenuOpen}
          backdropRef={backdropRef}
          emptyText="No files in .frames/"
          entries={pageEntries}
          triggerLabel={
            <span className="fr-title-trigger-content">
              <span className="fr-title-main">{activePageTitle}</span>
              <SelectChevrons />
            </span>
          }
        />
      </div>

      <div className="fr-topbar-right">
        <GlassGroup merge={0} frost={10} refraction={1} depth={18} shine={1} shadow={0.55} backdrop={backdropRef} className="fr-toolbar-glass-group">
          {feedbackCount > 0 ? (
            <GlassSurface width="auto" height={34} borderRadius={17} tint="#f59e0b" tintOpacity={0.55} adaptive={false} elasticity={0.75} intro={false} className="fr-glass-pill-shell">
              <div className="fr-feedback-pill">
                <button type="button" className="fr-feedback-copy-btn" onClick={onCopyFeedback} title="Copy structured notes for your coding agent">
                  <span>{feedbackCopied ? "Copied" : `Copy feedback (${feedbackCount})`}</span>
                </button>
                <button type="button" className="fr-feedback-clear-btn" onClick={onClearFeedback} title="Clear notes on this page" aria-label="Clear notes on this page">
                  <CloseSmallIcon />
                </button>
              </div>
            </GlassSurface>
          ) : null}

          {updateStatus ? (
            <GlassSurface width="auto" height={34} borderRadius={17} tint="auto" tintOpacity={0.34} elasticity={0.8} intro={false} className="fr-glass-pill-shell">
              <button
                type="button"
                className="fr-pill-btn fr-update-pill"
                disabled={updateStatus.status === "downloading"}
                onClick={onInstallUpdate}
                title={`Install Frames ${updateStatus.latestVersion} and restart`}
              >
                <span>
                  {updateStatus.status === "downloading"
                    ? `Updating to v${updateStatus.latestVersion}…`
                    : `Update v${updateStatus.latestVersion}`}
                </span>
              </button>
            </GlassSurface>
          ) : null}

          <GlassSurface width={104} height={34} borderRadius={17} tint="auto" tintOpacity={0.34} elasticity={0.5} interactive={false} intro={false} className="fr-glass-pill-shell">
            <div className="fr-segmented" role="radiogroup" aria-label="Appearance" onKeyDown={onSegmentKeyDown}>
              {(["light", "dark", "both"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={themeMode === mode}
                  tabIndex={themeMode === mode ? 0 : -1}
                  className="fr-seg-btn"
                  data-active={themeMode === mode ? "true" : "false"}
                  onClick={() => onChangeTheme(mode)}
                  title={mode === "light" ? "Light (⇧⌘A)" : mode === "dark" ? "Dark (⇧⌘A)" : "Both Light & Dark (⇧⌘A)"}
                  aria-label={mode === "light" ? "Light mode" : mode === "dark" ? "Dark mode" : "Both Light and Dark"}
                >
                  {mode === "light" ? <SunIcon /> : mode === "dark" ? <MoonIcon /> : <ContrastIcon />}
                </button>
              ))}
            </div>
            <GlassLens
              control="segments"
              inset={3}
              value={themeIndex}
              onChange={(idx) => {
                const next = THEME_MODES[idx];
                if (next) onChangeTheme(next);
              }}
            >
              <div className="fr-segmented fr-segmented--lens" style={{ width: 104 }}>
                <span className="fr-seg-lens-item"><SunIcon /></span>
                <span className="fr-seg-lens-item"><MoonIcon /></span>
                <span className="fr-seg-lens-item"><ContrastIcon /></span>
              </div>
            </GlassLens>
          </GlassSurface>

          <GlassSurface width={34} height={34} borderRadius={17} tint={noteMode ? "#007aff" : "auto"} tintOpacity={noteMode ? 0.78 : 0.34} elasticity={0.9} intro={false} className={`fr-glass-circle-shell ${noteMode ? "fr-glass-circle-shell--active" : ""}`}>
            <button type="button" className="fr-circle-btn" data-active={noteMode ? "true" : "false"} onClick={onToggleNoteMode} title="Note Mode (N) — Click anywhere on a frame to drop a review note" aria-label="Toggle Note Mode">
              <NoteModeIcon />
            </button>
          </GlassSurface>

          <GlassSurface width={34} height={34} borderRadius={17} tint={interactive ? "#007aff" : "auto"} tintOpacity={interactive ? 0.78 : 0.34} elasticity={0.9} intro={false} className={`fr-glass-circle-shell ${interactive ? "fr-glass-circle-shell--active" : ""}`}>
            <button type="button" className="fr-circle-btn" data-active={interactive ? "true" : "false"} onClick={onToggleInteractive} title="Interact Mode (I) — Off by default so dragging pans" aria-label="Toggle Interact Mode">
              <InteractModeIcon />
            </button>
          </GlassSurface>
        </GlassGroup>

        <ZoomMenuControl
          zoomStore={zoomStore}
          backdropRef={backdropRef}
          onZoomIn={onZoomIn}
          onZoomOut={onZoomOut}
          onZoomReset={onZoomReset}
          onZoomToFit={onZoomToFit}
        />

        <GlassSurface width={34} height={34} borderRadius={17} tint="auto" tintOpacity={0.34} frost={10} refraction={1} depth={18} shine={1} shadow={0.55} elasticity={0.9} intro={false} backdrop={backdropRef} className="fr-glass-circle-shell">
          <button type="button" className="fr-circle-btn" onClick={onZoomToFit} title="Zoom to Fit (⌘1)" aria-label="Zoom to Fit">
            <FitToolbarIcon />
          </button>
        </GlassSurface>
      </div>
    </header>
  );
}
