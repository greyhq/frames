import { useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useMotionValueEvent } from "motion/react";
import type { MotionValue } from "motion/react";
import GlassSurface, { GlassGroup } from "../vendor/react-bits/glass-surface.tsx";
import type { GlassMaterialProps } from "../vendor/react-bits/glass-surface.tsx";
import { PAD, ROW_H, SEP_H } from "./glass-select-motion.ts";
import type { GlassSelectEntry, SelectLayout } from "./glass-select-layout.ts";

export function Rounded({
  radius,
  children,
  ...props
}: GlassMaterialProps & {
  radius: MotionValue<number>;
  width?: number | string;
  height?: number | string;
  tint?: string;
  tintOpacity?: number;
  elasticity?: number;
  interactive?: boolean;
  adaptive?: boolean;
  intro?: boolean;
  backdrop?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}): ReactElement {
  const [corner, setCorner] = useState(() => radius.get());
  useMotionValueEvent(radius, "change", (v) => setCorner(Math.round(v * 2) / 2));
  return (
    <GlassSurface {...props} borderRadius={corner}>
      {children}
    </GlassSurface>
  );
}

export function Melted({
  blend,
  groupRef,
  children,
  ...props
}: GlassMaterialProps & {
  blend: MotionValue<number>;
  backdrop?: RefObject<HTMLElement | null>;
  className?: string;
  style?: React.CSSProperties;
  groupRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}): ReactElement {
  const [merge, setMerge] = useState(() => blend.get());
  useMotionValueEvent(blend, "change", (v) => setMerge(Math.round(v * 10) / 10));
  return (
    <GlassGroup ref={groupRef} {...props} merge={merge}>
      {children}
    </GlassGroup>
  );
}

export function GlassSelectRows({
  id,
  entries,
  layout,
  emptyText,
  role,
  showCheckmark,
  onChoose,
}: {
  id: string;
  entries: GlassSelectEntry[];
  layout: SelectLayout;
  emptyText: string;
  role: "listbox" | "menu";
  showCheckmark: boolean;
  onChoose: (index: number) => void;
}): ReactElement {
  if (entries.length === 0) {
    return (
      <div className="fr-popover-empty" style={{ top: PAD, height: ROW_H }}>
        {emptyText}
      </div>
    );
  }
  return (
    <>
      {layout.rows.map((row) => {
        const { entry } = row;
        if (entry.kind === "section") {
          return (
            <div
              key={entry.id}
              className="fr-glass-select-section"
              style={{ top: row.top, height: row.height }}
            >
              {entry.label}
            </div>
          );
        }
        if (entry.kind === "separator") {
          return (
            <div
              key={entry.id}
              className="fr-glass-select-sep"
              style={{ top: row.top + Math.floor(SEP_H / 2) }}
            />
          );
        }
        return (
          <div
            key={entry.id}
            id={`${id}-${row.itemIndex}`}
            className="fr-glass-select-row"
            role={role === "listbox" ? "option" : "menuitem"}
            aria-selected={role === "listbox" ? Boolean(entry.selected) : undefined}
            data-active={entry.selected ? "true" : "false"}
            data-editing={entry.editing ? "true" : "false"}
            style={{ top: row.top, height: row.height }}
            onClick={(e) => {
              if (!e.detail) onChoose(row.itemIndex);
            }}
          >
            <span className="fr-popover-page-label">
              {showCheckmark ? (
                <span className="fr-glass-select-check">
                  {entry.selected ? (
                    <svg width="12" height="12" viewBox="0 0 13 13" fill="none" stroke="currentColor">
                      <path
                        d="m1.8 7.5 3.2 3.7 5.9-9.4"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : null}
                </span>
              ) : null}
              {entry.icon}
              <span className="fr-popover-page-title">{entry.label}</span>
            </span>
            <span className="fr-popover-page-meta">
              {entry.editing ? (
                <span className="fr-popover-editing-label">Editing</span>
              ) : null}
              {entry.badge ? <kbd>{entry.badge}</kbd> : null}
              {entry.shortcut ? <kbd>{entry.shortcut}</kbd> : null}
            </span>
          </div>
        );
      })}
    </>
  );
}
