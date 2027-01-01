import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type {
  DiscoveredPage,
  FrameThemeMode,
  LiveActivityEntry,
  UpdateStatusPayload,
} from "../types.ts";
import type { InfiniteStageHandle } from "../canvas/stage-camera.ts";
import { pickMostRecentPage } from "./page-utils.ts";

interface FramesRuntimeOptions {
  projectRoot: string;
  pages: DiscoveredPage[];
  activePage: DiscoveredPage | null;
  hasActiveCanvas: boolean;
  disabled: boolean;
  stageHandleRef: RefObject<InfiniteStageHandle | null>;
  setSelectedPageId: (pageId: string) => void;
  themeMode: FrameThemeMode;
  setThemeMode: React.Dispatch<React.SetStateAction<FrameThemeMode>>;
  setInteractive: React.Dispatch<React.SetStateAction<boolean>>;
  setNoteMode: React.Dispatch<React.SetStateAction<boolean>>;
  setPageMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useFramesRuntime({
  projectRoot,
  pages,
  activePage,
  hasActiveCanvas,
  disabled,
  stageHandleRef,
  setSelectedPageId,
  themeMode,
  setThemeMode,
  setInteractive,
  setNoteMode,
  setPageMenuOpen,
}: FramesRuntimeOptions) {
  const [activities, setActivities] = useState<LiveActivityEntry[]>([]);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusPayload | null>(null);

  // If the selected page disappears from `.frames/`, wait 1200ms (ignoring transient
  // atomic saves/renames) before falling back to the most recently modified page.
  useEffect(() => {
    if (disabled || !activePage || pages.length === 0) return;
    if (pages.some((p) => p.id === activePage.id)) return;
    const timer = window.setTimeout(() => {
      const fallback = pickMostRecentPage(pages);
      if (!fallback) return;
      void fetch("/__frames/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          level: "warn",
          event: "ui.page.fallback",
          from: activePage.id,
          to: fallback.id,
        }),
      }).catch(() => {});
      setSelectedPageId(fallback.id);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [activePage, disabled, pages, setSelectedPageId]);

  const canvasTone = themeMode === "dark" ? "dark" : "light";

  useEffect(() => {
    document.documentElement.dataset.canvasTone = canvasTone;
    window.framesDesktop?.setThemeTone(canvasTone);
  }, [canvasTone]);

  useEffect(() => {
    if (disabled) return;
    stageHandleRef.current?.setSafeInsets({ top: 54, leading: 0, bottom: 0, trailing: 0 });
  }, [disabled, stageHandleRef]);

  // Fetch initial live activity & subscribe to real-time Vite HMR `frames:activity` updates.
  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    void fetch("/__frames/activity")
      .then((res) => (res.ok ? res.json() : { entries: [] }))
      .then((data: { entries?: LiveActivityEntry[] }) => {
        if (!cancelled && Array.isArray(data.entries)) setActivities(data.entries);
      })
      .catch(() => {});

    const hot = import.meta.hot;
    const onActivity = (payload: { entries?: LiveActivityEntry[] }) => {
      if (Array.isArray(payload?.entries)) setActivities(payload.entries);
    };
    hot?.on("frames:activity", onActivity);

    const interval = window.setInterval(() => {
      const now = Date.now();
      setActivities((prev) => {
        const next = prev.filter((e) => e.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 500);

    return () => {
      cancelled = true;
      hot?.off("frames:activity", onActivity);
      window.clearInterval(interval);
    };
  }, [disabled]);

  // Fit artboards on initial page load, page switch, or recovery from compile error.
  const activePageIdForFit = activePage?.id ?? "";
  useEffect(() => {
    if (disabled || !activePageIdForFit || !hasActiveCanvas) return;
    let cancelled = false;
    const doFit = () => {
      if (!cancelled) stageHandleRef.current?.fitToContent(false);
    };
    const raf = requestAnimationFrame(() => {
      doFit();
      void document.fonts?.ready.then(() => {
        requestAnimationFrame(doFit);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [activePageIdForFit, disabled, hasActiveCanvas, stageHandleRef]);

  useEffect(() => {
    if (activePage) window.localStorage.setItem(`frames:page:${projectRoot}`, activePage.id);
  }, [activePage, projectRoot]);

  useEffect(() => {
    window.localStorage.setItem(`frames:theme:${projectRoot}`, themeMode);
  }, [themeMode, projectRoot]);

  const handleZoomIn = useCallback(() => {
    const cur = stageHandleRef.current?.getViewport().zoom ?? 1;
    stageHandleRef.current?.zoomTo(cur * 1.18, undefined, undefined, true);
  }, [stageHandleRef]);

  const handleZoomOut = useCallback(() => {
    const cur = stageHandleRef.current?.getViewport().zoom ?? 1;
    stageHandleRef.current?.zoomTo(cur / 1.18, undefined, undefined, true);
  }, [stageHandleRef]);

  const handleZoomReset = useCallback(() => {
    stageHandleRef.current?.zoomTo(1.0, undefined, undefined, true);
  }, [stageHandleRef]);

  const handleZoomToFit = useCallback(() => {
    stageHandleRef.current?.fitToContent(true);
  }, [stageHandleRef]);

  const cycleTheme = useCallback(() => {
    setThemeMode((prev) =>
      prev === "light" ? "dark" : prev === "dark" ? "both" : "light",
    );
  }, [setThemeMode]);

  const toggleInteractive = useCallback(() => {
    setInteractive((v) => {
      const next = !v;
      if (next) setNoteMode(false);
      return next;
    });
  }, [setInteractive, setNoteMode]);

  const toggleNoteMode = useCallback(() => {
    setNoteMode((v) => {
      const next = !v;
      if (next) setInteractive(false);
      return next;
    });
  }, [setInteractive, setNoteMode]);

  // Native macOS Electron menu accelerators & auto-update status.
  useEffect(() => {
    const unsubCmd = window.framesDesktop?.onCommand((cmd) => {
      if (cmd === "zoomIn") handleZoomIn();
      else if (cmd === "zoomOut") handleZoomOut();
      else if (cmd === "zoomReset") handleZoomReset();
      else if (cmd === "zoomToFit") handleZoomToFit();
      else if (cmd === "toggleInteractive") toggleInteractive();
      else if (cmd === "toggleNoteMode") toggleNoteMode();
      else if (cmd === "cycleTheme") cycleTheme();
      else if (cmd === "togglePageMenu") setPageMenuOpen((v) => !v);
    });
    const unsubUpdate = window.framesDesktop?.onUpdateStatus(setUpdateStatus);
    return () => {
      unsubCmd?.();
      unsubUpdate?.();
    };
  }, [
    cycleTheme,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
    handleZoomToFit,
    setPageMenuOpen,
    toggleInteractive,
    toggleNoteMode,
  ]);

  // Web-mode keyboard shortcuts when running outside Electron.
  useEffect(() => {
    if (window.framesDesktop?.isDesktop || disabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (!event.metaKey && !event.ctrlKey && event.key.toLowerCase() === "i") return toggleInteractive();
      if (!event.metaKey && !event.ctrlKey && event.key.toLowerCase() === "n") return toggleNoteMode();
      if (event.metaKey || event.ctrlKey) {
        if (event.key === "=" || event.key === "+") { event.preventDefault(); handleZoomIn(); }
        else if (event.key === "-") { event.preventDefault(); handleZoomOut(); }
        else if (event.key === "0") { event.preventDefault(); handleZoomReset(); }
        else if (event.key === "1") { event.preventDefault(); handleZoomToFit(); }
        else if (event.key.toLowerCase() === "k" || event.key.toLowerCase() === "p") {
          event.preventDefault();
          setPageMenuOpen((v) => !v);
        } else if (event.shiftKey && event.key.toLowerCase() === "a") {
          event.preventDefault();
          cycleTheme();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    cycleTheme,
    disabled,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
    handleZoomToFit,
    setPageMenuOpen,
    toggleInteractive,
    toggleNoteMode,
  ]);

  // Deterministic bridge for E2E verification & external automation.
  useEffect(() => {
    window.__frames = {
      setTheme: (mode) => setThemeMode(mode),
      cycleTheme,
      selectPage: (pageId) => setSelectedPageId(pageId),
      setInteractive: (enabled) => setInteractive(enabled),
      setSafeInsets: (insets) => stageHandleRef.current?.setSafeInsets(insets),
      getSafeInsets: () =>
        stageHandleRef.current?.getSafeInsets() ?? { top: 54, leading: 0, bottom: 0, trailing: 0 },
      zoomBy: (factor, cx, cy) => stageHandleRef.current?.zoomBy(factor, cx, cy),
      zoomTo: (z, cx, cy, anim) => stageHandleRef.current?.zoomTo(z, cx, cy, anim),
      zoomIn: handleZoomIn,
      zoomOut: handleZoomOut,
      zoomReset: handleZoomReset,
      zoomToFit: (anim = true) => stageHandleRef.current?.fitToContent(anim),
      panBy: (dx, dy) => stageHandleRef.current?.panBy(dx, dy),
      getViewport: () => stageHandleRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 },
    };
    return () => { delete window.__frames; };
  }, [cycleTheme, handleZoomIn, handleZoomOut, handleZoomReset, setInteractive, setSelectedPageId, setThemeMode, stageHandleRef]);

  return {
    activities,
    updateStatus,
    canvasTone,
    handleZoomIn,
    handleZoomOut,
    handleZoomReset,
    handleZoomToFit,
    toggleInteractive,
    toggleNoteMode,
  };
}
