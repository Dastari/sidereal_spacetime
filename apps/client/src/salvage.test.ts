import { prefabById } from "@sidereal/content/prefabs";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { salvageHold } from "./grid-storage";
import { expect, test, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { readObjectTip } from "./object-tip";
import { moveCargoBatch, moveScopedCargo } from "./scoped-cargo";
import {
  deckSalvageTips,
  openPiles,
  oreCollector,
  pileContainer,
  pullIn,
  salvageOnDeck,
  salvageTips,
  shipSalvageTips,
} from "./salvage";

const ship = { x: 1000, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
const body = { characterId: "me", x: 1000, y: 0 };
const pile = (x: number) => ({
  id: "wreck",
  containerId: "hold",
  sourceName: "Wren Wreck",
  shipId: "",
  x,
  y: 0,
  revision: 1n,
});

test("a pile is pulled in from afar and opened from near by, on the one key there is in space", () => {
  const key = (x: number, held?: string, mouse = false) => {
    const tip = readObjectTip({
      mode: mouse ? "pointer" : "nearest",
      near: salvageTips({ ship, body, piles: [pile(x)], held }),
      object: () => undefined,
      actor: { pose: "space" },
      at: { x: 0, y: 0 },
      facing: 0,
    });
    return tip?.rows.find((row) => row.key === "E")?.label;
  };
  expect(key(1013)).toBeUndefined();
  expect(key(1010)).toBe("Pull in");
  expect(key(1010, undefined, true)).toBeUndefined();
  expect(key(1010, "wreck", true)).toBe("Let go");
  expect(key(1005)).toBe("Open");
});

test("a pointer reaches the distant pile while the controller picks the nearer one", () => {
  const input = {
    near: salvageTips({
      ship,
      body,
      piles: [pile(1010), { ...pile(1004), id: "closer" }],
    }),
    object: () => undefined,
    actor: { pose: "space" as const },
    at: { x: 0, y: 0 },
    facing: 0,
  };
  expect(readObjectTip({ ...input, mode: "nearest" })?.object.id).toBe(
    "salvage:closer",
  );
  expect(
    readObjectTip({ ...input, mode: "pointer", pointer: "salvage:wreck" })
      ?.object.id,
  ).toBe("salvage:wreck");
});

test("a wreck and a body near by offer their window and everything at once", () => {
  const near = { ...pile(1005), kind: "ship_wreck" };
  const offers = (tips: ReturnType<typeof salvageTips>) =>
    tips[0]!.offers.map(({ label, run }) => [label, run.kind]);
  const both = [
    ["Open", "container"],
    ["Take all", "take-all"],
  ];
  expect(offers(salvageTips({ ship, body, piles: [near] }))).toEqual(both);
  expect(offers(deckSalvageTips({ at: body, piles: [near] }))).toEqual(both);
});

/** A server that holds a wreck with two medkits beside a suit with a pack. */
function world(at: number) {
  const calls: [string, Record<string, unknown>][] = [],
    row = pile(at),
    loot = ["one", "two"].map((id, x) => ({
      id,
      containerId: "hold",
      definitionId: "medkit",
      x: x * 2,
      y: 0,
      rotated: false,
      quantity: 1,
    })),
    own: ((typeof loot)[number] & { equipmentSlot: string })[] = [],
    table = (rows: unknown[]) => ({ iter: () => rows[Symbol.iterator]() }),
    tables: Record<string, unknown[]> = {
      ownEvaBody: [body],
      visibleSalvageContainers: [row],
      visibleSalvageItems: loot,
      ownInventoryItems: own,
      ownInventoryState: [
        { revision: 1n, pocketsId: "pockets", carryLimitKg: 32 },
      ],
      ownInventoryContainers: [
        {
          id: "pockets",
          name: "Pockets",
          parentItemId: "",
          kind: "grid",
          width: 8,
          height: 8,
          maxMassKg: 32,
          carried: true,
        },
      ],
      ownCarriedInventoryRevisions: [
        { id: "pockets", kind: "container", revision: 1n },
      ],
    };
  const reducers = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: Record<string, unknown>) => {
        calls.push([name, args]);
        if (name !== "lootSalvageItem") return;
        if (args.expectedRevision !== row.revision) throw Error("conflict");
        row.revision++;
        const [item] = loot.splice(
          loot.findIndex(({ id }) => id === args.itemId),
          1,
        );
        own.push({ ...item!, containerId: "pockets", equipmentSlot: "" });
      },
    },
  );
  const db = new Proxy(
    {},
    { get: (_, key: string) => table(tables[key] ?? []) },
  );
  return {
    calls,
    c: { db, reducers, isActive: true } as unknown as DbConnection,
  };
}

test("everything is taken out one after the other, and nothing goes in", async () => {
  const { c, calls } = world(1003);
  await moveCargoBatch(c, "hold", "");
  expect(
    calls.map(([name, a]) => [name, a.itemId, a.expectedRevision]),
  ).toEqual([
    ["lootSalvageItem", "one", 1n],
    ["lootSalvageItem", "two", 2n],
  ]);
  await expect(moveScopedCargo(c, "one", "hold")).rejects.toThrow(
    "only be taken",
  );
});

test("the beam brings a pile to where it can be opened", async () => {
  const { c, calls } = world(1010);
  await pullIn(c, "wreck");
  expect(calls.map(([name]) => name)).toEqual([
    "engageTractorBeam",
    "updateTractorTarget",
  ]);
  expect(calls[1]![1]).toMatchObject({ holdX: 1002.5, expectedRevision: 1n });
});

test("the tractor follows a rock through its fragments until stopped, one checked request at a time", async () => {
  const ice = {
    ...pile(1110),
    kind: "ore_chunk",
    oreRock: "rock",
    sourceName: "Water ice",
    looseKg: 5,
    pulledBy: "",
  };
  const pieces = [
    { ...ice, id: "one" },
    { ...ice, id: "elsewhere", oreRock: "other" },
    { ...ice, id: "taken", pulledBy: "someone" },
    { ...ice, id: "two" },
    { ...ice, id: "three" },
  ];
  const collectSalvage = vi.fn(async () => {});
  const table = {
    iter: () => pieces,
    id: { find: (id: string) => pieces.find((p) => p.id === id) },
    onDelete: vi.fn(),
    onUpdate: vi.fn(),
    removeOnUpdate: vi.fn(),
    removeOnDelete: vi.fn(),
  };
  const c = {
    db: {
      visibleSalvageContainers: table,
      visibleShipSalvageDrones: { iter: () => [] },
    },
    reducers: { collectSalvage },
  } as unknown as DbConnection;
  const collector = oreCollector();
  const leave = collector.listen(c, "mine", vi.fn());
  const arrive = (id: string) =>
    table.onDelete.mock.calls[0]![0](null, { ...ice, id, pulledBy: "mine" });
  const tip = () =>
    shipSalvageTips({
      ship: { ...ship, id: "mine" },
      piles: pieces,
      projectors: [
        {
          mountId: "tractor",
          at: [0, 0],
          rangeM: 180,
          capacity: { independent: 1, maximum: 1, arcDeg: 0 },
        },
      ],
      veins: [
        { rockId: "rock~1.0", remainingUnits: 23 },
        { rockId: "rock~1.1", remainingUnits: 4 },
        { rockId: "rock~1.2", remainingUnits: 79, known: false },
      ],
      collecting: collector.active(),
    })[0]!;
  expect(tip().note).toBe("15 kg loose, 27 kg in the rock");
  await collector.collect(c, "mine", "one");
  expect(collectSalvage).toHaveBeenCalledTimes(1);
  expect(tip().offers[0]?.label).toBe("Stop after this piece");
  arrive("one");
  expect(collectSalvage).toHaveBeenLastCalledWith({
    shipId: "mine",
    salvageId: "two",
  });
  await collector.collect(c, "mine", "three");
  arrive("two");
  expect(collectSalvage).toHaveBeenCalledTimes(2);
  await collector.collect(c, "mine", "three");
  table.onUpdate.mock.calls[0]![0](
    null,
    { ...ice, id: "three", pulledBy: "mine" },
    { ...ice, oreRock: "" },
  );
  expect(collector.active()).toBeUndefined();
  collectSalvage
    .mockClear()
    .mockRejectedValueOnce(
      new Error(
        "Ship power state is stale; wait for the next server power tick",
      ),
    );
  await collector.collect(c, "mine", "one");
  expect(collectSalvage).toHaveBeenCalledTimes(2);
  collectSalvage.mockRejectedValueOnce(new Error("Hold full"));
  arrive("one");
  await vi.waitFor(() => expect(collector.active()).toBeUndefined());
  expect(collectSalvage).toHaveBeenCalledTimes(3);
  leave();
  expect(table.removeOnDelete).toHaveBeenCalledWith(
    table.onDelete.mock.calls[0]![0],
  );
});

test("ship salvage tooltip offers drone collection alongside tractor beam with clear refusals", () => {
  const shipWithId = { ...ship, id: "s1" };
  const spacePile = { ...pile(1120), pulledBy: "" };
  const projectors = [
    {
      mountId: "tractor",
      at: [0, 0] as [number, number],
      rangeM: 180,
      capacity: { independent: 1, maximum: 1, arcDeg: 0 },
    },
  ];
  const droneBays = [
    {
      mountId: "bay",
      at: [0, 0] as [number, number],
      rangeM: 2000,
      slots: 2,
      loadItems: 8,
    },
  ];

  const ok = readObjectTip({
    near: shipSalvageTips({
      ship: shipWithId,
      projectors,
      droneBays,
      piles: [spacePile],
    }),
    object: () => undefined,
    actor: { pose: "helm" },
    at: { x: 0, y: 0 },
    facing: 0,
    pointer: "salvage:wreck",
  });
  expect(ok?.rows.map((r) => [r.id, r.label, r.allowed])).toEqual([
    ["collect", "Bring it aboard", true],
    ["drone-collect", "Send salvage drone", true],
  ]);

  const document = prefabById("fed.s.wren-plan")!;
  const [x, y] = prefabCargoGrids(document)[0]!.rect;
  const rows = (values: unknown[] = []) => ({ iter: () => values });
  const db = {
    ownConstructionInstances: rows([
      {
        id: "s1",
        documentJson: JSON.stringify({
          prefab: { document, catalog: "ship-components-v1@4" },
        }),
      },
    ]),
    ownConstructionDecks: rows([{ id: "deck", elevation: 0 }]),
    ownShipCargoContainers: rows([
      {
        shipId: "s1",
        deckId: "deck",
        id: "rack",
        label: "Ammunition crate",
        sizeClass: "cargo-crate-small",
        x,
        y,
        quarterTurns: 0,
      },
    ]),
    ownReachableCargoContainers: rows(),
    ownReachableCargoSlotPolicies: rows(),
  } as unknown as DbConnection["db"];
  const [ore, wreck] = shipSalvageTips({
    ship: shipWithId,
    projectors,
    droneBays,
    piles: [{ ...spacePile, kind: "ore_chunk", id: "ore" }, spacePile],
    hold: salvageHold(db, "s1"),
  });
  // The label of a distant crate is never an inventory restriction.
  expect(ore!.offers.every((o) => !o.refusal)).toBe(true);
  expect(wreck!.offers.every((o) => !o.refusal)).toBe(true);

  // A starter ship has neither: the crate says what is missing.
  const bare = readObjectTip({
    near: shipSalvageTips({
      ship: shipWithId,
      projectors: [],
      piles: [spacePile],
    }),
    object: () => undefined,
    actor: { pose: "helm" },
    at: { x: 0, y: 0 },
    facing: 0,
    pointer: "salvage:wreck",
  });
  expect(bare?.rows[0]).toMatchObject({
    label: "Bring it aboard",
    allowed: false,
    why: "Needs a tractor projector",
  });

  const hostile = readObjectTip({
    near: shipSalvageTips({
      ship: shipWithId,
      projectors: [],
      droneBays,
      piles: [spacePile],
      enemyNear: true,
    }),
    object: () => undefined,
    actor: { pose: "helm" },
    at: { x: 0, y: 0 },
    facing: 0,
    pointer: "salvage:wreck",
  });
  expect(hostile?.rows[0]).toMatchObject({
    id: "drone-collect",
    allowed: false,
    why: "Enemy near",
  });

  const busy = readObjectTip({
    near: shipSalvageTips({
      ship: shipWithId,
      projectors: [],
      droneBays,
      drones: [
        { salvageId: "other-1", shipId: "s1", mountId: "bay" },
        { salvageId: "other-2", shipId: "s1", mountId: "bay" },
      ],
      piles: [spacePile],
    }),
    object: () => undefined,
    actor: { pose: "helm" },
    at: { x: 0, y: 0 },
    facing: 0,
    pointer: "salvage:wreck",
  });
  expect(busy?.rows[0]).toMatchObject({
    id: "drone-collect",
    allowed: false,
    why: "All drones are busy",
  });
});

test("bodies on foot open within reach and show a move-closer refusal farther away", () => {
  const corpse = {
    id: "corpse-1",
    kind: "corpse",
    containerId: "corpse-hold",
    sourceName: "Pilot's Corpse",
    shipId: "ship-1",
    deckId: "deck-1",
    x: 2,
    y: 0,
    revision: 1n,
  };
  const nearTip = readObjectTip({
    near: deckSalvageTips({ at: { x: 0, y: 0 }, piles: [corpse] }),
    object: () => undefined,
    actor: { pose: "standing" },
    at: { x: 0, y: 0 },
    facing: Math.PI / 2,
  });
  expect(nearTip?.rows[0]).toMatchObject({
    label: "Open",
    allowed: true,
    key: "E",
  });

  const far = { ...corpse, x: 4 };
  const farTip = readObjectTip({
    near: [],
    object: (id) =>
      deckSalvageTips({ at: { x: 0, y: 0 }, piles: [far] }).find(
        (o) => o.id === id,
      ),
    actor: { pose: "standing" },
    at: { x: 0, y: 0 },
    facing: Math.PI / 2,
    selected: "salvage:corpse-1",
  });
  expect(farTip?.rows[0]).toMatchObject({
    label: "Open",
    allowed: false,
    why: expect.any(String),
  });

  const container = pileContainer(corpse);
  expect(container.takeOnly).toBe(true);
  expect(container.salvageKind).toBe("corpse");
  expect(container.maxMassKg).toBe(500);
});

test("on foot, looting a corpse into a reachable ship crate confirms cleanly", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const corpse = {
    id: "corpse-1",
    kind: "corpse",
    containerId: "corpse-hold",
    sourceName: "Pilot's Corpse",
    shipId: "ship-1",
    deckId: "deck-1",
    x: 1,
    y: 0,
    revision: 1n,
  };
  const loot = [
    {
      id: "loot-1",
      containerId: "corpse-hold",
      definitionId: "medkit",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    },
  ];
  const crateItems: typeof loot = [];
  const tables: Record<string, unknown[]> = {
    ownEvaBody: [],
    ownCharacters: [
      {
        id: "me",
        connected: true,
        shipId: "ship-1",
        localX: 0,
        localY: 0,
      },
    ],
    ownConstructionLocation: [{ characterId: "me", deckId: "deck-1" }],
    visibleSalvageContainers: [corpse],
    visibleSalvageItems: loot,
    ownInventoryItems: [],
    ownInventoryState: [
      { revision: 1n, pocketsId: "pockets", carryLimitKg: 32 },
    ],
    ownInventoryContainers: [
      {
        id: "pockets",
        name: "Pockets",
        parentItemId: "",
        kind: "grid",
        width: 4,
        height: 2,
        maxMassKg: 10,
        carried: true,
      },
    ],
    ownReachableCargoContainers: [
      {
        id: "crate-1",
        name: "Deck Crate",
        parentItemId: "",
        kind: "grid",
        width: 6,
        height: 6,
        maxMassKg: 200,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        placedObjectId: "placed-crate-1",
        revision: 1n,
      },
    ],
    ownReachableCargoItems: crateItems,
    ownReachableCargoSlotPolicies: [],
    ownShipCargoContainers: [],
    ownCarriedInventoryRevisions: [
      { id: "pockets", kind: "container", revision: 1n },
    ],
  };
  const db = new Proxy(
    {},
    {
      get: (_, key: string) => ({
        iter: () => (tables[key] ?? [])[Symbol.iterator](),
      }),
    },
  );
  const reducers = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: Record<string, unknown>) => {
        calls.push([name, args]);
        if (name !== "lootSalvageItem") return;
        corpse.revision++;
        const [item] = loot.splice(0, 1);
        crateItems.push({ ...item!, containerId: "crate-1" });
      },
    },
  );
  const c = { db, reducers, isActive: true } as unknown as DbConnection;
  expect(salvageOnDeck(c.db, "ship-1", "deck-1")).toHaveLength(1);
  expect(openPiles(c.db)).toHaveLength(1);
  await moveScopedCargo(c, "loot-1", "crate-1");
  expect(calls).toHaveLength(1);
  expect(calls[0]![0]).toBe("lootSalvageItem");
  expect(calls[0]![1]).toMatchObject({
    salvageId: "corpse-1",
    itemId: "loot-1",
    targetContainerId: "crate-1",
  });
});
