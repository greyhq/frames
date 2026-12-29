declare module "virtual:frames-manifest" {
  import type { DiscoveredPage, ProjectInfo } from "./types.ts";
  export const project: ProjectInfo;
  export const pages: DiscoveredPage[];
}

declare module "virtual:frames-project.css" {}
