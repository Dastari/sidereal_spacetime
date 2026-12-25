/** Floor plates. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { hollows } from "./hollow";
import { type Pt2 } from "./layers";
import {
  type BuiltStructure,
  type Range,
  type StructureDoor,
  type StructureInput,
  type StructureRoom,
} from "./input";
import { Pen, octagon } from "./pen";
import { areaOf, divideAt, fillTiles, insetOutline, partsIn } from "./outline";

const FIELD = [
  [2, 2],
  [2, 1],
  [1, 2],
] as const;
/** Which tiles of a room wear the colour of the faction: the middle of a large
 * room, and a long hall but for its ends. Light tiles stay as a border along the
 * walls and as ways across a very large room. */
function fieldOf({
  rect: [x0, y0, x1, y1],
}: StructureRoom): (x: number, y: number) => boolean {
  const [w, d] = [x1 - x0, y1 - y0];
  if (Math.min(w, d) >= 4 && w * d >= 24) {
    /** Inside the border, and not on one of the ways that part a long side. */
    const inner = (at: number, size: number) => {
      if (at < 1 || at > size - 2) return false;
      const parts = size >= 12 ? Math.ceil((size - 1) / 9) : 1;
      return !Array.from({ length: parts - 1 }, (_, i) =>
        Math.round(((size - 1) * (i + 1)) / parts),
      ).includes(at);
    };
    return (x, y) => inner(x - x0, w) && inner(y - y0, d);
  }
  if (Math.max(w, d) < 10) return () => false;
  return (x, y) => (w > d ? x > x0 && x < x1 - 1 : y > y0 && y < y1 - 1);
}
/** Doors to keep clear, as on a station: behind them there is no air, or goods pass. */
function keepClear({ rooms }: StructureInput, sides: StructureDoor["rooms"]) {
  const uses = sides.map((id) => rooms.find((r) => r.id === id)?.use);
  if (uses.includes("cockpit")) return;
  return sides.includes(null)
    ? // In the lock or the hold itself.
      sides.find((id) => id !== null)
    : // Before the lock, on the side where people walk.
      uses.includes("airlock")
      ? sides[uses[0] === "airlock" ? 1 : 0]
      : undefined;
}
/** Marks on the floor: an angle in each corner of a large room, a bar where one
 * walks in, and stripes at a door to keep clear. */
function marks(
  out: BuiltStructure,
  input: StructureInput,
  { id, finish, rect: [x0, y0, x1, y1] }: StructureRoom,
) {
  const { floor, floors, doors, stands = [], grids = [] } = input,
    /** Whether something lies on it: a mark is seen whole or not at all. */
    covered = (places: typeof stands, u: Range, v: Range) =>
      places.some(
        ([ax, ay, bx, by]) =>
          u[1] > ax * 16 && u[0] < bx * 16 && v[1] > ay * 16 && v[0] < by * 16,
      ),
    pen = new Pen(out, id, { x: 0, y: 0, turn: 0 }),
    known = new Set(
      floors.filter((f) => f.room === id).map(({ cell }) => cell.join()),
    ),
    mark = (u: Range, v: Range) => {
      // Only where the whole of it lies on the floor of this room.
      const tile = (x: number, y: number) =>
        known.has(`${Math.floor(x / 16)},${Math.floor(y / 16)}`);
      if (tile(u[0], v[0]) && tile(u[1] - 0.01, v[1] - 0.01))
        pen.box(
          "floor.mark",
          "paint",
          "accent",
          "up",
          u,
          v,
          [floor, floor + 0.08],
          {
            skip: "<|",
          },
        );
    };
  const small = Math.min(x1 - x0, y1 - y0);
  if (small >= 4 && finish?.floor !== "carpet")
    for (const [x, sx] of [
      [x0 * 16 + 11, 1],
      [x1 * 16 - 11, -1],
    ] as const)
      for (const [y, sy] of [
        [y0 * 16 + 11, 1],
        [y1 * 16 - 11, -1],
      ] as const) {
        const span = (at: number, to: number): Range =>
          to > 0 ? [at, at + to] : [at + to, at];
        if (covered([...stands, ...grids], span(x, sx * 12), span(y, sy * 9.6)))
          continue;
        mark(span(x, sx * 12), span(y, sy * 1.6));
        mark(span(x, sx * 1.6), span(y + sy * 1.6, sy * 8));
      }
  for (const { a, b, rooms } of doors) {
    const clear = keepClear(input, rooms) === id;
    // A small room has no place for marks, but its hatch opens to space as well.
    if ((small < 3 && !clear) || !rooms.includes(id)) continue;
    const flat = Math.abs(a[1] - b[1]) < 0.01,
      m = [((a[0] + b[0]) / 2) * 16, ((a[1] + b[1]) / 2) * 16] as const,
      half = (Math.hypot(b[0] - a[0], b[1] - a[1]) * 16) / 2 - 4,
      way = flat
        ? Math.sign((y0 + y1) * 8 - m[1]) || 1
        : Math.sign((x0 + x1) * 8 - m[0]) || 1;
    {
      const at = 7;
      if (clear) {
        const deep: Range =
            way > 0
              ? [m[flat ? 1 : 0] + 4.5, m[flat ? 1 : 0] + 10]
              : [m[flat ? 1 : 0] - 10, m[flat ? 1 : 0] - 4.5],
          wide: Range = [
            m[flat ? 0 : 1] - half - 3,
            m[flat ? 0 : 1] + half + 3,
          ];
        if (!(flat ? covered(grids, wide, deep) : covered(grids, deep, wide)))
          stripes(pen, wide, deep, flat, floor);
        continue;
      }
      const across: Range =
        way > 0
          ? [m[flat ? 1 : 0] + at, m[flat ? 1 : 0] + at + 1.4]
          : [m[flat ? 1 : 0] - at - 1.4, m[flat ? 1 : 0] - at];
      const along: Range = [m[flat ? 0 : 1] - half, m[flat ? 0 : 1] + half];
      if (flat) mark(along, across);
      else mark(across, along);
    }
  }
}
/** Black and yellow, like the keep-clear bands of a station and the edge of a cargo grid. */
function stripes(
  pen: Pen,
  [from, to]: Range,
  [near, far]: Range,
  /** Whether it runs along x. */
  flat: boolean,
  floor: number,
) {
  const lay = (part: string, points: Pt2[], over: number) =>
      pen.prism(
        part,
        "paint",
        "accent",
        "up",
        flat ? points : points.map(([a, b]): Pt2 => [b, a]).reverse(),
        [floor + over, floor + over + 0.06],
        { skip: "<|" },
      ),
    n = Math.max(2, Math.round((to - from) / 5.2)),
    step = (to - from) / n,
    [low, high] = [near + 0.6, far - 0.6];
  lay(
    "floor.band",
    [
      [from, near],
      [to, near],
      [to, far],
      [from, far],
    ],
    0,
  );
  for (let k = 0; k < n; k++) {
    const a = from + k * step;
    lay(
      "floor.mark",
      [
        [a + 0.1, low],
        [a + step * 0.5, low],
        [a + step - 0.1, high],
        [a + step * 0.5, high],
      ],
      0.06,
    );
  }
}
/** A carpet: a band, a light line and the middle, each a hair higher. It lies free
 * of the walls and only where the whole of it has floor below it. */
function carpet(
  pen: Pen,
  { finish, rect: [x0, y0, x1, y1] }: StructureRoom,
  floor: number,
  tiles: ReadonlySet<string>,
  rim: readonly Pt2[][],
) {
  const small = Math.min(x1 - x0, y1 - y0),
    slot = finish!.tone;
  for (const inset of [small >= 4 ? 14 : 9, 18, 25]) {
    const u: Range = [x0 * 16 + inset, x1 * 16 - inset],
      v: Range = [y0 * 16 + inset, y1 * 16 - inset];
    if (Math.min(u[1] - u[0], v[1] - v[0]) < 12) return;
    const whole = octagon(u, v, 2),
      parts = partsIn(whole, rim);
    if (parts.length !== 1 || areaOf(parts[0]!) < areaOf(whole) - 1) continue;
    let free = true;
    for (let x = Math.floor(u[0] / 16); x * 16 < u[1]; x++)
      for (let y = Math.floor(v[0] / 16); y * 16 < v[1]; y++)
        free &&= tiles.has(`${x},${y}`);
    if (!free) continue;
    for (const [k, by, colour, shade] of [
      [0, 0, "secondary", 0.55],
      [1, 2.5, slot === "primary" ? "secondary" : "primary", 0.7],
      [2, 3.3, slot, 0.42],
    ] as const)
      pen.prism(
        "floor.carpet",
        "paint",
        colour,
        "up",
        octagon([u[0] + by, u[1] - by], [v[0] + by, v[1] - by], 2),
        [floor + k * 0.12, floor + (k + 1) * 0.12 + 0.08],
        { skip: "<", soft: k ? [0, 0] : [0.15, 0.1], shade },
      );
    return;
  }
}
export function floors(out: BuiltStructure, input: StructureInput) {
  const { floor, rooms } = input,
    outline = input.volumes.find((v) => v.rooms)?.outline ?? [],
    edge = insetOutline(outline, 0),
    rim = insetOutline(outline, 2);
  // What the hull has over and above its rooms, like the tip of a corner that
  // nobody walks on, is closed as well.
  const known = new Set(input.floors.map(({ cell }) => cell.join())),
    [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])],
    closed = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    free: string[] = [];
  for (let x = Math.floor(Math.min(...xs)); x < Math.max(...xs); x++)
    for (let y = Math.floor(Math.min(...ys)); y < Math.max(...ys); y++) {
      if (known.has(`${x},${y}`)) continue;
      free.push(`${x},${y}`);
      for (const shape of partsIn(
        octagon([x * 16, (x + 1) * 16], [y * 16, (y + 1) * 16], 0),
        edge,
      ))
        closed.prism(
          "floor.base",
          "floor",
          "secondary",
          "up",
          shape,
          [0, floor],
          { skip: "<|" },
        );
    }
  if (input.front) hollows(out, input, free);
  for (const room of rooms) {
    marks(out, input, room);
    const pen = new Pen(out, room.id, { x: 0, y: 0, turn: 0 }),
      tiles = input.floors
        .filter((f) => f.room === room.id)
        .map(({ cell }) => cell.join());
    const [x0, y0, x1, y1] = room.rect,
      within = [x0 * 16, y0 * 16, x1 * 16, y1 * 16] as const,
      // Large rooms and long halls wear the colour of the faction.
      look = room.finish?.floor,
      tone = room.finish?.tone ?? "secondary",
      metal = look ? look === "tread" || look === "grate" : room.works,
      coloured =
        look === "carpet" || look === "tile" ? () => false : fieldOf(room);
    if (look === "carpet") carpet(pen, room, floor, new Set(tiles), rim);
    const sizes =
        look === "tile"
          ? ([[1, 1]] as const)
          : metal
            ? ([
                [2, 1],
                [1, 1],
              ] as const)
            : x1 - x0 > y1 - y0
              ? ([
                  [2, 2],
                  [2, 1],
                  [1, 2],
                ] as const)
              : ([
                  [2, 2],
                  [1, 2],
                  [2, 1],
                ] as const),
      seed = metal ? "works" : `${room.id}:0`,
      laid = [true, false].flatMap((field) =>
        fillTiles(
          tiles.filter((k) => {
            const [x, y] = k.split(",").map(Number) as [number, number];
            return coloured(x, y) === field;
          }),
          field ? FIELD : sizes,
          seed,
        ).flatMap(({ x, y, w, d }) =>
          divideAt(outline, [x, y, w, d]).map((area) => ({ area, field })),
        ),
      );
    for (const {
      area: [x, y, w, d],
      field,
    } of laid) {
      const u: Range = [x * 16, (x + w) * 16],
        v: Range = [y * 16, (y + d) * 16],
        // One dark texel between two plates.
        full = octagon([u[0], u[1] - 1], [v[0], v[1] - 1], 1),
        plates = partsIn(full, rim),
        whole = plates.length === 1 && areaOf(plates[0]!) > areaOf(full) - 1;
      for (const shape of partsIn(octagon(u, v, 0), edge))
        pen.prism("floor.base", "floor", "dark", "up", shape, [0, floor - 1], {
          skip: "<|",
        });
      const middle = x > x0 && y > y0 && x + w < x1 && y + d < y1 && whole;
      if (
        metal &&
        w === 2 &&
        d === 1 &&
        middle &&
        (x + y) % 2 === 0 &&
        (look === "grate" || tiles.length <= 40 || hash01("grate", x, y) < 0.35)
      ) {
        // A grate over the dark.
        pen.box(
          "floor.grate",
          "floor",
          "metal",
          "up",
          [u[0], u[1] - 1],
          [v[0], v[1] - 1],
          [floor - 1, floor],
          { skip: "<", soft: [0.35, 0.5], skin: "grate", within },
        );
        continue;
      }
      // Small tiles, every other one in the colour of the room.
      if (look === "tile" && whole) {
        for (const i of [0, 1])
          for (const j of [0, 1])
            pen.box(
              "floor.tile",
              "floor",
              (i + j) % 2 && tone !== "primary" ? tone : "primary",
              "up",
              [u[0] + i * 8, u[0] + i * 8 + 7.4],
              [v[0] + j * 8, v[0] + j * 8 + 7.4],
              [floor - 1, floor],
              {
                skip: "<",
                soft: [0.3, 0.4],
                shade:
                  ((i + j) % 2 ? 0.36 : 0.56) *
                  (0.97 + 0.06 * hash01(room.id, x * 2 + i, y * 2 + j)),
              },
            );
        continue;
      }
      for (const plate of plates)
        pen.prism(
          field ? "floor.field" : "floor.plate",
          "floor",
          field ? tone : metal ? "metal" : "primary",
          "up",
          plate,
          [floor - 1, floor],
          {
            skip: "<",
            soft: [0.35, 0.5],
            skin: metal && !field ? "tread" : "floor",
            within,
            ...(!whole && {
              box: [u[0], v[0], u[1] - 1, v[1] - 1] as const,
            }),
            shade:
              (field ? 1 : metal ? 0.8 : 0.42) *
              (0.96 + 0.08 * hash01(room.id, x, y)),
          },
        );
    }
  }
}
