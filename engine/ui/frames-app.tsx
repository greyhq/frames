import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type {
  CanvasToolMode,
  DiscoveredPage,
  FrameDefinition,
  FrameThemeMode,
  ProjectInfo,
  SerializedPageSummary,
} from "./types.ts";
import { FrameCard } from "./frame-card.tsx";
import { InfiniteStage } from "./infinite-stage.tsx";
import type { InfiniteStageHandle } from "./infinite-stage.tsx";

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

function postNativeMessage(payload: Record<string, unknown>): void {
  window.webkit?.messageHandlers?.frames?.postMessage(payload);
}

function isNativeHost(): boolean {
  return Boolean(window.webkit?.messageHandlers?.frames);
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

export function FramesApp({ project, pages }: FramesAppProps): ReactElement {
  const stageRef = useRef<InfiniteStageHandle | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const nativeHosted = isNativeHost();

  // Headless capture mode for `frames screenshot`: renders one isolated frame cleanly at 0,0.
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
    return "light";
  });

  const [toolMode, setToolMode] = useState<CanvasToolMode>("interact");
  const [menuOpen, setMenuOpen] = useState(false);

  const activePage = useMemo(() => {
    if (pages.length === 0) {
      return null;
    }
    return pages.find((p) => p.id === selectedPageId) ?? pages[0]!;
  }, [pages, selectedPageId]);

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

  // Sync discovered pages + active state to the native SwiftUI shell.
  useEffect(() => {
    if (captureParams) {
      return;
    }
    postNativeMessage({
      type: "state",
      projectName: project.name,
      activePageId: activePage?.id ?? "",
      themeMode,
      toolMode,
      pages: pageSummaries,
    });
  }, [activePage, captureParams, pageSummaries, project.name, themeMode, toolMode]);

  useEffect(() => {
    if (activePage) {
      window.localStorage.setItem(`frames:page:${project.root}`, activePage.id);
    }
  }, [activePage, project.root]);

  useEffect(() => {
    window.localStorage.setItem(`frames:theme:${project.root}`, themeMode);
  }, [themeMode, project.root]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  const handleZoomPercentChange = useCallback((percent: number) => {
    postNativeMessage({ type: "zoom", percent });
  }, []);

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
      selectPage: (pageId) => setSelectedPageId(pageId),
      setTool: (tool) => setToolMode(tool),
    };

    const handleKeyDown = (event: KeyboardEvent) => {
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
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key.toLowerCase() === "h") {
          setToolMode("hand");
        } else if (event.key.toLowerCase() === "v") {
          setToolMode("interact");
        } else if (event.key === "Escape") {
          setMenuOpen(false);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      delete window.__frames;
    };
  }, []);

  const activeFrames = useMemo(
    () => (activePage ? normalizeFrames(activePage) : []),
    [activePage],
  );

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
            {targetFrame.render()}
          </div>
        </div>
      );
    }

    return (
      <div
        id="frames-capture-target"
        className="fr-capture-root"
        style={{
          padding: 48,
          backgroundColor: captureParams.theme === "dark" ? "#161618" : "#ececee",
        }}
      >
        <div className="fr-board-row">
          {list.map((frame) => (
            <FrameCard
              key={frame.id}
              frame={frame}
              appearance={frame.theme ?? captureParams.theme}
              rootClassName={project.rootClassName}
              showAppearanceBadge={false}
            />
          ))}
        </div>
      </div>
    );
  }

  const canvasTone = themeMode === "dark" ? "dark" : "light";

  return (
    <div className="fr-shell" data-canvas-tone={canvasTone}>
      {!nativeHosted ? (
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
              data-active={toolMode === "interact" ? "true" : "false"}
              onClick={() => setToolMode("interact")}
              title="Interact (V)"
            >
              Interact
            </button>
            <button
              type="button"
              className="fr-btn"
              data-active={toolMode === "hand" ? "true" : "false"}
              onClick={() => setToolMode("hand")}
              title="Hand pan (H)"
            >
              Hand
            </button>
            <span className="fr-divider" />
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
      ) : null}

      {activePage && activeFrames.length > 0 ? (
        <InfiniteStage
          ref={stageRef}
          pageKey={`${activePage.id}:${themeMode}`}
          toolMode={toolMode}
          zoomLabelRef={zoomLabelRef}
          onZoomPercentChange={handleZoomPercentChange}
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
