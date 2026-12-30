import "virtual:frames-project.css";
import "./styles/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import * as manifest from "virtual:frames-manifest";
import { CaptureView } from "./app/capture-view.tsx";

const rootEl = document.getElementById("frames-root");
if (rootEl) {
  const params = new URLSearchParams(window.location.search);
  const pageId = params.get("page") ?? "";
  const frameId = params.get("frame") ?? "";
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  const strict = params.get("strict") !== "0";
  createRoot(rootEl).render(
    <StrictMode>
      <CaptureView
        project={manifest.project}
        pages={manifest.pages}
        Providers={manifest.Providers}
        pageId={pageId}
        frameId={frameId}
        theme={theme}
        strict={strict}
      />
    </StrictMode>,
  );
}
