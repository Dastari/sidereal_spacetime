import {
  supports,
  assemblyKind,
  assemblyBill,
  footprint,
} from "./factory-overhead";
/** Production lines that an operator can set up (#565), each for one room of a
 * station plan or one kind of ship. */
import {
  BELT_Z_M,
  MACHINE_HEIGHT_M,
  MAX_LEVEL,
  PIECE_POWER_KW,
  STORE,
  TANK,
  type PieceLook,
} from "@sidereal/content/conveyor";
import { machineLayout } from "@sidereal/content/factory";
import type { Facility } from "@sidereal/content/industry-core";
import { machineNumbers } from "@sidereal/content/machine-numbers";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationThingId } from "@sidereal/content/station-things";
import type {
  DeckCollisionFrame,
  DeckObstacle,
} from "./construction-collision";
import {
  FloorIndex,
  machineCells,
  pieceCells,
  storeCells,
  tankCells,
  surfaceM,
  undersideM,
  type FactoryLayout,
} from "./conveyor-layout";
import {
  emptyLayout,
  firstChainLayout,
  fixtures,
  lay,
  swap,
} from "./factory-floor-demo";
import { laneIds } from "./factory";
import { handDesign } from "./hand-machines";
import { glassOfScreen } from "./breakable-glass";
import type { PageScreenPlace } from "./page-screens";
import {
  beamGlassGroupOf,
  beamHeightBand,
  type BeamObject,
  type PrefabBeamModel,
} from "./prefab-beam";

export type LineCrate = {
  /** The store of the layout that this crate stands in. */
  store: string;
  name: string;
  /** Products each outlet of the crate gives to its belt. None: goods go in. */
  lanes?: string[][];
  /** Where a person stands to open it, in metres of the layout. */
  access: StationPoint;
  /** On a station, who may take goods: a transfer policy of its container. On a
   * ship its owner and crew with cargo access may, as with every crate. */
  policy?: "read_only" | "staff_only" | "free";
};
export type LineDesign = {
  id: string;
  name: string;
  /** Where it fits. In a station plan the origin is in metres of the wing, in a
   * ship in metres of the ship. */
  place: { planId: string; room: string } | { prefabId: string };
  /** Corner of the layout. */
  origin: StationPoint;
  layout: FactoryLayout;
  /** What each machine makes. */
  orders: Record<string, string>;
  crates: LineCrate[];
  /** The liquid in each tank of the layout. An operator fills it. */
  tanks?: Record<string, string>;
  /** Small machines on a station that anybody may use by hand, one person at each. */
  public?: true;
};
/** Cells and weight of a crate. */
export const LINE_CRATE = { width: 12, height: 10, maxMassKg: 1200 } as const;
/** An empty crate, aboard a ship that has to push it. */
export const LINE_CRATE_TARE_KG = 180;

function ironLayout() {
  let f = emptyLayout(21, 9);
  f.stores = [
    { id: "ore", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 18, y: 4, turns: 0 },
  ];
  f.machines = [
    {
      id: "smelter",
      facility: "smelter",
      size: "md",
      x: 9.5,
      y: 4.5,
      turns: 0,
    },
  ];
  fixtures(f);
  f = lay(f, "ore", [3, 3], [7, 3]);
  f = lay(f, "goods", [11, 3], [16, 3]);
  return f;
}
/** Three smelters, each with its own inlet of a large parts fabricator. */
function cellLayout() {
  let f = emptyLayout(28, 18);
  const smelter = (id: string, y: number) =>
    ({ id, facility: "smelter", size: "md", x: 9.5, y, turns: 0 }) as const;
  f.machines = [
    smelter("copper", 14.5),
    smelter("carbon", 9.5),
    smelter("nickel", 4.5),
    {
      id: "cells",
      facility: "fabricator_sm",
      size: "lg",
      x: 20,
      y: 9.5,
      turns: 0,
    },
  ];
  f.stores = [
    { id: "copper-ore", x: 2, y: 14, turns: 0 },
    { id: "rock", x: 2, y: 9, turns: 0 },
    { id: "nickel-ore", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 26, y: 10, turns: 0 },
  ];
  fixtures(f);
  f = lay(f, "copper-ore", [3, 13], [7, 13]);
  f = lay(f, "rock", [3, 8], [7, 8]);
  f = lay(f, "nickel-ore", [3, 3], [7, 3]);
  f = lay(f, "copper", [11, 13], [16, 13], [16, 11], [18, 11]);
  f = lay(f, "carbon", [11, 8], [14, 8], [14, 9], [18, 9]);
  f = lay(f, "nickel", [11, 5], [16, 5], [16, 7], [18, 7]);
  return lay(f, "parts", [21, 9], [24, 9]);
}
/** Crate, one medium machine, crate. */
function shortLayout(facility: "smelter" | "recycler") {
  let f = emptyLayout(13, 8);
  f.stores = [
    { id: "ore", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 12, y: 4, turns: 0 },
  ];
  f.machines = [
    { id: facility, facility, size: "md", x: 7.5, y: 4.5, turns: 0 },
  ];
  fixtures(f);
  f = lay(f, "ore", [3, 3], [5, 3]);
  return lay(f, "goods", [9, 3], [10, 3]);
}
/** Two smelters, each with a press of its own behind it. */
function sheetLayout() {
  let f = emptyLayout(21, 15);
  const rows = [
    ["", 4],
    ["-2", 11],
  ] as const;
  f.stores = rows.flatMap(([n, y]) => [
    { id: "ore" + n, x: 2, y, turns: 0 as const },
    { id: "goods" + n, x: 19, y, turns: 0 as const },
  ]);
  f.machines = rows.flatMap(([n, y]) => [
    {
      id: "smelter" + n,
      facility: "smelter" as const,
      size: "md" as const,
      x: 7.5,
      y: y + 0.5,
      turns: 0 as const,
    },
    {
      id: "press" + n,
      facility: "advanced_alloy_forge" as const,
      size: "md" as const,
      x: 14,
      y: y + 0.5,
      turns: 0 as const,
    },
  ]);
  fixtures(f);
  for (const [n, y] of rows) {
    f = lay(f, "ore" + n, [3, y - 1], [5, y - 1]);
    f = lay(f, "ingots" + n, [9, y - 1], [11, y - 1]);
    f = lay(f, "sheets" + n, [16, y - 1], [17, y - 1]);
  }
  return f;
}
/** Two metals out of one crate, each on its own belt into the press. */
function pressLayout() {
  let f = emptyLayout(16, 8);
  f.stores = [
    { id: "metal", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 14, y: 4, turns: 0 },
  ];
  f.machines = [
    {
      id: "press",
      facility: "advanced_alloy_forge",
      size: "md",
      x: 9,
      y: 4.5,
      turns: 0,
    },
  ];
  fixtures(f);
  f = lay(f, "iron", [3, 3], [6, 3]);
  f = lay(f, "nickel", [3, 4], [4, 4], [4, 5], [6, 5]);
  return lay(f, "frames", [11, 3], [12, 3]);
}
/** Resin out of a tank and carbon become lining, and lining and metal frames become the frames of drones. The
 * second machine works back towards the first crate: the bay is short. */
function droneLayout() {
  let f = emptyLayout(14, 14);
  f.stores = [
    { id: "carbon", x: 2, y: 4, turns: 0 },
    { id: "frames", x: 13, y: 11, turns: 2 },
    { id: "goods", x: 3, y: 11, turns: 2 },
  ];
  f.machines = [
    {
      id: "composite",
      facility: "composite_fabricator",
      size: "md",
      x: 8,
      y: 4.5,
      turns: 0,
    },
    {
      id: "fabricator",
      facility: "fabricator_sm",
      size: "md",
      x: 8,
      y: 10.5,
      turns: 2,
    },
  ];
  fixtures(f);
  f.tanks = [{ id: "resin", machine: "composite" }];
  f = lay(f, "carbon", [3, 3], [5, 3]);
  f = lay(f, "lining", [10, 3], [11, 3], [11, 9], [9, 9]);
  f = lay(f, "metal-frames", [11, 11], [9, 11]);
  return lay(f, "goods", [6, 11], [4, 11]);
}
/** The tanks of a new line, with so much in each. */
export const lineTanks = ({ tanks }: LineDesign, stock = 0) =>
  Object.fromEntries(
    Object.entries(tanks ?? {}).map(([id, product]) => [
      id,
      { product, stock },
    ]),
  );
/** One crate of ore serves two refineries, and one crate takes what they make. */
function crystalLayout() {
  let f = emptyLayout(13, 13);
  f.stores = [
    { id: "ore", x: 2, y: 6, turns: 0 },
    { id: "goods", x: 12, y: 6, turns: 0 },
  ];
  f.machines = (["refinery", "refinery-2"] as const).map((id, i) => ({
    id,
    facility: "chemical_refinery",
    size: "md",
    x: 7.5,
    y: 3.5 + i * 6,
    turns: 0,
  }));
  fixtures(f);
  f = lay(f, "ore", [3, 5], [4, 5], [4, 4], [5, 4]);
  f = lay(f, "ore-2", [3, 6], [4, 6], [4, 8], [5, 8]);
  f = lay(f, "goods", [9, 4], [10, 4], [10, 5]);
  return lay(f, "goods-2", [9, 8], [10, 8], [10, 6]);
}
/** Mixed ore passes two sorters: iron and nickel turn off to crates beside the
 * belt, all the rest runs to the end. */
function sortLayout() {
  let f = emptyLayout(36, 8);
  f.stores = [
    { id: "ore", x: 2, y: 2, turns: 0 },
    { id: "iron", x: 15, y: 6, turns: 0 },
    { id: "nickel", x: 29, y: 6, turns: 0 },
    { id: "goods", x: 34, y: 2, turns: 0 },
  ];
  fixtures(f);
  f = lay(f, "trunk", [3, 1], [32, 1]);
  f = lay(f, "iron", [10, 1], [10, 5], [13, 5]);
  f = lay(f, "nickel", [24, 1], [24, 5], [27, 5]);
  f = swap(f, [10, 1], { kind: "sorter", filter: ["iron-ore"] });
  return swap(f, [24, 1], { kind: "sorter", filter: ["nickel-ore"] });
}
/** Crates and nothing else: a crane fills and empties them. */
function yardLayout() {
  const f = emptyLayout(26, 4);
  f.stores = [
    { id: "ore-1", x: 2, y: 2, turns: 0 },
    { id: "ore-2", x: 5, y: 2, turns: 0 },
    { id: "metal-1", x: 18, y: 2, turns: 0 },
    { id: "metal-2", x: 21, y: 2, turns: 0 },
    { id: "metal-3", x: 24, y: 2, turns: 0 },
  ];
  return fixtures(f);
}
/** A long belt from one crate to another. */
function carryLayout(lengthM: number) {
  const f = emptyLayout(lengthM, 4);
  f.stores = [
    { id: "from", x: 2, y: 2, turns: 0 },
    { id: "goods", x: lengthM - 2, y: 2, turns: 0 },
  ];
  return lay(fixtures(f), "belt", [3, 1], [lengthM - 4, 1]);
}
/** One small machine of each kind in a row, with nothing but their hand slots. */
const BENCHES = [
  ["smelter", "smelter", "iron-ingot"],
  ["press", "advanced_alloy_forge", "alloy-sheet"],
  ["refinery", "chemical_refinery", "phase-quartz-lattice"],
  ["polymer", "polymer_plant", "polymer-resin"],
  ["parts", "fabricator_sm", "patch-kit"],
] as const;
function benchLayout(
  benches: readonly (readonly [string, Facility, ...unknown[]])[] = BENCHES,
  width = 28,
) {
  const f = emptyLayout(width, 5);
  f.machines = benches.map(([id, facility], i) => ({
    id,
    facility,
    size: "sm",
    // Machines of three metres stand between two cells.
    x: 3 + i * 5 + (machineLayout(facility, "sm").widthM % 2) / 2,
    y: 2.5,
    turns: 0,
  }));
  return fixtures(f);
}
/** Crate, belt, small smelter, belt, crate: along the port cargo wing of the
 * Bastion, forward to its door. The aisle beside it stays free. */
function holdLayout() {
  let f = emptyLayout(4, 12);
  f.stores = [
    { id: "ore", x: 2, y: 2, turns: 1 },
    { id: "goods", x: 2, y: 11, turns: 1 },
  ];
  f.machines = [
    {
      id: "smelter",
      facility: "smelter",
      size: "sm",
      x: 1.5,
      y: 6.5,
      turns: 1,
    },
  ];
  fixtures(f);
  f = lay(f, "ore", [1, 3], [1, 4]);
  f = lay(f, "goods", [1, 8], [1, 9]);
  return f;
}
const oreCrate = (
  store: string,
  name: string,
  ore: string,
  access: StationPoint,
): LineCrate => ({
  store,
  name,
  lanes: [[ore], [ore]],
  access,
  policy: "staff_only",
});
const yardCrate = (
  store: string,
  name: string,
  access: StationPoint,
): LineCrate => ({ store, name, access, policy: "staff_only" });
export const LINE_DESIGNS: readonly LineDesign[] = [
  {
    id: "keystone-iron",
    name: "Iron line",
    place: { planId: "keystone", room: "factory" },
    // Beside the way in from Belt Street, clear of the goods hoists and the furniture.
    origin: [126, 57],
    layout: ironLayout(),
    orders: { smelter: "iron-ingot" },
    crates: [
      {
        store: "ore",
        name: "Ore crate",
        lanes: [["iron-ore"], ["iron-ore"]],
        access: [2, 5.5],
        policy: "staff_only",
      },
      {
        store: "goods",
        name: "Ingot crate",
        access: [18, 5.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-yard",
    name: "Crane yard",
    place: { planId: "keystone", room: "factory" },
    // Below the bridge crane, which carries ore from here to the iron line and its ingots back.
    origin: [123, 51],
    layout: yardLayout(),
    orders: {},
    crates: [
      yardCrate("ore-1", "Ore crate 1", [2, 0.5]),
      yardCrate("ore-2", "Ore crate 2", [5, 0.5]),
      yardCrate("metal-1", "Metal crate 1", [18, 0.5]),
      yardCrate("metal-2", "Metal crate 2", [21, 0.5]),
      yardCrate("metal-3", "Metal crate 3", [24, 0.5]),
    ],
  },
  {
    id: "keystone-frames",
    name: "Frame line",
    place: { planId: "keystone", room: "factory" },
    // The west half of the hall, south of the way in.
    origin: [87, 25],
    // Iron over a splitter into two smelters, their ingots together again, and
    // nickel across above them.
    layout: firstChainLayout(),
    orders: {
      "iron-1": "iron-ingot",
      "iron-2": "iron-ingot",
      nickel: "nickel-ingot",
      press: "metal-frame",
    },
    crates: [
      oreCrate("ore", "Iron ore crate", "iron-ore", [2, 14.5]),
      oreCrate("nickel-ore", "Nickel ore crate", "nickel-ore", [2, 6.5]),
      {
        store: "goods",
        name: "Frame crate",
        access: [28, 9.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-cells",
    name: "Battery cell line",
    place: { planId: "keystone", room: "factory" },
    origin: [119, 25],
    layout: cellLayout(),
    orders: {
      copper: "copper-cathode",
      carbon: "carbon-powder",
      nickel: "nickel-ingot",
      cells: "battery-cell",
    },
    crates: [
      oreCrate("copper-ore", "Copper ore crate", "copper-ore", [2, 15.5]),
      oreCrate("rock", "Carbon rock crate", "carbonaceous-rock", [2, 10.5]),
      oreCrate("nickel-ore", "Nickel ore crate", "nickel-ore", [2, 5.5]),
      {
        store: "goods",
        name: "Cell crate",
        access: [26, 11.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-benches",
    name: "Hand machines",
    place: { planId: "keystone", room: "factory" },
    // Along the way in from the lifts.
    origin: [88, 49],
    layout: benchLayout(),
    orders: Object.fromEntries(BENCHES.map(([id, , makes]) => [id, makes])),
    crates: [],
    public: true,
  },
  {
    id: "keystone-sheets",
    name: "Sheet line",
    place: { planId: "keystone", room: "refinery" },
    // The east half of the refinery, in front of the tanks.
    origin: [39, 44],
    layout: sheetLayout(),
    orders: {
      smelter: "iron-ingot",
      press: "alloy-sheet",
      "smelter-2": "iron-ingot",
      "press-2": "alloy-sheet",
    },
    crates: [
      oreCrate("ore", "Iron ore crate", "iron-ore", [2, 5.5]),
      oreCrate("ore-2", "Iron ore crate 2", "iron-ore", [2, 12.5]),
      {
        store: "goods",
        name: "Sheet crate",
        access: [19, 5.5],
        policy: "staff_only",
      },
      {
        store: "goods-2",
        name: "Sheet crate 2",
        access: [19, 12.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-press",
    name: "Frame press",
    place: { planId: "keystone", room: "refinery" },
    origin: [39, 62],
    layout: pressLayout(),
    orders: { press: "metal-frame" },
    crates: [
      {
        store: "metal",
        name: "Ingot crate",
        lanes: [["iron-ingot"], ["nickel-ingot"]],
        access: [2, 5.5],
        policy: "staff_only",
      },
      {
        store: "goods",
        name: "Frame crate",
        access: [14, 5.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-glass",
    name: "Glass line",
    place: { planId: "keystone", room: "refinery" },
    // The west half, between the tanks and the way through the room.
    origin: [18, 46],
    layout: shortLayout("smelter"),
    orders: { smelter: "glass" },
    crates: [
      oreCrate("ore", "Silica crate", "silica", [2, 5.5]),
      {
        store: "goods",
        name: "Glass crate",
        access: [12, 5.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-crystals",
    name: "Crystal line",
    place: { planId: "keystone", room: "refinery" },
    origin: [18, 54],
    layout: crystalLayout(),
    orders: {
      refinery: "phase-quartz-lattice",
      "refinery-2": "phase-quartz-lattice",
    },
    crates: [
      oreCrate("ore", "Quartz crate", "phase-quartz", [2, 7.5]),
      {
        store: "goods",
        name: "Crystal crate",
        access: [12, 7.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-recycling",
    name: "Recycling line",
    place: { planId: "keystone", room: "recycle" },
    // Under the hoppers, where the scrap comes down.
    origin: [67, 25],
    layout: shortLayout("recycler"),
    orders: { recycler: "iron-ingot" },
    crates: [
      oreCrate("ore", "Scrap crate", "raw-scrap", [2, 5.5]),
      {
        store: "goods",
        name: "Ingot crate",
        access: [12, 5.5],
        policy: "staff_only",
      },
    ],
  },
  {
    // Recycling itself is for the people who work there, so this one stands beside the
    // other hand machines.
    id: "keystone-bench-recycler",
    name: "Hand recycler",
    place: { planId: "keystone", room: "factory" },
    origin: [116, 49],
    layout: benchLayout([["recycler", "recycler"]], 8),
    orders: { recycler: "iron-ingot" },
    crates: [],
    public: true,
  },
  {
    id: "keystone-bench-composite",
    name: "Hand composite fabricator",
    place: { planId: "keystone", room: "factory" },
    // In the same row, past the pallets.
    origin: [129, 49],
    layout: benchLayout([["composite", "composite_fabricator"]], 8),
    orders: { composite: "armor-liner" },
    crates: [],
    public: true,
  },
  {
    id: "keystone-bench-heavy",
    name: "Heavy fabricator",
    place: { planId: "keystone", room: "factory" },
    // East of the composite bench, beyond the yard crates and clear of the overhead walkway.
    origin: [136, 55],
    layout: benchLayout([["heavy", "fabricator_lg"]], 8),
    orders: { heavy: "item:station-core" },
    crates: [],
    public: true,
  },
  {
    id: "keystone-drones",
    name: "Drone frame line",
    place: { planId: "keystone", room: "shops" },
    // The bay behind the benches, where two fabricators were only drawn.
    origin: [180, 58],
    layout: droneLayout(),
    orders: { composite: "armor-liner", fabricator: "drone-frame" },
    tanks: { resin: "polymer-resin" },
    crates: [
      oreCrate("carbon", "Carbon crate", "carbon-powder", [2, 5.5]),
      oreCrate("frames", "Metal frame crate", "metal-frame", [13, 12.5]),
      {
        store: "goods",
        name: "Drone frame crate",
        access: [3, 12.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-sorting",
    name: "Ore sorting belt",
    place: { planId: "keystone", room: "hopper" },
    // In front of the hoppers.
    origin: [16, 24],
    layout: sortLayout(),
    orders: {},
    crates: [
      {
        store: "ore",
        name: "Mixed ore crate",
        lanes: [["iron-ore", "nickel-ore", "copper-ore"], []],
        access: [2, 3.5],
        policy: "staff_only",
      },
      {
        store: "iron",
        name: "Iron ore crate",
        access: [15, 7.5],
        policy: "staff_only",
      },
      {
        store: "nickel",
        name: "Nickel ore crate",
        access: [29, 7.5],
        policy: "staff_only",
      },
      {
        store: "goods",
        name: "Copper ore crate",
        access: [34, 3.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-street-west",
    name: "Sheet belt",
    place: { planId: "keystone", room: "belts" },
    // From the refinery to the warehouse, clear of the sign over x 108.
    origin: [87, 78],
    layout: carryLayout(20),
    orders: {},
    crates: [
      {
        store: "from",
        name: "Sheet crate",
        lanes: [["alloy-sheet"], []],
        access: [2, 3.5],
        policy: "staff_only",
      },
      {
        store: "goods",
        name: "Sheet crate, far end",
        access: [18, 3.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "keystone-street-east",
    name: "Frame belt",
    place: { planId: "keystone", room: "belts" },
    // From the factory hall to the shops.
    origin: [134, 78],
    layout: carryLayout(32),
    orders: {},
    crates: [
      {
        store: "from",
        name: "Frame crate",
        lanes: [["metal-frame"], []],
        access: [2, 3.5],
        policy: "staff_only",
      },
      {
        store: "goods",
        name: "Frame crate, far end",
        access: [30, 3.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "bastion-iron",
    name: "Iron line",
    place: { prefabId: "fed.l.bastion" },
    // Aft end of the port cargo wing: x runs inboard, y runs forward.
    origin: [-10, -12],
    layout: holdLayout(),
    orders: { smelter: "iron-ingot" },
    crates: [
      {
        store: "ore",
        name: "Ore crate",
        lanes: [["iron-ore"], ["iron-ore"]],
        access: [2.5, 3.5],
      },
      { store: "goods", name: "Ingot crate", access: [2, 12.5] },
    ],
  },
];
export const lineDesign = (id: string) =>
  LINE_DESIGNS.find((design) => design.id === id) ?? handDesign(id);

/** The room of a station that a design is made for. */
export function lineRoom(designId: string) {
  const place = lineDesign(designId)?.place;
  return place && "room" in place ? place.room : undefined;
}

/** Power a line draws while it runs. */
export const lineLoadKw = ({
  machines,
  pieces,
}: Pick<FactoryLayout, "machines" | "pieces">) =>
  machines.reduce(
    (sum, m) => sum + machineNumbers(m.facility).powerKw * laneIds(m).length,
    0,
  ) + pieces.reduce((sum, p) => sum + PIECE_POWER_KW[p.kind], 0);
/** The same with only these lanes at work. */
export const lanesLoadKw = (
  { machines, pieces }: Pick<FactoryLayout, "machines" | "pieces">,
  lanes: ReadonlySet<string>,
) =>
  machines.reduce(
    (sum, m) =>
      sum +
      machineNumbers(m.facility).powerKw *
        laneIds(m).filter((id) => lanes.has(id)).length,
    lineLoadKw({ machines: [], pieces }),
  );

/** Empty weight of what stands there without its crates, which weigh
 * `LINE_CRATE_TARE_KG` each with their goods. */
const MACHINE_KG = { sm: 300, md: 1600, lg: 5000, xl: 14_000 } as const;
const PIECE_KG = 35;
const TANK_KG = 120;
/** The weight of the machines, belts and tanks of a line, and its middle in the metres
 * of the layout. `held`: what is in each tank now. */
export function lineMass(
  layout: FactoryLayout,
  held: Readonly<Record<string, { stock: number }>> = {},
) {
  const { machines, pieces, tanks = [] } = layout;
  let [massKg, x, y] = [0, 0, 0];
  const add = (kg: number, px: number, py: number) => {
    massKg += kg;
    x += kg * px;
    y += kg * py;
  };
  for (const a of layout.overhead ?? []) {
    const b = footprint(a);
    add(
      Object.values(assemblyBill(assemblyKind(a))).reduce((n, m) => n + m, 0),
      (b.x0 + b.x1) / 2,
      (b.y0 + b.y1) / 2,
    );
  }
  for (const m of machines) add(MACHINE_KG[m.size], m.x, m.y);
  for (const p of pieces) add(PIECE_KG, p.x + 0.5, p.y + 0.5);
  for (const t of tanks)
    for (const { x, y } of tankCells({ ...layout, tanks: [t] }))
      // A liquid is counted in kilograms.
      add(TANK_KG + (held[t.id]?.stock ?? 0), x + 0.5, y + 0.5);
  return massKg && { massKg, x: x / massKg, y: y / massKg };
}

/** How far somebody stands from a machine, in the metres of the layout. */
export function machineGapM(
  { machines }: Pick<FactoryLayout, "machines">,
  machineId: string,
  [x, y]: StationPoint,
): number {
  const machine = machines.find(({ id }) => id === machineId);
  if (!machine) return Infinity;
  const cells = machineCells(machine);
  const gap = (at: number, all: number[]) =>
    Math.max(Math.min(...all) - at, 0, at - Math.max(...all) - 1);
  return Math.hypot(
    gap(
      x,
      cells.map((c) => c.x),
    ),
    gap(
      y,
      cells.map((c) => c.y),
    ),
  );
}

/** Maximum planar distance (m) from a penetrating ship hull impact to a machine footprint edge. */
export const HULL_IMPACT_MACHINE_RADIUS_M = 3.5;

export interface HullImpactMachineHit {
  machineId: string;
  distanceM: number;
  damage: number;
}

/**
 * Determine which machines on a ship-board factory line are hit by a
 * penetrating hull strike at ship-local `impact` (`[x, y]` in metres), with
 * linear distance falloff from each machine's footprint edge (#422).
 */
export function hullImpactMachineHits(
  layout: Pick<FactoryLayout, "machines">,
  lineOrigin: StationPoint,
  impact: StationPoint,
  penetrationDamage: number,
  radiusM: number = HULL_IMPACT_MACHINE_RADIUS_M,
): HullImpactMachineHit[] {
  if (
    !(penetrationDamage > 0) ||
    !Number.isFinite(penetrationDamage) ||
    !(radiusM > 0) ||
    !Number.isFinite(radiusM) ||
    !Number.isFinite(impact[0]) ||
    !Number.isFinite(impact[1]) ||
    !layout.machines.length
  ) {
    return [];
  }
  const rel: StationPoint = [
    impact[0] - lineOrigin[0],
    impact[1] - lineOrigin[1],
  ];
  const hits: HullImpactMachineHit[] = [];
  for (const machine of layout.machines) {
    const distanceM = machineGapM(layout, machine.id, rel);
    if (!(distanceM < radiusM)) continue;
    const damage = Math.round(penetrationDamage * (1 - distanceM / radiusM));
    if (damage > 0) hits.push({ machineId: machine.id, distanceM, damage });
  }
  hits.sort(
    (a, b) =>
      a.distanceM - b.distanceM || a.machineId.localeCompare(b.machineId),
  );
  return hits;
}

/** Head room of a person under a belt. */
const HEAD_M = 1.9;
type Box = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Set for a belt that one can go over. */
  topM?: number;
};
/** Top of each model above its belt surface; a lift's is that of its upper end. */
const LOOK_TOP_M: Record<PieceLook, number> = {
  straight: 0.09,
  "corner-left": 0.09,
  "corner-right": 0.09,
  "end-stop": 0.23,
  bridge: 0.26,
  "feed-in": 0.58,
  "feed-out": 0.58,
  splitter: 0.12,
  merger: 0.12,
  sorter: 0.62,
  buffer: 0.64,
  "ramp-up": 0.98,
  "ramp-down": 0.98,
  "lift-up": 0.59,
  "lift-down": 0.59,
};
/** The lower half of a ramp is this much lower than the upper one. */
const RAMP_HALF_M = 0.45;
const cm = (m: number) => Math.round(m * 100) / 100;
/** The top of a plain belt on the deck with nothing above it. Hoods at the ports of machines
 * and crates, ramps, lifts and junctions stay closed. */
function openBelt(floor: FloorIndex, p: FactoryLayout["pieces"][number]) {
  if (p.level) return undefined;
  for (let level = 1; level <= MAX_LEVEL; level++)
    if (floor.piece(p.x, p.y, level)) return undefined;
  const look = floor.look(p);
  return look === "end-stop" || look === "straight" || look.startsWith("corner")
    ? cm(BELT_Z_M + LOOK_TOP_M[look])
    : undefined;
}
/** Whole cells as few boxes. */
function boxesOf(cells: readonly { x: number; y: number }[]): Box[] {
  const rows = new Map<number, Set<number>>();
  for (const { x, y } of cells) {
    if (!rows.has(y)) rows.set(y, new Set());
    rows.get(y)!.add(x);
  }
  const boxes: Box[] = [];
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const cells = [...rows.get(y)!].sort((a, b) => a - b);
    for (let i = 0; i < cells.length;) {
      const x0 = cells[i];
      let x1 = x0;
      while (i < cells.length && cells[i] === x1) (x1++, i++);
      const above = boxes.find((b) => b.y1 === y && b.x0 === x0 && b.x1 === x1);
      if (above) above.y1++;
      else boxes.push({ x0, y0: y, x1, y1: y + 1 });
    }
  }
  return boxes;
}
/** The floor a line takes up, as few boxes. People pass under a high belt. */
export function lineBoxes(layout: FactoryLayout): Box[] {
  const floor = new FloorIndex(layout);
  const cells = new Map<number | undefined, { x: number; y: number }[]>();
  const add = (cell: { x: number; y: number }, topM?: number) => {
    const known = cells.get(topM);
    if (known) known.push(cell);
    else cells.set(topM, [cell]);
  };
  for (const p of layout.pieces) {
    const topM = openBelt(floor, p);
    for (const c of pieceCells(p))
      if (undersideM(c.level) < HEAD_M) add(c, topM);
  }
  for (const s of layout.stores) storeCells(s).forEach((c) => add(c));
  tankCells(layout).forEach((c) => add(c));
  const boxes = [...cells].flatMap(([topM, own]) =>
    boxesOf(own).map((b) => (topM === undefined ? b : { ...b, topM })),
  );
  boxes.push(...layout.machines.map(machineBox));
  if (layout.overhead) boxes.push(...layout.overhead.flatMap(supports));
  return boxes;
}
/** A machine stands half a metre into its outer rows and leaves the rest free. */
function machineBox(m: FactoryLayout["machines"][number]): Box {
  const { widthM, depthM } = machineLayout(m.facility, m.size);
  const [w, d] = m.turns % 2 ? [depthM, widthM] : [widthM, depthM];
  return {
    x0: m.x - w / 2,
    y0: m.y - d / 2,
    x1: m.x + w / 2,
    y1: m.y + d / 2,
  };
}
/** What of a line stops a shot, each part between its real heights above the floor. Apart from
 * the obstacles, so that walking stays as cheap as it is. */
export const FACTORY_MACHINE_BEAM_MARKER = ":machine:";

export const factoryMachineBeamId = (lineId: string, machineId: string) =>
  `factory:${lineId}${FACTORY_MACHINE_BEAM_MARKER}${machineId}`;

export function parseFactoryMachineBeamId(
  targetId: string,
): { lineId: string; machineId: string } | undefined {
  if (!targetId.startsWith("factory:")) return undefined;
  const rest = targetId.slice("factory:".length);
  const sep = rest.lastIndexOf(FACTORY_MACHINE_BEAM_MARKER);
  if (sep <= 0 || sep >= rest.length - FACTORY_MACHINE_BEAM_MARKER.length)
    return undefined;
  return {
    lineId: rest.slice(0, sep),
    machineId: rest.slice(sep + FACTORY_MACHINE_BEAM_MARKER.length),
  };
}

/** Id of a display among the glass, and the body it is built into as a beam knows that. */
export const MACHINE_DISPLAY = `screen:${stationThingId("machine", "")}`;
export function machineOfDisplay(id: string) {
  const [line, machine] = id.slice(MACHINE_DISPLAY.length).split("#");
  return id.startsWith(MACHINE_DISPLAY) && machine
    ? factoryMachineBeamId(line!, machine)
    : undefined;
}
/** A model for beams with these displays. The box that stands for a machine is looser than what is drawn, so a shot
 * at the display meets that first: the display goes before its own machine (#3345). */
export function withDisplays(
  model: PrefabBeamModel,
  screens: readonly PageScreenPlace[],
): PrefabBeamModel {
  const all = beamGlassGroupOf(
    screens.map((s) => glassOfScreen(s)),
    true,
  );
  if (!all) return model;
  return {
    ...model,
    glassGroups: [...(model.glassGroups ?? []), all],
    surfacePanes: {
      get: (body) => {
        const own = all.panes.filter((p) => machineOfDisplay(p.id) === body);
        return own.length ? own : model.surfacePanes?.get(body);
      },
    },
  };
}

export function lineBeamObjects(
  lineId: string,
  layout: FactoryLayout,
  [x, y]: StationPoint,
): BeamObject[] {
  const out: BeamObject[] = [];
  const add = (
    design: string,
    lowM: number,
    topM: number,
    boxes: Box[],
    id?: string,
  ) => {
    for (const { x0, y0, x1, y1 } of boxes)
      out.push({
        id: id ?? `factory:${lineId}:beam-${out.length}`,
        design,
        polygon: [
          [x + x0, y + y0],
          [x + x1, y + y0],
          [x + x1, y + y1],
          [x + x0, y + y1],
        ],
        z: beamHeightBand(topM, lowM),
      });
  };
  const floor = new FloorIndex(layout);
  const belts = new Map<
    string,
    { lowM: number; topM: number; cells: { x: number; y: number }[] }
  >();
  for (const p of layout.pieces) {
    const look = floor.look(p),
      cells = pieceCells(p),
      ramp = look === "ramp-up" || look === "ramp-down",
      last = look.startsWith("lift")
        ? Math.max(...cells.map(({ level }) => level))
        : p.level;
    // A piece on the deck stands on its legs, a raised one hangs.
    const lowM = p.level ? undersideM(p.level) : 0;
    cells.forEach((cell, i) => {
      if (cell.level !== p.level) return;
      const upper = (look === "ramp-up") === i >= cells.length / 2;
      const topM = cm(
        surfaceM(last) + LOOK_TOP_M[look] - (ramp && !upper ? RAMP_HALF_M : 0),
      );
      const key = `${lowM}:${topM}`,
        known = belts.get(key);
      if (known) known.cells.push(cell);
      else belts.set(key, { lowM, topM, cells: [cell] });
    });
  }
  for (const { lowM, topM, cells } of belts.values())
    add("machine", lowM, topM, boxesOf(cells));
  add("crate", 0, STORE.heightM, boxesOf(layout.stores.flatMap(storeCells)));
  add("machine", 0, TANK.heightM, boxesOf(tankCells(layout)));
  for (const m of layout.machines)
    add(
      "machine",
      0,
      MACHINE_HEIGHT_M[m.facility],
      [machineBox(m)],
      factoryMachineBeamId(lineId, m.id),
    );
  return out;
}
/** The same floor as collision, in metres of the place the line stands in. */
export const lineObstacles = (
  lineId: string,
  layout: FactoryLayout,
  [x, y]: StationPoint,
): DeckObstacle[] =>
  lineBoxes(layout).map(({ x0, y0, x1, y1, topM }, i) => ({
    id: `factory:${lineId}:${i}`,
    definitionId: "factory",
    vertices: [
      [x + x0, y + y0],
      [x + x1, y + y0],
      [x + x1, y + y1],
      [x + x0, y + y1],
    ],
    ...(topM !== undefined && { topM, runs: true as const }),
  }));

/** A walking frame with the lines on that deck as solid things. */
export const withLines = (
  frame: DeckCollisionFrame,
  lines: readonly DeckObstacle[],
): DeckCollisionFrame =>
  lines.length
    ? {
        ...frame,
        obstacles: [...frame.obstacles, ...lines],
        segments: [
          ...frame.segments,
          ...lines.flatMap((o) =>
            o.vertices.map((a, i) => ({
              id: `${o.id}:${i}`,
              a,
              b: o.vertices[(i + 1) % o.vertices.length]!,
              halfWidthM: 0,
            })),
          ),
        ],
      }
    : frame;
