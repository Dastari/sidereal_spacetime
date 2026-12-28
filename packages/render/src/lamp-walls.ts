import type { DerivedInterior } from "@sidereal/content/ship-prefab";

/** Endpoints on the renderer's XZ plane, in metres. Openings are gaps between runs. */
export type LampWall = readonly [number, number, number, number];
export interface LampShadow {
  x: number;
  z: number;
  runs: { a: number; b: number; c: number; d: number; limit: number }[];
}

export function deckLampWalls(
  deck: DerivedInterior | undefined,
  [ox, oy]: readonly [number, number],
): LampWall[] {
  const walls: LampWall[] = [];
  if (!deck) return walls;
  for (const { a, b, type } of [...deck.partitions, ...deck.exteriorWalls]) {
    if (type === "wall.full")
      walls.push([oy - a[1], ox - a[0], oy - b[1], ox - b[0]]);
  }
  for (const { a, b, glass } of deck.exteriorSlopes) {
    if (!glass) walls.push([oy - a[1], ox - a[0], oy - b[1], ox - b[0]]);
  }
  return walls;
}

/** A moving light uses radial falloff. Stop its sphere at the nearest wall. */
export function lampRange(
  walls: readonly LampWall[],
  x: number,
  z: number,
  reach: number,
) {
  for (const [a, b, c, d] of walls) {
    const dx = c - a,
      dz = d - b,
      size = dx * dx + dz * dz;
    if (!size) continue;
    const t = Math.min(1, Math.max(0, ((x - a) * dx + (z - b) * dz) / size));
    reach = Math.min(reach, Math.hypot(x - a - t * dx, z - b - t * dz));
  }
  return reach;
}

// Resolve once per source while baking vertex colours. A point is in shadow
// if it is beyond the segment and between the two rays through its ends.
export function lampShadow(
  walls: readonly LampWall[],
  x: number,
  z: number,
  reach: number,
): LampShadow | undefined {
  const runs: LampShadow["runs"] = [];
  for (const [ax, az, bx, bz] of walls) {
    if (
      x + reach < Math.min(ax, bx) ||
      x - reach > Math.max(ax, bx) ||
      z + reach < Math.min(az, bz) ||
      z - reach > Math.max(az, bz)
    )
      continue;
    const a = ax - x,
      b = az - z,
      c = bx - x,
      d = bz - z;
    const side = a * d - b * c;
    // Rounded vertices on the wall itself belong to the lit side.
    const length = Math.hypot(c - a, d - b);
    if (Math.abs(side) <= length * 1e-5 || Math.abs(side) >= length * reach)
      continue;
    const sign = Math.sign(side);
    runs.push({
      a: a * sign,
      b: b * sign,
      c: c * sign,
      d: d * sign,
      limit: Math.abs(side) + length * 1e-5,
    });
  }
  if (!runs.length) return undefined;
  return { x, z, runs };
}
export function inLampShadow(
  { x, z, runs }: LampShadow,
  px: number,
  pz: number,
) {
  const dx = px - x,
    dz = pz - z;
  for (const { a, b, c, d, limit } of runs) {
    if (
      (d - b) * dx + (a - c) * dz > limit &&
      // Float32 fittings can land microscopically off a shared endpoint.
      a * dz - b * dx >= -1e-5 &&
      c * dz - d * dx <= 1e-5
    )
      return true;
  }
  return false;
}
