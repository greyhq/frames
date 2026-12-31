import type { ReactElement } from "react";
import type { PageCompileError, ProjectInfo } from "../types.ts";
import { FrostedSurface } from "../chrome/frosted-surface.tsx";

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

export function CompileErrorOverlay({
  error,
}: {
  error: PageCompileError;
}): ReactElement {
  return (
    <div className="fr-empty">
      <FrostedSurface
        variant="panel"
        width={620}
        borderRadius={22}
        className="fr-empty-glass"
      >
        <div className="fr-compile-error-card">
          <div className="fr-compile-error-head">
            <span className="fr-compile-error-pill">Compile Error</span>
            <code className="fr-compile-error-file">
              {error.file}
              {error.line
                ? `:${error.line}${error.column ? `:${error.column}` : ""}`
                : ""}
            </code>
          </div>
          <p className="fr-compile-error-msg">{error.message}</p>
          {error.frame ? (
            <pre className="fr-compile-error-frame">{error.frame}</pre>
          ) : null}
          <p className="fr-compile-error-hint">
            Save a fix to recover automatically — other pages remain available in the switcher.
          </p>
        </div>
      </FrostedSurface>
    </div>
  );
}

export function EmptyCanvasOverlay({
  project,
}: {
  project: ProjectInfo;
}): ReactElement {
  return (
    <div className="fr-empty">
      <FrostedSurface
        variant="panel"
        width={520}
        borderRadius={22}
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
      </FrostedSurface>
    </div>
  );
}
