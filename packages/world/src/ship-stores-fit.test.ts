import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));
import { BASTION_REPAIR_FIT } from "@sidereal/content/prefabs";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  moveCargoContainer,
  placeCargoContainer,
  transferBetweenContainers,
} from "./cargo-containers";
import {
  clearConstructionCollisionCache,
  constructionCollision,
} from "./construction-doors";
import { readConstructionFlightInput } from "./construction-flight-input";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { FED_BASTION_REPAIR_PIN } from "./prefab-ship-pins";
import {
  exchangeSuitLocker,
  reachableCargoContainers,
  reachableCargoSlotPolicies,
} from "./scoped-inventory-authority";
import { SHIP_OPERATOR } from "./ship-operator";
import { onboardNewCharacter } from "./ship-policy";
import { BASTION_STORES_FIT, fitShipStores } from "./ship-stores-fit";
import { refillSuitPropellant } from "./suit-propellant";

type Row = Record<string, any>;
const PRIMARY: Record<string, string> = {
  shipLogicState: "key",
  shipPowerInstallation: "shipId",
  shipFurnishingState: "shipId",
  shipBuildQueue: "shipId",
  shipBuildWake: "scheduledId",
  stationFreightOrigin: "freightId",
  characterHullPlan: "characterId",
  shipExterior: "shipId",
  shipPowerState: "shipId",
  shipGravityState: "shipId",
  personalStarterReceipt: "owner",
  gameShipAccess: "shipId",
  shipWorldMotion: "shipId",
  shipPlace: "shipId",
  shipCell: "shipId",
  spaceContacts: "observerId",
  shipPowerLevel: "shipId",
  shipBurnerShown: "shipId",
  shipFuelShown: "shipId",
  shipTanksShown: "shipId",
  shipJetsShown: "shipId",
  shipEnginesShown: "shipId",
  shipRunning: "shipId",
  shipCharge: "shipId",
  shipRunningOrder: "shipId",
  scannerSight: "observerId",
  bodyWorldMotion: "bodyId",
  worldAdmission: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionFlightStation: "stationId",
  constructionLocation: "characterId",
  input: "characterId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  evaSuit: "characterId",
  evaBody: "characterId",
  characterVitals: "characterId",
  shipLogicTimer: "key",
  constructionStairWalk: "characterId",
  constructionTraversal: "characterId",
  shipPolicy: "key",
  lifecycleEvent: "eventId",
  objectLifecycle: "objectId",
  lifecycleCursor: "consumerId",
  inventoryItemMembership: "itemId",
  instanceInventoryBinding: "placedObjectId",
  constructionInteractionBinding: "objectId",
  constructionPilotSeat: "characterId",
  shipZoneState: "shipId",
  pilotLayoutReceipt: "shipId",
  couchSeat: "characterId",
  weaponEnergy: "itemId",
  inventoryItemPin: "itemId",
  combatActionPin: "characterId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  shipOperatorOperation: "operationId",
  characterUniformIssue: "characterId",
};
const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_actor: "actorId",
  by_grantee: "granteeOwner",
  by_system: "systemId",
  by_ship: "shipId",
  by_root: "rootContainerId",
  by_deck: "deckId",
  by_instance: "instanceId",
  by_character: "characterId",
  by_container: "containerId",
};

/** In-memory tables with the SpacetimeDB accessor shape (copied from ship-wipe.test.ts). */
function fixture(sequence = 1) {
  const tables = new Map<string, Row[]>();
  const key = (v: any) =>
    typeof v?.toHexString === "function" ? v.toHexString() : String(v);
  const db = new Proxy({} as Record<string, any>, {
    get(target, name: string) {
      if (target[name]) return target[name];
      const rows: Row[] = [];
      tables.set(name, rows);
      const pk = PRIMARY[name] ?? "id";
      target[name] = new Proxy(
        {
          rows,
          iter: () => rows.values(),
          count: () => BigInt(rows.length),
          delete: (row: Row) => {
            const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
            if (at < 0) return false;
            rows.splice(at, 1);
            return true;
          },
          insert: (row: Row) => {
            if (rows.some((r) => key(r[pk]) === key(row[pk])))
              throw Error("Duplicate row:" + name);
            rows.push({ ...row });
            return row;
          },
        },
        {
          get(t, index: string) {
            if (index in t) return (t as any)[index];
            if (index === "count") return () => BigInt(rows.length);
            if (index === "by_revision")
              return {
                filter: () =>
                  [...rows].sort((a, b) =>
                    a.revision < b.revision
                      ? -1
                      : a.revision > b.revision
                        ? 1
                        : 0,
                  ),
              };
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) =>
                rows.find((r) => key(r[column]) === key(value)),
              filter: (value: unknown) =>
                Array.isArray(value)
                  ? rows.filter(
                      (r) =>
                        key(r.instanceId) === key(value[0]) &&
                        key(r.deckId) === key(value[1]),
                    )
                  : rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error("Missing row");
                rows[at] = { ...row };
              },
              delete: (value: unknown) => {
                const at = rows.findIndex((r) => key(r[column]) === key(value));
                if (at >= 0) rows.splice(at, 1);
              },
            };
          },
        },
      );
      return target[name];
    },
  });
  const raw = {
    db,
    sender: Identity.fromString("04".repeat(32)),
    live: true,
    timestamp: { microsSinceUnixEpoch: 123000000n },
    newUuidV4: () => ({
      toString: () =>
        `66666666-6666-4666-8666-${(sequence++).toString(16).padStart(12, "0")}`,
    }),
  };
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };
  const json = (v: unknown) =>
    JSON.stringify(v, (_, x) =>
      typeof x === "bigint"
        ? x.toString()
        : x && typeof x.toHexString === "function"
          ? x.toHexString()
          : x,
    );
  const snapshot = (skip: readonly string[] = []) =>
    json(
      [...tables]
        .filter(([name, rows]) => rows.length && !skip.includes(name))
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  return { ctx: raw as any, db, as, snapshot, json };
}

const OWNER = "04".repeat(32);
const HEAVY = { timeout: 120_000 };

/** The owner aboard an installed Bastion r6, with the two crates the live ship has. */
function bastion() {
  clearConstructionCollisionCache();
  const f = fixture(200_000);
  f.as(OWNER);
  const characterId = onboardNewCharacter(f.ctx, "Stores trial");
  f.as(SHIP_OPERATOR);
  const { shipId, deckId } = installPrefabShip(
    f.ctx,
    f.db.character.id.find(characterId),
    { prefabId: "fed.l.bastion", pose: { kind: "berth" } },
    {
      template: trustedPrefabTemplateFor(
        BASTION_REPAIR_FIT,
        prefabComponentCatalogFor(FED_BASTION_REPAIR_PIN.catalogRevision),
      ),
    },
  );
  for (const c of f.db.inventoryContainer.rows)
    if (c.characterId === characterId) c.shipId = shipId;
  f.as(OWNER);
  f.db.authSession.insert({
    id: "owner-game",
    owner: Identity.fromString(OWNER),
    game: true,
    expiresMicros: 10n ** 18n,
  });
  f.db.character.id.update({
    ...f.db.character.id.find(characterId),
    connected: true,
  });
  for (const [i, x] of [7, 11.5].entries())
    placeCargoContainer(f.ctx, {
      shipId,
      deckId,
      sizeClass: "cargo-crate-small",
      x,
      y: -3,
      quarterTurns: 0,
      label: `Crew crate ${i}`,
      expectedRevision: f.db.ship.id.find(shipId).revision,
      operationId: `crew-crate-${i}`,
    });
  f.as(SHIP_OPERATOR);
  const args = (operationId: string, dryRun = false) => ({
    operationId,
    dryRun,
    characterId,
    shipId,
    fitId: BASTION_STORES_FIT,
    expectedInstanceRevision: f.db.constructionInstance.id.find(shipId)
      .revision as bigint,
    expectedBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
  });
  const summary = (id: string) =>
    JSON.parse(f.db.shipOperatorOperation.operationId.find(id).summaryJson);
  const cargo = (sizeClass: string) =>
    f.db.shipCargoContainer.rows.filter((r: Row) => r.sizeClass === sizeClass);
  /** Stand the owner at a container's qualified approach. */
  const standAt = (containerId: string) => {
    f.as(OWNER);
    const scope = f.db.inventoryContainerScope.containerId.find(containerId);
    f.db.character.id.update({
      ...f.db.character.id.find(characterId),
      localX: scope.accessX,
      localY: scope.accessY,
    });
    return scope;
  };
  return { f, characterId, shipId, deckId, args, summary, cargo, standAt };
}
const LEDGER = ["shipOperatorOperation"];

test("dry run reports every position without changing the ship", HEAVY, () => {
  const { f, args, summary } = bastion();
  const before = f.snapshot(LEDGER);
  fitShipStores(f.ctx, args("stores-plan-01", true));
  expect(f.snapshot(LEDGER)).toBe(before);
  const plan = summary("stores-plan-01");
  expect(plan.refusals).toEqual([]);
  expect(plan.containers).toHaveLength(15);
  fitShipStores(f.ctx, args("stores-fit-001"));
  expect(
    summary("stores-fit-001").containers.map(({ id, ...c }: Row) => c),
  ).toEqual(plan.containers);
});

test(
  "apply only adds, stays reachable, and compiles into flight mass",
  HEAVY,
  () => {
    const { f, shipId, deckId, args, cargo, summary } = bastion();
    const preserved = [
      "shipCargoContainer",
      "inventoryContainer",
      "inventoryContainerScope",
      "inventoryItem",
      "inventoryItemMembership",
      "shipPowerDevice",
      "constructionFlightFitting",
      "constructionInstance",
      "instanceInventoryBinding",
      "shipRepairBay",
    ];
    const old = new Map(
      preserved.map((t) => [t, structuredClone(f.db[t].rows.map(f.json))]),
    );
    const tare = (f.db.shipCargoContainer.rows as Row[]).length;
    fitShipStores(f.ctx, args("stores-fit-001"));
    for (const [name, rows] of old) {
      const now = f.db[name].rows.map(f.json);
      for (const row of rows) expect(now, name).toContain(row);
    }
    expect(old.get("shipPowerDevice")).toHaveLength(
      f.db.shipPowerDevice.rows.length,
    );
    const added = summary("stores-fit-001").containers as Row[];
    expect(f.db.shipCargoContainer.rows).toHaveLength(tare + added.length);
    // Eight crate sizes, some stacked, three lockers and one tank.
    expect(
      new Set(
        added
          .map((c) => c.sizeClass)
          .filter((c) => c.startsWith("cargo-crate-")),
      ).size,
    ).toBe(8);
    expect(added.filter((c) => c.baseZM > 0)).toHaveLength(4);
    expect(cargo("suit-locker-wall")).toHaveLength(3);
    expect(cargo("suit-propellant-tank")).toHaveLength(1);
    for (const c of cargo("suit-locker-wall"))
      expect([c.x, c.quarterTurns]).toEqual([21, 3]);
    // The airlock lane stays open from the hull door to the inner door.
    const instance = f.db.constructionInstance.id.find(shipId);
    const frame = constructionCollision(f.ctx, instance, deckId);
    for (let y = 0.5; y <= 4.5; y += 0.25)
      expect(
        canOccupyDeck(
          frame,
          { shipId, deckId, position: [6 - y, 23 - 18] },
          0.3,
        ),
        `lane y=${y}`,
      ).toBe(true);
    for (const c of added) {
      const scope = f.db.inventoryContainerScope.containerId.find(c.id);
      expect(
        canOccupyDeck(
          frame,
          { shipId, deckId, position: [scope.accessX, scope.accessY] },
          0.3,
        ),
        c.label,
      ).toBe(true);
    }
    const input = readConstructionFlightInput(f.ctx, shipId);
    const tank = cargo("suit-propellant-tank")[0];
    expect(
      input.cargo.find((c: Row) => c.containerId === tank.id)?.massKg,
    ).toBeCloseTo(cargoContainerSpec("suit-propellant-tank")!.tareMassKg + 120);
  },
);

test(
  "replays and later operations never duplicate, restock or refill",
  HEAVY,
  () => {
    const { f, args, cargo, summary } = bastion();
    fitShipStores(f.ctx, args("stores-fit-001"));
    const tank = cargo("suit-propellant-tank")[0];
    f.db.inventoryContainer.id.update({
      ...f.db.inventoryContainer.id.find(tank.id),
      amountLitres: 7,
    });
    const after = f.snapshot();
    fitShipStores(f.ctx, args("stores-fit-001"));
    expect(f.snapshot()).toBe(after);
    expect(() =>
      fitShipStores(f.ctx, {
        ...args("stores-fit-001"),
        expectedInstanceRevision: 99n,
      }),
    ).toThrow("already used");
    const state = f.snapshot(LEDGER);
    fitShipStores(f.ctx, args("stores-fit-002"));
    expect(f.snapshot(LEDGER)).toBe(state);
    expect(summary("stores-fit-002")).toMatchObject({
      alreadyFittedBy: "stores-fit-001",
      containers: [],
    });
  },
);

test("refuses the wrong caller, ship, revision and blueprint", HEAVY, () => {
  const { f, args, characterId } = bastion();
  const before = f.snapshot();
  f.as(OWNER);
  expect(() => fitShipStores(f.ctx, args("stores-owner-1"))).toThrow(
    "Deployment operator",
  );
  f.as(SHIP_OPERATOR);
  const bad = (over: Row, message: string) =>
    expect(() =>
      fitShipStores(f.ctx, { ...args("stores-bad-001"), ...over }),
    ).toThrow(message);
  bad({ fitId: "other" }, "Unknown stores fit");
  bad({ shipId: "other" }, "active game ship");
  bad({ characterId: "other" }, "Character not found");
  bad({ expectedInstanceRevision: 9n }, "revision conflict");
  bad({ expectedBlueprintSha256: "00" }, "pinned Bastion r6");
  expect(characterId).toBeTruthy();
  expect(f.snapshot()).toBe(before);
});

test(
  "plans around crates the crew moved, and refuses a full airlock whole",
  HEAVY,
  () => {
    const { f, args, deckId, summary } = bastion();
    f.as(OWNER);
    const crates = () => f.db.shipCargoContainer.rows.slice(0, 2) as Row[];
    const move = (index: number, y: number) =>
      moveCargoContainer(f.ctx, {
        containerId: crates()[index]!.id,
        deckId,
        x: 21,
        y,
        quarterTurns: 0,
        expectedRevision: f.db.shipCargoContainer.id.find(crates()[index]!.id)
          .revision,
        operationId: `crew-move-${index}-${y * 2}`,
      });
    move(0, 2);
    f.as(SHIP_OPERATOR);
    fitShipStores(f.ctx, args("stores-plan-01", true));
    const plan = summary("stores-plan-01");
    expect(plan.refusals).toEqual([]);
    expect(
      plan.containers
        .filter((c: Row) => c.sizeClass === "suit-locker-wall")
        .map((c: Row) => c.y)
        .sort(),
    ).toEqual([0, 1, 3]);
    // Two crates leave wall space for only two lockers.
    f.as(OWNER);
    move(0, 1.5);
    move(1, 3);
    const moved = f.json(crates());
    f.as(SHIP_OPERATOR);
    fitShipStores(f.ctx, args("stores-full-01", true));
    expect(summary("stores-full-01").refusals.join()).toContain(
      "airlock-locker-3",
    );
    // The real database rolls the whole transaction back when this throws.
    expect(() => fitShipStores(f.ctx, args("stores-full-02"))).toThrow(
      "refused",
    );
    expect(f.json(crates())).toBe(moved);
  },
);

test("a locker swaps a whole suit and rejects loose cargo", HEAVY, () => {
  const { f, args, characterId, cargo, standAt } = bastion();
  fitShipStores(f.ctx, args("stores-fit-001"));
  const locker = cargo("suit-locker-wall")[1];
  standAt(locker.id);
  expect(reachableCargoSlotPolicies(f.ctx).map((p) => p.containerId)).toContain(
    locker.id,
  );
  const pockets = f.db.inventoryContainer.rows.find(
    (c: Row) => c.characterId === characterId && c.carried && !c.parentItemId,
  );
  const loose = f.db.inventoryItem.rows.find(
    (i: Row) => i.characterId === characterId && !i.equipmentSlot,
  );
  expect(() =>
    transferBetweenContainers(f.ctx, {
      itemId: loose.id,
      sourceContainerId: loose.containerId,
      destinationContainerId: locker.id,
      quantity: 1,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: f.db.inventoryContainerScope.containerId.find(
        loose.containerId,
      ).revision,
      expectedDestinationRevision: 1n,
      operationId: "loose-into-locker",
    }),
  ).toThrow("equipment slots");
  expect(pockets).toBeTruthy();
  exchangeSuitLocker(f.ctx, {
    operationId: "wear-fitted-suit",
    sourceContainerId: locker.id,
    expectedSourceRevision: 1n,
    expectedCharacterRevision:
      f.db.inventoryState.characterId.find(characterId).revision,
  });
  expect(
    f.db.inventoryItem.rows.filter(
      (i: Row) =>
        i.characterId === characterId &&
        i.equipmentSlot &&
        i.definitionId.startsWith("wardrobe-suit-"),
    ),
  ).toHaveLength(4);
});

test("refill moves finite stock into the suit exactly once", HEAVY, () => {
  const { f, args, characterId, shipId, cargo, standAt } = bastion();
  fitShipStores(f.ctx, args("stores-fit-001"));
  const tank = cargo("suit-propellant-tank")[0];
  const scope = standAt(tank.id);
  expect(
    reachableCargoContainers(f.ctx).find((c) => c.id === tank.id),
  ).toMatchObject({ kind: "liquid", amountLitres: 120, capacityLitres: 120 });
  const suit = () => f.db.evaSuit.characterId.find(characterId);
  const stock = () => f.db.inventoryContainer.id.find(tank.id).amountLitres;
  const revision = () =>
    f.db.inventoryContainerScope.containerId.find(tank.id).revision as bigint;
  const request = (operationId: string, over: Row = {}) => ({
    containerId: tank.id,
    expectedContainerRevision: revision(),
    expectedSuitRevision: (suit()?.revision ?? 0n) as bigint,
    operationId,
    ...over,
  });
  expect(() => refillSuitPropellant(f.ctx, request("full"))).toThrow(
    "already full",
  );
  f.db.evaSuit.insert({
    characterId,
    owner: f.ctx.sender,
    mode: "hold",
    facing: 0,
    facingActive: false,
    omega: 0,
    massKg: 100,
    oxygenLitres: 40,
    powerJ: 50,
    propellantKg: 2,
    helmetSealed: true,
    sealIntegrity: 0.5,
    maglockRequested: true,
    lastExposureMicros: 0n,
    revision: 4n,
  });
  const actor = f.db.character.id.find(characterId);
  const refuse = (message: string, over: Row = {}) => {
    const before = f.snapshot();
    expect(() => refillSuitPropellant(f.ctx, request("refused", over))).toThrow(
      message,
    );
    expect(f.snapshot()).toBe(before);
  };
  refuse("Suit revision conflict", { expectedSuitRevision: 3n });
  refuse("tank changed", { expectedContainerRevision: 9n });
  refuse("propellant tank is required", {
    containerId: cargo("cargo-crate-large")[0].id,
  });
  f.db.character.id.update({
    ...actor,
    localX: scope.accessX,
    localY: scope.accessY - 14,
  });
  refuse("within reach");
  f.db.character.id.update(actor);
  f.as("05".repeat(32));
  refuse("Connected character");
  f.as(OWNER);

  const first = request("refill-1");
  refillSuitPropellant(f.ctx, first);
  expect(stock()).toBeCloseTo(112);
  expect(suit()).toMatchObject({
    propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
    oxygenLitres: 40,
    powerJ: 50,
    sealIntegrity: 0.5,
    revision: 5n,
  });
  expect(f.db.shipCargoContainer.id.find(tank.id).revision).toBe(revision());
  expect(f.db.constructionFlightDirty.rows.map((r: Row) => r.shipId)).toContain(
    shipId,
  );
  const done = f.snapshot();
  refillSuitPropellant(f.ctx, first);
  expect(f.snapshot()).toBe(done);

  // The last of the stock gives a partial refill, then nothing.
  f.db.inventoryContainer.id.update({
    ...f.db.inventoryContainer.id.find(tank.id),
    amountLitres: 3,
  });
  f.db.evaSuit.characterId.update({ ...suit(), propellantKg: 1 });
  refillSuitPropellant(f.ctx, request("refill-2"));
  expect(suit().propellantKg).toBeCloseTo(4);
  expect(stock()).toBe(0);
  refuse("tank is empty");
});

test("players cannot place fitted stores themselves", HEAVY, () => {
  const { f, shipId, deckId } = bastion();
  f.as(OWNER);
  expect(() =>
    placeCargoContainer(f.ctx, {
      shipId,
      deckId,
      sizeClass: "suit-propellant-tank",
      x: 8,
      y: 13,
      quarterTurns: 0,
      label: "",
      expectedRevision: f.db.ship.id.find(shipId).revision,
      operationId: "free-propellant",
    }),
  ).toThrow("Unknown cargo container size class");
});

test("fits around the live ship's moved storage crates", HEAVY, () => {
  const { f, args, shipId, deckId, summary } = bastion();
  const overrides = {
    "cargo:0": {
      dx: -4.300000000000001,
      dy: -3.35,
      yaw: 0,
      snap: true,
      deleted: false,
      lift: 0,
    },
    "cargo:1": {
      dx: 0.1999999999999993,
      dy: -4.65,
      yaw: 0,
      snap: true,
      deleted: false,
      lift: 0,
    },
  };
  // The live crates are moved prefab storage, not placed cargo containers.
  for (const row of [...f.db.shipCargoContainer.rows]) {
    f.db.shipCargoContainer.id.delete(row.id);
    f.db.inventoryContainerScope.containerId.delete(row.id);
    f.db.inventoryContainer.id.delete(row.id);
  }
  if (f.db.shipFurnishingState.shipId.find(shipId))
    f.db.shipFurnishingState.shipId.delete(shipId);
  f.db.shipFurnishingState.insert({
    shipId,
    revision: 23n,
    overridesJson: JSON.stringify(overrides),
  });
  const instance = f.db.constructionInstance.id.find(shipId);
  const blocked = (position: [number, number]) =>
    !canOccupyDeck(
      constructionCollision(f.ctx, instance, deckId),
      { shipId, deckId, position },
      0.1,
    );
  expect(blocked([8.5, -10.5])).toBe(true);
  expect(blocked([8.5, -6])).toBe(true);
  const furnishing = f.json(f.db.shipFurnishingState.rows);
  fitShipStores(f.ctx, args("stores-live-01"));
  const fitted = summary("stores-live-01");
  expect(fitted.refusals).toEqual([]);
  expect(fitted.containers).toHaveLength(15);
  expect(f.json(f.db.shipFurnishingState.rows)).toBe(furnishing);
  // Both crates sit in the starboard grid at plan (7.5, -2.5) and (12, -2.5).
  for (const c of fitted.containers as Row[]) {
    const spec = cargoContainerSpec(c.sizeClass)!;
    for (const [px, py] of [
      [7.5, -2.5],
      [12, -2.5],
    ])
      expect(
        px > c.x &&
          px < c.x + spec.footprintCellsX &&
          py > c.y &&
          py < c.y + spec.footprintCellsY,
        c.label,
      ).toBe(false);
  }
});

test(
  "a repeat fit previews and upgrades legacy dry grids without duplicating contents",
  HEAVY,
  () => {
    const { f, args, cargo, summary } = bastion();
    fitShipStores(f.ctx, args("fit-original-001"));
    const crate = cargo("cargo-crate-large")[0];
    const root = f.db.inventoryContainer.id.find(crate.id);
    f.db.inventoryContainer.id.update({
      ...root,
      width: 6,
      height: 6,
      maxMassKg: 1400,
    });
    const before = f.snapshot(LEDGER);
    fitShipStores(f.ctx, args("preview-update-002", true));
    expect(f.snapshot(LEDGER)).toBe(before);
    expect(summary("preview-update-002").capacityChanges).toContainEqual({
      id: crate.id,
      before: { width: 6, height: 6, maxMassKg: 1400 },
      after: { width: 16, height: 12, maxMassKg: 3600 },
    });
    fitShipStores(f.ctx, args("apply-update-003"));
    expect(f.db.inventoryContainer.id.find(crate.id)).toEqual(root);
    expect(f.db.shipCargoContainer.id.find(crate.id).revision).toBe(
      crate.revision + 1n,
    );
    fitShipStores(f.ctx, args("repeat-update-004"));
    expect(summary("repeat-update-004").capacityChanges).toEqual([]);
  },
);
