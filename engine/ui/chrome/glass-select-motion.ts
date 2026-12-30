/**
 * Morphing Liquid Glass spring & keyframe choreography adapted from React Bits
 * (https://github.com/DavidHDev/react-bits) — Copyright (c) 2026 David Haz,
 * MIT + Commons Clause License Condition v1.0.
 */

import { useEffect, useState } from "react";
import { cancelFrame, frame, isMotionValue, motionValue } from "motion/react";
import type { MotionValue } from "motion/react";

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

export interface SteadySpring extends MotionValue<number> {
  speed: MotionValue<number>;
  set: (next: number, law?: SpringConfig) => void;
  place: (next: number) => void;
  halt: () => void;
}

export const TALL = 34;
export const ROW_H = 34;
export const SECTION_H = 24;
export const SEP_H = 11;
export const PAD = 7;
export const ROUND = 20;
export const HOLD_MS = 110;
export const SLOP_PX = 10;

export const OPEN: readonly [number, number] = [0.35, 0.75];
export const SHUT: readonly [number, number] = [0.49, 0.8];
export const NARROW: readonly [number, number] = [0.205, 0.96];
export const WIDEN: readonly [number, number] = [0.54, 0.74];

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
export const mix = (from: number, to: number, t: number): number =>
  from + (to - from) * t;

const bounce = (response: number, ratio: number): SpringConfig => ({
  stiffness: ((2 * Math.PI) / response) ** 2,
  damping: (4 * Math.PI * ratio) / response,
});

export const loosen = (
  [response, ratio]: readonly [number, number],
  soft: number,
): SpringConfig => bounce(response, 1 - (1 - ratio) * soft);

export const SLIDE = bounce(0.22, 0.9);

export type TrackTuple = [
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

export const DIP = trackOf([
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

export const DUCK = trackOf([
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

export const HOP = trackOf([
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

export const FOG = trackOf([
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

export const HAZE = trackOf([
  [0, null],
  [0.02, 1.05],
  [0.05, 2.2],
  [0.08, 2.4],
  [0.11, 1.9],
  [0.15, 1.2],
  [0.2, 0.5],
  [0.27, 0],
]);

export const swing = ([values, options]: TrackTuple, soft: number): TrackTuple => {
  const strength = soft > 1 ? 1 + (soft - 1) * 0.3 : soft;
  return [
    values.map((value) => (value === null ? null : value * strength)),
    options,
  ];
};

export const mistOf = ([shown, fog, scale]: number[]): string => {
  const size = Math.hypot((1 - shown) * 4, fog / Math.max(scale, 0.2));
  return size < 0.05 || shown < 0.005 ? "none" : `blur(${size.toFixed(2)}px)`;
};

function settleSpring(
  { stiffness, damping, mass = 1 }: SpringConfig,
  gap: number,
  speed: number,
  time: number,
) {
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
}

function createSteadySpring(start: number, initialConfig: SpringConfig): SteadySpring {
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
}

export function useSteadySpring(
  source: number | MotionValue<number>,
  config: SpringConfig,
): SteadySpring {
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
}
