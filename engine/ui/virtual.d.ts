declare module "virtual:frames-manifest" {
  import type { ComponentType, ReactNode } from "react";
  import type {
    DiscoveredPage,
    FramesPageModule,
    PageCompileError,
    ProjectInfo,
  } from "./types.ts";
  export interface VirtualPageSpec {
    id: string;
    relPath: string;
    folder: string;
    fallbackTitle: string;
    staticTitle: string | null;
    staticFrameCount: number;
    mtimeMs: number;
    importUrl: string;
  }
  export const project: ProjectInfo;
  export const pageSpecs: VirtualPageSpec[];
  export const providersSpec: {
    relPath: string;
    importUrl: string;
  } | null;
  export const Providers: ComponentType<{ children: ReactNode }> | null;
  export const providersError: PageCompileError | null;
  export function safeLoadModule(
    url: string,
    relPath: string,
  ): Promise<{
    module: FramesPageModule;
    compileError: PageCompileError | null;
  }>;
  export function loadPageSpec(spec: VirtualPageSpec): Promise<DiscoveredPage>;
}

declare module "virtual:frames-project.css" {}
