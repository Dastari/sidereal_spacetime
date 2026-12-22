/** The complete test factory: raw stock on the left, finished goods on the right.
 * Every recipe and quantity comes from the catalogue. Test content only: not a
 * station, a recipe or a balance proposal.
 *
 * - Ore ring: three ores share one loop. Sorters serve the smelters, and a
 *   splitter returns part of what goes round to the store, so the ring can
 *   never fill up with an ore nobody needs.
 * - Drone frames: aluminium and copper become duralumin, carbon and piped resin
 *   become fibre. Both are shared over two lines and cross on two levels.
 * - Forge line: nickel and phase quartz become phase nickel, over a walkway.
 * - Recycling: scrap becomes alloy sheets. */
import type { Product } from "@sidereal/content/industry-core";
import type { FactoryLayout, MachineSpot } from "./conveyor-layout";
import { checkTank } from "./conveyor-layout";
import { createFloor, type Floor } from "./factory-floor";
import {
  emptyBin,
  emptyLayout,
  fixtures,
  lay,
  stockBin,
  swap,
  trace,
} from "./factory-floor-demo";

const MACHINES: [
  id: string,
  facility: MachineSpot["facility"],
  x: number,
  y: number,
  order: string,
][] = [
  ["aluminum", "smelter", 13.5, 27.5, "aluminum-ingot"],
  ["copper", "smelter", 13.5, 21.5, "copper-cathode"],
  ["carbon", "smelter", 13.5, 15.5, "carbon-powder"],
  ["alloy", "smelter", 21.5, 24.5, "duralumin"],
  ["fiber", "composite_fabricator", 22, 15.5, "carbon-fiber"],
  ["frame-1", "fabricator_sm", 33, 24.5, "drone-frame"],
  ["frame-2", "fabricator_sm", 33, 15.5, "drone-frame"],
  ["finish-1", "fabricator_sm", 39, 24.5, "item:drone-frame"],
  ["finish-2", "fabricator_sm", 39, 15.5, "item:drone-frame"],
  ["nickel", "smelter", 13.5, 8.5, "nickel-ingot"],
  ["quartz", "chemical_refinery", 13.5, 2.5, "phase-quartz-lattice"],
  ["forge", "advanced_alloy_forge", 21, 6.5, "phase-nickel"],
  ["recycler", "recycler", 34.5, 2.5, "reclaimed-alloy"],
  ["sheet", "fabricator_sm", 40, 2.5, "alloy-sheet"],
];

export function testFactoryLayout(): FactoryLayout {
  let f = emptyLayout(50, 32);
  f.machines = MACHINES.map(([id, facility, x, y]) => ({
    id,
    facility,
    size: "md",
    x,
    y,
    turns: 0,
  }));
  f.stores = [
    { id: "ores", x: 3, y: 18, turns: 0 },
    { id: "minerals", x: 3, y: 6, turns: 0 },
    { id: "scrap", x: 30, y: 2, turns: 0 },
    { id: "goods", x: 48, y: 20, turns: 0 },
  ];
  f.tanks = [{ id: "resin", machine: "fiber" }];
  // One aisle between the lines, and one from the south door to it.
  for (let x = 0; x < 43; x++) f.walkways.push({ x, y: 11 });
  for (let y = 0; y < 11; y++) f.walkways.push({ x: 26, y }, { x: 27, y });
  fixtures(f);
  for (const tank of f.tanks) {
    const [wrong] = checkTank(f, tank);
    if (wrong) throw Error(tank.id + ": " + wrong.message);
  }

  // Up past the smelters, back over the top and down beside the ore store.
  f = trace(
    f,
    "ring",
    [8, 13],
    1,
    "f".repeat(17) + "lfl" + "f".repeat(17) + "lfl",
  );
  f = swap(f, [8, 14], { kind: "sorter", filter: ["carbonaceous-rock"] });
  f = swap(f, [8, 20], { kind: "sorter", filter: ["copper-ore"] });
  f = swap(f, [8, 26], { kind: "sorter", filter: ["bauxite"] });
  f = lay(f, "rock", [9, 14], [11, 14]);
  f = lay(f, "copper-ore", [9, 20], [11, 20]);
  f = lay(f, "bauxite", [9, 26], [11, 26]);
  f = lay(f, "ore", [4, 17], [6, 17]);
  f = lay(f, "surplus", [6, 24], [1, 24], [1, 18]);

  f = lay(f, "aluminum", [15, 26], [17, 26], [17, 25], [19, 25]);
  f = lay(f, "cathode", [15, 22], [17, 22], [17, 23], [19, 23]);
  f = lay(f, "powder", [15, 16], [19, 16]);
  f = lay(f, "alloy", [23, 25], [31, 25]);
  f = lay(f, "alloy-2", [29, 25], [29, 16], [31, 16]);
  f = lay(f, "fiber", [24, 14], [31, 14]);
  f = lay(f, "fiber-2", [26, 14], [26, 20], [26, 23, 1], [29, 23, 1], [31, 23]);
  f = lay(f, "frames-1", [34, 25], [37, 25]);
  f = lay(f, "frames-2", [34, 16], [37, 16]);
  f = lay(f, "drones-1", [40, 25], [43, 25], [43, 20], [46, 20]);
  f = lay(f, "drones-2", [40, 16], [43, 16], [43, 20]);

  f = lay(f, "nickel-ore", [4, 6], [6, 6], [6, 7], [11, 7]);
  f = lay(f, "quartz-ore", [4, 5], [6, 5], [6, 3], [11, 3]);
  f = lay(f, "nickel", [15, 7], [18, 7]);
  f = lay(f, "lattice", [15, 3], [17, 3], [17, 5], [18, 5]);
  f = swap(f, [16, 7], { kind: "buffer" });
  f = trace(f, "bridge", [23, 7], 0, "ff2ffb");
  f = lay(f, "forged", [29, 7], [45, 7], [45, 19], [46, 19]);
  f = lay(f, "scrap", [31, 1], [32, 1]);
  f = lay(f, "reclaimed", [36, 1], [38, 1]);
  f = lay(f, "sheets", [41, 1], [43, 1], [43, 7]);
  return f;
}

export function testFactory(catalog: ReadonlyMap<string, Product>): Floor {
  const layout = testFactoryLayout();
  return createFloor(
    catalog,
    layout,
    Object.fromEntries(MACHINES.map(([id, , , , order]) => [id, order])),
    {
      ores: stockBin(
        { bauxite: 4000, "copper-ore": 4000, "carbonaceous-rock": 4000 },
        [["bauxite", "copper-ore", "carbonaceous-rock"], []],
      ),
      minerals: stockBin({ "nickel-ore": 4000, "phase-quartz": 4000 }, [
        ["phase-quartz"],
        ["nickel-ore"],
      ]),
      scrap: stockBin({ "raw-scrap": 4000 }, [["raw-scrap"], []]),
      goods: emptyBin(),
    },
    "standard",
    { resin: { product: "polymer-resin", stock: 4000 } },
  );
}
