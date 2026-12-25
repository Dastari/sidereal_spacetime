/** Test layouts for the conveyor network. They are built with the same drag
 * rules a player would use, so a layout that loads also proves the snapping.
 * Test content only: not a station, a recipe or a balance proposal. */
import type { Product } from "@sidereal/content/industry-core";
import { HEADINGS, turn, type Heading } from "@sidereal/content/conveyor";
import {
  applyRun,
  checkFixture,
  FloorIndex,
  planRun,
  type ConveyorPiece,
  type FactoryLayout,
  type RunEnd,
} from "./conveyor-layout";
import { createFloor, type Bin, type Floor } from "./factory-floor";

type Point = readonly [x: number, y: number, level?: number];
export const emptyLayout = (width: number, depth: number): FactoryLayout => ({
  bounds: { x0: 0, y0: 0, x1: width, y1: depth },
  ceilingM: 6,
  pieces: [],
  machines: [],
  stores: [],
  walls: [],
  walkways: [],
});
/** Drag through each point in turn. Throws with the reason when it cannot. */
export function lay(
  layout: FactoryLayout,
  name: string,
  ...points: Point[]
): FactoryLayout {
  let n = 0;
  const end = ([x, y, level = 0]: Point): RunEnd => ({ x, y, level });
  for (let i = 1; i < points.length; i++) {
    const plan = planRun(
      layout,
      end(points[i - 1]),
      end(points[i]),
      () => name + "." + n++,
    );
    if (plan.problems.length)
      throw Error(
        name + " " + points[i].join() + ": " + plan.problems[0].message,
      );
    layout = applyRun(layout, plan.pieces);
  }
  return layout;
}
export function fixtures(layout: FactoryLayout) {
  for (const machine of layout.machines) {
    const [wrong] = checkFixture(layout, { machine });
    if (wrong) throw Error(machine.id + ": " + wrong.message);
  }
  for (const store of layout.stores) {
    const [wrong] = checkFixture(layout, { store });
    if (wrong) throw Error(store.id + ": " + wrong.message);
  }
  return layout;
}
export const swap = (
  layout: FactoryLayout,
  at: Point,
  change: Partial<ConveyorPiece>,
) => ({
  ...layout,
  pieces: layout.pieces.map((p) =>
    p.x === at[0] && p.y === at[1] && p.level === (at[2] ?? 0)
      ? { ...p, ...change }
      : p,
  ),
});
export const stockBin = (stock: Bin["stock"], lanes: string[][]): Bin => ({
  stock,
  capacity: 100000,
  lanes,
});
export const emptyBin = (capacity = 100000): Bin => ({ stock: {}, capacity });

/** First chain: iron and nickel to metal frames. A splitter shares the iron ore over
 * two smelters, a merger joins their ingots, and the nickel crosses above. The
 * frame line of Keystone (`factory-line-designs.ts`) is this layout. */
export function firstChainLayout(): FactoryLayout {
  let f = emptyLayout(30, 18);
  f.machines = [
    {
      id: "iron-1",
      facility: "smelter",
      size: "md",
      x: 11.5,
      y: 14.5,
      turns: 0,
    },
    {
      id: "iron-2",
      facility: "smelter",
      size: "md",
      x: 11.5,
      y: 9.5,
      turns: 0,
    },
    {
      id: "nickel",
      facility: "smelter",
      size: "md",
      x: 11.5,
      y: 3.5,
      turns: 0,
    },
    {
      id: "press",
      facility: "advanced_alloy_forge",
      size: "md",
      x: 23,
      y: 8.5,
      turns: 0,
    },
  ];
  f.stores = [
    { id: "ore", x: 2, y: 13, turns: 0 },
    { id: "nickel-ore", x: 2, y: 5, turns: 0 },
    { id: "goods", x: 28, y: 8, turns: 0 },
  ];
  fixtures(f);
  f = lay(f, "ore", [3, 12], [6, 12], [7, 13], [9, 13]);
  f = lay(f, "branch", [5, 12], [5, 10], [9, 10]);
  f = lay(f, "iron", [13, 13], [16, 13], [16, 7], [20, 7]);
  f = lay(f, "join", [13, 10], [16, 10]);
  f = lay(f, "nickel-ore", [3, 4], [9, 4]);
  f = lay(f, "nickel", [13, 4], [18, 4], [18, 9, 1], [20, 9]);
  f = lay(f, "frames", [25, 7], [26, 7]);
  return f;
}
export function firstChain(catalog: ReadonlyMap<string, Product>): Floor {
  return createFloor(
    catalog,
    firstChainLayout(),
    {
      "iron-1": "iron-ingot",
      "iron-2": "iron-ingot",
      nickel: "nickel-ingot",
      press: "metal-frame",
    },
    {
      ore: stockBin({ "iron-ore": 600 }, [["iron-ore"], ["iron-ore"]]),
      "nickel-ore": stockBin({ "nickel-ore": 300 }, [
        ["nickel-ore"],
        ["nickel-ore"],
      ]),
      goods: emptyBin(),
    },
  );
}

/** Pieces written out by hand, for shapes a drag would lay differently.
 * f forward, l and r corners, u and d ramps, B buffer, 1 to 3 a lift up by
 * that many levels and a to c a lift down. */
export function trace(
  layout: FactoryLayout,
  name: string,
  [x, y, level = 0]: Point,
  heading: Heading,
  steps: string,
): FactoryLayout {
  const pieces: ConveyorPiece[] = [];
  let h = heading;
  for (const step of steps) {
    const up = "123".indexOf(step) + 1,
      down = "abc".indexOf(step) + 1;
    const kind = up
      ? "lift-up"
      : down
        ? "lift-down"
        : (
            {
              f: "straight",
              l: "corner-left",
              r: "corner-right",
              u: "ramp-up",
              d: "ramp-down",
              B: "buffer",
            } as const
          )[step]!;
    const drop = step === "d" ? 1 : down;
    pieces.push({
      id: name + "." + pieces.length,
      kind,
      x,
      y,
      level: level - drop,
      turns: h,
      ...(up || down ? { rise: up || down } : {}),
    });
    level += (step === "u" ? 1 : up) - drop;
    if (step === "l") h = turn(h, 1);
    if (step === "r") h = turn(h, 3);
    const cells = step === "u" || step === "d" ? 2 : 1;
    x += HEADINGS[h][0] * cells;
    y += HEADINGS[h][1] * cells;
  }
  const next = applyRun(layout, pieces);
  const index = new FloorIndex(next);
  const [wrong] = index.problems();
  if (wrong) throw Error(name + " " + wrong.other + ": " + wrong.message);
  return next;
}

/** One of each belt pattern, every one between its own bins. */
export const PATTERNS = [
  { name: "Corners and S-bends", x: 0, y: 23 },
  { name: "Parallel runs", x: 16, y: 23 },
  { name: "Splitter T", x: 32, y: 23 },
  { name: "Cross-over on two levels", x: 0, y: 12 },
  { name: "Rising spiral and lift", x: 16, y: 12 },
  { name: "Loop with merger and sorters", x: 32, y: 12 },
  { name: "Three stacked levels", x: 0, y: 1 },
  { name: "Four belts into one", x: 16, y: 1 },
  { name: "Buffer and bridge over a walkway", x: 32, y: 1 },
] as const;
type Lanes = Record<string, number>[];
export function patternLayout(): FactoryLayout {
  let f = emptyLayout(46, 33);
  const store = (id: string, n: number, x: number, y: number) =>
    f.stores.push({ id, x: PATTERNS[n].x + x, y: PATTERNS[n].y + y, turns: 0 });
  for (const [n, ins, outs] of [
    [0, [7], [3]],
    [1, [6], [3]],
    [2, [5], [7, 2]],
    [3, [7, 2], [7, 2]],
    [4, [2], [5]],
    [5, [2], [5]],
    [6, [7, 4], [7, 4]],
    [7, [8, 5, 2], [5]],
    [8, [6], [6]],
  ] as const) {
    ins.forEach((y, k) => store("in" + n + k, n, 1, y));
    outs.forEach((y, k) => store("out" + n + k, n, 13, y));
  }
  const { x } = PATTERNS[8];
  for (let y = 0; y < 11; y++)
    f.walkways.push({ x: x + 7, y }, { x: x + 8, y });
  fixtures(f);
  const at = (n: number, [x, y, level = 0]: Point): Point => [
    PATTERNS[n].x + x,
    PATTERNS[n].y + y,
    level,
  ];
  const drag = (n: number, name: string, ...points: Point[]) =>
    (f = lay(f, name, ...points.map((p) => at(n, p))));
  const write = (n: number, name: string, p: Point, h: Heading, s: string) =>
    (f = trace(f, name, at(n, p), h, s));
  write(0, "bends", [2, 7], 0, "frlrlflfrfrfffflfff");
  drag(1, "outer", [2, 6], [7, 6], [7, 3], [11, 3]);
  drag(1, "inner", [2, 5], [6, 5], [6, 2], [11, 2]);
  drag(2, "trunk", [2, 4], [5, 4]);
  drag(2, "north", [5, 4], [5, 6], [11, 6]);
  drag(2, "south", [5, 4], [5, 1], [11, 1]);
  drag(3, "under", [2, 6], [7, 6], [7, 1], [11, 1]);
  write(3, "over", [2, 1], 0, "flffrufffdlfr");
  write(4, "spiral", [2, 2], 0, "fffululul" + "ffffl" + "ffffc" + "lfffrf");
  write(5, "loop", [5, 5], 3, "fffflffflfffflfffl");
  drag(5, "feed", [2, 1], [3, 1], [3, 3], [5, 3]);
  drag(5, "first", [9, 3], [10, 3], [10, 4], [11, 4]);
  drag(5, "second", [9, 5], [11, 5]);
  write(6, "ground", [2, 4], 0, "ffflrffrlfff");
  write(6, "middle", [2, 3], 0, "1flfrffffrflaf");
  write(6, "top", [2, 6], 0, "2rlfffffflrb");
  drag(7, "main", [2, 4], [11, 4]);
  drag(7, "left", [2, 7], [5, 7], [5, 4]);
  drag(7, "right", [2, 1], [5, 1], [5, 4]);
  drag(7, "far", [2, 8], [8, 8], [8, 4]);
  write(8, "hop", [2, 5], 0, "ffB2ffffbf");
  f = swap(f, at(5, [9, 3]), { kind: "sorter", filter: ["steel"] });
  f = swap(f, at(5, [9, 5]), { kind: "sorter", filter: ["copper-cathode"] });
  return f;
}
/** Belts only: no machines, so a sheet of patterns shows nothing but motion. */
export function patternFloor(catalog: ReadonlyMap<string, Product>): Floor {
  const layout = patternLayout();
  const goods: Record<string, Lanes> = {
    in00: [{ "iron-ore": 9000 }, { "iron-ore": 9000 }],
    in10: [{ "copper-ore": 9000 }, { "titanium-ore": 9000 }],
    in20: [{ steel: 9000 }, {}],
    in30: [{ sulfur: 9000 }, {}],
    in31: [{ "chlorine-salts": 9000 }, {}],
    in40: [{}, { "copper-cathode": 9000 }],
    in50: [{ steel: 9000, "copper-cathode": 9000, glass: 5 }, {}],
    in60: [{ "aluminum-ingot": 9000 }, {}],
    in61: [{ "nickel-ore": 9000 }, { bauxite: 9000 }],
    in70: [{ wire: 9000 }, { bearing: 9000 }],
    in71: [{ coil: 9000 }, {}],
    in72: [{ servo: 9000 }, {}],
    in80: [{ "raw-scrap": 9000 }, {}],
  };
  const bins: Record<string, Bin> = {};
  for (const { id } of layout.stores) {
    const lanes = goods[id];
    bins[id] = lanes
      ? stockBin(
          Object.assign({}, ...lanes),
          lanes.map((l) => Object.keys(l)),
        )
      : emptyBin(1e6);
  }
  return createFloor(catalog, layout, {}, bins);
}
