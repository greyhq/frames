import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type {
  FrameThemeMode,
  SerializedPageSummary,
  UpdateStatusPayload,
} from "../types.ts";
import { formatRelativeTime } from "../app/page-utils.ts";
import { FrostedSurface } from "./frosted-surface.tsx";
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
    zoomStore, updateStatus, onSetPageMenuOpen, onSelectPage,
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
    const now = Date.now();
    const RECENT_WINDOW_MS = 30 * 60 * 1000;
    const byRecency = [...pages].sort((a, b) => {
      const aEditing = editingPageIds.has(a.id) ? 1 : 0;
      const bEditing = editingPageIds.has(b.id) ? 1 : 0;
      if (aEditing !== bEditing) return bEditing - aEditing;
      return b.mtimeMs - a.mtimeMs;
    });

    const toItem = (page: SerializedPageSummary): GlassSelectEntry => {
      const relTime = formatRelativeTime(page.mtimeMs, now);
      const isEditing = editingPageIds.has(page.id);
      const subtitle = relTime ? `${page.relPath} · ${relTime}` : page.relPath;
      return {
        kind: "item",
        id: `page-${page.id}`,
        label: page.title,
        subtitle,
        icon: <PageIcon />,
        badge: page.frameCount > 0 ? String(page.frameCount) : undefined,
        selected: page.id === activePageId,
        editing: isEditing,
        onSelect: () => onSelectPage(page.id),
      };
    };

    const activeItems = byRecency.filter(
      (p) => editingPageIds.has(p.id) || now - p.mtimeMs <= RECENT_WINDOW_MS,
    );
    const activeIds = new Set(activeItems.map((p) => p.id));
    const olderItems = byRecency.filter((p) => !activeIds.has(p.id));

    const list: GlassSelectEntry[] = [];
    if (activeItems.length > 0) {
      list.push({ kind: "section", id: "sec-active", label: "Active & recent" });
      for (const page of activeItems) list.push(toItem(page));
    }
    if (olderItems.length > 0) {
      const grouped = new Map<string, SerializedPageSummary[]>();
      for (const page of olderItems) {
        const bucket = grouped.get(page.folder) ?? [];
        bucket.push(page);
        grouped.set(page.folder, bucket);
      }
      for (const [folder, items] of grouped.entries()) {
        list.push({
          kind: "section",
          id: `sec-${folder || "root"}`,
          label: folder || (activeItems.length > 0 ? "Earlier" : projectName),
        });
        for (const page of items) list.push(toItem(page));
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
          menuWidth={324}
          merge={20}
          open={pageMenuOpen}
          onOpenChange={onSetPageMenuOpen}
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
        <div className="fr-toolbar-glass-group">
          {feedbackCount > 0 ? (
            <FrostedSurface height={34} borderRadius={17} tone="amber" className="fr-glass-pill-shell">
              <div className="fr-feedback-pill">
                <button type="button" className="fr-feedback-copy-btn" onClick={onCopyFeedback} title="Copy structured notes for your coding agent">
                  <span>{feedbackCopied ? "Copied" : `Copy feedback (${feedbackCount})`}</span>
                </button>
                <button type="button" className="fr-feedback-clear-btn" onClick={onClearFeedback} title="Clear notes on this page" aria-label="Clear notes on this page">
                  <CloseSmallIcon />
                </button>
              </div>
            </FrostedSurface>
          ) : null}

          {updateStatus ? (
            <FrostedSurface height={34} borderRadius={17} className="fr-glass-pill-shell">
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
            </FrostedSurface>
          ) : null}

          <FrostedSurface width={104} height={34} borderRadius={17} className="fr-glass-pill-shell">
            <div className="fr-segmented" role="radiogroup" aria-label="Appearance" onKeyDown={onSegmentKeyDown}>
              <span
                className="fr-seg-thumb"
                style={{ transform: `translateX(${themeIndex * 100}%)` }}
                aria-hidden="true"
              />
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
          </FrostedSurface>

          <FrostedSurface width={34} height={34} borderRadius={17} tone={noteMode ? "blue" : "neutral"} className={`fr-glass-circle-shell ${noteMode ? "fr-glass-circle-shell--active" : ""}`}>
            <button type="button" className="fr-circle-btn" data-active={noteMode ? "true" : "false"} onClick={onToggleNoteMode} title="Note Mode (N) — Click anywhere on a frame to drop a review note" aria-label="Toggle Note Mode">
              <NoteModeIcon />
            </button>
          </FrostedSurface>

          <FrostedSurface width={34} height={34} borderRadius={17} tone={interactive ? "blue" : "neutral"} className={`fr-glass-circle-shell ${interactive ? "fr-glass-circle-shell--active" : ""}`}>
            <button type="button" className="fr-circle-btn" data-active={interactive ? "true" : "false"} onClick={onToggleInteractive} title="Interact Mode (I) — Off by default so dragging pans" aria-label="Toggle Interact Mode">
              <InteractModeIcon />
            </button>
          </FrostedSurface>
        </div>

        <ZoomMenuControl
          zoomStore={zoomStore}
          onZoomIn={onZoomIn}
          onZoomOut={onZoomOut}
          onZoomReset={onZoomReset}
          onZoomToFit={onZoomToFit}
        />

        <FrostedSurface width={34} height={34} borderRadius={17} className="fr-glass-circle-shell">
          <button type="button" className="fr-circle-btn" onClick={onZoomToFit} title="Zoom to Fit (⌘1)" aria-label="Zoom to Fit">
            <FitToolbarIcon />
          </button>
        </FrostedSurface>
      </div>
    </header>
  );
}
