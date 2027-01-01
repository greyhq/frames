/**
 * Morphing Liquid Glass select/menu choreography adapted from React Bits
 * (https://github.com/DavidHDev/react-bits) — Copyright (c) 2026 David Haz,
 * MIT + Commons Clause License Condition v1.0.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from "motion/react";
import {
  DIP,
  DUCK,
  FOG,
  HAZE,
  HOP,
  NARROW,
  OPEN,
  PAD,
  ROUND,
  ROW_H,
  SHUT,
  SLIDE,
  TALL,
  WIDEN,
  clamp01,
  loosen,
  mistOf,
  mix,
  swing,
  useSteadySpring,
} from "./glass-select-motion.ts";
import {
  computeSelectLayout,
  useSelectInteractions,
} from "./glass-select-layout.ts";
import type {
  GlassSelectEntry,
  GlassSelectProps,
  PressState,
} from "./glass-select-layout.ts";
import { GlassSelectRows } from "./glass-select-parts.tsx";

export type { GlassSelectEntry, GlassSelectProps };

export function GlassSelect({
  triggerLabel,
  triggerAriaLabel,
  triggerTitle,
  triggerClassName = "",
  triggerWidth,
  menuWidth,
  align,
  entries,
  emptyText = "No items",
  open: controlledOpen,
  onOpenChange,
  menuOffsetY = 0,
  role = "listbox",
  showCheckmark = false,
}: GlassSelectProps): ReactElement {
  const id = useId();
  const soft = useReducedMotion() ? 0 : 0.85;
  const groupRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const setOpenState = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const layout = useMemo(() => computeSelectLayout(entries), [entries]);
  const wide = Math.max(TALL, Math.min(triggerWidth, menuWidth));
  const menu = menuWidth;
  const deep = layout.deep;
  const maxMenuH =
    typeof window !== "undefined" ? Math.max(240, Math.min(540, window.innerHeight - 84)) : 540;
  const visibleDeep = Math.min(deep, maxMenuH);
  const isScrollable = deep > visibleDeep;
  const dot = TALL / 4;
  const detached = menuOffsetY > 0;

  const [mounted, setMounted] = useState(isOpen);
  const [covered, setCovered] = useState(isOpen);
  const [activeIndex, setActiveIndex] = useState(-1);
  const litRef = useRef(-1);
  const openedRef = useRef(isOpen);
  const pressRef = useRef<PressState | null>(null);

  const grown = useSteadySpring(isOpen ? 1 : 0, loosen(OPEN, 1));
  const girth = useSteadySpring(isOpen ? 1 : 0, loosen(NARROW, 1));
  const dip = useMotionValue(0);
  const hop = useMotionValue(0);
  const fog = useMotionValue(0);
  const lightY = useSteadySpring(layout.items[0]?.top ?? PAD, SLIDE);
  const lightH = activeIndex >= 0 ? (layout.items[activeIndex]?.height ?? ROW_H) : ROW_H;
  const wideVal = useMotionValue(wide);
  const deepVal = useMotionValue(visibleDeep);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const deepRef = useRef(visibleDeep);
  deepRef.current = visibleDeep;

  useEffect(() => { wideVal.set(wide); }, [wide, wideVal]);
  useEffect(() => { deepVal.set(visibleDeep); }, [visibleDeep, deepVal]);

  const seeded = (v: number, size: number) =>
    Math.max(mix((TALL / 2) * clamp01(v / 0.15), size, v), 1);

  const buttonWidth = useTransform([wide > TALL ? girth : grown, wideVal], ([v, w]: number[]) =>
    detached ? w : Math.max(mix(w, dot, v), 1),
  );
  const buttonHeight = useTransform(grown, (v) => (detached ? TALL : Math.max(mix(TALL, dot, v), 1)));
  const buttonX = useTransform([grown, buttonWidth, wideVal], ([v, w, curWide]: number[]) => {
    const startX = align === "right" ? menuRef.current - curWide : 0;
    return detached ? startX : mix(startX, (menuRef.current - w) / 2, clamp01(v));
  });
  const buttonY = useTransform([grown, hop, deepVal], ([v, extra, curDeep]: number[]) =>
    detached ? 0 : mix(TALL / 2, TALL / 2 + (curDeep - TALL) / 8, v) + extra - mix(TALL, dot, v) / 2,
  );
  const labelShown = useTransform(grown, (v) => (detached ? 1 : clamp01(1 - v)));
  const labelScale = useTransform(buttonHeight, (h) => h / TALL);
  const labelMist = useTransform([labelShown, fog, labelScale], mistOf);

  const menuW = useTransform(grown, (v) => seeded(v, menuRef.current));
  const menuH = useTransform([grown, deepVal], ([v, d]: number[]) => seeded(v, d));
  const menuX = useTransform([grown, menuW, wideVal], ([v, w, curWide]: number[]) => {
    const startCenter = align === "right" ? menuRef.current - curWide / 2 : curWide / 2;
    const raw = mix(startCenter, menuRef.current / 2, clamp01(v)) - w / 2;
    return Math.max(0, Math.min(menuRef.current - w, raw));
  });
  const menuY = useTransform([grown, dip, deepVal], ([v, extra, curDeep]: number[]) =>
    mix(TALL / 2, menuOffsetY + curDeep / 2, v) + extra * (detached ? 0.35 : 1) - seeded(v, curDeep) / 2,
  );
  const listShown = useTransform(grown, (v) => clamp01(v) ** 1.6);
  const listScale = useTransform(menuW, (w) => w / menuRef.current);
  const listMist = useTransform([listShown, fog, listScale], mistOf);

  useMotionValueEvent(grown, "change", (v) => {
    setCovered(v > 0.9);
    if (v <= 0 && !openedRef.current) setMounted(false);
  });

  useEffect(() => {
    if (isOpen && !openedRef.current) {
      openedRef.current = true;
      setMounted(true);
      grown.set(1, loosen(OPEN, soft));
      girth.set(1, loosen(NARROW, soft));
      animate(fog, ...FOG);
      hop.stop();
      hop.set(0);
      animate(dip, ...swing(DIP, soft));
    } else if (!isOpen && openedRef.current) {
      openedRef.current = false;
      pressRef.current = null;
      setActiveIndex(-1);
      grown.set(0, loosen(SHUT, soft));
      girth.set(0, loosen(WIDEN, soft));
      animate(fog, ...HAZE);
      animate(dip, ...swing(DUCK, Math.min(soft, 1)));
      animate(hop, ...swing(HOP, soft));
    }
  }, [dip, fog, girth, grown, hop, isOpen, soft]);

  useEffect(() => {
    if (isOpen) listRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  useEffect(() => {
    if (activeIndex >= 0 && layout.items[activeIndex]) {
      const targetTop = layout.items[activeIndex]!.top;
      if (litRef.current < 0) lightY.place(targetTop);
      else lightY.set(targetTop);
    }
    litRef.current = activeIndex;
  }, [activeIndex, layout.items, lightY]);

  const { show, hide, choose, onTriggerPointerDown, onRowPointerDown, onTriggerKeyDown, onListKeyDown } =
    useSelectInteractions({
      groupRef, triggerRef, pressRef, menuRef, menuOffsetY,
      layout, isOpen, activeIndex, setActiveIndex, setOpenState,
    });

  return (
    <div className={`fr-glass-select-slot fr-glass-select-slot--${align}`} style={{ width: wide, height: TALL }}>
      <div
        ref={groupRef}
        className={`fr-glass-select fr-glass-select--${align}`}
        style={{ width: menu, height: TALL }}
      >
        <motion.div
          className={`fr-glass-select-piece ${!detached && covered ? "" : "fr-frosted fr-glass-pill-shell"}`}
          data-variant="pill"
          data-tone="neutral"
          style={{ x: buttonX, y: buttonY, width: buttonWidth, height: buttonHeight, borderRadius: TALL / 2 }}
        >
          <button
            ref={triggerRef}
            type="button"
            className={`fr-glass-select-trigger ${triggerClassName}`}
            data-open={isOpen ? "true" : "false"}
            aria-haspopup={role}
            aria-expanded={isOpen}
            aria-controls={isOpen ? id : undefined}
            aria-label={triggerAriaLabel}
            title={triggerTitle}
            tabIndex={!detached && isOpen ? -1 : 0}
            onPointerDown={(e) => {
              if (detached && isOpen && !e.button) return hide(false);
              onTriggerPointerDown(e);
            }}
            onKeyDown={onTriggerKeyDown}
            onClick={(e) => { if (!e.detail) isOpen ? hide(true) : show(true); }}
          >
            <motion.span className="fr-glass-select-label" style={{ width: wide, height: TALL, x: "-50%", y: "-50%", scale: labelScale, opacity: labelShown, filter: labelMist }}>
              {triggerLabel}
            </motion.span>
          </button>
        </motion.div>

        {mounted ? (
          <motion.div
            className="fr-glass-select-piece fr-glass-select-piece--menu fr-frosted fr-popover-glass"
            data-variant="panel"
            data-tone="neutral"
            style={{ x: menuX, y: menuY, width: menuW, height: menuH, borderRadius: ROUND, zIndex: 2 }}
            inert={isOpen ? undefined : true}
          >
            <div
              className="fr-glass-select-clip"
              style={isScrollable ? { overflowY: "auto", overscrollBehavior: "contain" } : undefined}
            >
              <motion.div
                ref={listRef}
                id={id}
                className="fr-glass-select-list"
                role={role}
                aria-label={triggerAriaLabel}
                aria-activedescendant={activeIndex < 0 ? undefined : `${id}-${activeIndex}`}
                tabIndex={-1}
                style={{ width: menu, height: deep, scale: listScale, opacity: listShown, filter: listMist }}
                onPointerDown={onRowPointerDown}
                onKeyDown={onListKeyDown}
              >
                <motion.span className="fr-glass-select-light" style={{ y: lightY, width: menu - 14, height: lightH }} data-on={activeIndex >= 0 ? "true" : undefined} />
                <GlassSelectRows
                  id={id}
                  entries={entries}
                  layout={layout}
                  emptyText={emptyText}
                  role={role}
                  showCheckmark={showCheckmark}
                  onChoose={choose}
                />
              </motion.div>
            </div>
          </motion.div>
        ) : null}
      </div>
    </div>
  );
}
