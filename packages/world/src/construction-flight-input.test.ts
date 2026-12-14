import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
vi.mock("./auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
import { readConstructionFlightInput } from "./construction-flight-input";
import { compileFlightDefinition } from "@sidereal/sim/flight-definition";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import {
  PREFAB_FLIGHT_DEFINITION,
  prefabFlightModel,
  prefabPlacedObjectId,
} from "@sidereal/sim/prefab-flight";
const WREN = prefabById("fed.s.wren")!;
const catalog = defaultPrefabComponentCatalog();
const source = JSON.stringify(prefabConstructionDocument(WREN, catalog));
const model = prefabFlightModel(WREN, catalog);
function fixture() {
  const tables: Record<string, any[]> = {
    constructionInstance: [
      {
        id: "ship",
        blueprintSha256: "b".repeat(64),
        documentJson: source,
        idMapJson: "{}",
      },
    ],
    // Trusted prefab installation pins the flight definition path.
    constructionFlightBinding: [
      { shipId: "ship", definitionId: PREFAB_FLIGHT_DEFINITION },
    ],
  };
  const db = new Proxy({} as any, {
    get: (_, name: string) =>
      new Proxy(
        {},
        {
          get: (_, index: string) => {
            const rows = (tables[name] ??= []);
            const field =
              (
                {
                  by_ship: "shipId",
                  by_character: "characterId",
                  by_instance: "instanceId",
                  by_root: "rootContainerId",
                } as Record<string, string>
              )[index] ?? index;
            return {
              find: (id: string) => rows.find((r) => r[field] === id),
              filter: (id: string) => rows.filter((r) => r[field] === id),
            };
          },
        },
      ),
  });
  const ctx: any = { db, sender: { toHexString: () => "owner" } };
  const compile = () => {
    const result = compileFlightDefinition(
      readConstructionFlightInput(ctx, "ship"),
    );
    if (result.status !== "ready") throw Error(result.reason);
    return result;
  };
  const container = (id: string, characterId: string, carried: boolean) => ({
    id,
    characterId,
    parentItemId: "",
    kind: "grid",
    name: id,
    width: 8,
    height: 8,
    maxMassKg: 1000,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "ship",
    localX: 2,
    localY: 3,
    carried,
  });
  const definition = INVENTORY_DEFINITIONS.find((d) => d.massKg > 0)!;
  const item = (
    id: string,
    characterId: string,
    containerId: string,
    equipmentSlot = "",
  ) => ({
    id,
    characterId,
    containerId,
    equipmentSlot,
    definitionId: definition.id,
    x: 0,
    y: 0,
    rotated: false,
  });
  return { tables, ctx, compile, container, item, definition };
}
test("crew, equipped items and pocket payload count once; disconnected bodies and abandoned ground payload remain physical", () => {
  const f = fixture(),
    empty = f.compile();
  f.tables.character = [
    { id: "crew", shipId: "ship", localX: 1, localY: 2, connected: false },
  ];
  f.tables.inventoryContainer = [
    f.container("pockets", "crew", true),
    f.container("ground", "departed", false),
  ];
  f.tables.inventoryItem = [
    f.item("pocket-item", "crew", "pockets"),
    f.item("equipped", "crew", "", "body"),
    f.item("ground-item", "departed", "ground"),
  ];
  const loaded = f.compile();
  expect(loaded.mass.massKg - empty.mass.massKg).toBeCloseTo(
    80 + 3 * f.definition.massKg,
    8,
  );
  expect(loaded.contributions.filter((c) => c.source === "crew")).toMatchObject(
    [{ sourceId: "crew", massKg: 80 + 2 * f.definition.massKg, x: 1, y: 2 }],
  );
  expect(
    loaded.contributions.filter((c) => c.source === "cargo"),
  ).toMatchObject([
    { sourceId: "ground", massKg: f.definition.massKg, x: 2, y: 3 },
  ]);
  f.tables.constructionStairWalk = [
    { characterId: "crew", instanceId: "ship", acceptedX: -2, acceptedY: -3 },
  ];
  const moved = f.compile();
  expect(moved.mass.massKg).toBe(loaded.mass.massKg);
  expect(moved.mass.centerX).not.toBe(loaded.mass.centerX);
  expect(moved.contributions.find((c) => c.source === "crew")).toMatchObject({
    x: -2,
    y: -3,
  });
});
test("prefab storage socket payload sits at its socket centre; carrier refits fail closed", () => {
  const f = fixture(),
    empty = f.compile();
  const socket = prefabCargoSockets(WREN, 0, catalog)[0]!;
  const placedObjectId = `ship:deck:${socket.key}`;
  f.tables.constructionDeck = [
    { id: "deck", instanceId: "ship", sourceDeckId: PREFAB_DECK_ID },
  ];
  f.tables.inventoryContainer = [f.container("root", "", false)];
  f.tables.inventoryItem = [f.item("payload", "", "root")];
  f.tables.instanceInventoryBinding = [
    { placedObjectId, containerId: "root", instanceId: "ship", deckId: "deck" },
  ];
  f.tables.inventoryContainerScope = [
    {
      containerId: "root",
      rootContainerId: "root",
      instanceId: "ship",
      placedObjectId,
      lifecycle: "active",
      rootKind: "instance",
    },
  ];
  f.tables.inventoryItemMembership = [
    { itemId: "payload", containerId: "root", rootContainerId: "root" },
  ];
  const loaded = f.compile();
  expect(loaded.mass.massKg - empty.mass.massKg).toBeCloseTo(
    f.definition.massKg,
    8,
  );
  expect(loaded.contributions.filter((c) => c.source === "cargo")).toEqual([
    expect.objectContaining({
      sourceId: "root",
      massKg: f.definition.massKg,
      x: socket.centreM[0],
      y: socket.centreM[1],
    }),
  ]);
  expect(f.tables.constructionInstance[0].documentJson).toBe(source);
  // A socket key the prefab does not derive has no shell and no centre.
  f.tables.instanceInventoryBinding[0].placedObjectId = "ship:deck:none/none";
  f.tables.inventoryContainerScope[0].placedObjectId = "ship:deck:none/none";
  expect(f.compile).toThrow("missing-flight-cargo-shell");
  // Carrier assemblies would replace a placed part: refits of prefab ships are unsupported.
  f.tables.instanceInventoryBinding[0].placedObjectId = placedObjectId;
  f.tables.inventoryContainerScope[0].placedObjectId = placedObjectId;
  f.tables.constructionCargoAssembly = [
    {
      containerId: "root",
      placedObjectId,
      instanceId: "ship",
      carrierSize: "oneMetre",
      lifecycle: "active",
    },
  ];
  f.tables.constructionCargoPlacement = [
    {
      containerId: "root",
      instanceId: "ship",
      originX: -64,
      originY: -96,
      originZ: 0,
      quarterTurns: 0,
    },
  ];
  expect(f.compile).toThrow("prefab-flight-refit-unsupported");
});
test("missing cargo membership and unrecognized structure fail closed", () => {
  const f = fixture();
  f.tables.instanceInventoryBinding = [
    { placedObjectId: "missing", containerId: "missing", instanceId: "ship" },
  ];
  expect(f.compile).toThrow("invalid-flight-cargo-root-binding");
  // Only trusted prefab installations compile flight; any other pin fails closed.
  f.tables.constructionFlightBinding[0].definitionId =
    "qualified-wayfarer-lab-flight-v1";
  expect(f.compile).toThrow("unqualified-flight-structure");
  f.tables.constructionFlightBinding = [];
  expect(f.compile).toThrow("unqualified-flight-structure");
});

test("database metadata and bigint fitting revisions never enter the pure physical hash", () => {
  const f = fixture(),
    empty = f.compile();
  const drive = model.fittings.find((x) => x.role === "actuator")!;
  const part = model.parts.find((p) => p.sourceId === drive.sourceId)!;
  const definition = model.catalog.definitions.find(
    (d) => d.id === part.definitionId,
  ) as { maxThrustN: number };
  f.tables.constructionFlightFitting = [
    {
      id: "fitted-main",
      placedObjectId: prefabPlacedObjectId("ship", drive.sourceId),
      sourceDeviceId: drive.sourceId,
      shipId: "ship",
      definitionId: drive.definitionId,
      definitionRevision: drive.definitionRevision,
      kind: "actuator",
      installed: true,
      powered: true,
      availability: 1,
      revision: 37n,
    },
  ];
  const result = f.compile();
  expect(result.actuators).toHaveLength(1);
  expect(result.actuators[0]).toMatchObject({
    id: "fitted-main",
    maxThrustN: definition.maxThrustN,
  });
  expect(result.mass).toEqual(empty.mass);
  f.tables.constructionFlightFitting[0].revision = 38n;
  expect(f.compile().inputHash).toBe(result.inputHash);
});

test("flight inventory unit mass remains bound to physical v1 when unrelated inventory metadata changes", () => {
  const f = fixture();
  f.tables.inventoryContainer = [f.container("ground", "departed", false)];
  f.tables.inventoryItem = [f.item("payload", "departed", "ground")];
  const before = f.compile(),
    original = f.definition.massKg;
  try {
    f.definition.massKg = original + 50;
    const after = f.compile();
    expect(after.mass).toEqual(before.mass);
    expect(after.inputHash).toBe(before.inputHash);
  } finally {
    f.definition.massKg = original;
  }
});

test("placed cargo tiers add tare and scoped payload once at the current ship-local centre", () => {
  const f = fixture(),
    empty = f.compile();
  const stack = [
    "cargo-crate-half",
    "cargo-tank-half",
    "cargo-crate-quarter",
  ].map((sizeClass, index) => ({
    id: "tier-" + index,
    shipId: "ship",
    deckId: "deck",
    sizeClass,
    baseZM: [0, 0.5, 1.5][index],
  }));
  f.tables.shipCargoContainer = stack;
  f.tables.constructionDeck = [{ id: "deck", instanceId: "ship" }];
  f.tables.inventoryContainer = stack.map(({ id }) =>
    f.container(id, "", false),
  );
  f.tables.inventoryContainerScope = stack.map(({ id, sizeClass }) => ({
    containerId: id,
    rootContainerId: id,
    instanceId: "ship",
    deckId: "deck",
    placedObjectId: "cargo:" + id,
    definitionRevision: "cargo-container:" + sizeClass,
    lifecycle: "active",
    rootKind: "instance",
  }));
  const top = stack[2].id;
  f.tables.inventoryItem = [f.item("payload", "", top)];
  f.tables.inventoryItemMembership = [
    { itemId: "payload", containerId: top, rootContainerId: top },
  ];
  const loaded = f.compile();
  const tare = stack.reduce(
    (sum, tier) => sum + cargoContainerSpec(tier.sizeClass)!.tareMassKg,
    0,
  );
  expect(loaded.mass.massKg - empty.mass.massKg).toBeCloseTo(
    tare + f.definition.massKg,
    8,
  );
  expect(loaded.contributions.filter((c) => c.source === "cargo")).toHaveLength(
    3,
  );
  f.tables.inventoryContainer[2].localX = -2;
  const moved = f.compile();
  expect(moved.mass.massKg).toBe(loaded.mass.massKg);
  expect(moved.contributions.find((c) => c.sourceId === top)).toMatchObject({
    x: -2,
    y: 3,
    massKg:
      cargoContainerSpec(stack[2].sizeClass)!.tareMassKg + f.definition.massKg,
  });
  f.tables.inventoryContainerScope[2].deckId = "other";
  expect(f.compile).toThrow("invalid-flight-deck-cargo");
  f.tables.shipCargoContainer.pop();
  expect(f.compile).toThrow("unbound-flight-cargo-root");
});
