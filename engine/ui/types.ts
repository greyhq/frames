import type { ReactNode } from "react";

export type FrameThemeMode = "light" | "dark" | "both";

export interface FrameDefinition {
  /** Stable identifier within the page. */
  id: string;
  /** Short label rendered above the frame. */
  title: string;
  /** Optional section label to organize frames into labeled canvas rows. */
  group?: string;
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
  /** Optional fixed number of frames per row (defaults to automatic width-based wrapping). */
  columns?: number;
  /** Ordered list of frames laid out on this canvas page. */
  frames?: FrameDefinition[];
  /** Alias for `frames` for ergonomics (`export const boards = [...]`). */
  boards?: FrameDefinition[];
  /** Optional default export component rendered as a single 1280px frame. */
  default?: () => ReactNode;
}

export interface PageCompileError {
  file: string;
  message: string;
  line?: number;
  column?: number;
  frame?: string;
  plugin?: string;
}

export interface DiscoveredPage {
  id: string;
  relPath: string;
  folder: string;
  fallbackTitle: string;
  staticTitle?: string | null;
  staticFrameCount?: number;
  loaded?: boolean;
  mtimeMs: number;
  module: FramesPageModule;
  compileError?: PageCompileError | null;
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
  mtimeMs: number;
  frameCount: number;
  frames: Array<{
    id: string;
    title: string;
    width: number;
    height: number | null;
  }>;
}

export interface SafeInsets {
  top: number;
  leading: number;
  bottom: number;
  trailing: number;
}

export interface ViewportSnapshot {
  x: number;
  y: number;
  zoom: number;
}

export interface LiveActivityEntry {
  id: string;
  pageId?: string;
  frameId?: string;
  blockId?: string;
  scope?: "page" | "frame";
  label?: string;
  status: "editing" | "updated";
  updatedAt: number;
  expiresAt: number;
}

export interface UpdateStatusPayload {
  status: "available" | "downloading";
  latestVersion: string;
  releaseUrl?: string;
  error?: string;
}

export interface FramesDesktopAPI {
  isDesktop: boolean;
  platform: string;
  openProjectDialog: () => Promise<string | null>;
  revealFramesFolder: () => Promise<void>;
  openProjectPath: (dirPath: string) => Promise<void>;
  checkForUpdates: () => Promise<unknown>;
  installUpdate: () => Promise<unknown>;
  copyFramePng: (opts: {
    pageId: string;
    frameId: string;
    theme: "light" | "dark";
  }) => Promise<{ ok: boolean; width?: number; height?: number; error?: string }>;
  copyText: (text: string) => Promise<{ ok: boolean }>;
  setThemeTone: (tone: "light" | "dark") => void;
  onCommand: (listener: (command: string) => void) => () => void;
  onUpdateStatus: (listener: (payload: UpdateStatusPayload) => void) => () => void;
}

export interface FramesBridge {
  setTheme: (mode: FrameThemeMode) => void;
  cycleTheme: () => void;
  selectPage: (pageId: string) => void;
  setInteractive: (enabled: boolean) => void;
  setSafeInsets: (insets: SafeInsets) => void;
  getSafeInsets: () => SafeInsets;
  zoomBy: (factor: number, clientX: number, clientY: number) => void;
  zoomTo: (
    targetZoom: number,
    clientX?: number,
    clientY?: number,
    animated?: boolean,
  ) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  zoomToFit: (animated?: boolean) => void;
  panBy: (dx: number, dy: number) => void;
  getViewport: () => ViewportSnapshot;
}

declare global {
  interface Window {
    __frames?: FramesBridge;
    framesDesktop?: FramesDesktopAPI;
  }
}
