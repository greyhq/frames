import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";
import type { DiscoveredPage, FrameDefinition, ProjectInfo } from "../types.ts";
import { FrameCard, FrameErrorBoundary } from "../canvas/frame-card.tsx";
import { layoutFrameRows } from "../canvas/layout.ts";
import {
  formatNamingSummary,
  validateBlockIds,
  validateFrameDefinitions,
  validatePageId,
} from "../canvas/validate.ts";
import type { NamingIssue } from "../canvas/validate.ts";

interface CaptureViewProps {
  project: ProjectInfo;
  pages: DiscoveredPage[];
  availablePageIds?: string[];
  Providers?: ComponentType<{ children: ReactNode }> | null;
  pageId: string;
  frameId: string;
  theme: "light" | "dark";
  strict?: boolean;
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
 * Lightweight headless capture root for `frames screenshot` and `frames inspect` —
 * skips DesktopChrome, WebGL2 GlassSurface, motion/react, and InfiniteStage completely.
 */
export function CaptureView({
  project,
  pages,
  availablePageIds,
  Providers = null,
  pageId,
  frameId,
  theme,
  strict = true,
}: CaptureViewProps): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [blockIssues, setBlockIssues] = useState<NamingIssue[]>([]);

  const targetPage = pageId
    ? pages.find((p) => p.id === pageId) ?? null
    : pages[0] ?? null;

  const list = targetPage && !targetPage.compileError ? normalizeFrames(targetPage) : [];
  const targetFrame = frameId
    ? list.find((f) => f.id === frameId) ?? null
    : null;

  const staticIssues: NamingIssue[] =
    strict && targetPage && !targetPage.compileError
      ? [
          ...validatePageId(targetPage.id),
          ...validateFrameDefinitions(list, targetPage.id),
        ]
      : [];

  useLayoutEffect(() => {
    if (!strict || !targetPage || targetPage.compileError || staticIssues.length > 0) {
      return;
    }
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const found: NamingIssue[] = [];
    const surfaces = Array.from(
      root.querySelectorAll<HTMLElement>(".fr-frame-surface"),
    );
    for (const surface of surfaces) {
      const fId =
        surface.dataset.frameId ||
        surface.closest<HTMLElement>("[data-frame-id]")?.dataset.frameId ||
        targetFrame?.id ||
        "default";
      const ids = Array.from(
        surface.querySelectorAll<HTMLElement>("[data-frame-block]"),
      ).map((el) => el.getAttribute("data-frame-block") ?? "");
      // Allow repeated inner block IDs when composing reusable components inside a frame;
      // only block on invalid non-kebab/empty data-frame-block attributes.
      found.push(
        ...validateBlockIds(ids, fId, targetPage.id).filter(
          (issue) => !issue.message.startsWith("Duplicate data-frame-block="),
        ),
      );
    }
    if (found.length > 0) {
      setBlockIssues(found);
    }
  }, [strict, targetPage, targetFrame?.id, staticIssues.length]);

  if (pageId && !targetPage) {
    const payload = {
      error: `Page "${pageId}" not found in .frames/`,
      page: pageId,
      availablePages: availablePageIds ?? pages.map((p) => p.id),
    };
    return (
      <div
        className="fr-frame-error"
        data-error-kind="page-not-found"
        data-error-json={JSON.stringify(payload)}
      >
        {payload.error}
      </div>
    );
  }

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

  if (frameId && !targetFrame) {
    const payload = {
      error: `Frame "${frameId}" not found on page "${targetPage?.id ?? pageId}"`,
      page: targetPage?.id ?? pageId,
      availableFrames: list.map((f) => f.id),
      ...(availablePageIds ? { availablePages: availablePageIds } : {}),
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

  const allNamingIssues = staticIssues.length > 0 ? staticIssues : blockIssues;
  if (strict && allNamingIssues.length > 0) {
    const summary = formatNamingSummary(allNamingIssues);
    return (
      <div
        className="fr-frame-error"
        data-error-kind="naming-error"
        data-error-json={JSON.stringify({
          error: summary,
          issues: allNamingIssues,
        })}
      >
        {summary}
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
        ref={rootRef}
        id="frames-capture-target"
        className="fr-capture-root"
        style={{ width: `${width}px` }}
      >
        <div
          className={surfaceClasses}
          data-frame-id={targetFrame.id}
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
      ref={rootRef}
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
