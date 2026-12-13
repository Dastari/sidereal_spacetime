import { describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class SenderError extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});

vi.mock("./auth", () => ({
  requireGame: (ctx: { live?: boolean }) => {
    if (ctx.live === false) throw Error("Live game required");
  },
  canReadGame: (ctx: { live?: boolean }) => ctx.live !== false,
  canConsume: (ctx: { live?: boolean }) => ctx.live !== false,
}));

import { SenderError } from "spacetimedb/server";
import { SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import {
  expireSalvageContainers,
  lootSalvageItem,
  spawnCorpseSalvage,
  spawnShipWreckSalvage,
  visibleSalvageContainers,
  visibleSalvageItems,
} from "./salvage";
import { releaseForDeath } from "./character-death";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  salvageReceipt: "key",
  tractorBeamLink: "characterId",
  characterVitals: "characterId",
  evaBody: "characterId",
  evaAirlockCycle: "characterId",
  constructionLocation: "characterId",
  worldAdmission: "characterId",
  shipWorldMotion: "shipId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  constructionFlightBinding: "shipId",
  constructionFlightDirty: "shipId",
  constructionPilotSeat: "characterId",
  couchSeat: "characterId",
  station: "shipId",
  combatAim: "characterId",
  input: "characterId",
  authSession: "connectionId",
  retiredIdentity: "source",
};

const COMPOSITE: Record<string, readonly string[]> = {
  by_target: ["targetKind", "targetId"],
  by_cell: ["systemId", "cellX", "cellY"],
};

const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_grantee: "granteeOwner",
  by_ship: "shipId",
  by_system: "systemId",
  by_character: "characterId",
  by_instance: "instanceId",
};

const OWNER = Identity.fromString("11".repeat(32));
const OTHER = Identity.fromString("22".repeat(32));

function makeFixture() {
  const tables = new Map<string, Row[]>();
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: () => string }).toHexString === "function"
      ? (v as { toHexString: () => string }).toHexString()
      : String(v);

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
          insert: (row: Row) => {
            if (rows.some((r) => key(r[pk]) === key(row[pk])))
              throw Error(`Duplicate row: ${name}`);
            rows.push({ ...row });
            return row;
          },
        },
        {
          get(t, index: string) {
            if (index in t) return (t as any)[index];
            if (index in COMPOSITE) {
              const cols = COMPOSITE[index]!;
              return {
                filter: (tuple: unknown[]) =>
                  rows.filter((r) =>
                    cols.every((col, i) => key(r[col]) === key(tuple[i])),
                  ),
              };
            }
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) =>
                rows.find((r) => key(r[column]) === key(value)),
              filter: (value: unknown) =>
                rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error(`Missing row: ${name}`);
                rows[at] = { ...row };
                return row;
              },
              delete: (value: unknown) => {
                const at = rows.findIndex((r) => key(r[column]) === key(value));
                if (at < 0) return false;
                rows.splice(at, 1);
                return true;
              },
            };
          },
        },
      );
      return target[name];
    },
  });

  db.worldSystem.insert({ id: "sys-1" });
  db.authSession.insert({
    connectionId: "conn-owner",
    owner: OWNER,
    kind: "development",
    game: true,
    expiresMicros: 99_000_000_000n,
  });
  db.authSession.insert({
    connectionId: "conn-other",
    owner: OTHER,
    kind: "development",
    game: true,
    expiresMicros: 99_000_000_000n,
  });

  db.ship.insert({
    id: "ship-1",
    owner: OWNER,
    name: "Wren",
    revision: 1n,
    x: 100,
    y: 200,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 10000,
    thrustN: 50000,
    turnAcceleration: 1,
    tick: 1n,
  });
  db.shipWorldMotion.insert({
    shipId: "ship-1",
    systemId: "sys-1",
    x: 100,
    y: 200,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    cellX: 0n,
    cellY: 0n,
    serverTick: 1n,
  });
  db.constructionFlightBinding.insert({ shipId: "ship-1" });

  db.character.insert({
    id: "char-owner",
    owner: OWNER,
    name: "Captain",
    shipId: "ship-1",
    localX: 2,
    localY: 2,
    connected: true,
    sprinting: false,
  });
  db.worldAdmission.insert({
    characterId: "char-owner",
    owner: OWNER,
    shipId: "ship-1",
    systemId: "sys-1",
    revision: 1n,
  });
  db.inventoryState.insert({
    characterId: "char-owner",
    revision: 1n,
    kitGranted: true,
  });
  db.inventoryContainer.insert({
    id: "pockets-owner",
    characterId: "char-owner",
    parentItemId: "",
    kind: "grid",
    name: "Pockets",
    width: 6,
    height: 6,
    maxMassKg: 40,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "",
    localX: 0,
    localY: 0,
    carried: true,
  });

  db.character.insert({
    id: "char-other",
    owner: OTHER,
    name: "Rival",
    shipId: "ship-1",
    localX: 3,
    localY: 2,
    connected: true,
    sprinting: false,
  });
  db.inventoryContainer.insert({
    id: "pockets-other",
    characterId: "char-other",
    parentItemId: "",
    kind: "grid",
    name: "Rival Pockets",
    width: 6,
    height: 6,
    maxMassKg: 40,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "",
    localX: 0,
    localY: 0,
    carried: true,
  });

  let now = 5_000_000n;
  let uuidCounter = 0;
  const ctxFor = (sender: Identity, live = true): any => ({
    sender,
    live,
    db,
    timestamp: { microsSinceUnixEpoch: now },
    newUuidV4: () => ({
      toString: () => `uuid-${++uuidCounter}`,
    }),
  });

  return {
    db,
    ctxFor,
    setNow: (next: bigint) => {
      now = next;
    },
  };
}

describe("salvage world authority", () => {
  it("spawns corpse salvage on character death without altering personal inventory", () => {
    const { db, ctxFor } = makeFixture();
    db.inventoryItem.insert({
      id: "personal-item-1",
      characterId: "char-other",
      definitionId: "medkit",
      containerId: "pockets-other",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.tractorBeamLink.insert({
      characterId: "char-other",
      owner: OTHER,
      systemId: "sys-1",
      shipId: "ship-1",
      deckId: "",
      targetKind: "cargo_crate",
      targetId: "crate-x",
      holdX: 0,
      holdY: 0,
      holdZ: 0,
      holdRotation: 0,
      active: true,
      revision: 1n,
      updatedMicros: 5_000_000n,
    });

    releaseForDeath(ctxFor(OWNER), "char-other");

    // Active tractor beam released on death.
    expect(db.tractorBeamLink.characterId.find("char-other")).toBeUndefined();

    // Corpse salvage spawned with 1800s TTL.
    const corpses = [...db.salvageContainer.by_ship.filter("ship-1")];
    expect(corpses).toHaveLength(1);
    expect(corpses[0]).toMatchObject({
      kind: "corpse",
      sourceId: "char-other",
      sourceName: "Rival's Corpse",
      shipId: "ship-1",
      x: 3,
      y: 2,
      expiresMicros: 5_000_000n + SALVAGE_LIMITS.corpseTtlMicros,
      revision: 1n,
    });

    // Duplicate same-tick call is idempotent (no duplicate corpse).
    const same = spawnCorpseSalvage(ctxFor(OWNER), "char-other");
    expect(same?.id).toBe(corpses[0]!.id);
    expect([...db.salvageContainer.by_ship.filter("ship-1")]).toHaveLength(1);

    // Dead character's personal inventory stays untouched.
    expect(db.inventoryItem.id.find("personal-item-1")).toMatchObject({
      characterId: "char-other",
      containerId: "pockets-other",
    });
  });

  it("spawns ship wrecks in space, rolls loot deterministically, filters views, and loots race-safely in EVA", () => {
    const { db, ctxFor } = makeFixture();
    const lootTableJson = JSON.stringify({
      name: "Freighter Salvage",
      rolls: 3,
      emptyWeight: 0,
      entries: [
        { itemId: "medkit", weight: 2, minQuantity: 1, maxQuantity: 1 },
        { itemId: "wrench", weight: 2, minQuantity: 1, maxQuantity: 1 },
      ],
    });

    const wreck = spawnShipWreckSalvage(
      ctxFor(OWNER),
      "ship-1",
      "sys-1",
      110,
      205,
      lootTableJson,
    );
    expect(wreck.kind).toBe("ship_wreck");
    expect(wreck.expiresMicros).toBe(
      5_000_000n + SALVAGE_LIMITS.shipWreckTtlMicros,
    );

    const visibleContainers = visibleSalvageContainers(ctxFor(OWNER));
    expect(visibleContainers.map((c) => c.id)).toContain(wreck.id);
    expect(visibleContainers[0]).not.toHaveProperty("sourceId");

    const visibleItems = visibleSalvageItems(ctxFor(OWNER));
    expect(visibleItems).toHaveLength(3);
    const lootTarget = visibleItems[0]!;

    // Cannot loot space wreck while still aboard ship (requires EVA within 6 m).
    expect(() =>
      lootSalvageItem(ctxFor(OWNER), {
        salvageId: wreck.id,
        itemId: lootTarget.id,
        targetContainerId: "pockets-owner",
        expectedRevision: 1n,
        operationId: "op-loot-aboard-fail",
      }),
    ).toThrow(SenderError);

    // Enter EVA too far (> 6 m) -> rejected.
    db.evaBody.insert({
      characterId: "char-owner",
      systemId: "sys-1",
      x: 120,
      y: 205,
    });
    expect(() =>
      lootSalvageItem(ctxFor(OWNER), {
        salvageId: wreck.id,
        itemId: lootTarget.id,
        targetContainerId: "pockets-owner",
        expectedRevision: 1n,
        operationId: "op-loot-far-fail",
      }),
    ).toThrow(SenderError);

    // Move within 6 m EVA reach.
    db.evaBody.characterId.update({
      characterId: "char-owner",
      systemId: "sys-1",
      x: 112,
      y: 205,
    });

    // Cannot loot into another player's personal pockets.
    expect(() =>
      lootSalvageItem(ctxFor(OWNER), {
        salvageId: wreck.id,
        itemId: lootTarget.id,
        targetContainerId: "pockets-other",
        expectedRevision: 1n,
        operationId: "op-loot-wrong-dest",
      }),
    ).toThrow(SenderError);

    // Loot succeeds, preserves exact item UUID, bumps salvage revision.
    lootSalvageItem(ctxFor(OWNER), {
      salvageId: wreck.id,
      itemId: lootTarget.id,
      targetContainerId: "pockets-owner",
      expectedRevision: 1n,
      operationId: "op-loot-1",
    });

    const moved = db.inventoryItem.id.find(lootTarget.id);
    expect(moved).toMatchObject({
      id: lootTarget.id,
      characterId: "char-owner",
      containerId: "pockets-owner",
    });
    expect(db.salvageContainer.id.find(wreck.id).revision).toBe(2n);
    expect(db.inventoryState.characterId.find("char-owner").revision).toBe(2n);

    // Idempotent replay succeeds.
    lootSalvageItem(ctxFor(OWNER), {
      salvageId: wreck.id,
      itemId: lootTarget.id,
      targetContainerId: "pockets-owner",
      expectedRevision: 1n,
      operationId: "op-loot-1",
    });

    // Race check: stale expectedRevision rejected with SenderError.
    const secondItem = visibleItems[1]!;
    expect(() =>
      lootSalvageItem(ctxFor(OWNER), {
        salvageId: wreck.id,
        itemId: secondItem.id,
        targetContainerId: "pockets-owner",
        expectedRevision: 1n,
        operationId: "op-loot-stale",
      }),
    ).toThrow(SenderError);
  });

  it("expires salvage containers and cleans up unowned leftover items and tractor links", () => {
    const { db, ctxFor, setNow } = makeFixture();
    const wreck = spawnShipWreckSalvage(
      ctxFor(OWNER),
      "ship-1",
      "sys-1",
      110,
      205,
      JSON.stringify({
        rolls: 2,
        emptyWeight: 0,
        entries: [
          { itemId: "medkit", weight: 1, minQuantity: 1, maxQuantity: 1 },
        ],
      }),
    );

    // Attach a tractor link to the wreck.
    db.tractorBeamLink.insert({
      characterId: "char-owner",
      owner: OWNER,
      systemId: "sys-1",
      shipId: "",
      deckId: "",
      targetKind: "salvage_container",
      targetId: wreck.id,
      holdX: 110,
      holdY: 205,
      holdZ: 0,
      holdRotation: 0,
      active: true,
      revision: 1n,
      updatedMicros: 5_000_000n,
    });

    // Before expiry: nothing cleaned up.
    setNow(wreck.expiresMicros - 1n);
    expireSalvageContainers(ctxFor(OWNER));
    expect(db.salvageContainer.id.find(wreck.id)).toBeDefined();

    // At expiry: container, unowned items, backing inventoryContainer, and tractor link all cleaned.
    setNow(wreck.expiresMicros);
    expireSalvageContainers(ctxFor(OWNER));
    expect(db.salvageContainer.id.find(wreck.id)).toBeUndefined();
    expect(db.inventoryContainer.id.find(wreck.containerId)).toBeUndefined();
    expect(
      [...db.inventoryItem.iter()].filter(
        (i) => i.containerId === wreck.containerId,
      ),
    ).toHaveLength(0);
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();
  });

  it("denies views when auth.canReadGame is false and rejects bad loot JSON", () => {
    const { ctxFor } = makeFixture();
    expect(() =>
      spawnShipWreckSalvage(
        ctxFor(OWNER),
        "ship-1",
        "sys-1",
        10,
        10,
        "{bad json",
      ),
    ).toThrow(SenderError);

    spawnCorpseSalvage(ctxFor(OWNER), "char-other");
    expect(visibleSalvageContainers(ctxFor(OWNER, false))).toEqual([]);
    expect(visibleSalvageItems(ctxFor(OWNER, false))).toEqual([]);
  });
});
