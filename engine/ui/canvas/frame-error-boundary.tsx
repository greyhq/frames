import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";

interface ErrorBoundaryState {
  error: Error | null;
}

export class FrameErrorBoundary extends Component<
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

export function measureRelativeRect(
  el: HTMLElement,
  container: HTMLElement,
): { left: number; top: number; width: number; height: number } {
  const er = el.getBoundingClientRect();
  const cr = container.getBoundingClientRect();
  const scaleX = container.offsetWidth > 0 ? cr.width / container.offsetWidth : 1;
  const scaleY = container.offsetHeight > 0 ? cr.height / container.offsetHeight : 1;
  const pad = 4;
  return {
    left: (er.left - cr.left) / scaleX - pad,
    top: (er.top - cr.top) / scaleY - pad,
    width: er.width / scaleX + pad * 2,
    height: er.height / scaleY + pad * 2,
  };
}
