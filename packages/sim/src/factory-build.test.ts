/** Building a line in the cargo rooms of real ships (#699). */
import { expect, test, vi } from "vitest";
import { madeIn } from "@sidereal/content/industry-core";
import { isInventoryItem } from "@sidereal/content/inventory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  addBills,
  BUILD_MACHINES,
  BUILD_PRICES,
  machineKindOf,
  buildRooms,
  createBuildSite,
  pieceAt,
  readBuildEdits,
  roomFits,
  snapFixture,
  snapTank,
  type BuildEdit,
} from "./factory-build";
import { census, createFloor, rebuildFloor, type Floor } from "./factory-floor";
import { emptyBin, emptyLayout, lay, stockBin } from "./factory-floor-demo";
import { advanceFloor } from "./factory-line";
import { lineDesign } from "./factory-line-designs";
import {
  changeOrder,
  handLoad,
  handRoom,
  orderNeeds,
  handStock,
  handTake,
  orderLimit,
  setRecipe,
  serveOrders,
  startOrder,
} from "./factory-orders";
import { budgetLeft, machineBudget } from "./machine-budget";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { SCOPED_INVENTORY_LIMITS } from "./scoped-inventory";
import { prefabWalkFrame } from "./prefab-construction";

vi.setConfig({ testTimeout: 30_000 });
const components = prefabComponentCatalogFor("ship-components-v1@4");
const catalog = manufacturingCatalog();
const any = () => true;

type Input = Parameters<typeof createBuildSite>[0];
function siteOf(ship: string, roomId: string, over: Partial<Input> = {}) {
  const doc = prefabById(ship)!;
  const room = buildRooms(doc, components).find(({ id }) => id === roomId)!;
  const [door] = room.doors;
  const builder: StationPoint = door
    ? [(door.x0 + door.x1) / 2, (door.y0 + door.y1) / 2]
    : [(room.x0 + room.x1) / 2, (room.y0 + room.y1) / 2];
  return createBuildSite({
    room,
    frame: prefabWalkFrame(doc, components),
    builder,
    people: [builder],
    ...over,
  });
}
/** Crate, belt, smelter, belt, crate along the starboard cargo wing. */
const LINE: BuildEdit[] = [
  { do: "crate", x: 2, y: 2, turns: 1 },
  { do: "smelter", x: 1.5, y: 5.5, turns: 1 },
  { do: "crate", x: 2, y: 9, turns: 1 },
  { do: "belt", from: [1, 2], to: [1, 4] },
  { do: "belt", from: [1, 6], to: [1, 8] },
];
const wing = (over: Partial<Input> = {}) =>
  siteOf("fed.l.bastion", "cargo-s", over);
function run(edits = LINE): Floor {
  const { layout, problem } = wing().draft(edits);
  expect(problem).toBeUndefined();
  const floor = createFloor(catalog, { ...layout, ...EMPTY }, {}, {});
  rebuildFloor(floor, layout, () => BUILD_MACHINES.smelter.target);
  for (const bin of Object.values(floor.state.bins)) bin.capacity = 1000;
  return floor;
}
const EMPTY = { pieces: [], machines: [], stores: [] };

test("what fits into the cargo rooms of every ship", () => {
  const fits: Record<string, string[]> = { line: [], smelter: [], nothing: [] };
  for (const doc of PREFAB_SHIPS)
    for (const { id } of buildRooms(doc, components))
      fits[roomFits(siteOf(doc.id, id))]!.push(`${doc.id} ${id}`);
  // The window tells the player which of these their room is.
  expect(fits).toEqual({
    line: [
      "fed.l.bastion cargo-s",
      "fed.l.bastion cargo-p",
      "fed.m.heron-fleet cargo",
      "fed.l.albatross-fleet cargo",
      "fed.l.albatross-fleet stores",
      "fed.l.albatross-fleet forward-hold",
    ],
    smelter: [
      "fed.l.bastion cargo",
      "rj.l.maw cargo",
      "rj.l.maw cargo-2",
      "au.l.cathedral cargo",
      "fed.l.kestrel-fleet cargo",
    ],
    nothing: [
      "fed.s.wren-plan hold",
      "fed.m.crest cargo",
      "rj.s.jackal hold",
      "rj.m.marauder cargo",
      "ind.m.mule ore",
      "ind.m.mule bay",
      "fed.m.wayfarer cargo",
    ],
  });
});

test("a whole line in one go: its price, its pieces and the ways to its crates", () => {
  const draft = wing().draft(LINE);
  expect(draft.problem).toBeUndefined();
  expect(draft.added.map(({ kind }) => kind).sort()).toEqual([
    "belt",
    "belt",
    "crate",
    "crate",
    "smelter",
  ]);
  expect(draft.cost).toEqual({ "iron-ingot": 34, "copper-cathode": 4 });
  expect(draft.access.size).toBe(2);
  expect(draft.layout).not.toHaveProperty("taken");
  // The server gets the same answer from the text the client sends.
  const again = wing().draft(readBuildEdits(JSON.stringify(LINE)));
  expect(again.layout).toEqual(draft.layout);
});

test("a crate opens from its front and from the side, wherever it stands", () => {
  const near = ([x, y]: StationPoint, at: StationPoint) =>
    Math.hypot(x - at[0], y - at[1]) <= SCOPED_INVENTORY_LIMITS.reachM;
  // Against the end wall: the front looks along the wing to the door.
  for (const turns of [0, 1] as const) {
    const { access, problem } = wing().draft([
      { do: "crate", x: 2, y: 2, turns },
    ]);
    expect(problem).toBeUndefined();
    const [at] = [...access.values()];
    for (const from of [
      [8, -8.5],
      [6.6, -9.2],
      [9.2, -8.5],
    ] as StationPoint[])
      expect([turns, from, near(at!, from)]).toEqual([turns, from, true]);
  }
});

test("a built line waits for an order, then turns ore into ingots", () => {
  const floor = run();
  const [machine] = Object.keys(floor.state.plants);
  expect(floor.state.status[machine!]).toBe("idle");
  const ore = floor.state.layout.stores[0]!.id;
  floor.state.bins[ore]!.stock = { "iron-ore": 200 };
  advanceFloor(floor, 2000);
  expect(floor.state.bins[ore]!.stock).toEqual({ "iron-ore": 200 });
  startOrder(floor, machine!, "iron-ingot", 5, any);
  advanceFloor(floor, 20_000);
  const goods = floor.state.layout.stores[1]!.id;
  expect(floor.state.bins[goods]!.stock).toEqual({ "iron-ingot": 40 });
});

test("a belt laid while a machine has an order brings what it needs", () => {
  const floor = run(LINE.slice(0, 3));
  const [machine] = Object.keys(floor.state.plants);
  const [ore] = floor.state.layout.stores;
  floor.state.bins[ore!.id]!.stock = { "iron-ore": 200 };
  startOrder(floor, machine!, "iron-ingot", 0, any);
  advanceFloor(floor, 1000);
  expect(floor.state.status[machine!]).toBe("starved");
  const site = wing({ line: { x: 6, y: -12, layout: floor.state.layout } });
  const { layout, problem } = site.draft([LINE[3]!]);
  expect(problem).toBeUndefined();
  rebuildFloor(floor, layout, () => "");
  serveOrders(floor, any);
  advanceFloor(floor, 2000);
  expect(floor.state.plants[machine!]!.output["iron-ingot"]).toBeGreaterThan(0);
});

test("a small smelter works alone by hand", () => {
  const floor = run([LINE[1]!]);
  const [m] = Object.keys(floor.state.plants) as [string];
  expect(orderLimit(floor, m, "iron-ingot", any)).toBeUndefined();
  startOrder(floor, m, "iron-ingot", 0, any);
  expect(handRoom(floor, m, "nickel-ore").reason).toMatch(/no use/);
  expect(handRoom(floor, m, "iron-ore").room).toBe(64);
  handLoad(floor, m, "iron-ore", 25);
  expect(handRoom(floor, m, "iron-ore").room).toBe(39);
  advanceFloor(floor, 20_000);
  // Two batches of ten; five are left over.
  expect(handStock(floor, m, "out")).toEqual({ "iron-ingot": 16 });
  expect(handStock(floor, m, "in")).toEqual({ "iron-ore": 5 });
  handTake(floor, m, "out", { "iron-ingot": 10 });
  expect(handStock(floor, m, "out")).toEqual({ "iron-ingot": 6 });
  expect(() => handTake(floor, m, "out", { "iron-ingot": 7 })).toThrow();
  // Another order asks for the ore back, which a person takes out by hand.
  changeOrder(floor, m, "stop");
  handTake(floor, m, "in", { "iron-ore": 5 });
  handTake(floor, m, "out", { "iron-ingot": 6 });
  expect(startOrder(floor, m, "copper-cathode", 1, any).goods).toEqual({});
  handLoad(floor, m, "copper-ore", 10);
  advanceFloor(floor, 20_000);
  expect(handStock(floor, m, "out")).toHaveProperty("copper-cathode");
});

test("each larger machine fits in the Albatross freight lock bay and costs its exact plant recipe", () => {
  const ship = "fed.l.albatross-fleet";
  const site = siteOf(ship, "cargo", {
    budget: machineBudget(prefabById(ship)!, components.revision),
  });
  const narrower = [
    siteOf(ship, "stores"),
    wing(),
    siteOf("fed.l.bastion", "cargo-p"),
  ];
  const machines = Object.values(BUILD_MACHINES).filter((m) => m.size !== "sm");
  expect(machines).toHaveLength(30);
  for (const { facility, size, target } of machines) {
    const kind = machineKindOf(facility, size);
    expect(site.stops(kind, []), kind).toBeUndefined();
    expect(BUILD_PRICES[kind], kind).toEqual(
      catalog.get(`plant:${facility}:${size}`)!.recipe!.inputs,
    );
    const product = madeIn(catalog.get(target)!, facility);
    expect(product.recipe?.facility, kind).toBe(facility);
    expect(product.setAside, kind).toBeFalsy();
    // The other stock rooms the XL tool recommends.
    if (size === "xl")
      for (const hold of narrower) {
        const fits = ![
          "advanced_alloy_forge",
          "composite_fabricator",
          "fabricator_lg",
        ].includes(facility);
        expect(
          hold.stops(kind, []) === undefined,
          hold.room.name + " " + kind,
        ).toBe(fits);
      }
    expect(Object.keys(BUILD_PRICES[kind]).sort()).toEqual([
      "copper-cathode",
      "iron-ingot",
    ]);
  }
});
test("a module fabricator takes both materials by belt and leaves a ship part in its storage", () => {
  const { facility, size, target } = BUILD_MACHINES.mediumModuleFabricator;
  let layout = emptyLayout(21, 9);
  layout.stores = [{ id: "parts", x: 2, y: 4, turns: 0 }];
  layout.machines = [{ id: "m", facility, size, x: 9.5, y: 4.5, turns: 0 }];
  layout = lay(layout, "a", [3, 3], [7, 3]);
  layout = lay(layout, "b", [3, 4], [5, 4], [5, 5], [7, 5]);
  const floor = createFloor(
    catalog,
    layout,
    { m: target },
    {
      parts: stockBin({ ...catalog.get(target)!.recipe!.inputs }, [[], []]),
    },
  );
  changeOrder(floor, "m", "stop");
  startOrder(floor, "m", target, 1, isInventoryItem);
  advanceFloor(floor, 72000);
  expect(handStock(floor, "m", "out")).toEqual({ [target]: 1 });
});
test("large machines snap every lane to the grid and need clear feeds before payment", () => {
  const site = wing();
  const [x, y] = snapFixture("largeRefinery", 0, [3, 0], site.layout.bounds);
  const machine = { do: "largeRefinery", x, y, turns: 0 } as const;
  const draft = site.draft([machine, { do: "tank", x: 0, y: 2 }]);
  expect(draft.problem).toBeUndefined();
  expect(draft.cost).toEqual({ "iron-ingot": 77, "copper-cathode": 18 });
  expect(site.draft([{ ...machine, turns: 2 }]).problem).toMatch(/input belt/);
  expect(
    site.draft([{ ...machine, do: "largeVat", turns: 2 }]).problem,
  ).toMatch(/tank/);
  expect(site.draft([{ ...machine, x: x - 0.5 }]).problem).toMatch(/grid/);
  expect(
    wing({ budget: { powerKw: 143, heatKw: 500, heatPerKw: 0 } }).draft([
      machine,
    ]).problem,
  ).toMatch(/144 kW/);
  expect(site.stops("xlHeavyFabricator", [])?.what).toBe("room");
});

test("a medium refinery drinks from a tank that people fill, and keeps both halves of the water (#1757)", () => {
  const refinery: BuildEdit = {
    do: "mediumRefinery",
    x: 2.5,
    y: 2.5,
    turns: 0,
  };
  const tank: BuildEdit = { do: "tank", x: 0, y: 2 };
  const site = wing();
  expect(site.draft([tank]).problem).toMatch(
    "pipe inlet of a medium or larger machine",
  );
  expect(
    site.draft([{ do: "refinery", x: 1.5, y: 5.5, turns: 1 }, tank]).problem,
  ).toMatch("pipe inlet of a medium or larger machine");
  const { layout } = site.draft([refinery]);
  expect(snapTank(layout, [0.9, 1])).toEqual([0, 2]);
  expect(site.draft([refinery, tank, tank]).problem).toBeDefined();
  const both = site.draft([refinery, tank]);
  expect(both.added.map(({ kind }) => kind)).toEqual([
    "mediumRefinery",
    "tank",
  ]);

  const floor = run([refinery]);
  const [m] = Object.keys(floor.state.plants) as [string];
  floor.state.plants[m]!.target = "liquid-oxygen";
  expect(orderLimit(floor, m, "liquid-oxygen", any)).toMatch("distilled water");
  expect(handRoom(floor, m, "distilled-water").room).toBe(0);
  rebuildFloor(floor, both.layout, () => "");
  startOrder(floor, m, "liquid-oxygen", 0, any);
  handLoad(floor, m, "distilled-water", 25);
  advanceFloor(floor, 20_000);
  expect(handStock(floor, m, "out")).toEqual({
    "liquid-oxygen": 14,
    "liquid-hydrogen": 6,
  });
  expect(handStock(floor, m, "in")).toEqual({ "distilled-water": 5 });

  // Paint wants resin: a tank with water in it cannot bring it, an empty one can.
  changeOrder(floor, m, "stop");
  handLoad(floor, m, "distilled-water", 3);
  expect(orderLimit(floor, m, "hull-paint", any)).toMatch("polymer resin");
  handTake(floor, m, "in", { "distilled-water": 8 });
  expect(orderLimit(floor, m, "hull-paint", any)).toMatch("a belt with iron");
  handLoad(floor, m, "distilled-water", 7);
  // Whoever takes the tank away gets back what is in it.
  const id = both.layout.tanks![0]!.id;
  const taken = wing({
    line: { x: 6, y: -12, layout: both.layout },
  }).draft([{ do: "take", x: 0, y: 2 }]);
  expect(taken.back).toEqual([id]);
  expect(rebuildFloor(floor, taken.layout, () => "")).toEqual({
    "distilled-water": 7,
  });
  expect(floor.state.tanks).toEqual({});
  // A new tank is for what the machine makes then, and an empty one follows it.
  floor.state.plants[m]!.target = "hull-paint";
  rebuildFloor(floor, both.layout, () => "");
  expect(handRoom(floor, m, "polymer-resin").room).toBeGreaterThan(0);
  setRecipe(floor, m, "liquid-hydrogen", any);
  expect(handRoom(floor, m, "polymer-resin").room).toBe(0);
  expect(handRoom(floor, m, "distilled-water").room).toBeGreaterThan(0);
});

test("nothing is lost when pieces are taken away at work", () => {
  const floor = run();
  const [machine] = Object.keys(floor.state.plants);
  const [ore, goods] = floor.state.layout.stores;
  floor.state.bins[ore!.id]!.stock = { "iron-ore": 200 };
  startOrder(floor, machine!, "iron-ingot", 0, any);
  for (const ticks of [130, 611, 1777]) {
    advanceFloor(floor, ticks);
    const copy: Floor = { ...floor, state: structuredClone(floor.state) };
    const before = census(copy);
    const site = wing({ line: { x: 6, y: -12, layout: copy.state.layout } });
    const { layout, problem, removed } = site.draft([
      { do: "take", x: 1, y: 5 },
      { do: "take", x: 1, y: 3 },
      { do: "take", x: 1, y: 7 },
    ]);
    expect(problem).toBeUndefined();
    expect(removed).toHaveLength(3);
    const back = rebuildFloor(copy, layout, () => "");
    expect(addBills([back, census(copy)])).toEqual(before);
    expect(Object.keys(copy.state.plants)).toEqual([]);
    expect(Object.keys(copy.state.bins).sort()).toEqual(
      [ore!.id, goods!.id].sort(),
    );
  }
});

test("why something cannot stand there", () => {
  const site = wing();
  const why = (...edits: BuildEdit[]) => site.draft(edits).problem;
  const [door] = site.room.doors;
  const cell = (x: number, y: number) =>
    [Math.floor(x - site.at[0]), Math.floor(y - site.at[1])] as const;
  const [dx, dy] = cell(door!.x0 + 0.1, (door!.y0 + door!.y1) / 2);
  expect(why({ do: "belt", from: [40, 1], to: [41, 1] })).toBe(
    "That is outside this room.",
  );
  expect(why({ do: "take", x: 1, y: 1 })).toMatch(/Nothing of this line/);
  expect(why(LINE[0]!, LINE[0]!)).toMatch(/Another machine or crate/);
  // The builder stands in the door; somebody else in the middle of the room.
  const [px, py] = [site.at[0] + 1.5, site.at[1] + 5];
  const crowd = wing({ people: [[px, py]] });
  expect(crowd.draft([LINE[1]!]).problem).toBe("Someone stands there.");
  expect(
    wing({ builder: [px, py], people: [[px, py]] }).draft([LINE[1]!]).problem,
  ).toBe("You stand there.");
  expect(
    crowd.draft([{ do: "belt", from: [dx, dy], to: [dx, dy + 1] }]).problem,
  ).toBe("Keep the floor in front of the door free.");
  // A wall of crates across the room would shut off its far end.
  const thing = { x0: 7.5, y0: -11.5, x1: 8, y1: -11 };
  const shut = wing({ things: [thing] });
  expect(shut.draft([LINE[2]!]).problem).toBeUndefined();
  expect(
    shut.draft([
      { do: "crate", x: 1, y: 5, turns: 0 },
      { do: "crate", x: 3, y: 5, turns: 0 },
    ]).problem,
  ).toBe("Nobody could reach what stands behind it.");
});

test("room, power and cooling are the limit, and the tool says which", () => {
  const kw = { powerKw: 1000, heatKw: 1000, heatPerKw: 0 };
  const smelters = (n: number) => [
    {
      machines: Array.from({ length: n }, (_, i) => ({
        ...{ id: "m" + i, x: 0, y: 0, turns: 0 as const },
        ...{ facility: "smelter" as const, size: "sm" as const },
      })),
      pieces: [],
    },
  ];
  const says = (over: Partial<Input>) => {
    const site = wing(over);
    const stop = site.stops("smelter", []);
    // The answer before a place is chosen is the one that the server gives.
    if (stop?.what === "ship")
      expect(site.draft([LINE[1]!]).problem).toBe(stop.text);
    else expect(site.draft([LINE[1]!]).problem).toBeUndefined();
    return stop?.text;
  };
  expect(says({ budget: kw, elsewhere: smelters(4) })).toBeUndefined();
  expect(
    says({ budget: { ...kw, powerKw: 100 }, elsewhere: smelters(1) }),
  ).toBe(
    "Not enough power: it needs 60 kW, and there are 40 kW left. Put in a reactor first.",
  );
  // The reactor gets hotter too: 6 kW for the 60 that it makes.
  expect(says({ budget: { ...kw, heatKw: 40, heatPerKw: 0.1 } })).toBe(
    "Not enough cooling: with it there is 8 kW more heat than can be carried away. Put in a radiator first.",
  );
  const doc = prefabById("ind.s.station-core")!;
  const core = machineBudget(doc, components.revision);
  const noPump = machineBudget(
    {
      ...doc,
      mounts: doc.mounts.filter((m) => m.component !== "coolant-pump.sm"),
    },
    components.revision,
  );
  expect(says({ budget: noPump })).toMatch(
    /more cooling.*Build on this station.*a coolant pump\./,
  );
  expect(says({ budget: { ...core, heatKw: -1000 } })).toContain(
    "a coolant pump and a radiator",
  );
  expect(says({ budget: { ...core, powerKw: 0 } })).toContain(
    "Build on this station",
  );
  expect(says({ elsewhere: smelters(16) })).toBe(
    "A ship may have 16 machines at most.",
  );
  expect(siteOf("fed.m.crest-plan", "hold").stops("smelter", [])?.text).toBe(
    "No room for it here: it needs 3 × 2 m and a way to walk up to it.",
  );
  // The plan of the Albatross has the power and the cooling for a whole chain.
  const { powerKw, heatKw } = budgetLeft(
    machineBudget(prefabById("fed.l.albatross-plan")!, "ship-components-v1@4"),
    [
      {
        machines: Object.values(BUILD_MACHINES)
          .filter(({ size }) => size === "sm")
          .map((m, i) => ({
            ...{ id: "m" + i, x: 0, y: 0, turns: 0 as const },
            ...m,
          })),
        pieces: [],
      },
    ],
  );
  expect(Math.min(powerKw, heatKw)).toBeGreaterThan(100);
});

/** Kinds of the pieces of a plan, and what it costs. */
function plan(edits: BuildEdit[], site = wing()) {
  const { layout, problem, cost } = site.draft(edits);
  return {
    problem,
    iron: cost["iron-ingot"],
    pieces: layout.pieces.map(({ kind, x, y, level }) => [kind, x, y, level]),
  };
}
test("a belt from the side of another, or to it, makes a splitter or a merger", () => {
  const straight: BuildEdit = { do: "belt", from: [0, 2], to: [0, 6] };
  // Five belts, one of them now a splitter, and two more to the side.
  expect(
    plan([straight, { do: "belt", from: [0, 4], to: [2, 4] }]),
  ).toMatchObject({ problem: undefined, iron: 4 + 4 + 2 });
  const joined = plan([straight, { do: "belt", from: [2, 4], to: [0, 4] }]);
  expect(joined).toMatchObject({ problem: undefined, iron: 4 + 4 + 2 });
  expect(joined.pieces).toContainEqual(["merger", 0, 4, 0]);
  // The same by hand, in the place of the belt.
  const byHand = plan([
    straight,
    { do: "splitter", x: 0, y: 4, level: 0, turns: 0 },
  ]);
  expect(byHand).toMatchObject({ problem: undefined, iron: 4 + 4 });
  expect(byHand.pieces).toContainEqual(["splitter", 0, 4, 0]);
});

test("a standing belt that becomes a splitter gives its own price back", () => {
  const { layout } = wing().draft([{ do: "belt", from: [0, 2], to: [0, 6] }]);
  const site = wing({ line: { x: 6, y: -12, layout } });
  const id = pieceAt(layout, 0, 4)!;
  const { added, back, removed, changed, cost, problem } = site.draft([
    { do: "splitter", x: 0, y: 4, level: 0, turns: 0 },
  ]);
  expect({ added, back, removed, changed, cost, problem }).toEqual({
    added: [{ id, kind: "splitter" }],
    back: [id],
    changed: [id],
    removed: [],
    cost: { "iron-ingot": 4 },
    problem: undefined,
  });
});

test("belts climb to the third level and people walk below", () => {
  // Across the wing in front of its door: on the deck it is refused, above not.
  const site = wing({ people: [] });
  const [door] = site.room.doors;
  const y = Math.floor((door!.y0 + door!.y1) / 2 - site.at[1]);
  const { x0, x1 } = site.layout.bounds;
  const high: BuildEdit = { do: "belt", from: [x0, y, 2], to: [x1 - 1, y, 2] };
  expect(
    plan([{ do: "belt", from: [x0, y], to: [x1 - 1, y] }], site).problem,
  ).toBeDefined();
  expect(
    plan([{ ...high, from: [x0, y, 1], to: [x1 - 1, y, 1] }], site).problem,
  ).toBe("Keep the floor in front of the door free.");
  const above = site.draft([high]);
  expect(above.problem).toBeUndefined();
  // Its supports keep off the way to the door, also when it is saved.
  expect(above.layout.walkways).not.toEqual([]);
  const again = wing({ line: { x: 6, y: -12, layout: above.layout } });
  expect(again.draft([]).problem).toBeUndefined();

  const climb = plan([{ do: "belt", from: [1, 2], to: [1, 8, 2] }]);
  expect(climb.problem).toBeUndefined();
  expect(climb.pieces.filter(([kind]) => kind === "ramp-up")).toHaveLength(2);
  expect(climb.iron).toBe(climb.pieces.length + 2);
  // One more level does not fit under the deck above.
  expect(plan([{ do: "ramp", x: 1, y: 2, level: 2, turns: 1 }]).pieces).toEqual(
    [["ramp-down", 1, 2, 1]],
  );
});

test("a ramp by hand goes on from the belt before it, and a lift where it is short", () => {
  const belt: BuildEdit = { do: "belt", from: [1, 2], to: [1, 4] };
  const at = (y: number, level = 0): BuildEdit => ({
    do: "ramp",
    x: 1,
    y,
    level,
    turns: 0,
  });
  const up = plan([belt, at(5), at(7, 1)]);
  expect(up.problem).toBeUndefined();
  expect(up.pieces.slice(3)).toEqual([
    ["ramp-up", 1, 5, 0],
    ["ramp-up", 1, 7, 1],
  ]);
  const short = plan([
    { do: "crate", x: 1, y: 5, turns: 0 },
    { do: "belt", from: [1, 0], to: [1, 2] },
    at(3),
  ]);
  expect(short.problem).toBeUndefined();
  expect(short.pieces.at(-1)).toEqual(["lift-up", 1, 3, 0]);
  // The belt of the level that is shown goes first, else the highest.
  const { layout } = wing().draft([
    { do: "belt", from: [2, 2], to: [2, 5] },
    { do: "belt", from: [2, 2, 2], to: [2, 5, 2] },
  ]);
  const level = (n?: number) =>
    layout.pieces.find(({ id }) => id === pieceAt(layout, 2, 3, n))!.level;
  expect([level(0), level(1), level(2), level()]).toEqual([0, 2, 2, 2]);
});

test("the line an operator set up can be changed in the same way", () => {
  const { layout, origin } = lineDesign("bastion-iron")!;
  const line = { x: origin[0], y: origin[1], layout };
  const site = siteOf("fed.l.bastion", "cargo-p", { line });
  expect(site.at).toEqual(origin);
  expect(site.draft([]).problem).toBeUndefined();
  const more = [13.5, 14.5, 15.5, 16.5, 17.5]
    .flatMap((y) => [1.5, 2.5].map((x) => ({ x, y })))
    .map((at) => site.draft([{ do: "smelter", ...at, turns: 1 }]))
    .find(({ problem }) => !problem)!;
  expect(more.layout.machines).toHaveLength(2);
  const all = site.draft([
    { do: "take", x: 1, y: 1 },
    { do: "take", x: 1, y: 11 },
  ]);
  expect(all.removed.sort()).toEqual(["goods", "ore"]);
  expect(all.cost).toEqual({});
});

test("a piece snaps to the grid under the cursor", () => {
  expect(snapFixture("crate", 0, [2.2, 3.9])).toEqual([2, 4]);
  expect(snapFixture("smelter", 1, [1.4, 6.6])).toEqual([1.5, 6.5]);
  // At a wall it moves into the room, so that a narrow hold is no puzzle.
  const { bounds } = wing().layout;
  for (const x of [0.1, 2, 3.9])
    for (const turns of [0, 1] as const) {
      const [px, py] = snapFixture("recycler", turns, [x, 11], bounds);
      expect(
        wing().draft([{ do: "recycler", x: px, y: py, turns }]).problem,
      ).toBeUndefined();
    }
  for (const kind of [
    "smelter",
    "press",
    "refinery",
    "polymer",
    "fabricator",
    "moduleFabricator",
  ] as const)
    for (const turns of [0, 1, 2, 3] as const) {
      const [x, y] = snapFixture(kind, turns, [2.3, 4.7]);
      expect(
        wing().draft([{ do: kind, x, y, turns }]).layout.machines,
      ).toHaveLength(1);
    }
  const { layout } = wing().draft(LINE);
  expect(pieceAt(layout, 1, 5)).toBe(layout.machines[0]!.id);
  expect(pieceAt(layout, 3, 5)).toBeUndefined();
});

test("press and refinery build on the grid, count toward the machine limit, and have runtime models", async () => {
  const { existsSync } = await import("node:fs");
  const { machineModelPath } = await import("@sidereal/content/factory");
  for (const { facility, size } of Object.values(BUILD_MACHINES)) {
    const file =
      "assets/runtime/factory/" +
      machineModelPath(facility, "federation", size);
    expect(existsSync(file), file).toBe(true);
    const picture = `assets/runtime/factory/icons/${facility}-${size}.webp`;
    expect(existsSync(picture), picture).toBe(true);
  }
  const site = wing();
  const pressAt = snapFixture("press", 1, [1.5, 4]);
  const refineryAt = snapFixture("refinery", 1, [1.5, 11.5]);
  const both = site.draft([
    { do: "press", x: pressAt[0], y: pressAt[1], turns: 1 },
    { do: "refinery", x: refineryAt[0], y: refineryAt[1], turns: 1 },
  ]);
  expect(both.problem).toBeUndefined();
  expect(both.added.map((a) => a.kind)).toEqual(["press", "refinery"]);
  expect(both.cost).toEqual({ "iron-ingot": 57, "copper-cathode": 14 });
});

/** Build the requested small machines across the Bastion's cargo wings and run a manual chain from raw stock. */
function runChain(
  machines: readonly (keyof typeof BUILD_MACHINES)[],
  steps: readonly {
    machine: keyof typeof BUILD_MACHINES;
    product: string;
    batches?: number;
  }[],
  raw: Record<string, number>,
) {
  // Three machines fit in cargo-s (fabricator at y=1, 3 m machines at y=4.5 and y=10.5); a 4th goes in cargo-p.
  const starboardSpots: Record<string, readonly [number, number]> = {
    fabricator: [1.5, 1],
    press: [1.5, 11],
  };
  const fallbackSpots: readonly [number, number][] = [
    [1.5, 4.5],
    [1.5, 10.5],
    [1.5, 1.5],
  ];
  const starboard = machines.slice(0, 3);
  const port = machines.slice(3);
  let slot = 0;
  const toEdits = (
    list: readonly (keyof typeof BUILD_MACHINES)[],
  ): BuildEdit[] =>
    list.map((kind) => {
      const pt = starboardSpots[kind] ?? fallbackSpots[slot++]!;
      const [x, y] = snapFixture(kind, 1, [pt[0], pt[1]]);
      return { do: kind, x, y, turns: 1 };
    });
  const sDraft = wing().draft(toEdits(starboard));
  expect(sDraft.problem).toBeUndefined();
  const sFloor = createFloor(catalog, { ...sDraft.layout, ...EMPTY }, {}, {});
  rebuildFloor(sFloor, sDraft.layout, (m) => {
    const entry = Object.values(BUILD_MACHINES).find(
      (b) => b.facility === m.facility,
    );
    return entry?.target ?? "";
  });
  const byFacility = new Map<string, { floor: Floor; id: string }>(
    sDraft.layout.machines.map((m) => [
      m.facility,
      { floor: sFloor, id: m.id },
    ]),
  );
  if (port.length) {
    slot = 0;
    const pDraft = siteOf("fed.l.bastion", "cargo-p", {
      elsewhere: [sDraft.layout],
    }).draft(toEdits(port));
    expect(pDraft.problem).toBeUndefined();
    const pFloor = createFloor(catalog, { ...pDraft.layout, ...EMPTY }, {}, {});
    rebuildFloor(pFloor, pDraft.layout, (m) => {
      const entry = Object.values(BUILD_MACHINES).find(
        (b) => b.facility === m.facility,
      );
      return entry?.target ?? "";
    });
    for (const m of pDraft.layout.machines)
      byFacility.set(m.facility, { floor: pFloor, id: m.id });
  }
  const stock: Record<string, number> = { ...raw };
  for (const { machine, product, batches = 1 } of steps) {
    const { floor, id } = byFacility.get(BUILD_MACHINES[machine].facility)!;
    const recipe = catalog.get(product)!.recipe!;
    expect(orderLimit(floor, id, product, any)).toBeUndefined();
    startOrder(floor, id, product, batches, any);
    for (let b = 0; b < batches; b++) {
      for (const [inp, need] of Object.entries(recipe.inputs)) {
        expect(
          stock[inp] ?? 0,
          `need ${need} ${inp} for ${product}`,
        ).toBeGreaterThanOrEqual(need);
        expect(
          handRoom(floor, id, inp).room,
          `room for ${inp}`,
        ).toBeGreaterThanOrEqual(need);
        handLoad(floor, id, inp, need);
        stock[inp]! -= need;
        advanceFloor(floor, 20);
      }
      advanceFloor(floor, Math.ceil(recipe.seconds * 20) + 40);
    }
    const made = handStock(floor, id, "out");
    expect(made[product]).toBe(recipe.output * batches);
    handTake(floor, id, "out", { [product]: made[product]! });
    stock[product] = (stock[product] ?? 0) + made[product]!;
  }
  return stock;
}

test("ship material chain 1/6: Alloy sheet from raw iron ore on placed machines", () => {
  const stock = runChain(
    ["smelter", "press"],
    [
      { machine: "smelter", product: "iron-ingot", batches: 2 },
      { machine: "press", product: "alloy-sheet", batches: 1 },
    ],
    { "iron-ore": 20 },
  );
  expect(stock["alloy-sheet"]).toBe(10);
});

test("ship material chain 2/6: Metal frame from raw iron and nickel ore on placed machines", () => {
  const stock = runChain(
    ["smelter", "press"],
    [
      { machine: "smelter", product: "iron-ingot", batches: 1 },
      { machine: "smelter", product: "nickel-ingot", batches: 1 },
      { machine: "press", product: "metal-frame", batches: 1 },
    ],
    { "iron-ore": 10, "nickel-ore": 10 },
  );
  expect(stock["metal-frame"]).toBe(10);
});

test("ship material chain 3/6: Pressure seal from raw carbonaceous rock on placed machines", () => {
  const stock = runChain(
    ["smelter", "refinery", "polymer", "fabricator"],
    [
      { machine: "smelter", product: "carbon-powder", batches: 1 },
      { machine: "refinery", product: "plastics-feedstock", batches: 2 },
      { machine: "polymer", product: "polymer-resin", batches: 1 },
      { machine: "polymer", product: "reinforced-polymer", batches: 1 },
      { machine: "fabricator", product: "pressure-seal", batches: 1 },
    ],
    { "carbonaceous-rock": 30 },
  );
  expect(stock["pressure-seal"]).toBe(1);
});

test("ship material chain 4/6: Wiring from raw copper ore and carbonaceous rock on placed machines", () => {
  const stock = runChain(
    ["smelter", "refinery", "polymer", "fabricator"],
    [
      { machine: "smelter", product: "copper-cathode", batches: 1 },
      { machine: "refinery", product: "plastics-feedstock", batches: 2 },
      { machine: "polymer", product: "polymer-resin", batches: 1 },
      { machine: "fabricator", product: "wire", batches: 1 },
    ],
    { "copper-ore": 10, "carbonaceous-rock": 20 },
  );
  expect(stock.wire).toBe(2);
});

test("ship material chain 5/6: Hull paint from raw carbonaceous rock and iron ore on placed machines", () => {
  const stock = runChain(
    ["refinery", "polymer"],
    [
      { machine: "refinery", product: "plastics-feedstock", batches: 2 },
      { machine: "polymer", product: "polymer-resin", batches: 1 },
      { machine: "refinery", product: "hull-paint", batches: 1 },
    ],
    { "carbonaceous-rock": 20, "iron-ore": 5 },
  );
  expect(stock["hull-paint"]).toBe(9);
});

test("ship material chain 6/6: Glass panes from raw silica on placed smelter", () => {
  const stock = runChain(
    ["smelter"],
    [{ machine: "smelter", product: "glass", batches: 1 }],
    { silica: 10 },
  );
  expect(stock.glass).toBe(9);
});

test("quantum fuel chain: crystals, ice, alloy sheets and seals yield quantum canisters on placed small machines", () => {
  const stock = runChain(
    ["refinery", "fabricator"],
    [
      { machine: "refinery", product: "phase-quartz-lattice", batches: 1 },
      { machine: "fabricator", product: "pressure-vessel", batches: 3 },
      { machine: "refinery", product: "quantum-canister", batches: 1 },
    ],
    {
      "phase-quartz": 8,
      "water-ice": 40,
      "alloy-sheet": 6,
      "pressure-seal": 3,
    },
  );
  expect(stock["quantum-canister"]).toBe(2);
  expect(stock["phase-quartz-lattice"]).toBe(3);
  expect(stock["water-ice"]).toBe(0);
  expect(stock["pressure-vessel"]).toBe(0);
});

test("a heavy fabricator turns alloy and vessels into a quantum tank, by hand and never for a belt", () => {
  const [x, y] = snapFixture("heavyFabricator", 1, [1.5, 2.5]);
  const { layout, problem } = wing().draft([
    { do: "heavyFabricator", x, y, turns: 1 },
  ]);
  expect(problem).toBeUndefined();
  const floor = createFloor(catalog, { ...layout, ...EMPTY }, {}, {});
  rebuildFloor(floor, layout, () => BUILD_MACHINES.heavyFabricator.target);
  const { id } = layout.machines[0]!;
  const tank = "component:quantum-tank.lg";
  const limit = (product: string) =>
    orderLimit(floor, id, product, isInventoryItem);
  expect(limit(tank)).toBeUndefined();
  expect(limit("component:warp-drive.lg")).toBeUndefined();
  // Side guns now travel as spares, just like the engines and reactors.
  for (const part of [
    "ion-drive.lg",
    "ion-drive.xl",
    "reactor.xxl",
    "side-cannon.lg",
  ])
    expect(limit("component:" + part), part).toBeUndefined();
  const line = emptyLayout(21, 9);
  const { facility, size, target } = BUILD_MACHINES.heavyFabricator;
  line.machines = [{ id, facility, size, x: 9.5, y: 4.5, turns: 0 }];
  line.stores = [{ id: "goods", x: 18, y: 4, turns: 0 }];
  const connected = createFloor(
    catalog,
    lay(line, "out", [12, 4], [16, 4]),
    { [id]: target },
    { goods: emptyBin() },
  );
  expect(
    orderLimit(connected, id, "component:side-cannon.lg", isInventoryItem),
  ).toMatch("cannot take that away");

  startOrder(floor, id, tank, 1, isInventoryItem);
  const { inputs, seconds } = catalog.get(tank)!.recipe!;
  for (const [part, n] of Object.entries(inputs)) {
    expect(orderNeeds(floor, id, part)).toBe(n);
    // In two loads, as from two crates.
    handLoad(floor, id, part, 100);
    advanceFloor(floor, 20);
    handLoad(floor, id, part, n - 100);
    advanceFloor(floor, 20);
  }
  advanceFloor(floor, seconds * 20 + 40);
  expect(handStock(floor, id, "out")).toEqual({ [tank]: 1 });
});

test("a request with anything else in it is refused", () => {
  for (const bad of [
    "[]",
    "{}",
    '[{"do":"splitter","x":1,"y":1,"turns":0}]',
    '[{"do":"sorter","x":1,"y":1,"level":0,"turns":0}]',
    '[{"do":"ramp","x":1,"y":1,"level":3,"turns":0}]',
    '[{"do":"belt","from":[1,1,-1],"to":[1,2]}]',
    '[{"do":"crate","x":1,"y":1,"turns":7}]',
    '[{"do":"crate","x":1.2,"y":1,"turns":0}]',
    '[{"do":"belt","from":[0,0.5],"to":[1,1]}]',
    '[{"do":"toString","x":1,"y":1,"turns":0}]',
    "[null]",
    JSON.stringify(Array(65).fill({ do: "take", x: 1, y: 1 })),
  ])
    expect(() => readBuildEdits(bad), bad).toThrow();
});

test("Stairs keep a clear landing, and cranes need headroom and a separate footprint", () => {
  const jib = { do: "jib", x: 3, y: 4, turns: 0 } as const;
  expect(wing().draft([jib]).problem).toMatch(/ceiling/);
  const hold = siteOf("fed.l.albatross-plan", "hp");
  const walk = { do: "walk", x: 3, y: 16, turns: 0 } as const;
  expect(hold.draft([walk, jib]).problem).toBeUndefined();
  expect(hold.draft([walk, { ...jib, y: 16 }]).problem).toMatch(/walkway/);
  expect(hold.draft([walk, { ...jib, x: 0, y: 16 }]).problem).toMatch(
    /walkway/,
  );
  expect(hold.draft([{ ...walk, x: 2 }]).problem).toMatch(/room/);
});
