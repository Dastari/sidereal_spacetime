/**
 * What the screen effects are doing at this moment: everybody who has a reason asks, the strongest wins,
 * and nothing comes or goes in one step. Numbers only; `pass.ts` paints them.
 */
import {
  AREA_SCREEN_EFFECTS,
  SCREEN_EFFECT_NAMES,
  type ScreenEffect,
  type ScreenEffectName,
} from "@sidereal/content/screen-effects";

/** How fast each one comes and goes, in strength a second. */
const PACE: Record<ScreenEffectName, readonly [number, number]> = {
  "night-vision": [4, 5],
  "low-air": [0.8, 0.9],
  blackout: [1.4, 0.45],
  hurt: [2, 0.8],
  stun: [6, 1.4],
  interference: [3, 1.6],
  radiation: [0.7, 0.9],
  heat: [0.5, 0.5],
  cold: [0.3, 0.4],
  poison: [0.5, 0.5],
  dark: [0.4, 0.5],
};
const AREA: ReadonlySet<ScreenEffectName> = new Set(AREA_SCREEN_EFFECTS);

export interface EffectMixOptions {
  /** The player's own setting, 0..1. The night vision is a tool and keeps its strength. */
  readonly amount?: number;
  /** Players on weak machines turn the smoothing off, and with it what areas do to the picture. */
  readonly areas?: boolean;
  /** Without the soft way in and out: a slider of developer mode, a picture for review. */
  readonly atOnce?: boolean;
}
export type EffectStrengths = Readonly<Record<ScreenEffectName, number>>;

export function createEffectMix() {
  const now = Object.fromEntries(
      SCREEN_EFFECT_NAMES.map((name) => [name, 0]),
    ) as Record<ScreenEffectName, number>,
    want = { ...now };
  /** Where the lungs and the heart are, in turns. They go faster as the air runs out. */
  let lungs = 0,
    heart = 0;
  return {
    now: now as EffectStrengths,
    /** Breath 0 (out) to 1 (in), and the beat of the heart 0..1. */
    get breath() {
      return 0.5 - 0.5 * Math.cos(lungs * Math.PI * 2);
    },
    get beat() {
      const soft = (at: number, wide: number) =>
        Math.exp(-(((heart - at) / wide) ** 2));
      return Math.min(1, soft(0.12, 0.07) + 0.4 * soft(0.45, 0.09));
    },
    /** True while anything is to be painted. */
    step(
      asked: readonly ScreenEffect[],
      seconds: number,
      { amount = 1, areas = true, atOnce = false }: EffectMixOptions = {},
    ): boolean {
      const dt = Math.min(0.25, Math.max(0, seconds));
      for (const name of SCREEN_EFFECT_NAMES) want[name] = 0;
      for (const { name, strength } of asked)
        if (Object.hasOwn(want, name) && strength > want[name])
          want[name] = Math.min(1, strength);
      let any = false;
      for (const name of SCREEN_EFFECT_NAMES) {
        const goal =
            AREA.has(name) && !areas
              ? 0
              : want[name] * (name === "night-vision" ? 1 : amount),
          [up, down] = PACE[name],
          gap = goal - now[name];
        now[name] += atOnce
          ? gap
          : Math.max(-down * dt, Math.min(up * dt, gap));
        if (now[name] > 0) any = true;
      }
      const strain = Math.max(now["low-air"], now.hurt * 0.7);
      lungs = (lungs + dt * (0.25 + 0.3 * now["low-air"])) % 1;
      // Each beat is seen twice, and never more than three pulses a second.
      heart = (heart + dt * (1 + 0.45 * strain)) % 1;
      return any;
    },
  };
}
