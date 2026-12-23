/** Floor plates. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { type Pt2 } from "./layers";
import { type StructureInput, type BuiltStructure, type Range } from "./input";
import { Pen, octagon } from "./pen";
import { areaOf, divideAt, fillTiles, insetOutline, partsIn } from "./outline";

export function floors(out: BuiltStructure, input: StructureInput) {
  const { floor, rooms } = input,
    outline = input.volumes.find((v) => v.rooms)?.outline ?? [],
    edge = insetOutline(outline, 0),
    rim = insetOutline(outline, 2);
  // What the hull has over and above its rooms, like the tip of a corner that
  // nobody walks on, is closed as well.
  const known = new Set(input.floors.map(({ cell }) => cell.join())),
    [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])],
    closed = new Pen(out, "outside", { x: 0, y: 0, turn: 0 });
  for (let x = Math.floor(Math.min(...xs)); x < Math.max(...xs); x++)
    for (let y = Math.floor(Math.min(...ys)); y < Math.max(...ys); y++) {
      if (known.has(`${x},${y}`)) continue;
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
  for (const room of rooms) {
    const pen = new Pen(out, room.id, { x: 0, y: 0, turn: 0 }),
      tiles = input.floors
        .filter((f) => f.room === room.id)
        .map(({ cell }) => cell.join());
    const [x0, y0, x1, y1] = room.rect,
      // A large room wears a border in the second colour of the ship.
      large = Math.min(x1 - x0, y1 - y0) >= 4 && tiles.length >= 24,
      rimmed = (k: string) => {
        const [x, y] = k.split(",").map(Number) as [number, number];
        return x === x0 || y === y0 || x === x1 - 1 || y === y1 - 1;
      };
    const sizes = room.works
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
      seed = room.works ? "works" : `${room.id}:0`,
      laid = [true, false].flatMap((border) =>
        fillTiles(
          tiles.filter((k) => (large && rimmed(k)) === border),
          sizes,
          seed,
        ).flatMap(({ x, y, w, d }) =>
          divideAt(outline, [x, y, w, d]).map((area) => ({ area, border })),
        ),
      );
    for (const {
      area: [x, y, w, d],
      border,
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
        room.works &&
        w === 2 &&
        middle &&
        (x + y) % 2 === 0 &&
        (tiles.length <= 40 || hash01("grate", x, y) < 0.35)
      ) {
        // A grate: bars over the dark, in a frame.
        for (const [a, b, c, e] of [
          [u[0], u[1], v[0], v[0] + 1],
          [u[0], u[1], v[1] - 1, v[1]],
          [u[0], u[0] + 1, v[0] + 1, v[1] - 1],
          [u[1] - 1, u[1], v[0] + 1, v[1] - 1],
        ] as const)
          pen.box(
            "floor.grate.frame",
            "floor",
            "trim",
            "up",
            [a, b],
            [c, e],
            [floor - 1, floor],
            { skip: "<", soft: [0.2, 0.3] },
          );
        for (let a = u[0] + 2; a < u[1] - 1; a += 2)
          pen.box(
            "floor.grate",
            "floor",
            "metal",
            "up",
            [a, a + 1],
            [v[0] + 1, v[1] - 1],
            [floor - 1, floor],
            { skip: "<", shade: 1.5 },
          );
        continue;
      }
      for (const plate of plates)
        pen.prism(
          "floor.plate",
          "floor",
          border ? "secondary" : room.works ? "metal" : "primary",
          "up",
          plate,
          [floor - 1, floor],
          {
            skip: "<",
            soft: [0.35, 0.5],
            shade:
              (border ? 1.4 : room.works ? 0.8 : 0.42) *
              (0.96 + 0.08 * hash01(room.id, x, y)),
          },
        );
      if (!whole) continue;
      if (!room.works || border) {
        pen.screws("up", u, v, floor);
        continue;
      }
      if (tiles.length > 40 && hash01("tread", x, y) > 0.3) continue;
      // Tread marks: four short bars round the middle of each tile.
      for (let i = 0; i < w; i++)
        for (const [a, b] of [
          [1, 1],
          [-1, 1],
          [-1, -1],
          [1, -1],
        ] as const) {
          const at: Pt2 = [
              u[0] + 8 + i * 16 + a * 3.6,
              (v[0] + v[1]) / 2 + b * 3.6,
            ],
            corner = (p: number, q: number): Pt2 => [
              at[0] + (a * p - b * q) * 0.7071,
              at[1] + (b * p + a * q) * 0.7071,
            ];
          pen.prism(
            "floor.tread",
            "paint",
            "metal",
            "up",
            [
              corner(-1.7, -0.45),
              corner(1.7, -0.45),
              corner(1.7, 0.45),
              corner(-1.7, 0.45),
            ],
            [floor, floor + 0.05],
            { skip: "<|", shade: 1.9 },
          );
        }
    }
  }
}
