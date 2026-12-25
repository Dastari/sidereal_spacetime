/** How the lamps and collars of a reactor follow its load, and the running lights of a machine: the
 * same on a ship (orbital-motion) and on a station (station-machines). */
import { Color3 } from "@babylonjs/core/Maths/math.color";

/** A reactor gets up to speed, or runs down, in this time. */
export const REACTOR_START_S = 2.4;
const heatStops = [
  new Color3(0.001, 0.035, 1),
  new Color3(0.002, 0.3, 1),
  new Color3(0.015, 0.87, 1),
  new Color3(1, 0.72, 0.21),
  new Color3(1, 0.19, 0.008),
  new Color3(1, 0.009, 0.002),
];
/** Colour of a reactor at a load of 0 to 1: blue, then amber, then red. */
export function reactorHeat(load: number, out: Color3) {
  const t = load * (heatStops.length - 1),
    i = Math.min(Math.floor(t), heatStops.length - 2);
  Color3.LerpToRef(heatStops[i]!, heatStops[i + 1]!, t - i, out);
  return out;
}
/** Radians a second of the wave that runs over the light band. */
export const reactorWaveSpeed = (load: number) => 2.6 + 10.6 * load * load;
/** Radians a second of its collars. */
export const reactorTurnSpeed = (load: number) => 0.85 + 3.75 * load;
/** Four staggered phases, 0 to 1. */
export const phaseLevel = (wave: number, phase: number) =>
  0.5 + 0.5 * Math.cos(wave - (phase * Math.PI) / 2);
/** Strength of a lamp of a reactor; `amount` is its phase level. */
export const reactorGlow = (kind: string, load: number, amount: number) =>
  (kind === "ion" ? 1.8 : kind === "alarm" ? 0.55 : 0.76) *
  (0.78 + 0.6 * load + (1.12 + 0.4 * load) * amount);
/** The running lights of a machine: how fast their phases go, and one of them at `amount`. */
export const TRACE_SPEED = 2.3;
export function traceLight(amount: number, out: Color3) {
  out.set(0.001, 0.057 + 0.27 * amount, 1);
  return 0.2 + amount * amount * 3.8;
}
