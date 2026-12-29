import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DiscoveredPage,
  FrameDefinition,
  FrameThemeMode,
  ProjectInfo,
} from "./types.ts";
import { FrameCard } from "./FrameCard.tsx";
import { InfiniteStage } from "./InfiniteStage.tsx";
import type { InfiniteStageHandle } from "./InfiniteStage.tsx";

interface FramesAppProps {
  project: ProjectInfo;
  pages: DiscoveredPage[];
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
    render: () => <Button variant="raised" tone="primary">Get started</Button>,
  },
];`;

export function FramesApp({ project, pages }: FramesAppProps) {
  const stageRef = useRef<InfiniteStageHandle | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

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
    return "light";
  });

  const [menuOpen, setMenuOpen] = useState(false);

  // Keep selectedPageId valid when files are added/removed via HMR.
  const activePage = useMemo(() => {
    if (pages.length === 0) {
      return null;
    }
    return pages.find((p) => p.id === selectedPageId) ?? pages[0]!;
  }, [pages, selectedPageId]);

  useEffect(() => {
    if (activePage) {
      window.localStorage.setItem(`frames:page:${project.root}`, activePage.id);
    }
  }, [activePage, project.root]);

  useEffect(() => {
    window.localStorage.setItem(`frames:theme:${project.root}`, themeMode);
  }, [themeMode, project.root]);

  // Close page popover on outside click.
  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

  // Keyboard shortcuts + native macOS menu bar bridge (`window.__frames`).
  useEffect(() => {
    const cycleTheme = () => {
      setThemeMode((prev) =>
        prev === "light" ? "dark" : prev === "dark" ? "both" : "light",
      );
    };

    window.__frames = {
      zoomIn: () => stageRef.current?.zoomIn(),
      zoomOut: () => stageRef.current?.zoomOut(),
      zoomReset: () => stageRef.current?.zoomReset(),
      zoomToFit: () => stageRef.current?.zoomToFit(),
      cycleTheme,
      setTheme: (mode) => setThemeMode(mode),
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key === "=") {
        event.preventDefault();
        stageRef.current?.zoomIn();
      } else if ((event.metaKey || event.ctrlKey) && event.key === "-") {
        event.preventDefault();
        stageRef.current?.zoomOut();
      } else if ((event.metaKey || event.ctrlKey) && event.key === "0") {
        event.preventDefault();
        stageRef.current?.zoomReset();
      } else if ((event.metaKey || event.ctrlKey) && event.key === "1") {
        event.preventDefault();
        stageRef.current?.zoomToFit();
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "a"
      ) {
        event.preventDefault();
        cycleTheme();
      } else if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      delete window.__frames;
    };
  }, []);

  const activeFrames = useMemo(
    () => (activePage ? normalizeFrames(activePage) : []),
    [activePage],
  );

  // Group pages by subfolder for clean navigation.
  const groupedPages = useMemo(() => {
    const groups = new Map<string, DiscoveredPage[]>();
    for (const page of pages) {
      const key = page.folder || "";
      const list = groups.get(key) ?? [];
      list.push(page);
      groups.set(key, list);
    }
    return [...groups.entries()];
  }, [pages]);

  const canvasTone = themeMode === "dark" ? "dark" : "light";

  return (
    <div className="fr-shell" data-canvas-tone={canvasTone}>
      <div className="fr-hud">
        <div className="fr-pill">
          <span className="fr-project-name">{project.name}</span>
          <span className="fr-divider" />
          <div className="fr-menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="fr-btn fr-page-trigger"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
            >
              <span>
                {activePage ? getPageTitle(activePage) : "No explorations"}
              </span>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <path
                  d="M2.25 3.75L5 6.5L7.75 3.75"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            {menuOpen ? (
              <div className="fr-popover">
                {pages.length === 0 ? (
                  <div className="fr-popover-group">
                    Add .tsx files to .frames/
                  </div>
                ) : (
                  groupedPages.map(([folder, items]) => (
                    <div key={folder || "__root"}>
                      {folder ? (
                        <div className="fr-popover-group">{folder}</div>
                      ) : null}
                      {items.map((page) => {
                        const count = normalizeFrames(page).length;
                        const isActive = activePage?.id === page.id;
                        return (
                          <button
                            key={page.id}
                            type="button"
                            className="fr-popover-item"
                            data-active={isActive ? "true" : "false"}
                            onClick={() => {
                              setSelectedPageId(page.id);
                              setMenuOpen(false);
                            }}
                          >
                            <span>{getPageTitle(page)}</span>
                            <span className="fr-popover-count">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </div>
        </div>

        <div className="fr-pill">
          <button
            type="button"
            className="fr-btn"
            data-active={themeMode === "light" ? "true" : "false"}
            onClick={() => setThemeMode("light")}
          >
            Light
          </button>
          <button
            type="button"
            className="fr-btn"
            data-active={themeMode === "dark" ? "true" : "false"}
            onClick={() => setThemeMode("dark")}
          >
            Dark
          </button>
          <button
            type="button"
            className="fr-btn"
            data-active={themeMode === "both" ? "true" : "false"}
            onClick={() => setThemeMode("both")}
          >
            Both
          </button>
          <span className="fr-divider" />
          <button
            type="button"
            className="fr-btn fr-btn-mono"
            onClick={() => stageRef.current?.zoomReset()}
            title="Reset zoom to 100% (⌘0)"
          >
            <span ref={zoomLabelRef}>100%</span>
          </button>
          <button
            type="button"
            className="fr-btn"
            onClick={() => stageRef.current?.zoomToFit()}
            title="Zoom to fit all frames (⌘1)"
          >
            Fit
          </button>
        </div>
      </div>

      {activePage && activeFrames.length > 0 ? (
        <InfiniteStage
          ref={stageRef}
          pageKey={`${activePage.id}:${themeMode}`}
          zoomLabelRef={zoomLabelRef}
        >
          <div className="fr-board-grid">
            {themeMode === "light" || themeMode === "both" ? (
              <div className="fr-board-row">
                {activeFrames.map((frame) => (
                  <FrameCard
                    key={`${frame.id}-light`}
                    frame={frame}
                    appearance={frame.theme ?? "light"}
                    rootClassName={project.rootClassName}
                    showAppearanceBadge={themeMode === "both"}
                  />
                ))}
              </div>
            ) : null}

            {themeMode === "dark" || themeMode === "both" ? (
              <div className="fr-board-row">
                {activeFrames.map((frame) => (
                  <FrameCard
                    key={`${frame.id}-dark`}
                    frame={frame}
                    appearance={frame.theme ?? "dark"}
                    rootClassName={project.rootClassName}
                    showAppearanceBadge={themeMode === "both"}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </InfiniteStage>
      ) : (
        <div className="fr-empty">
          <div className="fr-empty-card">
            <h2>Ready for explorations in {project.name}</h2>
            <p>
              Drop any <code>.tsx</code> file into <code>{project.framesDir}</code>{" "}
              using your project’s real components. New files appear automatically.
            </p>
            <pre className="fr-empty-code">{SAMPLE_SNIPPET}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
