/**
 * How a place looks: worn, rusty, wet, dirty. Whoever lays out a station draws it, for the whole place, for a
 * room or an area, along a way that people walk, or for one part. Only a look: nothing here is a rule of the
 * game, nothing gets old by itself, and no row in the database is needed. Ships have none of it: they are clean
 * when new and only show the damage of their parts, unless their design says that they are worn (raiders).
 */
/** 0 = none, 1 = as much as there is. What is left out stays as it was. */
export interface PlaceLook {
  worn?: number;
  rust?: number;
  wet?: number;
  dirt?: number;
}
/** Metres on the deck of the place, x and z of its mesh. */
type Point = readonly [x: number, z: number];
export interface WearArea {
  look: PlaceLook;
  /** Corners of the area, or the middle line of a way with its width. */
  shape:
    | { readonly corners: readonly Point[] }
    | { readonly way: readonly Point[]; readonly wideM: number };
  /** Over how many metres it goes over into what lies around it. */
  softM?: number;
}
export interface PlaceWear {
  /** The whole place. */
  look: PlaceLook;
  /** Later ones lie over earlier ones. */
  areas?: readonly WearArea[];
  /** Single parts, by the name of their object. */
  parts?: Readonly<Record<string, PlaceLook>>;
}

/** Points on each side of the picture that carries it to the shader. */
export const WEAR_SIZE = 128;
export interface WearMap {
  /** The corner of the first point, and the metres from point to point. */
  x: number;
  z: number;
  stepM: number;
  /** worn, rust, wet, dirt. */
  points: Uint8Array;
}
const KINDS = ["worn", "rust", "wet", "dirt"] as const;

/** Metres from a point to a line between two others. */
function toLine([x, z]: Point, [ax, az]: Point, [bx, bz]: Point) {
  const dx = bx - ax,
    dz = bz - az,
    t = Math.min(
      1,
      Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)),
    );
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
}
/** Metres to the border of a shape, negative inside. */
function outside(shape: WearArea["shape"], p: Point) {
  let near = Infinity;
  if ("way" in shape) {
    for (let i = 1; i < shape.way.length; i++)
      near = Math.min(near, toLine(p, shape.way[i - 1]!, shape.way[i]!));
    return near - shape.wideM / 2;
  }
  let inside = false;
  shape.corners.forEach((a, i) => {
    const b = shape.corners[(i + 1) % shape.corners.length]!;
    near = Math.min(near, toLine(p, a, b));
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  });
  return inside ? -near : near;
}

/** Draws the look of a place as a small picture seen from above. Its points lie so close that the shader's
 * smooth reading leaves no steps. */
export function wearMap(
  wear: PlaceWear,
  bounds: readonly [x0: number, z0: number, x1: number, z1: number],
): WearMap {
  const [x, z, x1, z1] = bounds,
    stepM = Math.max(x1 - x, z1 - z, 1) / WEAR_SIZE,
    points = new Uint8Array(WEAR_SIZE ** 2 * 4);
  for (let row = 0; row < WEAR_SIZE; row++)
    for (let column = 0; column < WEAR_SIZE; column++) {
      const at: Point = [x + (column + 0.5) * stepM, z + (row + 0.5) * stepM],
        look = KINDS.map((kind) => wear.look[kind] ?? 0);
      for (const { look: own, shape, softM = 1 } of wear.areas ?? []) {
        const t = Math.min(
            1,
            Math.max(0, 0.5 - outside(shape, at) / Math.max(softM, stepM)),
          ),
          share = t * t * (3 - 2 * t);
        if (share)
          KINDS.forEach((kind, i) => {
            const to = own[kind];
            if (to !== undefined) look[i]! += (to - look[i]!) * share;
          });
      }
      look.forEach((value, i) => {
        points[(row * WEAR_SIZE + column) * 4 + i] = Math.round(
          255 * Math.min(1, Math.max(0, value)),
        );
      });
    }
  return { x, z, stepM, points };
}
