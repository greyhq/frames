import "virtual:frames-project.css";
import "./canvas.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pages, project } from "virtual:frames-manifest";
import { FramesApp } from "./frames-app.tsx";

const rootEl = document.getElementById("frames-root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <FramesApp project={project} pages={pages} />
    </StrictMode>,
  );
}
