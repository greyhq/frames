declare module "virtual:frames-manifest" {
  import type { ComponentType, ReactNode } from "react";
  import type {
    DiscoveredPage,
    FramesPageModule,
    PageCompileError,
    ProjectInfo,
  } from "./types.ts";
  export const project: ProjectInfo;
  export const pages: DiscoveredPage[];
  export const pageSpecs: Array<{
    id: string;
    relPath: string;
    folder: string;
    fallbackTitle: string;
    mtimeMs: number;
    importUrl: string;
  }>;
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
}

declare module "virtual:frames-project.css" {}
