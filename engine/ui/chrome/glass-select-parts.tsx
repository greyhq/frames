import type { ReactElement } from "react";
import { PAD, ROW_H, SEP_H } from "./glass-select-motion.ts";
import type { GlassSelectEntry, SelectLayout } from "./glass-select-layout.ts";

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
              <span className="fr-popover-page-text">
                <span className="fr-popover-page-title">{entry.label}</span>
                {entry.subtitle ? (
                  <span className="fr-popover-page-sub">{entry.subtitle}</span>
                ) : null}
              </span>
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
