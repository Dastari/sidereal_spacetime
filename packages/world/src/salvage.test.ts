import { describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);

vi.mock("./auth", () => ({
  requireGame: (ctx: { live?: boolean }) => {
    if (ctx.live === false) throw Error("Live game required");
  },
  canReadGame: (ctx: { live?: boolean }) => ctx.live !== false,
  canConsume: (ctx: { live?: boolean }) => ctx.live !== false,
}));

vi.mock("./rules/quests", async (original) => ({
  ...(await original<typeof import("./rules/quests")>()),
  questDeed: vi.fn(),
}));

import { SenderError } from "spacetimedb/server";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { prefabById } from "@sidereal/content/prefabs";
import { hullSurfaceAt } from "@sidereal/sim/eva";
import { rollLootTable, SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import { buildHandheldDisplayPolicy } from "@sidereal/sim/inventory-slot-policy";
import {
  collectPile,
  collectPileDetailed,
  expireSalvageContainers,
  holdRefusal,
  receivingCrate,
  layScrap,
  lootSalvageItem,
  spawnMiningPiece,
  spawnCorpseSalvage,
  spawnShipWreckSalvage,
  visibleSalvageContainers,
  visibleSalvageItems,
} from "./salvage";
import { questDeed } from "./rules/quests";
import { releaseForDeath } from "./character-death";
import {
  damageComponent,
  handleShipDestruction,
  isShipDestroyed,
} from "./combat-damage";
import { shipPrefabBinding } from "./ship-logic";
import { dropScrap, forgetShed, pieceShed, shedHull } from "./scrap";
import {
  addGridCrate,
  gridCorner,
  WREN_PLAN_JSON,
} from "./grid-storage-test-fixture";
import WREN_R2 from "./fixtures/fed-s-wren-r2.prefab.json";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  stationVisit: "characterId",
  salvageReceipt: "key",
  salvageExpirySchedule: "salvageId",
  salvageExpiryCursor: "id",
  shipPieceShed: "key",
  scrapPending: "shipId",
  tractorBeamLink: "characterId",
  tractorBeamMotion: "characterId",
  characterVitals: "characterId",
  evaBody: "characterId",
  evaAirlockCycle: "characterId",
  constructionLocation: "characterId",
  worldAdmission: "characterId",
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
  shipSystemsDirty: "shipId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  itemRoll: "itemId",
  itemBinding: "itemId",
  itemOrigin: "eventKey",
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
  by_container: "containerId",
  by_parent_item: "parentItemId",
  by_expires: "expiresMicros",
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
              filter: (value: unknown) => {
                if (
                  value &&
                  typeof value === "object" &&
                  "from" in value &&
                  "to" in value
                ) {
                  const range = value as {
                    from: { tag: string; value?: any };
                    to: { tag: string; value?: any };
                  };
                  return rows
                    .filter((r) => {
                      const v = r[column];
                      if (range.from.tag === "included" && v < range.from.value)
                        return false;
                      if (
                        range.from.tag === "excluded" &&
                        v <= range.from.value
                      )
                        return false;
                      if (range.to.tag === "included" && v > range.to.value)
                        return false;
                      if (range.to.tag === "excluded" && v >= range.to.value)
                        return false;
                      return true;
                    })
                    .sort((a, b) =>
                      a[column] < b[column]
                        ? -1
                        : a[column] > b[column]
                          ? 1
                          : 0,
                    );
                }
                return rows.filter((r) => key(r[column]) === key(value));
              },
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
    timestamp: {
      get microsSinceUnixEpoch() {
        return now;
      },
    },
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

  it("shows who died in the hangar of a ship to those in that hangar only", () => {
    const { db, ctxFor } = makeFixture(),
      stands = (characterId: string, hangarId: string) => {
        db.stationVisit.characterId.delete(characterId);
        db.stationVisit.insert({
          ...{ characterId, stationId: "ship-1", deck: -1, hangarId, z: -15 },
        });
      },
      seen = () => visibleSalvageContainers(ctxFor(OWNER)).length;
    stands("char-other", "ship-a");
    const corpse = spawnCorpseSalvage(ctxFor(OWNER), "char-other")!;
    expect(corpse.deckId).toBe("ship-1/deck--1/of-ship-a");
    db.inventoryItem.insert({
      ...{ id: "loot", characterId: "", definitionId: "medkit", quantity: 1 },
      ...{ containerId: corpse.containerId, equipmentSlot: "", x: 0, y: 0 },
    });
    stands("char-owner", "ship-b");
    expect(seen()).toBe(0);
    stands("char-owner", "ship-a");
    expect(seen()).toBe(1);
    const owner = db.character.id.find("char-owner")!;
    for (const gap of [
      0,
      SALVAGE_LIMITS.maxReachAboardM + 0.1,
      SALVAGE_LIMITS.maxReachAboardM,
    ]) {
      db.character.id.update({
        ...owner,
        localX: corpse.x + gap,
        localY: corpse.y,
      });
      expect(seen()).toBe(1);
      expect(visibleSalvageItems(ctxFor(OWNER)).map((item) => item.id)).toEqual(
        gap > SALVAGE_LIMITS.maxReachAboardM ? [] : ["loot"],
      );
    }
  });

  it("gives guns and armour in the loot a roll and a receipt, and nothing else", () => {
    const { db, ctxFor } = makeFixture();
    const spawn = (shipId: string, x: number, itemId: string) =>
      spawnShipWreckSalvage(
        ctxFor(OWNER),
        shipId,
        "sys-1",
        x,
        400,
        JSON.stringify({
          rolls: 2,
          entries: [{ itemId, weight: 1, minQuantity: 1, maxQuantity: 1 }],
        }),
        { causationId: "test", actorId: "char-owner" },
        14,
      );
    spawn("ship-tools", 400, "wrench");
    expect([...db.itemRoll.iter()]).toHaveLength(0);
    const guns = spawn("ship-guns", 900, "carbine");
    expect([...db.itemRoll.iter()].map((r) => [r.source, r.itemLevel])).toEqual(
      [
        ["found", 14],
        ["found", 14],
      ],
    );
    expect([...db.itemOrigin.iter()].map((o) => o.eventKey)).toEqual([
      `wreck:${guns.id}:0`,
      `wreck:${guns.id}:1`,
    ]);
  });

  it("does not let the loot of a wreck be worked out from its public row (#1786)", () => {
    const table = {
      name: "Guess",
      rolls: 4,
      emptyWeight: 0,
      entries: ["medkit", "wrench"].map((itemId) => ({
        ...{ itemId, weight: 1 },
        ...{ minQuantity: 1, maxQuantity: 1 },
      })),
    };
    /** How many of 12 wrecks hold just what the public code makes of their ids and time. */
    const guessed = (secret: boolean) => {
      const { db, ctxFor } = makeFixture(),
        ctx = ctxFor(OWNER);
      if (secret)
        (db as any).lastingSecretRow = {
          id: { find: () => ({ value: "5a".repeat(32) }) },
        };
      return Array.from({ length: 12 }, (_, i) => {
        const wreck = spawnShipWreckSalvage(
            ...([ctx, `lost-${i}`, "sys-1", 110, 205] as const),
            JSON.stringify(table),
          ),
          now = wreck.expiresMicros - SALVAGE_LIMITS.shipWreckTtlMicros,
          names = (rows: { itemId?: string; definitionId?: string }[]) =>
            rows.map((r) => r.itemId ?? r.definitionId).join(),
          inside = db.inventoryItem.rows.filter(
            (r: any) => r.containerId === wreck.containerId,
          );
        expect(inside).toHaveLength(4);
        return (
          names(inside.map(({ definitionId }: any) => ({ definitionId }))) ===
          names(rollLootTable(`${wreck.id}:lost-${i}:${now}`, table))
        );
      }).filter(Boolean).length;
    };
    expect(guessed(false)).toBe(12);
    expect(guessed(true)).toBeLessThan(6);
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

    // From aboard only the wreck is told, not what is in it (#1786).
    expect(visibleSalvageItems(ctxFor(OWNER))).toEqual([]);
    const inside = [
      ...db.inventoryItem.by_container.filter(wreck.containerId),
    ].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(inside).toHaveLength(3);
    const lootTarget = inside[0]!;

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
    expect(visibleSalvageItems(ctxFor(OWNER))).toEqual([]);

    // Move within 6 m EVA reach.
    db.evaBody.characterId.update({
      characterId: "char-owner",
      systemId: "sys-1",
      x: 112,
      y: 205,
    });
    const visibleItems = visibleSalvageItems(ctxFor(OWNER));
    expect(visibleItems.map((i) => i.id)).toEqual(inside.map((i) => i.id));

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

  it("spawns a single idempotent salvage wreck on ship destruction via combat-damage, preserving cargo UUIDs", () => {
    const { db, ctxFor } = makeFixture();
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      revision: 1n,
      blueprintId: "trusted-prefab:fed.s.wren@2",
      blueprintSha256: "wren-sha",
      spawnDeckId: "deck-1",
      spawnX: 2,
      spawnY: 2,
      documentJson: JSON.stringify({
        prefab: { document: WREN_R2, catalog: "ship-components-v1@1" },
      }),
    });
    db.shipCargoContainer.insert({
      id: "crate-cargo-1",
      shipId: "ship-1",
      deckId: "deck-1",
      sizeClass: "cargo-crate-small",
      x: 4,
      y: 2,
      quarterTurns: 0,
      label: "Freight",
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: "crate-cargo-1",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Freight",
      width: 4,
      height: 2,
      maxMassKg: 250,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 4.5,
      localY: 2.5,
      carried: false,
    });
    db.inventoryItem.insert({
      id: "cargo-item-uuid-42",
      characterId: "",
      definitionId: "medkit",
      containerId: "crate-cargo-1",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 2,
    });
    db.inventoryItemMembership.insert({
      itemId: "cargo-item-uuid-42",
      revision: 1n,
      containerId: "crate-cargo-1",
      rootContainerId: "crate-cargo-1",
      rootCharacterId: "",
    });
    db.inventoryItem.insert({
      id: "personal-item-safe",
      characterId: "char-owner",
      definitionId: "wrench",
      containerId: "pockets-owner",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });

    const ctx = ctxFor(OWNER);
    // Nobody is left aboard who could save the ship (#422).
    for (const person of [...db.character.iter()])
      db.character.id.update({ ...person, connected: false });

    // Partial reactor damage does not destroy the ship yet.
    damageComponent(ctx, "ship-1", "mount:reactor", 200, true);
    expect(isShipDestroyed(ctx, "ship-1")).toBe(false);
    expect([...db.salvageContainer.by_system.filter("sys-1")]).toHaveLength(0);

    // Destroying the ship's reactor triggers ship destruction and leaves its cargo beside the hull, in reach of a suit.
    damageComponent(ctx, "ship-1", "mount:reactor", 1000, true);
    expect(isShipDestroyed(ctx, "ship-1")).toBe(true);
    const wrecks = [...db.salvageContainer.by_system.filter("sys-1")];
    expect(wrecks).toHaveLength(1);
    const wreck = wrecks[0]!;
    expect(wreck).toMatchObject({
      kind: "ship_wreck",
      sourceId: "ship-1",
      sourceName: "Wren Wreck",
      systemId: "sys-1",
    });
    const fromHull = Math.min(
      ...shipPrefabBinding(db as any, "ship-1")!.eva.hull.flatMap(
        ({ outline }) =>
          outline.outer.map(([x, y]) =>
            Math.hypot(wreck.x - 100 - x, wreck.y - 200 - y),
          ),
      ),
    );
    expect(fromHull).toBeGreaterThan(1);
    expect(fromHull).toBeLessThan(SALVAGE_LIMITS.maxReachEvaM);
    expect(db.salvageExpirySchedule.salvageId.find(wreck.id)).toMatchObject({
      salvageId: wreck.id,
      expiresMicros: wreck.expiresMicros,
    });

    // Unowned ship cargo transferred into the wreck preserving exact item UUID and membership.
    expect(db.inventoryItem.id.find("cargo-item-uuid-42")).toMatchObject({
      id: "cargo-item-uuid-42",
      characterId: "",
      containerId: wreck.containerId,
      quantity: 2,
    });
    expect(
      db.inventoryItemMembership.itemId.find("cargo-item-uuid-42"),
    ).toMatchObject({
      containerId: wreck.containerId,
      rootContainerId: wreck.containerId,
      revision: 2n,
    });

    // Personal inventory stayed untouched.
    expect(db.inventoryItem.id.find("personal-item-safe")).toMatchObject({
      characterId: "char-owner",
      containerId: "pockets-owner",
    });

    // Idempotency: destroying another component or re-invoking handleShipDestruction does not double-wreck.
    damageComponent(ctx, "ship-1", "mount:core", 1000, true);
    const secondCall = handleShipDestruction(ctx, "ship-1");
    expect(secondCall?.id).toBe(wreck.id);
    expect([...db.salvageContainer.by_system.filter("sys-1")]).toHaveLength(1);
  });

  it("sheds a tenth of what is destroyed as one pile, and only once until its repair is paid", () => {
    const { db, ctxFor, setNow } = makeFixture();
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      revision: 1n,
      documentJson: JSON.stringify({
        prefab: { document: WREN_R2, catalog: "ship-components-v1@1" },
      }),
    });
    const ctx = ctxFor(OWNER);
    const binding = shipPrefabBinding(db as any, "ship-1")!;
    const component = binding.doc.mounts.find((m) => m.id === "main-s")!;
    const massKg = binding.catalog.get(component.component)!.massKg;
    const units = () =>
      [...db.salvageContainer.iter()].flatMap((pile: Row) =>
        [...db.inventoryItem.by_container.filter(pile.containerId)].map(
          (i: Row) => i.quantity,
        ),
      );
    const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

    damageComponent(ctx, "ship-1", "mount:main-s", 1e6, true);
    const edge = binding.eva.hull[0]!.outline.outer;
    const wall = [
      (edge[0]![0] + edge[1]![0]) / 2,
      (edge[0]![1] + edge[1]![1]) / 2,
    ] as [number, number];
    const inside = [wall[0] * 0.99, wall[1] * 0.99] as [number, number];
    for (let i = 0; i < 40; i++) shedHull(ctx, "ship-1", binding, inside);
    dropScrap(ctx);
    expect(units()).toEqual([]);

    // Later it lies outside the hull, and a step writes only so many items.
    let now = 10_000_000n;
    const step = () => {
      setNow((now += 50_000n));
      const before = units().length;
      dropScrap(ctxFor(OWNER));
      return units().length - before;
    };
    let steps = 0;
    while (steps++ < 20 && db.scrapPending.count() > 0n)
      expect(step()).toBeLessThanOrEqual(24);
    const [pile, ...others] = [...db.salvageContainer.iter()] as Row[];
    expect(others).toEqual([]);
    expect(pile).toMatchObject({ kind: "scrap", theme: binding.doc.theme });
    expect(
      hullSurfaceAt(binding.eva, [pile!.x - 100, pile!.y - 200]),
    ).toBeUndefined();
    const part = pieceShed(db as any, "ship-1", "mount:main-s");
    expect(sum(Object.values(part))).toBeGreaterThan(massKg * 0.09);
    expect(sum(Object.values(part))).toBeLessThan(massKg * 0.11);
    const lying = sum(units());
    // What is shot off is scrap for a recycler, not new plates.
    expect(
      new Set(
        [...db.inventoryItem.iter()].map((i: Row) => i.definitionId as string),
      ),
    ).toEqual(new Set(["raw-scrap"]));
    expect(lying).toBe(sum(Object.values(part)) + 1);

    // Mended without paying for the material, it sheds nothing more.
    const again = () => {
      db.shipComponentDamage.id.delete("ship-1|mount:main-s");
      damageComponent(ctxFor(OWNER), "ship-1", "mount:main-s", 1e6, true);
      now += 3_000_000n;
      step();
    };
    again();
    expect(sum(units())).toBe(lying);
    forgetShed(db as any, "ship-1", "mount:main-s");
    again();
    expect(sum(units())).toBeGreaterThan(lying);
    expect(db.salvageContainer.count()).toBe(1n);
  });

  it("brings a pile into the hold of a ship as far as it fits, whoever carries it", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);
    const pile = layScrap(
      ctx,
      {
        sourceId: "raider",
        systemId: "sys-1",
        x: 0,
        y: 0,
        sourceName: "Raider",
        theme: "riftjack",
        debris: "hull:900",
      },
      { "iron-ingot": 200 },
      24,
    );
    const goods = (id: string) =>
      [...db.inventoryItem.by_container.filter(id)] as Row[];
    const [{ containerId, id }] = [...db.salvageContainer.iter()] as [Row];
    const lying = goods(containerId).length;
    expect(pile.rest).toEqual({});
    expect(lying).toBeGreaterThan(4);
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      revision: 90n,
      documentJson: WREN_PLAN_JSON,
    });
    db.shipCargoContainer.insert({
      id: "crate",
      shipId: "ship-1",
      sizeClass: "cargo-crate-quarter",
      ...gridCorner(db as any, "ship-1"),
      quarterTurns: 0,
      revision: 1n,
    });
    const cause = { causationId: "test", actorId: "char-owner" };
    const collect = (max: number) => collectPile(ctx, id, "ship-1", cause, max);
    // Without a crate that is really there, everything stays outside.
    expect(collect(24)).toEqual({ moved: 0, done: true });
    db.inventoryContainer.insert({
      id: "crate",
      kind: "grid",
      width: 2,
      height: 2,
      maxMassKg: 1e6,
      shipId: "ship-1",
    });
    const crate = db.inventoryContainer.id.find("crate")!;
    db.inventoryContainer.id.update({ ...crate, maxMassKg: 0 });
    expect(holdRefusal(ctx, pileRow(), "ship-1")).toContain("Too heavy");
    db.inventoryContainer.id.update(crate);
    expect(holdRefusal(ctx, pileRow(), "ship-1")).toBeUndefined();
    const ids = goods(containerId).map((i) => i.id);
    expect(collect(3)).toEqual({ moved: 3, done: false });
    expect(collect(24)).toEqual({ moved: 1, done: true });
    expect(holdRefusal(ctx, pileRow(), "ship-1")).toBe(
      "No space left. Empty a crate.",
    );
    expect(goods("crate")).toHaveLength(4);
    // The rest is still outside, and nothing was made or lost on the way.
    expect(goods(containerId)).toHaveLength(lying - 4);
    expect(
      [...goods("crate"), ...goods(containerId)].map((i) => i.id).sort(),
    ).toEqual(ids.sort());

    // A job counts the four from the wreck, and none of ore cut from a rock.
    const counted = vi.mocked(questDeed).mock.calls;
    expect(counted.map((call) => call.slice(1))).toEqual([
      ["char-owner", "salvage", 3],
      ["char-owner", "salvage", 1],
    ]);
    for (const { id } of goods("crate")) db.inventoryItem.id.delete(id);
    db.salvageContainer.id.update({ ...pileRow(), kind: "ore_chunk" });
    expect(collect(3).moved).toBe(3);
    expect(counted).toHaveLength(2);

    function pileRow() {
      return db.salvageContainer.id.find(id);
    }
  });

  it("recovers a dense shell stack only within the dry cargo limit", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      // The fixture caches the older, gridless Wren at ship-1 revision 1.
      revision: 93n,
      documentJson: WREN_PLAN_JSON,
    });
    db.gameShipAccess.insert({ shipId: "ship-1", deckId: "deck-1" });
    addGridCrate(db, "ship-1", "hold");
    layScrap(
      ctx,
      {
        sourceId: "raider",
        systemId: "sys-1",
        x: 0,
        y: 0,
        sourceName: "Raider",
        theme: "riftjack",
        debris: "hull:900",
      },
      { "ship-ammo-pd-20mm": 1 },
      24,
    );
    const [pile] = [...db.salvageContainer.iter()];
    const [item] = [...db.inventoryItem.by_container.filter(pile.containerId)];
    const collect = (quantity: number) => {
      db.inventoryItem.id.update({ ...item, quantity });
      return collectPile(ctx, pile.id, "ship-1", { causationId: "test" }, 1);
    };
    expect(collect(1668).moved).toBe(0);
    expect(db.inventoryItem.id.find(item.id).containerId).toBe(
      pile.containerId,
    );
    expect(collect(1667).moved).toBe(1);
    expect(db.inventoryItem.id.find(item.id)).toMatchObject({
      containerId: "hold",
      quantity: 1667,
    });
  });

  it("ore fills the open stacks of a crate, up to its last cell", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      revision: 92n,
      documentJson: JSON.stringify({
        prefab: {
          document: prefabById("ind.m.mule-plan"),
          catalog: "ship-components-v1@1",
        },
      }),
    });
    db.shipCargoContainer.insert({
      id: "crate",
      shipId: "ship-1",
      sizeClass: "cargo-crate-large",
      ...gridCorner(db as any, "ship-1"),
      quarterTurns: 0,
      revision: 1n,
    });
    db.inventoryContainer.insert({
      id: "crate",
      kind: "grid",
      width: 16,
      height: 12,
      maxMassKg: 3600,
      shipId: "ship-1",
    });
    const goods = () =>
      [...db.inventoryItem.by_container.filter("crate")] as Row[];
    const cut = (units: number, materialId = "water-ice") => {
      const pile = spawnMiningPiece(ctx, {
        rockId: "rock",
        materialId,
        materialName: "Ice",
        units,
        systemId: "sys-1",
        x: 0,
        y: 0,
        theme: "",
        ttlMicros: 1_000_000_000n,
      })!;
      const cause = { causationId: "test", actorId: "char-owner" };
      const result = !holdRefusal(ctx, pile, "ship-1")
        ? collectPile(ctx, pile.id, "ship-1", cause, 24)
        : undefined;
      const [outside] = db.inventoryItem.by_container.filter(pile.containerId);
      return { result, left: outside?.quantity ?? 0 };
    };
    const most = inventoryDefinition("water-ice").maxStack!;
    expect(most).toBeGreaterThan(3);
    // A hundred pieces of a rock are one stack after the other, not a hundred stacks.
    for (let i = 0; i < 100; i++)
      expect(cut(3)).toEqual({ result: { moved: 1, done: true }, left: 0 });
    expect(goods()).toHaveLength(Math.ceil(300 / most));
    expect(goods().reduce((n, i) => n + i.quantity, 0)).toBe(300);
    expect([...db.inventoryItemMembership.iter()]).toHaveLength(goods().length);

    // A stack of another revision is not touched, and the crate takes goods up to its last cell.
    const full = goods()[0];
    for (const { id } of goods()) db.inventoryItem.id.delete(id);
    for (let i = 0; i < 191; i++)
      db.inventoryItem.insert({
        ...full,
        id: `cell-${i}`,
        definitionId: "iron-ore",
        quantity: 1,
        x: i % 16,
        y: Math.floor(i / 16),
      });
    db.inventoryItemPin.insert({
      itemId: "cell-0",
      itemRevision: 99n,
      weaponRevision: 0n,
      source: "salvage",
    });
    expect(cut(most).left).toBe(0);
    expect(goods()).toHaveLength(192);
    expect(cut(1)).toEqual({ result: undefined, left: 1 });
  });
  it("fairly expires salvage rows beyond row 256 via indexed due-time schedule without starving", () => {
    const { db, ctxFor, setNow } = makeFixture();
    const ctx = ctxFor(OWNER);

    // Spawn 300 long-lived unexpired wrecks BEFORE 40 soon-expiring wrecks.
    setNow(10_000_000_000n);
    const unexpiredIds: string[] = [];
    for (let i = 0; i < 300; i++) {
      const row = spawnShipWreckSalvage(ctx, "", "sys-1", 10 + i, 20);
      unexpiredIds.push(row.id);
    }

    // Spawn 40 wrecks whose TTL expires at t = 10_000_000_000n + shipWreckTtlMicros - 1s.
    setNow(9_999_000_000n);
    const dueIds: string[] = [];
    for (let i = 0; i < 40; i++) {
      const row = spawnShipWreckSalvage(ctx, "", "sys-1", 500 + i, 20);
      dueIds.push(row.id);
    }

    // Advance time past the 40 due wrecks, while the 300 earlier wrecks remain unexpired.
    const dueTime = 9_999_000_000n + SALVAGE_LIMITS.shipWreckTtlMicros;
    setNow(dueTime);

    // Tick 1 immediately expires 32 (MAX_EXPIRE_PER_TICK) of the 40 due rows via by_expires range query.
    expireSalvageContainers(ctx);
    expect(db.salvageContainer.count()).toBe(308n);
    expect(db.salvageExpirySchedule.count()).toBe(308n);

    // Tick 2 expires the remaining 8 due rows; all 300 unexpired rows remain untouched.
    expireSalvageContainers(ctx);
    expect(db.salvageContainer.count()).toBe(300n);
    expect(db.salvageExpirySchedule.count()).toBe(300n);
    for (const id of dueIds)
      expect(db.salvageContainer.id.find(id)).toBeUndefined();
    for (const id of unexpiredIds)
      expect(db.salvageContainer.id.find(id)).toBeDefined();
  });

  it("fairly expires legacy unindexed salvage rows beyond row 256 via persistent fair cursor", () => {
    const { db, ctxFor, setNow } = makeFixture();
    const now = 50_000_000n;
    setNow(now);

    // Directly seed 300 unexpired raw rows (skipping salvageExpirySchedule) followed by 40 expired rows.
    const expiredIds: string[] = [];
    for (let i = 0; i < 340; i++) {
      const isExpired = i >= 300;
      const salvageId = `raw-salv-${i}`;
      const containerId = `raw-cont-${i}`;
      if (isExpired) expiredIds.push(salvageId);
      db.inventoryContainer.insert({
        id: containerId,
        characterId: "",
        parentItemId: "",
        kind: "grid",
        name: "Legacy Wreck",
        width: 8,
        height: 8,
        maxMassKg: 2000,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        shipId: "",
        localX: i,
        localY: 0,
        carried: false,
      });
      db.salvageContainer.insert({
        id: salvageId,
        kind: "ship_wreck",
        sourceId: "",
        sourceName: "Legacy Wreck",
        systemId: "sys-1",
        shipId: "",
        deckId: "",
        x: i,
        y: 0,
        cellX: 0n,
        cellY: 0n,
        containerId,
        expiresMicros: isExpired ? now - 1n : now + 10_000_000n,
        revision: 1n,
      });
    }

    const ctx = ctxFor(OWNER);

    // Tick 1: scans first 256 unexpired rows, backfills schedule, advances cursor to 256.
    expireSalvageContainers(ctx);
    expect(db.salvageExpiryCursor.id.find(0)?.skipCount).toBe(256n);
    expect(db.salvageContainer.count()).toBe(340n);

    // Tick 2: resumes at 256, backfills remaining 44 unexpired rows, expires first 32 due rows!
    expireSalvageContainers(ctx);
    expect(db.salvageContainer.count()).toBe(308n);

    // Tick 3: expires remaining 8 due rows and wraps cursor cleanly back to 0.
    expireSalvageContainers(ctx);
    expect(db.salvageContainer.count()).toBe(300n);
    expect(db.salvageExpiryCursor.id.find(0)?.skipCount).toBe(0n);
    for (const id of expiredIds)
      expect(db.salvageContainer.id.find(id)).toBeUndefined();
  });

  it("enforces destination slot policy when looting into a typed-slot container", () => {
    const { db, ctxFor } = makeFixture();
    const corpse = spawnCorpseSalvage(ctxFor(OWNER), "char-other", {
      systemId: "sys-1",
      shipId: "ship-1",
      deckId: "deck-1",
      x: 1,
      y: 0,
    })!;
    db.inventoryItem.insert({
      id: "corpse-medkit",
      characterId: "",
      definitionId: "medkit",
      containerId: corpse.containerId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryItem.insert({
      id: "corpse-rifle",
      characterId: "",
      definitionId: "rifle",
      containerId: corpse.containerId,
      equipmentSlot: "",
      x: 2,
      y: 0,
      rotated: false,
      quantity: 1,
    });

    const rackPreset = buildHandheldDisplayPolicy("display-case");
    db.inventoryContainer.insert({
      id: "ship-rack",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Weapon Rack",
      width: rackPreset.width,
      height: rackPreset.height,
      maxMassKg: rackPreset.maxMassKg,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 1,
      localY: 0,
      carried: false,
    });
    db.inventoryContainerSlotPolicy.insert({
      containerId: "ship-rack",
      fixtureKind: rackPreset.policy.fixtureKind,
      policyJson: JSON.stringify({
        ...rackPreset.policy,
        allowedTags: ["weapon"],
      }),
      revision: 1n,
    });

    // Incompatible medkit must be rejected by the rack's slot policy.
    expect(() =>
      lootSalvageItem(ctxFor(OWNER), {
        salvageId: corpse.id,
        itemId: "corpse-medkit",
        targetContainerId: "ship-rack",
        expectedRevision: 1n,
        operationId: "op-rack-bad",
      }),
    ).toThrow(/slot-incompatible/);

    // Compatible rifle succeeds and lands in slot-0 (0, 0).
    lootSalvageItem(ctxFor(OWNER), {
      salvageId: corpse.id,
      itemId: "corpse-rifle",
      targetContainerId: "ship-rack",
      expectedRevision: 1n,
      operationId: "op-rack-ok",
    });
    expect(db.inventoryItem.id.find("corpse-rifle")).toMatchObject({
      containerId: "ship-rack",
      x: 0,
      y: 0,
    });
  });

  it("respects typed-slot crates in holdRefusal and collectPile (ship beam / drone path)", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);
    const wreck = spawnShipWreckSalvage(ctx, "ship-wreck-slot", "sys-1", 20, 0);
    db.inventoryItem.insert({
      id: "pile-medkit",
      characterId: "",
      definitionId: "medkit",
      containerId: wreck.containerId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });

    const rackPreset = buildHandheldDisplayPolicy("display-case");
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      revision: 91n,
      documentJson: WREN_PLAN_JSON,
    });
    db.shipCargoContainer.insert({
      id: "typed-crate",
      shipId: "ship-1",
      deckId: "deck-1",
      sizeClass: "cargo-crate-small",
      ...gridCorner(db as any, "ship-1"),
      quarterTurns: 0,
      label: "Rifle Crate",
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: "typed-crate",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Rifle Crate",
      width: rackPreset.width,
      height: rackPreset.height,
      maxMassKg: rackPreset.maxMassKg,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 1,
      localY: 0,
      carried: false,
    });
    db.inventoryContainerSlotPolicy.insert({
      containerId: "typed-crate",
      fixtureKind: rackPreset.policy.fixtureKind,
      policyJson: JSON.stringify({
        ...rackPreset.policy,
        allowedTags: ["weapon"],
      }),
      revision: 1n,
    });

    // Only an incompatible medkit is in the pile: the hold must refuse it and collectPile must move nothing.
    expect(holdRefusal(ctx, wreck, "ship-1")).toBe(
      "No space left. Empty a crate.",
    );
    expect(
      collectPile(
        ctx,
        wreck.id,
        "ship-1",
        { causationId: "beam:1", actorId: "char-owner" },
        10,
      ),
    ).toEqual({ moved: 0, done: true });
    expect(db.inventoryItem.id.find("pile-medkit")?.containerId).toBe(
      wreck.containerId,
    );

    // Adding a compatible rifle clears the refusal; collectPile moves only the rifle into the policy slot.
    db.inventoryItem.insert({
      id: "pile-rifle",
      characterId: "",
      definitionId: "rifle",
      containerId: wreck.containerId,
      equipmentSlot: "",
      x: 2,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    expect(holdRefusal(ctx, wreck, "ship-1")).toBeUndefined();
    expect(
      collectPile(
        ctx,
        wreck.id,
        "ship-1",
        { causationId: "beam:2", actorId: "char-owner" },
        10,
      ),
    ).toEqual({ moved: 1, done: true });
    expect(db.inventoryItem.id.find("pile-rifle")).toMatchObject({
      containerId: "typed-crate",
      x: 0,
      y: 0,
    });
    expect(db.inventoryItem.id.find("pile-medkit")?.containerId).toBe(
      wreck.containerId,
    );
  });

  it("reserves no ghost capacity across competing wrapped stacks, partial merges and retries", () => {
    const { db, ctxFor } = makeFixture(),
      ctx = ctxFor(OWNER);
    const shipId = "ship-1",
      characterId = "char-owner",
      deckId = "deck-1";
    db.constructionInstance.insert({
      id: shipId,
      owner: OWNER,
      revision: 96n,
      documentJson: WREN_PLAN_JSON,
    });
    const corner = gridCorner(db as any, shipId);
    const addHold = (id: string, x: number) => {
      db.shipCargoContainer.insert({
        id,
        shipId,
        deckId,
        sizeClass: "cargo-crate-small",
        ...corner,
        x,
        quarterTurns: 0,
        baseZM: 0,
        revision: 1n,
      });
      db.inventoryContainer.insert({
        id,
        shipId,
        kind: "grid",
        width: 1,
        height: 1,
        maxMassKg: 5000,
      });
      db.inventoryContainerScope.insert({
        containerId: id,
        rootContainerId: id,
        instanceId: shipId,
        deckId,
        lifecycle: "active",
        revision: 1n,
      });
    };
    addHold("hold", corner.x);
    const base = {
      definitionId: "water-ice",
      equipmentSlot: "",
      grade: 1,
      x: 0,
      y: 0,
      rotated: false,
    };
    const most = inventoryDefinition(base.definitionId).maxStack!;
    db.inventoryItem.insert({
      ...base,
      id: "existing",
      containerId: "hold",
      characterId: "",
      quantity: most - 2,
    });
    const wrap = (id: string) => {
      const containerId = "wrap-" + id,
        salvageId = "load:item:" + id;
      db.inventoryContainer.insert({
        id: containerId,
        kind: "grid",
        shipId: "",
        characterId,
        carried: false,
      });
      db.inventoryContainerScope.insert({
        containerId,
        rootContainerId: containerId,
        rootCharacterId: characterId,
        revision: 5n,
      });
      db.storageBinding.insert({
        id: containerId,
        containerId,
        characterId,
        placementId: "ground:" + id,
      });
      db.inventoryItem.insert({
        ...base,
        id,
        containerId,
        characterId,
        quantity: 3,
      });
      db.inventoryItemMembership.insert({
        itemId: id,
        containerId,
        rootContainerId: containerId,
        rootCharacterId: characterId,
        revision: 2n,
      });
      db.salvageContainer.insert({
        id: salvageId,
        kind: "loot_crate",
        containerId,
        revision: 1n,
        shipId: "",
      });
      db.salvageExpirySchedule.insert({ salvageId, expiresMicros: 999999n });
      return salvageId;
    };
    const a = wrap("a"),
      b = wrap("b");
    const commit = (id: string, dest?: string) =>
      collectPileDetailed(ctx, id, shipId, { causationId: id }, 1, dest);
    for (const id of [a, b])
      expect(receivingCrate(ctx, shipId, id)?.id).toBe("hold");
    expect(commit(a, "hold")).toMatchObject({
      moved: 1,
      remainingItems: 1,
      transfers: [
        { itemId: "existing", units: 2, stacked: true, containerId: "hold" },
      ],
    });
    expect(db.inventoryItem.id.find("existing").quantity).toBe(most);
    expect(db.inventoryItem.id.find("a")).toMatchObject({
      quantity: 1,
      characterId,
      containerId: "wrap-a",
    });
    expect(db.inventoryItemMembership.itemId.find("a").revision).toBe(3n);
    expect(db.inventoryContainerScope.containerId.find("wrap-a").revision).toBe(
      6n,
    );
    expect(db.inventoryState.characterId.find(characterId).revision).toBe(2n);
    expect(commit(b, "hold")).toMatchObject({
      moved: 0,
      remainingItems: 1,
      transfers: [],
    });
    expect(commit(a).moved).toBe(0);
    expect(db.storageBinding.containerId.find("wrap-a")).toBeTruthy();
    expect(db.salvageExpirySchedule.salvageId.find(a)).toBeTruthy();
    db.inventoryItem.id.delete("existing");
    db.itemBinding.insert({ itemId: "a", characterId });
    expect(commit(a).moved).toBe(0);
    db.itemBinding.itemId.delete("a");
    db.inventoryHotbar.insert({ id: "bar", characterId, itemId: "a" });
    expect(commit(a)).toMatchObject({
      moved: 1,
      remainingItems: 0,
      transfers: [
        { itemId: "a", units: 1, stacked: false, containerId: "hold" },
      ],
    });
    expect(db.inventoryHotbar.id.find("bar").itemId).toBe("");
    expect(db.inventoryItem.id.find("a")).toMatchObject({
      quantity: 1,
      characterId: "",
      containerId: "hold",
    });
    expect(db.inventoryContainer.id.find("wrap-a")).toBeFalsy();
    expect(db.storageBinding.containerId.find("wrap-a")).toBeFalsy();
    expect(db.salvageExpirySchedule.salvageId.find(a)).toBeFalsy();
    expect(commit(a).moved).toBe(0);
    expect(commit(b).transfers).toMatchObject([
      { itemId: "a", units: 3, stacked: true },
    ]);
    expect(db.inventoryItem.id.find("a").quantity).toBe(4);
    expect(db.inventoryItem.id.find("b")).toBeFalsy();
    expect(commit(b).moved).toBe(0);
  });

  it("re-roots nested child containers and descendant items when stowing from salvage", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);
    const wreck = spawnShipWreckSalvage(
      ctx,
      "ship-wreck-nested",
      "sys-1",
      25,
      0,
    );
    db.constructionInstance.insert({
      id: "ship-1",
      owner: OWNER,
      revision: 95n,
      documentJson: WREN_PLAN_JSON,
    });
    db.shipCargoContainer.insert({
      id: "crate-dest",
      shipId: "ship-1",
      deckId: "deck-1",
      sizeClass: "cargo-crate-small",
      ...gridCorner(db as any, "ship-1"),
      quarterTurns: 0,
      label: "Small crate",
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: "crate-dest",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Small crate",
      width: 6,
      height: 6,
      maxMassKg: 500,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 1,
      localY: 0,
      carried: false,
    });
    db.inventoryContainerScope.insert({
      containerId: "crate-dest",
      rootContainerId: "crate-dest",
      rootKind: "instance",
      instanceId: "ship-1",
      deckId: "deck-1",
      placedObjectId: "cargo:crate-dest",
      revision: 1n,
      accessX: 1,
      accessY: 0,
      accessZ: 0,
      lifecycle: "active",
    });

    // Seed a satchel item in the wreck with a child container holding a medkit.
    db.inventoryItem.insert({
      id: "bag-item",
      characterId: "",
      definitionId: "medkit",
      containerId: wreck.containerId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
      grade: 1,
    });
    db.inventoryContainer.insert({
      id: "bag-inner",
      characterId: "",
      parentItemId: "bag-item",
      kind: "grid",
      name: "Satchel",
      width: 2,
      height: 2,
      maxMassKg: 50,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "",
      localX: 25,
      localY: 0,
      carried: false,
    });
    db.inventoryItem.insert({
      id: "nested-item",
      characterId: "",
      definitionId: "iron-ore",
      containerId: "bag-inner",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 4,
      grade: 2,
    });
    db.inventoryItemMembership.insert({
      itemId: "nested-item",
      revision: 1n,
      containerId: "bag-inner",
      rootContainerId: wreck.containerId,
      rootCharacterId: "",
    });

    const tryDelivery = () =>
      collectPileDetailed(
        ctx,
        wreck.id,
        "ship-1",
        { causationId: "drone:retry" },
        10,
      );
    const dest = db.inventoryContainer.id.find("crate-dest");
    db.inventoryContainer.id.update({
      ...dest,
      maxMassKg: inventoryDefinition("medkit").massKg,
    });
    expect(tryDelivery().moved).toBe(0);
    db.inventoryContainer.id.update(dest);
    db.itemBinding.insert({ itemId: "nested-item", characterId: "char-other" });
    expect(tryDelivery().moved).toBe(0);
    expect(db.inventoryItem.id.find("bag-item").containerId).toBe(
      wreck.containerId,
    );
    db.itemBinding.itemId.delete("nested-item");
    const detail = collectPileDetailed(
      ctx,
      wreck.id,
      "ship-1",
      { causationId: "drone:nested", actorId: "char-owner" },
      10,
    );
    expect(detail.moved).toBe(1);
    expect(detail.remainingItems).toBe(0);
    expect(detail.transfers).toEqual([
      {
        itemId: "bag-item",
        definitionId: "medkit",
        units: 1,
        grade: 1,
        containerId: "crate-dest",
        stacked: false,
      },
    ]);
    expect(db.inventoryContainer.id.find("bag-inner")?.shipId).toBe("ship-1");
    expect(
      db.inventoryContainerScope.containerId.find("bag-inner"),
    ).toMatchObject({
      rootContainerId: "crate-dest",
      instanceId: "ship-1",
      deckId: "deck-1",
    });
    expect(db.inventoryItemMembership.itemId.find("nested-item")).toMatchObject(
      {
        containerId: "bag-inner",
        rootContainerId: "crate-dest",
        rootCharacterId: "",
      },
    );
  });
});
