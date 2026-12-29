import type { ReactNode } from "react";

export type FrameThemeMode = "light" | "dark" | "both";
export type CanvasToolMode = "interact" | "hand";

export interface FrameDefinition {
  /** Stable identifier within the page. */
  id: string;
  /** Short label rendered above the frame. */
  title: string;
  /** Optional one-line note rendered below the frame. */
  note?: string;
  /** Frame viewport width in pixels (defaults to 1280). */
  width?: number;
  /** Optional fixed height in pixels; omit to hug content. */
  height?: number;
  /** Optional padding around the frame content in pixels. */
  padding?: number;
  /** Override page-level theme for this frame. */
  theme?: "light" | "dark";
  /** Render the live React UI for this frame. */
  render: () => ReactNode;
}

export interface FramesPageModule {
  /** Optional page title (defaults to filename). */
  title?: string;
  /** Optional default theme mode for this page. */
  defaultTheme?: FrameThemeMode;
  /** Ordered list of frames laid out side by side on this canvas page. */
  frames?: FrameDefinition[];
  /** Alias for `frames` for ergonomics (`export const boards = [...]`). */
  boards?: FrameDefinition[];
  /** Optional default export component rendered as a single 1280px frame. */
  default?: () => ReactNode;
}

export interface DiscoveredPage {
  id: string;
  relPath: string;
  folder: string;
  fallbackTitle: string;
  mtimeMs: number;
  module: FramesPageModule;
}

export interface ProjectInfo {
  name: string;
  root: string;
  framesDir: string;
  rootClassName: string;
  configFilePath: string | null;
}

export interface SerializedPageSummary {
  id: string;
  title: string;
  folder: string;
  relPath: string;
  frameCount: number;
  frames: Array<{
    id: string;
    title: string;
    width: number;
    height: number | null;
  }>;
}

export interface FramesBridge {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  zoomToFit: () => void;
  cycleTheme: () => void;
  setTheme: (mode: FrameThemeMode) => void;
  selectPage: (pageId: string) => void;
  setTool: (tool: CanvasToolMode) => void;
}

interface WebKitMessageHandler {
  postMessage: (body: unknown) => void;
}

declare global {
  interface Window {
    __frames?: FramesBridge;
    webkit?: {
      messageHandlers?: {
        frames?: WebKitMessageHandler;
      };
    };
  }
}
