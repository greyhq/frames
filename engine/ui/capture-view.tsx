import type { ComponentType, ReactElement, ReactNode } from "react";
import type { DiscoveredPage, FrameDefinition, ProjectInfo } from "./types.ts";
import { FrameCard, FrameErrorBoundary } from "./frame-card.tsx";
import { layoutFrameRows } from "./layout.ts";

interface CaptureViewProps {
  project: ProjectInfo;
  pages: DiscoveredPage[];
  Providers?: ComponentType<{ children: ReactNode }> | null;
  pageId: string;
  frameId: string;
  theme: "light" | "dark";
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

/**
 * Lightweight headless capture root for `frames screenshot` — skips DesktopChrome,
 * WebGL2 GlassSurface, motion/react, and InfiniteStage completely.
 */
export function CaptureView({
  project,
  pages,
  Providers = null,
  pageId,
  frameId,
  theme,
}: CaptureViewProps): ReactElement {
  const targetPage =
    pages.find((p) => p.id === pageId) ?? pages[0] ?? null;

  if (targetPage?.compileError) {
    return (
      <div
        className="fr-frame-error"
        data-error-kind="compile-error"
        data-error-json={JSON.stringify(targetPage.compileError)}
      >
        {targetPage.compileError.message}
      </div>
    );
  }

  const list = targetPage ? normalizeFrames(targetPage) : [];
  const targetFrame = frameId
    ? list.find((f) => f.id === frameId) ?? null
    : null;

  if (frameId && !targetFrame) {
    const payload = {
      error: `Frame "${frameId}" not found on page "${targetPage?.id ?? pageId}"`,
      page: targetPage?.id ?? pageId,
      availableFrames: list.map((f) => f.id),
    };
    return (
      <div
        className="fr-frame-error"
        data-error-kind="frame-not-found"
        data-error-json={JSON.stringify(payload)}
      >
        {payload.error}
      </div>
    );
  }

  if (targetFrame) {
    const width = targetFrame.width ?? 1280;
    const surfaceClasses = [
      "fr-frame-surface",
      project.rootClassName,
      theme === "dark" ? "dark" : "",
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
          <FrameErrorBoundary key={`${targetFrame.id}-${theme}`}>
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
      data-canvas-tone={theme}
      style={{
        padding: 48,
        backgroundColor: theme === "dark" ? "#0b0b0d" : "#dcdce1",
      }}
    >
      <div className="fr-board-grid">
        {captureGroups.map((group) => (
          <div key={group.key} className="fr-board-group">
            {group.groupLabel ? (
              <div className="fr-board-group-header">
                <span className="fr-board-group-title">{group.groupLabel}</span>
              </div>
            ) : null}
            <div className="fr-board-group-rows">
              {group.rows.map((row, rowIdx) => (
                <div key={`${group.key}-${rowIdx}`} className="fr-board-row">
                  {row.map((frame) => (
                    <FrameCard
                      key={frame.id}
                      frame={frame}
                      appearance={frame.theme ?? theme}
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
