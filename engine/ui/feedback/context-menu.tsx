import { useEffect, useRef } from "react";
import type { ReactElement, RefObject } from "react";
import GlassSurface from "../vendor/react-bits/glass-surface.tsx";

export interface FrameContextMenuState {
  clientX: number;
  clientY: number;
  frameId: string;
  frameTitle: string;
  appearance: "light" | "dark";
  blockId?: string;
  localX: number;
  localY: number;
}

interface FrameContextMenuProps {
  menu: FrameContextMenuState;
  isDesktop: boolean;
  backdropRef: RefObject<HTMLElement | null>;
  onAddNote: () => void;
  onCopyRef: () => void;
  onCopyPng: () => void;
  onClose: () => void;
}

function NotePinMenuIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 3.5A1.5 1.5 0 0 1 4.5 2h7A1.5 1.5 0 0 1 13 3.5v6A1.5 1.5 0 0 1 11.5 11H6.8L4 13.5V11h-.5A1.5 1.5 0 0 1 2 9.5v-6"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 4.8v3.4M5.8 6.5h3.4"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CopyRefMenuIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.8" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CopyPngMenuIcon(): ReactElement {
  return (
    <svg className="fr-menu-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.2" y="2.7" width="11.6" height="10.6" rx="2" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="5.8" cy="6.1" r="1.05" fill="currentColor" />
      <path
        d="M2.6 11.4 6 8.3a1 1 0 0 1 1.4.05L9.4 10.4l1.3-1.2a1 1 0 0 1 1.35.03l1.45 1.47"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FrameContextMenu({
  menu,
  isDesktop,
  backdropRef,
  onAddNote,
  onCopyRef,
  onCopyPng,
  onClose,
}: FrameContextMenuProps): ReactElement {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const menuW = 236;
  const menuH = isDesktop ? 152 : 118;
  const left = Math.max(12, Math.min(menu.clientX, window.innerWidth - menuW - 12));
  const top = Math.max(60, Math.min(menu.clientY, window.innerHeight - menuH - 12));

  return (
    <div
      ref={menuRef}
      className="fr-context-menu-anchor"
      style={{ left, top }}
      role="menu"
    >
      <GlassSurface
        width={menuW}
        height="auto"
        borderRadius={16}
        tint="auto"
        tintOpacity={0.74}
        frost={12}
        refraction={1}
        depth={18}
        shine={1}
        shadow={0.65}
        interactive={false}
        intro={false}
        backdrop={backdropRef}
        className="fr-popover-glass"
      >
        <div className="fr-context-menu-inner">
          <div className="fr-context-menu-header">
            <span className="fr-context-menu-title">{menu.frameTitle}</span>
            {menu.blockId ? (
              <span className="fr-context-menu-block">{menu.blockId}</span>
            ) : null}
          </div>

          <button
            type="button"
            className="fr-context-menu-item"
            onClick={() => {
              onAddNote();
              onClose();
            }}
          >
            <span className="fr-context-menu-label">
              <NotePinMenuIcon />
              <span>Add Note Here…</span>
            </span>
            <kbd>N</kbd>
          </button>

          <button
            type="button"
            className="fr-context-menu-item"
            onClick={() => {
              onCopyRef();
              onClose();
            }}
          >
            <span className="fr-context-menu-label">
              <CopyRefMenuIcon />
              <span>Copy Reference</span>
            </span>
          </button>

          {isDesktop ? (
            <button
              type="button"
              className="fr-context-menu-item"
              onClick={() => {
                onCopyPng();
                onClose();
              }}
            >
              <span className="fr-context-menu-label">
                <CopyPngMenuIcon />
                <span>Copy Frame PNG (2×)</span>
              </span>
            </button>
          ) : null}
        </div>
      </GlassSurface>
    </div>
  );
}
