/**
 * Morphing Liquid Glass select/menu choreography adapted from React Bits
 * (https://github.com/DavidHDev/react-bits) — Copyright (c) 2026 David Haz,
 * MIT + Commons Clause License Condition v1.0.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import {
  animate,
  cancelFrame,
  frame,
  isMotionValue,
  motion,
  motionValue,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from "motion/react";
import type { MotionValue } from "motion/react";
import GlassSurface, { GlassGroup } from "./glass-surface.tsx";
import type { GlassMaterialProps } from "./glass-surface.tsx";

export type GlassSelectEntry =
  | {
      kind: "section";
      id: string;
      label: string;
    }
  | {
      kind: "separator";
      id: string;
    }
  | {
      kind: "item";
      id: string;
      label: string;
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
  backdropRef: RefObject<HTMLElement | null>;
  merge?: number;
  menuOffsetY?: number;
  role?: "listbox" | "menu";
  showCheckmark?: boolean;
}

interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

interface SteadySpring extends MotionValue<number> {
  speed: MotionValue<number>;
  set: (next: number, law?: SpringConfig) => void;
  place: (next: number) => void;
  halt: () => void;
}

const TALL = 34;
const ROW_H = 34;
const SECTION_H = 24;
const SEP_H = 11;
const PAD = 7;
const ROUND = 20;
const HOLD_MS = 110;
const SLOP_PX = 10;

const OPEN: readonly [number, number] = [0.35, 0.75];
const SHUT: readonly [number, number] = [0.49, 0.8];
const NARROW: readonly [number, number] = [0.205, 0.96];
const WIDEN: readonly [number, number] = [0.54, 0.74];

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const mix = (from: number, to: number, t: number): number =>
  from + (to - from) * t;

const bounce = (response: number, ratio: number): SpringConfig => ({
  stiffness: ((2 * Math.PI) / response) ** 2,
  damping: (4 * Math.PI * ratio) / response,
});

const loosen = (
  [response, ratio]: readonly [number, number],
  soft: number,
): SpringConfig => bounce(response, 1 - (1 - ratio) * soft);

const SLIDE = bounce(0.22, 0.9);

type TrackTuple = [
  Array<number | null>,
  { duration: number; times: number[]; ease: "linear" },
];

const trackOf = (points: ReadonlyArray<readonly [number, number | null]>): TrackTuple => {
  const end = points[points.length - 1]![0];
  return [
    points.map(([, value]) => value),
    {
      duration: end,
      times: points.map(([time]) => time / end),
      ease: "linear",
    },
  ];
};

const DIP = trackOf([
  [0, null],
  [0.033, 5.2],
  [0.067, 18.8],
  [0.083, 26.4],
  [0.1, 32.0],
  [0.117, 34.0],
  [0.133, 33.2],
  [0.15, 30.0],
  [0.183, 21.0],
  [0.217, 12.0],
  [0.25, 5.0],
  [0.283, 1.1],
  [0.317, -0.7],
  [0.367, -1.3],
  [0.433, -0.7],
  [0.533, 0],
]);

const DUCK = trackOf([
  [0, null],
  [0.017, 10.2],
  [0.034, 21.8],
  [0.05, 30.0],
  [0.067, 33.5],
  [0.084, 33.0],
  [0.1, 29.8],
  [0.134, 21.0],
  [0.167, 12.8],
  [0.2, 7.1],
  [0.25, 2.6],
  [0.3, 0.9],
  [0.4, 0],
]);

const HOP = trackOf([
  [0, null],
  [0.034, -0.5],
  [0.067, -2.5],
  [0.1, -6.0],
  [0.117, -7.8],
  [0.134, -9.0],
  [0.167, -10.0],
  [0.2, -9.4],
  [0.234, -7.8],
  [0.267, -6.0],
  [0.3, -4.2],
  [0.35, -2.1],
  [0.4, -0.8],
  [0.45, -0.1],
  [0.55, 0],
]);

const FOG = trackOf([
  [0, null],
  [0.03, 1.05],
  [0.06, 1.8],
  [0.09, 2.6],
  [0.12, 2.7],
  [0.16, 2.0],
  [0.21, 0.9],
  [0.29, 0.1],
  [0.32, 0],
]);

const HAZE = trackOf([
  [0, null],
  [0.02, 1.05],
  [0.05, 2.2],
  [0.08, 2.4],
  [0.11, 1.9],
  [0.15, 1.2],
  [0.2, 0.5],
  [0.27, 0],
]);

const swing = ([values, options]: TrackTuple, soft: number): TrackTuple => {
  const strength = soft > 1 ? 1 + (soft - 1) * 0.3 : soft;
  return [
    values.map((value) => (value === null ? null : value * strength)),
    options,
  ];
};

const mistOf = ([shown, fog, scale]: number[]): string => {
  const size = Math.hypot((1 - shown) * 4, fog / Math.max(scale, 0.2));
  return size < 0.05 || shown < 0.005 ? "none" : `blur(${size.toFixed(2)}px)`;
};

const settleSpring = (
  { stiffness, damping, mass = 1 }: SpringConfig,
  gap: number,
  speed: number,
  time: number,
) => {
  const pull = stiffness / mass;
  const drag = damping / mass / 2;
  const fade = Math.exp(-drag * time);
  const swingVal = pull - drag * drag;
  const rate = Math.sqrt(Math.abs(swingVal));
  const [even, odd] =
    rate < 1e-4
      ? [1, time]
      : swingVal > 0
        ? [Math.cos(rate * time), Math.sin(rate * time) / rate]
        : [Math.cosh(rate * time), Math.sinh(rate * time) / rate];
  return {
    gap: fade * (gap * even + (speed + drag * gap) * odd),
    speed: fade * (speed * even - (pull * gap + drag * speed) * odd),
  };
};

const createSteadySpring = (
  start: number,
  initialConfig: SpringConfig,
): SteadySpring => {
  let config = initialConfig;
  const value = motionValue(start);
  const speed = motionValue(0);
  const show = value.set.bind(value);
  let goal = start;
  let last = 0;

  const stop = () => {
    cancelFrame(step);
    last = 0;
  };

  const step = ({ timestamp }: { timestamp: number }) => {
    const time = last ? Math.min(1, (timestamp - last) / 1000) : 1 / 60;
    last = timestamp;
    const next = settleSpring(config, value.get() - goal, speed.get(), time);
    const rests = Math.abs(next.gap) < 0.002 && Math.abs(next.speed) < 0.015;
    show(rests ? goal : goal + next.gap);
    speed.set(rests ? 0 : next.speed);
    if (rests) stop();
  };

  const springVal = value as SteadySpring;
  springVal.speed = speed;
  springVal.set = (next: number, law?: SpringConfig) => {
    goal = next;
    if (law) config = law;
    if (!last && next !== value.get()) frame.update(step, true);
  };
  springVal.place = (next: number) => {
    stop();
    goal = next;
    speed.set(0);
    show(next);
  };
  springVal.halt = stop;
  return springVal;
};

const useSteadySpring = (
  source: number | MotionValue<number>,
  config: SpringConfig,
): SteadySpring => {
  const [springVal] = useState(() =>
    createSteadySpring(isMotionValue(source) ? source.get() : source, config),
  );

  useEffect(() => {
    const unfollow = isMotionValue(source)
      ? source.on("change", (next) => springVal.set(next))
      : undefined;
    return () => {
      unfollow?.();
      springVal.halt();
    };
  }, [source, springVal]);

  return springVal;
};

interface RoundedProps extends GlassMaterialProps {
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
}

function Rounded({ radius, children, ...props }: RoundedProps): ReactElement {
  const [corner, setCorner] = useState(() => radius.get());
  useMotionValueEvent(radius, "change", (value) =>
    setCorner(Math.round(value * 2) / 2),
  );
  return (
    <GlassSurface {...props} borderRadius={corner}>
      {children}
    </GlassSurface>
  );
}

interface MeltedProps extends GlassMaterialProps {
  blend: MotionValue<number>;
  backdrop?: RefObject<HTMLElement | null>;
  className?: string;
  style?: React.CSSProperties;
  groupRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

function Melted({
  blend,
  groupRef,
  children,
  ...props
}: MeltedProps): ReactElement {
  const [merge, setMerge] = useState(() => blend.get());
  useMotionValueEvent(blend, "change", (value) =>
    setMerge(Math.round(value * 10) / 10),
  );
  return (
    <GlassGroup ref={groupRef} {...props} merge={merge}>
      {children}
    </GlassGroup>
  );
}

interface LayoutRow {
  entry: GlassSelectEntry;
  top: number;
  height: number;
  itemIndex: number;
}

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
  backdropRef,
  merge = 20,
  menuOffsetY = 0,
  role = "listbox",
  showCheckmark = false,
}: GlassSelectProps): ReactElement {
  const id = useId();
  const reducedMotion = useReducedMotion();
  const soft = reducedMotion ? 0 : 0.85;

  const groupRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen ?? uncontrolledOpen;

  const setOpenState = (next: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  // Compute exact vertical geometry for rows, section headers, and separators.
  const layout = useMemo(() => {
    const rows: LayoutRow[] = [];
    const items: Array<{ entry: Extract<GlassSelectEntry, { kind: "item" }>; top: number; height: number }> = [];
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
        rows.push({ entry, top: y, height: ROW_H, itemIndex: idx });
        items.push({ entry, top: y, height: ROW_H });
        y += ROW_H;
      }
    }
    return { rows, items, deep: Math.max(TALL + 16, y + PAD) };
  }, [entries]);

  const wide = Math.max(TALL, Math.min(triggerWidth, menuWidth));
  const menu = menuWidth;
  const deep = layout.deep;
  const dot = TALL / 4;
  const drop = TALL / 2 + (deep - TALL) / 8;

  const [mounted, setMounted] = useState(isOpen);
  const [covered, setCovered] = useState(isOpen);
  const [activeIndex, setActiveIndex] = useState(-1);
  const litRef = useRef(-1);
  const openedRef = useRef(isOpen);
  const pressRef = useRef<{
    id: number;
    x: number;
    y: number;
    moved: boolean;
    row: boolean;
  } | null>(null);
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const grown = useSteadySpring(isOpen ? 1 : 0, loosen(OPEN, 1));
  const girth = useSteadySpring(isOpen ? 1 : 0, loosen(NARROW, 1));
  const dip = useMotionValue(0);
  const hop = useMotionValue(0);
  const fog = useMotionValue(0);
  const radius = useMotionValue(isOpen ? ROUND : deep / 2);
  const lightY = useSteadySpring(layout.items[0]?.top ?? PAD, SLIDE);

  const wideVal = useMotionValue(wide);
  const deepVal = useMotionValue(deep);
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const deepRef = useRef(deep);
  deepRef.current = deep;

  useEffect(() => {
    wideVal.set(wide);
  }, [wide, wideVal]);

  useEffect(() => {
    deepVal.set(deep);
  }, [deep, deepVal]);

  const seeded = (v: number, size: number) =>
    Math.max(mix((TALL / 2) * clamp01(v / 0.15), size, v), 1);

  const detached = menuOffsetY > 0;

  const buttonWidth = useTransform(
    [wide > TALL ? girth : grown, wideVal],
    ([v, curWide]: number[]) =>
      detached ? curWide : Math.max(mix(curWide, dot, v), 1),
  );
  const buttonHeight = useTransform(grown, (v) =>
    detached ? TALL : Math.max(mix(TALL, dot, v), 1),
  );
  const buttonX = useTransform(
    [grown, buttonWidth, wideVal],
    ([v, w, curWide]: number[]) => {
      const startX = align === "right" ? menuRef.current - curWide : 0;
      if (detached) return startX;
      const endX = (menuRef.current - w) / 2;
      return mix(startX, endX, clamp01(v));
    },
  );
  const buttonY = useTransform(
    [grown, hop, deepVal],
    ([v, extra, curDeep]: number[]) => {
      if (detached) return 0;
      const curDrop = TALL / 2 + (curDeep - TALL) / 8;
      return mix(TALL / 2, curDrop, v) + extra - mix(TALL, dot, v) / 2;
    },
  );
  const labelShown = useTransform(grown, (v) => (detached ? 1 : clamp01(1 - v)));
  const labelScale = useTransform(buttonHeight, (h) => h / TALL);
  const labelMist = useTransform([labelShown, fog, labelScale], mistOf);

  const menuW = useTransform(grown, (v) => seeded(v, menuRef.current));
  const menuH = useTransform([grown, deepVal], ([v, curDeep]: number[]) =>
    seeded(v, curDeep),
  );
  const menuX = useTransform(
    [grown, menuW, wideVal],
    ([v, w, curWide]: number[]) => {
      const startCenter =
        align === "right" ? menuRef.current - curWide / 2 : curWide / 2;
      const center = mix(startCenter, menuRef.current / 2, clamp01(v));
      const raw = center - w / 2;
      return Math.max(0, Math.min(menuRef.current - w, raw));
    },
  );
  const menuY = useTransform(
    [grown, dip, deepVal],
    ([v, extra, curDeep]: number[]) =>
      mix(TALL / 2, menuOffsetY + curDeep / 2, v) +
      extra * (detached ? 0.35 : 1) -
      seeded(v, curDeep) / 2,
  );
  const listShown = useTransform(grown, (v) => clamp01(v) ** 1.6);
  const listScale = useTransform(menuW, (w) => w / menuRef.current);
  const listMist = useTransform([listShown, fog, listScale], mistOf);
  const blend = useTransform(
    grown,
    (v) => merge * clamp01(Math.min(v / 0.25, (1 - v) / 0.15)),
  );

  useMotionValueEvent(grown, "change", (v) => {
    setCovered(v > 0.9);
    if (v <= 0 && !openedRef.current) {
      setMounted(false);
    }
  });

  // Trigger melt grow/shrink whenever `isOpen` changes (supports click, drag, Escape, and ⌘K).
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
      radius.stop();
      if (grown.get() < 0.05) {
        radius.set(deepRef.current / 2);
      }
      animate(radius, ROUND, {
        delay: 0.14,
        duration: 0.14,
        ease: [0.3, 0, 0.4, 1],
      });
    } else if (!isOpen && openedRef.current) {
      openedRef.current = false;
      pressRef.current = null;
      setActiveIndex(-1);
      grown.set(0, loosen(SHUT, soft));
      girth.set(0, loosen(WIDEN, soft));
      animate(fog, ...HAZE);
      animate(dip, ...swing(DUCK, Math.min(soft, 1)));
      animate(hop, ...swing(HOP, soft));
      radius.stop();
      animate(radius, deepRef.current / 2, { duration: 0.2, ease: "linear" });
    }
  }, [dip, fog, girth, grown, hop, isOpen, radius, soft]);

  useEffect(() => {
    if (isOpen) {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [isOpen]);

  // Animate sliding highlight pill to hovered/selected row.
  useEffect(() => {
    if (activeIndex >= 0 && layout.items[activeIndex]) {
      const targetTop = layout.items[activeIndex]!.top;
      if (litRef.current < 0) {
        lightY.place(targetTop);
      } else {
        lightY.set(targetTop);
      }
    }
    litRef.current = activeIndex;
  }, [activeIndex, layout.items, lightY]);

  const spotAt = (x: number, y: number): number => {
    if (x < 0 || x > menuRef.current) {
      return -1;
    }
    const localY = y - menuOffsetY;
    for (let i = 0; i < layout.items.length; i += 1) {
      const item = layout.items[i]!;
      if (localY >= item.top && localY < item.top + item.height) {
        return i;
      }
    }
    return -1;
  };

  const findSpot = (event: { clientX: number; clientY: number }): number => {
    const node = groupRef.current;
    if (!node) return -1;
    const box = node.getBoundingClientRect();
    const scale = box.width / Math.max(1, node.offsetWidth);
    return spotAt((event.clientX - box.left) / scale, (event.clientY - box.top) / scale);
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
    if (focusTrigger) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  };

  const choose = (index: number) => {
    const target = layout.items[index];
    if (target) {
      target.entry.onSelect();
    }
    hide(true);
  };

  const actionsRef = useRef({
    findSpot,
    isOpen,
    show,
    hide,
    choose,
  });
  actionsRef.current = { findSpot, isOpen, show, hide, choose };

  // Global pointer tracking for click-outside + press-and-drag-to-select (macOS native menu feel).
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
      if (held.moved) {
        setActiveIndex(actionsRef.current.findSpot(event));
      }
    });

    on("pointerup", (event) => {
      const held = pressRef.current;
      if (held?.id !== event.pointerId) return;
      pressRef.current = null;
      if (!actionsRef.current.isOpen) {
        // Fast click released before HOLD_MS -> open immediately!
        clearTimeout(pending.open);
        actionsRef.current.show(false);
        return;
      }
      const next = actionsRef.current.findSpot(event);
      if (held.row || held.moved) {
        if (next >= 0) {
          actionsRef.current.choose(next);
        } else if (held.moved) {
          setActiveIndex(-1);
        }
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
  }, []);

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
      if (pressRef.current?.row && !pressRef.current.moved) {
        setActiveIndex(spot);
      }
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
    if (key in spotMap) {
      setActiveIndex(spotMap[key]!);
    } else if (key === "Enter" || key === " ") {
      if (activeIndex >= 0) choose(activeIndex);
    } else if (key === "Escape") {
      hide(true);
    } else {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
  };

  const material: GlassMaterialProps = {
    frost: 10,
    refraction: 1,
    depth: 18,
    shine: 1,
    shadow: 0.58,
  };

  return (
    <div
      className={`fr-glass-select-slot fr-glass-select-slot--${align}`}
      style={{ width: wide, height: TALL }}
    >
      <Melted
        groupRef={groupRef}
        {...material}
        blend={blend}
        backdrop={backdropRef}
        className={`fr-glass-select fr-glass-select--${align}`}
        style={{ width: menu, height: TALL }}
      >
        <motion.div
          className="fr-glass-select-piece"
          style={{
            x: buttonX,
            y: buttonY,
            width: buttonWidth,
            height: buttonHeight,
          }}
        >
          <GlassSurface
            width="100%"
            height="100%"
            borderRadius={TALL / 2}
            tint="auto"
            tintOpacity={0.34}
            elasticity={0.8}
            bare={!detached && covered}
            intro={false}
            className="fr-glass-pill-shell"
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
              onPointerDown={(event) => {
                if (detached && isOpen && !event.button) {
                  hide(false);
                  return;
                }
                onTriggerPointerDown(event);
              }}
              onKeyDown={onTriggerKeyDown}
              onClick={(event) => {
                if (!event.detail) {
                  if (isOpen) hide(true);
                  else show(true);
                }
              }}
            >
              <motion.span
                className="fr-glass-select-label"
                style={{
                  width: wide,
                  height: TALL,
                  x: "-50%",
                  y: "-50%",
                  scale: labelScale,
                  opacity: labelShown,
                  filter: labelMist,
                }}
              >
                {triggerLabel}
              </motion.span>
            </button>
          </GlassSurface>
        </motion.div>

        {mounted ? (
          <motion.div
            className="fr-glass-select-piece fr-glass-select-piece--menu"
            style={{
              x: menuX,
              y: menuY,
              width: menuW,
              height: menuH,
              zIndex: 2,
            }}
            inert={isOpen ? undefined : true}
          >
            <Rounded
              width="100%"
              height="100%"
              radius={radius}
              tint="auto"
              tintOpacity={0.68}
              elasticity={0.35}
              interactive={false}
              intro={false}
              className="fr-popover-glass"
            >
              <div className="fr-glass-select-clip">
                <motion.div
                  ref={listRef}
                  id={id}
                  className="fr-glass-select-list"
                  role={role}
                  aria-label={triggerAriaLabel}
                  aria-activedescendant={
                    activeIndex < 0 ? undefined : `${id}-${activeIndex}`
                  }
                  tabIndex={-1}
                  style={{
                    width: menu,
                    height: deep,
                    scale: listScale,
                    opacity: listShown,
                    filter: listMist,
                  }}
                  onPointerDown={onRowPointerDown}
                  onKeyDown={onListKeyDown}
                >
                  <motion.span
                    className="fr-glass-select-light"
                    style={{ y: lightY, width: menu - 14, height: ROW_H }}
                    data-on={activeIndex >= 0 ? "true" : undefined}
                  />
                  {entries.length === 0 ? (
                    <div
                      className="fr-popover-empty"
                      style={{ top: PAD, height: ROW_H }}
                    >
                      {emptyText}
                    </div>
                  ) : (
                    layout.rows.map((row) => {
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
                          aria-selected={
                            role === "listbox" ? Boolean(entry.selected) : undefined
                          }
                          data-active={entry.selected ? "true" : "false"}
                          data-editing={entry.editing ? "true" : "false"}
                          style={{ top: row.top, height: row.height }}
                          onClick={(event) => {
                            if (!event.detail) choose(row.itemIndex);
                          }}
                        >
                          <span className="fr-popover-page-label">
                            {showCheckmark ? (
                              <span className="fr-glass-select-check">
                                {entry.selected ? (
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 13 13"
                                    fill="none"
                                    stroke="currentColor"
                                  >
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
                            <span className="fr-popover-page-title">
                              {entry.label}
                            </span>
                          </span>
                          <span className="fr-popover-page-meta">
                            {entry.editing ? (
                              <span className="fr-popover-editing-label">
                                Editing
                              </span>
                            ) : null}
                            {entry.badge ? <kbd>{entry.badge}</kbd> : null}
                            {entry.shortcut ? <kbd>{entry.shortcut}</kbd> : null}
                          </span>
                        </div>
                      );
                    })
                  )}
                </motion.div>
              </div>
            </Rounded>
          </motion.div>
        ) : null}
      </Melted>
    </div>
  );
}
