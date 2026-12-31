import type { CSSProperties, ReactElement, ReactNode } from "react";

export interface FrostedSurfaceProps {
  children?: ReactNode;
  variant?: "pill" | "panel";
  tone?: "neutral" | "blue" | "amber";
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * Pure GPU-composited frosted glass surface (`backdrop-filter` + specular rim).
 * Runs entirely on the compositor thread with zero JS/DOM overhead.
 */
export function FrostedSurface({
  children,
  variant = "pill",
  tone = "neutral",
  width,
  height,
  borderRadius = 17,
  className = "",
  style,
}: FrostedSurfaceProps): ReactElement {
  return (
    <div
      className={`fr-frosted ${className}`.trim()}
      data-variant={variant}
      data-tone={tone}
      style={{
        width,
        height,
        borderRadius,
        ...style,
      }}
    >
      {children}
    </div>
  );
}
