/**
 * A station drone in the colours of a faction: its plates, the checks on them
 * and a light bar on its back. The eye, the rings, the gun light and the light
 * on the floor are the same for every drone and never change.
 */
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SHIP_THEMES, type ShipTheme } from "@sidereal/content/ship-themes";
import type { DroneType } from "@sidereal/sim/drones";
import {
  bakePattern,
  levelBand,
  scaleLimits,
  SHIP_PLATES,
  type PatternBand,
  type SurfacePlate,
} from "../surface-pattern";
import type { SignalState } from "../signal-lights";
import { PAINT_SLOTS, type PaintSlot } from "./model";

type Vec3 = [number, number, number];
export const droneTheme = (paint: string | undefined): ShipTheme | undefined =>
  paint && Object.hasOwn(SHIP_THEMES, paint)
    ? SHIP_THEMES[paint as ShipTheme["id"]]
    : undefined;
/** The slots a faction paints. The accent still tells the type of drone. */
export const FACTION_SLOTS = [
  "primary",
  "secondary",
  "trim",
  "metal",
  "dark",
] as const satisfies readonly PaintSlot[];
type FactionSlot = (typeof FACTION_SLOTS)[number];

/** Where a faction paints a drone otherwise than its ships. The Watch's near-black
 * hull colour would vanish over a station floor, so its drones have the white and
 * the navy of its helmets and uniforms. */
const DRONE_COATS: Partial<
  Record<
    ShipTheme["id"],
    Partial<Record<FactionSlot, readonly [number, number, number]>>
  >
> = {
  security: {
    primary: [0.855, 0.88, 0.913],
    secondary: [0.0103, 0.026, 0.133],
  },
};
/** Linear colour of one paint slot. */
export const droneCoat = (theme: ShipTheme, slot: FactionSlot) =>
  DRONE_COATS[theme.id]?.[slot] ?? theme.slots[slot].colour;

export const signalOf = (
  signal: string | undefined,
): SignalState | undefined =>
  signal === "off" ||
  signal === "patrol" ||
  signal === "alarm" ||
  signal === "aim"
    ? signal
    : undefined;

/** Where the two rows of checks lie on a part: `side` round it from this height,
 * `top` across it, counted from this far behind its middle. Only parts with room
 * for a whole band are here; a scout is too narrow and has its light bar only. */
const BANDS: Partial<
  Record<DroneType, Record<string, { side: number } | { top: number }>>
> = {
  trooper: { back: { top: 0.115 }, chest: { side: 0 } },
  shield: {
    "guard.c": { side: 0.02 },
    "guard.l": { side: 0.02 },
    "guard.r": { side: 0.02 },
  },
};
/** Marks the plates of one part. `uvs` say which paint slot a corner has. */
export function markDronePart(
  mesh: Mesh,
  type: DroneType,
  part: string,
  theme: ShipTheme,
) {
  const at = BANDS[type]?.[part],
    pattern = theme.pattern;
  if (!at || !pattern) return;
  const band = { rows: pattern.rows, cell: pattern.cell.drone };
  const top = ({ normal }: SurfacePlate): PatternBand | undefined =>
    "top" in at && normal[1] > 0.9
      ? {
          id: "top",
          along: [1, 0, 0],
          up: [0, 0, -1] as Vec3,
          base: -at.top,
          ...band,
        }
      : undefined;
  const uvs = mesh.getVerticesData("uv")!,
    indices = mesh.getIndices()!,
    // Shield plates are dark; every other band is on pale plates only.
    limit = (type === "shield" ? 2 : 1) / PAINT_SLOTS.length;
  const painted: { start: number; count: number }[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    if (uvs[2 * indices[i]!]! >= limit) continue;
    const last = painted.at(-1);
    if (last && last.start + last.count === i) last.count += 3;
    else painted.push({ start: i, count: 3 });
  }
  bakePattern(
    [{ mesh, painted }],
    "side" in at ? levelBand(at.side, band) : top,
    scaleLimits(SHIP_PLATES, band.cell / 0.5),
  );
}

/** The light bar on a drone's back, in the frame of its body: never near the
 * eye, the lift rings or the gun. Metres; the model is 2.55 m wide. */
const BARS: Partial<
  Record<DroneType, { up: number; back: number; wide: number }>
> = {
  scout: { up: 0.125, back: 0.285, wide: 0.27 },
  trooper: { up: 0.25, back: 0.165, wide: 0.37 },
  shield: { up: 0.235, back: 0.3, wide: 0.37 },
};
export function droneBar(type: DroneType): Matrix | undefined {
  const at = BARS[type];
  if (!at) return undefined;
  const s = at.wide / 2.55;
  // The bar's left is the drone's left (-x), its front the drone's front (-z).
  return Matrix.FromValues(
    -s,
    0,
    0,
    0,
    0,
    0,
    s,
    0,
    0,
    s,
    0,
    0,
    0,
    at.up,
    at.back,
    1,
  );
}
