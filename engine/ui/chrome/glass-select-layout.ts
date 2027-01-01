import { useEffect, useRef } from "react";
import type { MutableRefObject, ReactNode, RefObject } from "react";
import { HOLD_MS, PAD, ROW_H, SECTION_H, SEP_H, SLOP_PX, TALL } from "./glass-select-motion.ts";

export type GlassSelectEntry =
  | { kind: "section"; id: string; label: string }
  | { kind: "separator"; id: string }
  | {
      kind: "item";
      id: string;
      label: string;
      subtitle?: string;
      icon?: ReactNode;
      shortcut?: string;
      badge?: string;
      selected?: boolean;
      editing?: boolean;
      onSelect: () => void;
    };

export interface GlassSelectProps {
  triggerLabel: ReactNode;
  triggerAriaLabel: string;
  triggerTitle?: string;
  triggerClassName?: string;
  triggerWidth: number;
  menuWidth: number;
  align: "left" | "right";
  entries: GlassSelectEntry[];
  emptyText?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  merge?: number;
  menuOffsetY?: number;
  role?: "listbox" | "menu";
  showCheckmark?: boolean;
}

export interface LayoutRow {
  entry: GlassSelectEntry;
  top: number;
  height: number;
  itemIndex: number;
}

export interface SelectLayout {
  rows: LayoutRow[];
  items: Array<{
    entry: Extract<GlassSelectEntry, { kind: "item" }>;
    top: number;
    height: number;
  }>;
  deep: number;
}

export interface PressState {
  id: number;
  x: number;
  y: number;
  moved: boolean;
  row: boolean;
}

export function computeSelectLayout(entries: GlassSelectEntry[]): SelectLayout {
  const rows: LayoutRow[] = [];
  const items: SelectLayout["items"] = [];
  let y = PAD;
  if (entries.length === 0) {
    return { rows, items, deep: PAD * 2 + ROW_H };
  }
  for (const entry of entries) {
    if (entry.kind === "section") {
      rows.push({ entry, top: y, height: SECTION_H, itemIndex: -1 });
      y += SECTION_H;
    } else if (entry.kind === "separator") {
      rows.push({ entry, top: y, height: SEP_H, itemIndex: -1 });
      y += SEP_H;
    } else {
      const idx = items.length;
      const h = entry.subtitle ? 44 : ROW_H;
      rows.push({ entry, top: y, height: h, itemIndex: idx });
      items.push({ entry, top: y, height: h });
      y += h;
    }
  }
  return { rows, items, deep: Math.max(TALL + 16, y + PAD) };
}

interface SelectInteractionOptions {
  groupRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  pressRef: MutableRefObject<PressState | null>;
  menuRef: MutableRefObject<number>;
  menuOffsetY: number;
  layout: SelectLayout;
  isOpen: boolean;
  activeIndex: number;
  setActiveIndex: (idx: number) => void;
  setOpenState: (open: boolean) => void;
}

export function useSelectInteractions(opts: SelectInteractionOptions) {
  const { groupRef, triggerRef, pressRef, menuRef, menuOffsetY, layout, isOpen, activeIndex, setActiveIndex, setOpenState } = opts;
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const spotAt = (x: number, y: number): number => {
    if (x < 0 || x > menuRef.current) return -1;
    const localY = y - menuOffsetY;
    for (let i = 0; i < layout.items.length; i += 1) {
      const item = layout.items[i]!;
      if (localY >= item.top && localY < item.top + item.height) return i;
    }
    return -1;
  };

  const findSpot = (event: { clientX: number; clientY: number }): number => {
    const node = groupRef.current;
    if (!node) return -1;
    const clip = node.querySelector<HTMLElement>(".fr-glass-select-clip");
    const scrollTop = clip ? clip.scrollTop : 0;
    const box = node.getBoundingClientRect();
    const scale = box.width / Math.max(1, node.offsetWidth);
    return spotAt((event.clientX - box.left) / scale, (event.clientY - box.top) / scale + scrollTop);
  };

  const show = (keyed = false) => {
    if (isOpen) return;
    const selectedIdx = layout.items.findIndex((i) => i.entry.selected);
    setActiveIndex(keyed ? Math.max(0, selectedIdx) : -1);
    setOpenState(true);
  };

  const hide = (focusTrigger = false) => {
    pressRef.current = null;
    setActiveIndex(-1);
    setOpenState(false);
    if (focusTrigger) triggerRef.current?.focus({ preventScroll: true });
  };

  const choose = (index: number) => {
    layout.items[index]?.entry.onSelect();
    hide(true);
  };

  const actionsRef = useRef({ findSpot, isOpen, show, hide, choose });
  actionsRef.current = { findSpot, isOpen, show, hide, choose };

  useEffect(() => {
    const pending = timersRef.current;
    const ends = new AbortController();
    const on = <K extends keyof WindowEventMap>(
      name: K,
      run: (ev: WindowEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => window.addEventListener(name, run, { signal: ends.signal, ...options });

    on(
      "pointerdown",
      (event) => {
        if (
          actionsRef.current.isOpen &&
          groupRef.current &&
          !groupRef.current.contains(event.target as Node)
        ) {
          actionsRef.current.hide(false);
        }
      },
      { capture: true },
    );

    on("pointermove", (event) => {
      const held = pressRef.current;
      if (!actionsRef.current.isOpen) return;
      if (!held || held.id !== event.pointerId) {
        if (event.pointerType === "mouse" && !held) {
          setActiveIndex(actionsRef.current.findSpot(event));
        }
        return;
      }
      if (Math.hypot(event.clientX - held.x, event.clientY - held.y) > SLOP_PX) {
        held.moved = true;
      }
      if (held.moved) setActiveIndex(actionsRef.current.findSpot(event));
    });

    on("pointerup", (event) => {
      const held = pressRef.current;
      if (held?.id !== event.pointerId) return;
      pressRef.current = null;
      if (!actionsRef.current.isOpen) {
        clearTimeout(pending.open);
        actionsRef.current.show(false);
        return;
      }
      const next = actionsRef.current.findSpot(event);
      if (held.row || held.moved) {
        if (next >= 0) actionsRef.current.choose(next);
        else if (held.moved) setActiveIndex(-1);
      }
    });

    on("pointercancel", (event) => {
      if (pressRef.current?.id !== event.pointerId) return;
      pressRef.current = null;
      clearTimeout(pending.open);
      setActiveIndex(-1);
    });

    on("keydown", (event) => {
      if (event.key === "Escape" && actionsRef.current.isOpen) {
        actionsRef.current.hide(true);
      }
    });

    return () => {
      ends.abort();
      Object.values(pending).forEach(clearTimeout);
    };
  }, [groupRef, pressRef, setActiveIndex]);

  const onTriggerPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button || isOpen) return;
    pressRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      row: false,
    };
    clearTimeout(timersRef.current.open);
    timersRef.current.open = setTimeout(() => {
      actionsRef.current.show(false);
    }, HOLD_MS);
  };

  const onRowPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button || !isOpen) return;
    pressRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      row: true,
    };
    const spot = findSpot(event);
    clearTimeout(timersRef.current.light);
    timersRef.current.light = setTimeout(() => {
      if (pressRef.current?.row && !pressRef.current.moved) setActiveIndex(spot);
    }, 80);
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat && !isOpen) show(true);
  };

  const onListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const { key } = event;
    if (key === "Tab") {
      hide(false);
      return;
    }
    const last = layout.items.length - 1;
    if (last < 0) {
      if (key === "Escape") hide(true);
      return;
    }
    const from = activeIndex < 0 ? 0 : activeIndex;
    const spotMap: Record<string, number> = {
      ArrowDown: Math.min(from + (activeIndex < 0 ? 0 : 1), last),
      ArrowUp: Math.max(from - (activeIndex < 0 ? 0 : 1), 0),
      Home: 0,
      End: last,
    };
    if (key in spotMap) setActiveIndex(spotMap[key]!);
    else if (key === "Enter" || key === " ") {
      if (activeIndex >= 0) choose(activeIndex);
    } else if (key === "Escape") hide(true);
    else return;
    event.stopPropagation();
    event.preventDefault();
  };

  return {
    show,
    hide,
    choose,
    onTriggerPointerDown,
    onRowPointerDown,
    onTriggerKeyDown,
    onListKeyDown,
  };
}
