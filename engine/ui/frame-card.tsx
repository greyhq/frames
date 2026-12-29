import { Component } from "react";
import type { ErrorInfo, ReactElement, ReactNode } from "react";
import type { FrameDefinition } from "./types.ts";

interface ErrorBoundaryState {
  error: Error | null;
}

class FrameErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Rendered inline inside the frame surface.
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="fr-frame-error">
          <strong>Frame render error</strong>
          {"\n\n"}
          {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

interface FrameCardProps {
  frame: FrameDefinition;
  appearance: "light" | "dark";
  rootClassName: string;
  showAppearanceBadge: boolean;
}

export function FrameCard({
  frame,
  appearance,
  rootClassName,
  showAppearanceBadge,
}: FrameCardProps): ReactElement {
  const width = frame.width ?? 1280;
  const heightLabel = frame.height ? `${width} × ${frame.height}` : `${width}px`;
  const surfaceClasses = [
    "fr-frame-surface",
    rootClassName,
    appearance === "dark" ? "dark" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className="fr-frame" data-frame-id={frame.id}>
      <header className="fr-frame-header">
        <span className="fr-frame-title">{frame.title}</span>
        <span className="fr-frame-meta">
          {showAppearanceBadge ? (
            <span>{appearance === "dark" ? "Dark" : "Light"}</span>
          ) : null}
          <span>{heightLabel}</span>
        </span>
      </header>

      <div
        className={surfaceClasses}
        style={{
          width: `${width}px`,
          height: frame.height ? `${frame.height}px` : undefined,
          padding: frame.padding ? `${frame.padding}px` : undefined,
        }}
      >
        <FrameErrorBoundary key={`${frame.id}-${appearance}`}>
          {frame.render()}
        </FrameErrorBoundary>
      </div>

      {frame.note ? <p className="fr-frame-note">{frame.note}</p> : null}
    </section>
  );
}
