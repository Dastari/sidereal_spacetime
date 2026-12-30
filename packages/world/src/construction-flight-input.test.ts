import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
import {
  FLIGHT_SOURCE_LIMIT,
  clearFlightSources,
  flightSourceCount,
  readConstructionFlightInput,
} from "./construction-flight-input";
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
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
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

test("a ship with full large crates still has a flight definition, with every stack in its mass", () => {
  const f = fixture(),
    empty = f.compile(),
    { slotCount, tareMassKg } = cargoContainerSpec("cargo-crate-large")!,
    crates = ["one", "two", "three"];
  f.tables.constructionDeck = [{ id: "deck", instanceId: "ship" }];
  f.tables.shipCargoContainer = crates.map((id) => ({
    id,
    shipId: "ship",
    deckId: "deck",
    sizeClass: "cargo-crate-large",
  }));
  f.tables.inventoryContainer = crates.map((id) => f.container(id, "", false));
  f.tables.inventoryContainerScope = crates.map((id) => ({
    containerId: id,
    rootContainerId: id,
    instanceId: "ship",
    deckId: "deck",
    placedObjectId: "cargo:" + id,
    definitionRevision: "cargo-container:cargo-crate-large",
    lifecycle: "active",
    rootKind: "instance",
  }));
  f.tables.inventoryItem = crates.flatMap((id) =>
    Array.from({ length: slotCount }, (_, i) => f.item(`${id}-${i}`, "", id)),
  );
  f.tables.inventoryItemMembership = f.tables.inventoryItem.map(
    ({ id, containerId }) => ({
      itemId: id,
      containerId,
      rootContainerId: containerId,
    }),
  );
  expect(slotCount).toBe(192);
  expect(f.compile().mass.massKg - empty.mass.massKg).toBeCloseTo(
    3 * (tareMassKg + slotCount * f.definition.massKg),
    6,
  );
});

/** The installed ship with every fitting present, solved power and one walking character. */
function crewed() {
  const f = fixture();
  f.tables.character = [
    { id: "crew", shipId: "ship", localX: 0, localY: 0, connected: true },
  ];
  f.tables.constructionFlightFitting = model.fittings.map((x, i) => ({
    id: `fitting-${i}`,
    placedObjectId: prefabPlacedObjectId("ship", x.sourceId),
    sourceDeviceId: x.sourceId,
    shipId: "ship",
    definitionId: x.definitionId,
    definitionRevision: x.definitionRevision,
    kind: x.role,
    installed: true,
    powered: true,
    availability: 1,
    revision: 1n,
  }));
  const supply = Object.fromEntries(
    model.fittings.map((x) => [
      `mount:${prefabSourceMountId(x.sourceId) ?? ""}`,
      1,
    ]),
  );
  f.tables.shipPowerState = [
    { shipId: "ship", inputHash: "h", tick: 0n, solvedMicros: 0n },
  ];
  f.tables.shipSystemsState = [{ shipId: "ship", inputHash: "h" }];
  f.tables.shipPowerClock = [{ id: 0, admissionValid: true, lastTick: 0n }];
  const setSupply = (change: Record<string, number>) => {
    f.tables.shipPowerState[0].supplyJson = JSON.stringify({
      ...supply,
      ...change,
    });
  };
  setSupply({});
  /** The reused compile, checked against one with no reuse in the reader or compiler. */
  const checked = () => {
    const warm = JSON.stringify(f.compile());
    clearFlightSources();
    const cold = structuredClone(readConstructionFlightInput(f.ctx, "ship"));
    expect(warm).toBe(JSON.stringify(compileFlightDefinition(cold)));
    return f.compile();
  };
  return { ...f, supply, setSupply, checked };
}

test("walking crew reuse the parsed ship and still move mass, centre and inertia exactly", () => {
  const f = crewed();
  clearFlightSources();
  const first = f.compile();
  expect(first.envelope.forward).toBeGreaterThan(0);
  const parts = readConstructionFlightInput(f.ctx, "ship").parts;
  const parse = vi.spyOn(JSON, "parse");
  const seen = new Set<string>([first.inputHash]);
  try {
    for (let step = 1; step <= 8; step++) {
      f.tables.character[0].localX = step * 0.21;
      f.tables.character[0].localY = -step * 0.13;
      const input = readConstructionFlightInput(f.ctx, "ship");
      expect(input.parts).toBe(parts);
      seen.add(f.compile().inputHash);
    }
    expect(parse.mock.calls.some(([text]) => text === source)).toBe(false);
  } finally {
    parse.mockRestore();
  }
  expect(seen.size).toBe(9);
  const moved = f.checked();
  expect(moved.mass.massKg).toBe(first.mass.massKg);
  expect(moved.mass.centerX).not.toBe(first.mass.centerX);
  expect(moved.mass.inertiaKgM2).not.toBe(first.mass.inertiaKgM2);
  expect(moved.hull.lateralOffset).not.toBe(first.hull.lateralOffset);
});

test("damage, removal, power, payload and crew changes are never hidden by reuse", () => {
  const f = crewed();
  let last = f.checked();
  const change = (apply: () => void) => {
    apply();
    const next = f.checked();
    expect(next.inputHash).not.toBe(last.inputHash);
    const prior = last;
    last = next;
    return { prior, next };
  };
  const main = f.tables.constructionFlightFitting.find(
    (x) => x.kind === "actuator",
  )!;
  const thrust = (r: typeof last) =>
    r.actuators.find((a) => a.id === main.id)?.availability;
  const damage = change(() => (main.availability = 0.5));
  expect([thrust(damage.prior), thrust(damage.next)]).toEqual([1, 0.5]);
  expect(damage.next.mass).toEqual(damage.prior.mass);
  const mount = `mount:${prefabSourceMountId(main.sourceDeviceId)}`;
  expect(thrust(change(() => f.setSupply({ [mount]: 0 })).next)).toBe(0);
  expect(thrust(change(() => f.setSupply({})).next)).toBe(0.5);
  const removed = change(() => (main.installed = false));
  expect(thrust(removed.next)).toBeUndefined();
  expect(removed.next.mass.massKg).toBeLessThan(removed.prior.mass.massKg);
  const cargo = change(() => {
    f.tables.inventoryContainer = [f.container("ground", "departed", false)];
    f.tables.inventoryItem = [f.item("load", "departed", "ground")];
  });
  expect(cargo.next.mass.massKg - cargo.prior.mass.massKg).toBeCloseTo(
    f.definition.massKg,
    8,
  );
  const left = change(() => (f.tables.character = []));
  expect(left.prior.mass.massKg - left.next.mass.massKg).toBeCloseTo(80, 8);
});

test("a refit replaces the reused source, and a rolled-back refit leaves nothing behind", () => {
  const f = fixture();
  const instance = f.tables.constructionInstance[0];
  instance.revision = 1n;
  const original = JSON.stringify(f.compile());
  const refit = structuredClone(WREN);
  refit.id = "fed.s.wren-refit";
  // Same id and blueprint hash on purpose: only the source text shows the change.
  instance.documentJson = JSON.stringify(
    prefabConstructionDocument(refit, catalog),
  );
  const changed = JSON.stringify(f.compile());
  expect(changed).not.toBe(original);
  expect(changed).toContain("fed.s.wren-refit");
  clearFlightSources();
  expect(JSON.stringify(f.compile())).toBe(changed);
  instance.revision = 2n;
  expect(JSON.stringify(f.compile())).toBe(changed);
  instance.documentJson = "{";
  expect(f.compile).toThrow(SyntaxError);
  instance.documentJson = source;
  instance.revision = 1n;
  instance.idMapJson = "{";
  expect(f.compile).toThrow(SyntaxError);
  instance.idMapJson = "{}";
  expect(JSON.stringify(f.compile())).toBe(original);
});

test("reused sources stay bounded and an evicted ship compiles the same", () => {
  clearFlightSources();
  const f = fixture();
  const first = JSON.stringify(f.compile());
  for (let i = 0; i <= FLIGHT_SOURCE_LIMIT; i++) {
    f.tables.constructionInstance[0].revision = BigInt(i);
    f.tables.constructionInstance[0].id = `ship-${i}`;
    f.tables.constructionFlightBinding[0].shipId = `ship-${i}`;
    readConstructionFlightInput(f.ctx, `ship-${i}`);
    expect(flightSourceCount()).toBeLessThanOrEqual(FLIGHT_SOURCE_LIMIT);
  }
  expect(flightSourceCount()).toBe(FLIGHT_SOURCE_LIMIT);
  expect(JSON.stringify(fixture().compile())).toBe(first);
});

test("the installed helm fitting survives loss of its primary only with a supplied backup core", () => {
  const f = crewed();
  const doc = JSON.parse(source);
  const mounts = doc.prefab.document.mounts;
  const primary = mounts.find((m: { component: string }) =>
    m.component.startsWith("computer-core."),
  );
  mounts.push({ ...primary, id: "backup" });
  f.tables.constructionInstance[0].documentJson = JSON.stringify(doc);
  const fitting = f.tables.constructionFlightFitting.find(
    (f) => f.kind === "computer",
  );
  fitting.availability = 0;
  f.tables.shipPowerState[0].corePowered = true;
  f.setSupply({ ["mount:" + primary.id]: 0, "mount:backup": 1 });
  expect(f.compile().computers).toMatchObject([
    { id: fitting.id, powered: true },
  ]);
  expect(fitting.availability).toBe(0);
  f.tables.shipPowerState[0].corePowered = false;
  f.setSupply({ ["mount:" + primary.id]: 0, "mount:backup": 0 });
  expect(f.compile().computers).toMatchObject([
    { id: fitting.id, powered: false },
  ]);
});
