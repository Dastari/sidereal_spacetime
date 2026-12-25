/**
 * The look of a ship that runs dark: lamps outside go out, rooms fall to a low blue light, and the
 * engine flame shrinks to a short dull ember. Looks only, the same for every ship and faction.
 *
 * `amount` runs from 0 (normal) to 1 (dark). Door, airlock, air and fault lamps are not touched.
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";

/** Seconds from normal to dark and back. */
export const DARK_FADE_S = 0.6;

export function advanceDark(
  amount: number,
  dark: boolean,
  dt: number,
  reducedMotion = false,
) {
  if (reducedMotion) return dark ? 1 : 0;
  const step = Math.max(0, dt) / DARK_FADE_S;
  return dark ? Math.min(1, amount + step) : Math.max(0, amount - step);
}

/** What the power does to the light of the rooms (#1220). */
export type RoomPower = "normal" | "low" | "out";
/** How far a room goes dark when the ship lives on the last of its batteries. */
const LOW_POWER = 0.9;
/** A state is held this long, so that a supply on the edge does not make the rooms flicker. */
const HOLD_S = 3;

/** Follows the power of a ship. `amount` is how dark the rooms get, `out` how far all power is gone. */
export function roomPowerLight() {
  let shown: RoomPower | undefined,
    heldUntil = 0;
  const light = { amount: 0, out: 0 };
  return (state: RoomPower, seconds: number, dt: number, still = false) => {
    const first = shown === undefined;
    // Loss of all power shows at once.
    if (
      first ||
      (state !== shown && (state === "out" || seconds >= heldUntil))
    ) {
      shown = state;
      heldUntil = seconds + HOLD_S;
    }
    const step = first || still ? 1 : Math.max(0, dt) / DARK_FADE_S,
      to = (from: number, goal: number) =>
        from + Math.max(-step, Math.min(step, goal - from));
    light.amount = to(
      light.amount,
      shown === "out" ? 1 : shown === "low" ? LOW_POWER : 0,
    );
    light.out = to(light.out, shown === "out" ? 1 : 0);
    return light;
  };
}

export const toDark = (from: number, to: number, amount = 0) =>
  from + (to - from) * amount;

// ------------------------------------------------------------------ engines

const ember = new Color3(0.42, 0.075, 0.03);
/** Blends the flame's colour towards a dull ember. */
export const emberColour = (colour: Color3, amount: number) =>
  Color3.LerpToRef(colour, ember, amount, colour);
/** Density of the flame. Below one half its throat has no white heart left. */
export const EMBER_DENSITY = 0.5;
/** Length in nozzle radii, however hard the engine pushes. */
export const EMBER_LENGTH = 2.4;
/** Brightness of the nozzle's own lamps and of the control jets. */
export const EMBER_LAMP = 0.3;

// -------------------------------------------------------------------- rooms

export const DARK_ROOM = {
  /** Floor light, linear. */
  low: [0.05, 0.26, 0.85],
  /** The same light when the power fails: emergency amber instead of the blue of a ship that hides. */
  emergency: [0.95, 0.36, 0.05],
  /** Soft light from above and from the floor, for people and furniture. */
  fill: [0.4, 0.46, 0.55],
  up: [0.06, 0.09, 0.17],
  fillIntensity: 0.85,
  ceiling: 0.17,
  /** Share of the low light on walls near warm and near cool lamps. */
  warm: 0.34,
  cool: 0.2,
  /** The most that is left of floor strips and of other lamps, and the share of screens. */
  strip: 0.9,
  lamp: 0.3,
  screen: 0.45,
  /** Colour left on the lens of a lamp that is nearly out. */
  lens: 0.12,
  /** Room lamps that light their surroundings. */
  light: 0.3,
  /** Share of the floor light that glows on cells of its own when there is no power at all. */
  cells: 0.5,
  /** Share of the soft light that is left then. */
  unlit: 0.55,
  /** Thin edge light on people, so that they stand out from the dark floor. */
  rim: { intensity: 1.5, colour: [0.55, 0.74, 1], shine: 0.2, lift: 0.35 },
} as const;
