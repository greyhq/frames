import "virtual:frames-project.css";
import "./canvas.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import * as manifest from "virtual:frames-manifest";
import { FramesApp } from "./frames-app.tsx";

const rootEl = document.getElementById("frames-root");
const root = rootEl ? createRoot(rootEl) : null;

function render(mod: typeof manifest): void {
  root?.render(
    <StrictMode>
      <FramesApp
        project={mod.project}
        pages={mod.pages}
        Providers={mod.Providers}
      />
    </StrictMode>,
  );
}

render(manifest);

if (import.meta.hot) {
  import.meta.hot.accept("virtual:frames-manifest", (next) => {
    if (next && "project" in next && Array.isArray(next.pages)) {
      render(next as unknown as typeof manifest);
    }
  });
}
