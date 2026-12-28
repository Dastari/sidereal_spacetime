/** Small parts on the plates of a roof, for a small station that is seen from
 * near: a second plate with a hatch, vents, fans, pipes, lamps, painted edges.
 * All of it are pieces of the kit in the mesh of the roof: no draw more. Pure. */
import { kitRandom } from "./runs";
import { roofCells, type KitRoofTile, type RoofClear } from "./roof-tiles";

/** A painted strip on a plate: x0, y0, x1, y1 and the height it lies at. */
export type RoofStripe = readonly [
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z: number,
];
/** Top of an armour plate and of the plate of a hangar. */
const PLATE_M = 0.44,
  BAY_M = 0.22;
/** Parts are made for whole cells; on a plate they keep off its edge. */
const FIT = 0.8,
  PIPE_FIT = 0.9;
const STRIPE = { width: 0.2, inset: 0.42, up: 0.03 } as const;
const PLATE = /^roof\.armour\.(?:(?:dark|steel|mark)\.)?(\d+)x(\d+)$/;
/** What stands on one cell of 4 m. The low ones may stand before letters. */
const MODULES = {
  hatch: { low: true },
  pipes: { low: true },
  vents: { low: false },
  fans: { low: false },
  aerial: { low: false },
} as const;
type Module = keyof typeof MODULES;
/** In this order over the cells of a roof, so that neighbours differ. */
const DECK: readonly Module[] = [
  "fans",
  "hatch",
  "vents",
  "pipes",
  "hatch",
  "vents",
  "aerial",
  "pipes",
];
const LOW: readonly Module[] = ["hatch", "pipes"];

const overlaps = (a: RoofClear, b: RoofClear) =>
  a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export function roofParts(
  w: number,
  d: number,
  seed: number,
  tiles: readonly KitRoofTile[],
  bay: boolean,
  clear: readonly RoofClear[] = [],
  taken: readonly RoofClear[] = [],
  /** Where something lies on the plates of a hangar. */
  plain: readonly RoofClear[] = [],
): { parts: KitRoofTile[]; stripes: RoofStripe[] } {
  const random = kitRandom(seed + 41),
    parts: KitRoofTile[] = [],
    stripes: RoofStripe[] = [],
    { cw, cd, x0, y0, columns, rows } = roofCells(w, d, bay),
    put = (id: string, x: number, y: number, z: number, scale = FIT) =>
      parts.push({ id, x, y, z, stretch: [scale, scale, scale] });
  if (!columns || !rows) return { parts, stripes };
  // The camera looks from the south: nothing high in the row before letters.
  const before = clear.map(([a, b, c]): RoofClear => [a, b - 1.2 * cd, c, b]);
  let next = Math.floor(random() * DECK.length);
  const module = (x: number, y: number, z: number, mx: number, my: number) => {
    const low = before.some((zone) => overlaps(zone, [x, y, x + mx, y + my])),
      kind = low ? LOW[next % LOW.length]! : DECK[next % DECK.length]!;
    next++;
    /** Off the corner of the cell, so that `size` metres stand in its middle. */
    const at = (size: number, room: number) => (room - size) / 2;
    if (kind === "fans")
      put("roof.machine.4x4", x + at(4 * FIT, mx), y + at(4 * FIT, my), z);
    else if (kind === "vents") {
      const left = x + at(4 * FIT, mx),
        foot = y + at(3 * FIT, my);
      put("roof.vent.2", left, foot, z);
      put("roof.vent.2", left + 2 * FIT, foot, z);
      put("roof.pipe.4", left, foot + 2 * FIT, z);
    } else if (kind === "hatch") {
      const under = 0.72;
      parts.push({
        id: "roof.armour.steel.4x4",
        x: x + at(4 * under, mx),
        y: y + at(4 * under, my),
        z,
        stretch: [under, under, 0.55],
      });
      put(
        "roof.hatch.2",
        x + at(2 * FIT, mx),
        y + at(2 * FIT, my),
        z + PLATE_M * 0.55,
      );
    } else if (kind === "aerial") {
      put("roof.armour.2x2", x + at(3.2, mx), y + at(3.2, my), z, 1);
      put(
        "roof.mast.1",
        x + at(3.2, mx) + 0.7,
        y + at(3.2, my) + 0.7,
        z + 0.3,
        0.6,
      );
      put("roof.vent.2", x + mx / 2, y + my / 2 - 0.2, z);
    } else {
      // Two pairs of pipes, each from a small housing and down through the plate.
      const left = x + at(3.3, mx);
      for (const row of [0.2, 0.55]) {
        const foot = y + my * row;
        put("roof.vent.2", left, foot, z, 0.45);
        put("roof.pipe.4", left + 0.8, foot + 0.15, z, 0.5);
        put("roof.pipe.corner", left + 2.8, foot + 0.15, z, 0.5);
      }
    }
  };
  const stripe = (x: number, y: number, mx: number, my: number, z: number) => {
    const { width, inset, up } = STRIPE,
      along = mx >= my,
      [a, b, c, e] = [x + inset, y + inset, x + mx - inset, y + my - inset];
    if (along)
      stripes.push(
        [a + 0.5, b, c - 0.5, b + width, z + up],
        [a + 0.5, e - width, c - 0.5, e, z + up],
      );
    else
      stripes.push(
        [a, b + 0.5, a + width, e - 0.5, z + up],
        [c - width, b + 0.5, c, e - 0.5, z + up],
      );
  };
  const free = (rect: RoofClear) => !clear.some((zone) => overlaps(zone, rect));

  if (bay) {
    // A hangar is made alike on both sides, with its middle left open.
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < Math.floor(columns / 2); i++) {
        const y = y0 + j * cd,
          both = [i, columns - 1 - i].map((n) => x0 + n * cw);
        if (!both.every((x) => free([x, y, x + cw, y + cd]))) continue;
        if ((i + j) % 2) continue;
        const kept = next;
        for (const x of both) {
          next = kept;
          const rect: RoofClear = [x, y, x + cw, y + cd];
          if (plain.some((zone) => overlaps(zone, rect))) continue;
          module(x, y, BAY_M, cw, cd);
        }
        next = kept + 1;
      }
    return { parts, stripes };
  }
  for (const { id, x, y } of tiles) {
    const size = PLATE.exec(id);
    if (!size) continue;
    const [mx, my] = [Number(size[1]), Number(size[2])];
    if (!free([x, y, x + mx, y + my])) continue;
    stripe(x, y, mx, my, PLATE_M);
    // Every other cell of a large plate stays calm.
    const skip = random() < 0.5 ? 1 : 0;
    for (let j = 0; j < my / 4; j++)
      for (let i = 0; i < mx / 4; i++)
        if (mx * my <= 16 || (i + j) % 2 === skip)
          module(x + 4 * i, y + 4 * j, PLATE_M, 4, 4);
    if (mx * my >= 32) put("roof.lamp", x + mx - 0.8, y + my - 0.8, PLATE_M, 1);
  }
  // A pipe along the bare deck beside the plates, as far as nothing stands there.
  if (y0 >= 1.5) {
    const y = y0 - 1,
      size = 4 * PIPE_FIT,
      runs = Math.floor((w - 3) / size),
      from = (w - runs * size) / 2,
      open = Array.from({ length: runs }, (_, i) => {
        const x = from + i * size,
          rect: RoofClear = [x - 0.8, y, x + size + 0.8, y + 0.9];
        return free(rect) && !taken.some((zone) => overlaps(zone, rect));
      });
    open.forEach((is, i) => {
      if (!is) return;
      const x = from + i * size;
      put("roof.pipe.4", x, y, 0, PIPE_FIT);
      if (!open[i + 1]) put("roof.pipe.corner", x + size, y, 0, PIPE_FIT);
      if (!open[i - 1]) put("roof.vent.2", x - 0.9, y - 0.05, 0, 0.5);
    });
  }
  return { parts, stripes };
}
