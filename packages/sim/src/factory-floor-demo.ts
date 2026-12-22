/** Test layouts for the conveyor network. They are built with the same drag
 * rules a player would use, so a layout that loads also proves the snapping.
 * Test content only: not a station, a recipe or a balance proposal. */
import type { Product } from "@sidereal/content/industry-core";
import {
  applyRun,
  checkFixture,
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

/** First chain: rare earth and silica to lenses. A splitter shares the ore over
 * two smelters, a merger joins their oxides, and the glass crosses above. */
export function firstChainLayout(): FactoryLayout {
  let f = emptyLayout(30, 18);
  f.machines = [
    {
      id: "oxide-1",
      facility: "smelter",
      size: "md",
      x: 11.5,
      y: 14.5,
      turns: 0,
    },
    {
      id: "oxide-2",
      facility: "smelter",
      size: "md",
      x: 11.5,
      y: 9.5,
      turns: 0,
    },
    { id: "glass", facility: "smelter", size: "md", x: 11.5, y: 3.5, turns: 0 },
    {
      id: "lens",
      facility: "fabricator_sm",
      size: "md",
      x: 23,
      y: 8.5,
      turns: 0,
    },
  ];
  f.stores = [
    { id: "ore", x: 2, y: 13, turns: 0 },
    { id: "sand", x: 2, y: 5, turns: 0 },
    { id: "goods", x: 28, y: 8, turns: 0 },
  ];
  fixtures(f);
  f = lay(f, "ore", [3, 12], [6, 12], [7, 13], [9, 13]);
  f = lay(f, "branch", [5, 12], [5, 10], [9, 10]);
  f = lay(f, "oxide", [13, 13], [16, 13], [16, 7], [21, 7]);
  f = lay(f, "join", [13, 10], [16, 10]);
  f = lay(f, "sand", [3, 4], [9, 4]);
  f = lay(f, "glass", [13, 4], [18, 4], [18, 9], [21, 9]);
  f = lay(f, "lens", [24, 7], [26, 7]);
  return f;
}
export function firstChain(catalog: ReadonlyMap<string, Product>): Floor {
  return createFloor(
    catalog,
    firstChainLayout(),
    {
      "oxide-1": "rare-earth-oxides",
      "oxide-2": "rare-earth-oxides",
      glass: "glass",
      lens: "optics",
    },
    {
      ore: stockBin({ "rare-earth-concentrate": 600 }, [
        ["rare-earth-concentrate"],
        ["rare-earth-concentrate"],
      ]),
      sand: stockBin({ silica: 300 }, [["silica"], ["silica"]]),
      goods: emptyBin(),
    },
  );
}
