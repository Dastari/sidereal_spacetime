/**
 * Running dark: a switch at the helm that makes a ship harder to find for a short time (wiki
 * `Architecture/Visibility and Interest Management`, "Running dark"). The same for every ship,
 * faction and paint. Never invisible: within the discovery radius a ship is always seen.
 * Starting values, accepted by the coordinator, not owner-approved balance.
 */
import type { Signature } from "./sensor-signature";
import { scaleThrust, type ThrustControl } from "./afterburner";

export const RUNNING_DARK = Object.freeze({
  /** Share of the heat that still leaves the hull. The rest fills the store. */
  thermal: 0.25,
  /** Share of the electrical noise that is left. */
  em: 0.4,
  /** Extra heat signal of a full store while it empties. */
  vent: 0.6,
  /** The most that engines give forward. */
  engine: 0.35,
  /** Seconds until an empty store is full, and until a full one is empty. */
  fillS: 90,
  emptyS: 60,
  /** With more than this in the store a ship cannot go dark. */
  startHeat: 0.5,
  /** Seconds between leaving and going dark again. */
  restS: 10,
  /** Seconds that weapons stay cold after leaving. The warning for everybody else. */
  coldS: 2,
  /** Run Cold (#471): the store of a pilot who learned it fills in this many times as long. */
  skilledFill: 2,
});

export interface DarkState {
  dark: boolean;
  /** When `dark` last changed. */
  sinceMicros: bigint;
  /** Stored heat at that moment, 0 to 1. */
  heat: number;
  /** Run Cold of the pilot who went dark: 1 learned, 2 mastered. */
  skill?: number;
}

const secondsSince = (state: DarkState, now: bigint) =>
  Math.max(0, Number(now - state.sinceMicros) / 1e6);

/** Stored heat now, 0 to 1. Nothing is written while it changes. */
export function darkHeat(state: DarkState | undefined, now: bigint) {
  if (!state) return 0;
  const s = secondsSince(state, now);
  return state.dark
    ? Math.min(
        1,
        state.heat +
          s / RUNNING_DARK.fillS / (state.skill ? RUNNING_DARK.skilledFill : 1),
      )
    : Math.max(0, state.heat - s / RUNNING_DARK.emptyS);
}

/** Why this ship cannot go dark yet, or "". */
export function darkRefusal(state: DarkState | undefined, now: bigint) {
  if (!state || state.dark) return "";
  if (secondsSince(state, now) < RUNNING_DARK.restS)
    return "The ship has just run dark";
  if (darkHeat(state, now) > RUNNING_DARK.startHeat)
    return "Too much stored heat";
  return "";
}

/** Weapons have no power while dark and need a moment afterwards, except with Run Cold mastered. */
export const weaponsCold = (state: DarkState | undefined, now: bigint) =>
  !!state &&
  (state.dark ||
    ((state.skill ?? 0) < 2 && secondsSince(state, now) < RUNNING_DARK.coldS));

/** What is left of a finished signature, or what the emptying store adds to it. */
export function darkSignature(
  signature: Signature,
  state: DarkState | undefined,
  now: bigint,
): Signature {
  if (!state) return signature;
  const { thermal, em, mass } = signature;
  return state.dark
    ? {
        thermal: thermal * RUNNING_DARK.thermal,
        em: em * RUNNING_DARK.em,
        mass,
      }
    : { thermal: thermal + RUNNING_DARK.vent * darkHeat(state, now), em, mass };
}

/** Main engines and jets that push forward. Turning and braking keep their thrust. */
export const heldInTheDark = (a: ThrustControl["actuators"][number]) =>
  Math.cos(a.rotation) > 0.999999;
export const darkThrust = <T extends ThrustControl>(
  control: T,
  massKg: number,
): T =>
  scaleThrust(control, heldInTheDark, "forward", RUNNING_DARK.engine, massKg);
