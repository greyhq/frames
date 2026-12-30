import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, RefObject } from "react";
import type {
  FrameThemeMode,
  SerializedPageSummary,
  UpdateStatusPayload,
} from "./types.ts";
import GlassSurface, { GlassGroup, GlassLens } from "./glass-surface.tsx";
import { GlassSelect } from "./glass-select.tsx";
import type { GlassSelectEntry } from "./glass-select.tsx";

export interface ZoomStore {
  getSnapshot: () => number;
  subscribe: (listener: () => void) => () => void;
  set: (percent: number) => void;
}

const THEME_MODES: readonly FrameThemeMode[] = ["light", "dark", "both"];

function SunIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle
        cx="8"
        cy="8"
        r="2.8"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path
        d="M8 1.8V3.2M8 12.8V14.2M1.8 8H3.2M12.8 8H14.2M3.6 3.6L4.6 4.6M11.4 11.4L12.4 12.4M12.4 3.6L11.4 4.6M4.6 11.4L3.6 12.4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M12.8 9.9A5.2 5.2 0 0 1 6.1 3.2 5.5 5.5 0 1 0 12.8 9.9Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ContrastIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle
        cx="8"
        cy="8"
        r="5.3"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path d="M8 2.7A5.3 5.3 0 0 1 8 13.3V2.7Z" fill="currentColor" />
    </svg>
  );
}

function PageIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="1.75"
        y="3"
        width="5.25"
        height="10"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <rect
        x="9"
        y="3"
        width="5.25"
        height="10"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

function FinderIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.2 4.4A1.4 1.4 0 0 1 3.6 3h2.8l1.2 1.4h4.8a1.4 1.4 0 0 1 1.4 1.4v5.8a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V4.4Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M6.4 9.8 9.8 6.4M7.2 6.4h2.6V9"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function OpenProjectIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.2 4.4A1.4 1.4 0 0 1 3.6 3h2.8l1.2 1.4h4.8a1.4 1.4 0 0 1 1.4 1.4v5.8a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V4.4Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UpdateIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M13 8a5 5 0 1 1-1.35-3.42"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M12.2 2.4v2.5H9.7"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ZoomInIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M10.5 10.5 13.6 13.6M7.2 5.2v4M5.2 7.2h4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ZoomOutIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M10.5 10.5 13.6 13.6M5.2 7.2h4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ActualSizeIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="2.2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" />
    </svg>
  );
}

function FitViewIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.8 5.6V3.6a.8.8 0 0 1 .8-.8h2M10.4 2.8h2a.8.8 0 0 1 .8.8v2M13.2 10.4v2a.8.8 0 0 1-.8.8h-2M5.6 13.2h-2a.8.8 0 0 1-.8-.8v-2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SelectChevrons(): ReactElement {
  return (
    <svg
      className="fr-title-chevron"
      width="10"
      height="13"
      viewBox="0 0 11 15"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path
        d="m1.8 5.2 3.7-3.5 3.7 3.5M1.8 9.8l3.7 3.5 3.7-3.5"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ZoomMenuControl({
  zoomStore,
  backdropRef,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onZoomToFit,
}: {
  zoomStore: ZoomStore;
  backdropRef: RefObject<HTMLElement | null>;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomToFit: () => void;
}): ReactElement {
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomPercent = useSyncExternalStore(
    zoomStore.subscribe,
    zoomStore.getSnapshot,
  );
  const isActualSize = zoomPercent === 100;

  const zoomEntries = useMemo<GlassSelectEntry[]>(
    () => [
      {
        kind: "item",
        id: "zoom-in",
        label: "Zoom In",
        icon: <ZoomInIcon />,
        shortcut: "⌘+",
        onSelect: onZoomIn,
      },
      {
        kind: "item",
        id: "zoom-out",
        label: "Zoom Out",
        icon: <ZoomOutIcon />,
        shortcut: "⌘-",
        onSelect: onZoomOut,
      },
      { kind: "separator", id: "sep-zoom" },
      {
        kind: "item",
        id: "zoom-reset",
        label: "Actual Size (100%)",
        icon: <ActualSizeIcon />,
        shortcut: "⌘0",
        selected: isActualSize,
        onSelect: onZoomReset,
      },
      {
        kind: "item",
        id: "zoom-fit",
        label: "Zoom to Fit",
        icon: <FitViewIcon />,
        shortcut: "⌘1",
        onSelect: onZoomToFit,
      },
    ],
    [isActualSize, onZoomIn, onZoomOut, onZoomReset, onZoomToFit],
  );

  return (
    <GlassSelect
      align="right"
      role="menu"
      triggerClassName="fr-zoom-btn"
      triggerAriaLabel="Zoom controls"
      triggerTitle="Zoom Controls"
      triggerWidth={74}
      menuWidth={232}
      merge={20}
      menuOffsetY={42}
      open={zoomMenuOpen}
      onOpenChange={setZoomMenuOpen}
      backdropRef={backdropRef}
      entries={zoomEntries}
      triggerLabel={
        <span className="fr-zoom-trigger-content">
          <span className="fr-zoom-num">{zoomPercent}%</span>
          <SelectChevrons />
        </span>
      }
    />
  );
}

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

export function DesktopChrome({
  projectName,
  activePageTitle,
  activePageId,
  pages,
  editingPageIds,
  pageMenuOpen,
  themeMode,
  interactive,
  noteMode,
  feedbackCount,
  feedbackCopied,
  zoomStore,
  updateStatus,
  backdropRef,
  onSetPageMenuOpen,
  onSelectPage,
  onChangeTheme,
  onToggleInteractive,
  onToggleNoteMode,
  onCopyFeedback,
  onClearFeedback,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onZoomToFit,
  onOpenProject,
  onRevealFrames,
  onCheckForUpdates,
  onInstallUpdate,
}: DesktopChromeProps): ReactElement {
  const isMacDesktop =
    typeof window !== "undefined" &&
    window.framesDesktop?.isDesktop === true &&
    window.framesDesktop?.platform === "darwin";

  const titleSizerRef = useRef<HTMLSpanElement | null>(null);
  const [titleWidth, setTitleWidth] = useState(196);

  const themeIndex = Math.max(0, THEME_MODES.indexOf(themeMode));

  // Measure exact intrinsic width of the title pill for smooth Liquid Glass Select morphing.
  useLayoutEffect(() => {
    const node = titleSizerRef.current;
    if (!node) return;
    const measured = Math.ceil(node.getBoundingClientRect().width);
    setTitleWidth(Math.max(108, Math.min(284, measured + 44)));
  }, [activePageTitle]);

  useEffect(() => {
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (cancelled || !titleSizerRef.current) return;
      const measured = Math.ceil(
        titleSizerRef.current.getBoundingClientRect().width,
      );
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
      list.push({
        kind: "section",
        id: `sec-${folder || "root"}`,
        label: folder || projectName,
      });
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
      if (list.length > 0) {
        list.push({ kind: "separator", id: "sep-desktop" });
      }
      list.push(
        {
          kind: "item",
          id: "reveal-frames",
          label: "Reveal .frames in Finder",
          icon: <FinderIcon />,
          shortcut: "⇧⌘R",
          onSelect: onRevealFrames,
        },
        {
          kind: "item",
          id: "open-project",
          label: "Open Project…",
          icon: <OpenProjectIcon />,
          shortcut: "⌘O",
          onSelect: onOpenProject,
        },
        {
          kind: "item",
          id: "check-updates",
          label: "Check for Updates…",
          icon: <UpdateIcon />,
          onSelect: onCheckForUpdates,
        },
      );
    }
    return list;
  }, [
    activePageId,
    editingPageIds,
    onCheckForUpdates,
    onOpenProject,
    onRevealFrames,
    onSelectPage,
    pages,
    projectName,
  ]);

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
    const buttons = event.currentTarget.querySelectorAll("button");
    buttons[nextIdx]?.focus();
  };

  return (
    <header
      className="fr-topbar"
      data-mac-desktop={isMacDesktop ? "true" : "false"}
    >
      {/* Hidden text width sizer for exact title pill width */}
      <span ref={titleSizerRef} className="fr-title-sizer" aria-hidden="true">
        {activePageTitle}
      </span>

      {/* Left Liquid Glass Morphing Select (Page Switcher) */}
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

      {/* Right Toolbar Controls: Segmented Control + Interact + Morphing Zoom Menu + Fit */}
      <div className="fr-topbar-right">
        <GlassGroup
          merge={0}
          frost={10}
          refraction={1}
          depth={18}
          shine={1}
          shadow={0.55}
          backdrop={backdropRef}
          className="fr-toolbar-glass-group"
        >
          {feedbackCount > 0 ? (
            <GlassSurface
              width="auto"
              height={34}
              borderRadius={17}
              tint="#f59e0b"
              tintOpacity={0.55}
              adaptive={false}
              elasticity={0.75}
              intro={false}
              className="fr-glass-pill-shell"
            >
              <div className="fr-feedback-pill">
                <button
                  type="button"
                  className="fr-feedback-copy-btn"
                  onClick={onCopyFeedback}
                  title="Copy structured notes for your coding agent"
                >
                  <span>
                    {feedbackCopied
                      ? "Copied"
                      : `Copy feedback (${feedbackCount})`}
                  </span>
                </button>
                <button
                  type="button"
                  className="fr-feedback-clear-btn"
                  onClick={onClearFeedback}
                  title="Clear notes on this page"
                  aria-label="Clear notes on this page"
                >
                  <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                    <path
                      d="M3 3L9 9M9 3L3 9"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </div>
            </GlassSurface>
          ) : null}

          {updateStatus ? (
            <GlassSurface
              width="auto"
              height={34}
              borderRadius={17}
              tint="auto"
              tintOpacity={0.34}
              elasticity={0.8}
              intro={false}
              className="fr-glass-pill-shell"
            >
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

          <GlassSurface
            width={104}
            height={34}
            borderRadius={17}
            tint="auto"
            tintOpacity={0.34}
            elasticity={0.5}
            interactive={false}
            intro={false}
            className="fr-glass-pill-shell"
          >
            <div
              className="fr-segmented"
              role="radiogroup"
              aria-label="Appearance"
              onKeyDown={onSegmentKeyDown}
            >
              <button
                type="button"
                role="radio"
                aria-checked={themeMode === "light"}
                tabIndex={themeMode === "light" ? 0 : -1}
                className="fr-seg-btn"
                data-active={themeMode === "light" ? "true" : "false"}
                onClick={() => onChangeTheme("light")}
                title="Light (⇧⌘A)"
                aria-label="Light mode"
              >
                <SunIcon />
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={themeMode === "dark"}
                tabIndex={themeMode === "dark" ? 0 : -1}
                className="fr-seg-btn"
                data-active={themeMode === "dark" ? "true" : "false"}
                onClick={() => onChangeTheme("dark")}
                title="Dark (⇧⌘A)"
                aria-label="Dark mode"
              >
                <MoonIcon />
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={themeMode === "both"}
                tabIndex={themeMode === "both" ? 0 : -1}
                className="fr-seg-btn"
                data-active={themeMode === "both" ? "true" : "false"}
                onClick={() => onChangeTheme("both")}
                title="Both Light & Dark (⇧⌘A)"
                aria-label="Both Light and Dark"
              >
                <ContrastIcon />
              </button>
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
                <span className="fr-seg-lens-item">
                  <SunIcon />
                </span>
                <span className="fr-seg-lens-item">
                  <MoonIcon />
                </span>
                <span className="fr-seg-lens-item">
                  <ContrastIcon />
                </span>
              </div>
            </GlassLens>
          </GlassSurface>

          <GlassSurface
            width={34}
            height={34}
            borderRadius={17}
            tint={noteMode ? "#007aff" : "auto"}
            tintOpacity={noteMode ? 0.78 : 0.34}
            elasticity={0.9}
            intro={false}
            className={`fr-glass-circle-shell ${noteMode ? "fr-glass-circle-shell--active" : ""}`}
          >
            <button
              type="button"
              className="fr-circle-btn"
              data-active={noteMode ? "true" : "false"}
              onClick={onToggleNoteMode}
              title="Note Mode (N) — Click anywhere on a frame to drop a review note"
              aria-label="Toggle Note Mode"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path
                  d="M3.2 3.6C3.2 2.94 3.74 2.4 4.4 2.4H11.6C12.26 2.4 12.8 2.94 12.8 3.6V9.6C12.8 10.26 12.26 10.8 11.6 10.8H6.6L3.6 13.4V10.8H4.4C3.74 10.8 3.2 10.26 3.2 9.6V3.6Z"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </GlassSurface>

          <GlassSurface
            width={34}
            height={34}
            borderRadius={17}
            tint={interactive ? "#007aff" : "auto"}
            tintOpacity={interactive ? 0.78 : 0.34}
            elasticity={0.9}
            intro={false}
            className={`fr-glass-circle-shell ${interactive ? "fr-glass-circle-shell--active" : ""}`}
          >
            <button
              type="button"
              className="fr-circle-btn"
              data-active={interactive ? "true" : "false"}
              onClick={onToggleInteractive}
              title="Interact Mode (I) — Off by default so dragging pans"
              aria-label="Toggle Interact Mode"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4.2 2.4L12.6 8.2L8.6 9.1L6.4 13.2L4.2 2.4Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </GlassSurface>
        </GlassGroup>

        {/* Liquid Glass Morphing Zoom Menu (isolated zoomStore subscriber) */}
        <ZoomMenuControl
          zoomStore={zoomStore}
          backdropRef={backdropRef}
          onZoomIn={onZoomIn}
          onZoomOut={onZoomOut}
          onZoomReset={onZoomReset}
          onZoomToFit={onZoomToFit}
        />

        <GlassSurface
          width={34}
          height={34}
          borderRadius={17}
          tint="auto"
          tintOpacity={0.34}
          frost={10}
          refraction={1}
          depth={18}
          shine={1}
          shadow={0.55}
          elasticity={0.9}
          intro={false}
          backdrop={backdropRef}
          className="fr-glass-circle-shell"
        >
          <button
            type="button"
            className="fr-circle-btn"
            onClick={onZoomToFit}
            title="Zoom to Fit (⌘1)"
            aria-label="Zoom to Fit"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.5 6V3.5C2.5 2.95 2.95 2.5 3.5 2.5H6M10 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V6M13.5 10V12.5C13.5 13.05 13.05 13.5 12.5 13.5H10M6 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V10"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </GlassSurface>
      </div>
    </header>
  );
}
