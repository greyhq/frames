declare module "virtual:frames-manifest" {
  import type { ComponentType, ReactNode } from "react";
  import type { DiscoveredPage, ProjectInfo } from "./types.ts";
  export const project: ProjectInfo;
  export const pages: DiscoveredPage[];
  export const Providers: ComponentType<{ children: ReactNode }> | null;
}

declare module "virtual:frames-project.css" {}
