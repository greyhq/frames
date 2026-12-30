import { useMemo, useState, useSyncExternalStore } from "react";
import type { ReactElement, RefObject } from "react";
import {
  ActualSizeIcon,
  FitViewIcon,
  SelectChevrons,
  ZoomInIcon,
  ZoomOutIcon,
} from "./chrome-icons.tsx";
import { GlassSelect } from "./glass-select.tsx";
import type { GlassSelectEntry } from "./glass-select.tsx";

export interface ZoomStore {
  getSnapshot: () => number;
  subscribe: (listener: () => void) => () => void;
  set: (percent: number) => void;
}

export function ZoomMenuControl({
  zoomStore,
  backdropRef,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onZoomToFit,
}: {
  zoomStore: ZoomStore;
  backdropRef: RefObject<HTMLElement | null>;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomToFit: () => void;
}): ReactElement {
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomPercent = useSyncExternalStore(
    zoomStore.subscribe,
    zoomStore.getSnapshot,
  );
  const isActualSize = zoomPercent === 100;

  const zoomEntries = useMemo<GlassSelectEntry[]>(
    () => [
      {
        kind: "item",
        id: "zoom-in",
        label: "Zoom In",
        icon: <ZoomInIcon />,
        shortcut: "⌘+",
        onSelect: onZoomIn,
      },
      {
        kind: "item",
        id: "zoom-out",
        label: "Zoom Out",
        icon: <ZoomOutIcon />,
        shortcut: "⌘-",
        onSelect: onZoomOut,
      },
      { kind: "separator", id: "sep-zoom" },
      {
        kind: "item",
        id: "zoom-reset",
        label: "Actual Size (100%)",
        icon: <ActualSizeIcon />,
        shortcut: "⌘0",
        selected: isActualSize,
        onSelect: onZoomReset,
      },
      {
        kind: "item",
        id: "zoom-fit",
        label: "Zoom to Fit",
        icon: <FitViewIcon />,
        shortcut: "⌘1",
        onSelect: onZoomToFit,
      },
    ],
    [isActualSize, onZoomIn, onZoomOut, onZoomReset, onZoomToFit],
  );

  return (
    <GlassSelect
      align="right"
      role="menu"
      triggerClassName="fr-zoom-btn"
      triggerAriaLabel="Zoom controls"
      triggerTitle="Zoom Controls"
      triggerWidth={74}
      menuWidth={232}
      merge={20}
      menuOffsetY={42}
      open={zoomMenuOpen}
      onOpenChange={setZoomMenuOpen}
      backdropRef={backdropRef}
      entries={zoomEntries}
      triggerLabel={
        <span className="fr-zoom-trigger-content">
          <span className="fr-zoom-num">{zoomPercent}%</span>
          <SelectChevrons />
        </span>
      }
    />
  );
}
