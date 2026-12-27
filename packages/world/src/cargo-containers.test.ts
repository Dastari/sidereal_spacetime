import { describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));

import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { cratesInWorld, cratesOfOne } from "@sidereal/content/economy-private";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import * as power from "./ship-power";
import { planToShipMetres } from "@sidereal/sim/prefab-deck-objects";
import { holdMotion, holdTrip } from "@sidereal/sim/crane";
import { BASTION_REPAIR_FIT, prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  CARGO_STANDING_OFFSET_M,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
} from "@sidereal/sim/cargo-containers";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import {
  moveCargoContainer,
  stepHoldCranes,
  ownShipCargoContainers,
  placeCargoContainer,
  transferBetweenContainers,
} from "./cargo-containers";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  shipHoldCrane: "shipId",
  constructionLocation: "characterId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  itemBinding: "itemId",
  armouryCopy: "itemId",
  combatAim: "characterId",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleCursor: "consumerId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  constructionFlightBinding: "shipId",
  constructionFlightDirty: "shipId",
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
};
const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_grantee: "granteeOwner",
  by_ship: "shipId",
  by_character: "characterId",
  by_actor: "actorId",
  by_instance: "instanceId",
  by_root: "rootContainerId",
  by_container: "containerId",
};

const OWNER = "11".repeat(32);
const CREW = "22".repeat(32);
const STRANGER = "33".repeat(32);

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
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) =>
                rows.find((r) => key(r[column]) === key(value)),
              filter: (value: unknown) =>
                rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error(`Missing row in ${name}`);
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

  let seq = 1;
  const raw = {
    db,
    sender: Identity.fromString(OWNER),
    live: true,
    timestamp: { microsSinceUnixEpoch: 500_000_000n },
    newUuidV4: () => ({
      toString: () =>
        `11111111-1111-4111-8111-${(seq++).toString(16).padStart(12, "0")}`,
    }),
  };

  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };

  // Seed ship, deck, owner, crew, stranger and personal pockets.
  const shipId = "ship-owner";
  const deckId = "deck-0";
  db.ship.insert({
    id: shipId,
    owner: Identity.fromString(OWNER),
    name: "Hauler One",
    revision: 1n,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 5000,
    thrustN: 1000,
    turnAcceleration: 1,
    tick: 1n,
  });
  db.constructionDeck.insert({
    id: deckId,
    instanceId: shipId,
    sourceDeckId: "main",
    elevation: 0,
  });

  const seedActor = (id: string, hex: string, pocketsId: string) => {
    db.character.insert({
      id,
      owner: Identity.fromString(hex),
      name: id,
      shipId,
      localX: 0,
      localY: 0,
      connected: true,
      sprinting: false,
    });
    db.inventoryState.insert({
      characterId: id,
      revision: 1n,
      kitGranted: true,
    });
    db.inventoryContainer.insert({
      id: pocketsId,
      characterId: id,
      parentItemId: "",
      kind: "grid",
      name: "Pockets",
      width: 4,
      height: 4,
      maxMassKg: 40,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId,
      localX: 0,
      localY: 0,
      carried: true,
    });
    db.inventoryContainerScope.insert({
      containerId: pocketsId,
      rootContainerId: pocketsId,
      revision: 1n,
      rootKind: "character",
      rootCharacterId: id,
      instanceId: "",
      deckId: "",
      placedObjectId: "",
      instanceRevision: 0n,
      definitionRevision: "legacy-inventory-v1",
      accessX: 0,
      accessY: 0,
      accessZ: 0,
      lifecycle: "active",
    });
  };

  seedActor("char-owner", OWNER, "pockets-owner");
  seedActor("char-crew", CREW, "pockets-crew");
  seedActor("char-stranger", STRANGER, "pockets-stranger");

  // Publish a stackable revision 2 for "power-cell" (maxStack: 20) and pin item-cells-1 to it
  const baseCell = INVENTORY_DEFINITIONS.find((d) => d.id === "power-cell")!;
  const stackPayload = JSON.stringify({ ...baseCell, maxStack: 20 });
  db.contentDefinitionHead.insert({
    definitionKey: "item:power-cell",
    kind: "item",
    definitionId: "power-cell",
    currentRevision: 2n,
    latestRevision: 2n,
    draftJson: "",
    draftSha256: "",
    draftRevision: 0n,
  });
  db.contentDefinition.insert({
    definitionRef: "item:power-cell@2",
    kind: "item",
    definitionId: "power-cell",
    revision: 2n,
    status: "published",
    payloadJson: stackPayload,
    sha256: "test-power-cell-v2",
  });

  // Give owner a stack of 10 power cells in pockets
  db.inventoryItem.insert({
    id: "item-cells-1",
    characterId: "char-owner",
    definitionId: "power-cell",
    containerId: "pockets-owner",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 10,
  });
  db.inventoryItemPin.insert({
    itemId: "item-cells-1",
    definitionId: "power-cell",
    itemRevision: 2n,
    weaponRevision: 0n,
    source: "created",
    pinnedMicros: 1n,
  });
  db.inventoryItemMembership.insert({
    itemId: "item-cells-1",
    revision: 1n,
    containerId: "pockets-owner",
    rootContainerId: "pockets-owner",
    rootCharacterId: "char-owner",
  });

  // Give owner a medkit in pockets
  db.inventoryItem.insert({
    id: "item-medkit-1",
    characterId: "char-owner",
    definitionId: "medkit",
    containerId: "pockets-owner",
    equipmentSlot: "",
    x: 2,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  db.inventoryItemMembership.insert({
    itemId: "item-medkit-1",
    revision: 1n,
    containerId: "pockets-owner",
    rootContainerId: "pockets-owner",
    rootCharacterId: "char-owner",
  });

  // Ensure optional tables exist on proxy
  void db.shipCargoContainer;
  void db.shipCargoReceipt;
  void db.shipInventoryGrant;
  void db.inventoryItemPin;
  void db.contentDefinition;
  void db.contentDefinitionHead;
  void db.inventoryHotbar;

  return { ctx: raw as any, db, raw, as, shipId, deckId };
}

describe("multi-size ship cargo containers (#186)", () => {
  it("numbers a crate placed under a name the ship already has (#692)", () => {
    const f = makeFixture();
    f.as(OWNER);
    for (const n of [0, 1, 2])
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-small",
        x: n,
        y: 0,
        quarterTurns: 0,
        label: "Parts",
        expectedRevision: BigInt(n + 1),
        operationId: `parts-${n}`,
      });
    const names = ["Parts", "Parts 2", "Parts 3"];
    expect(f.db.shipCargoContainer.rows.map((c: any) => c.label)).toEqual(
      names,
    );
    expect(
      f.db.shipCargoContainer.rows.map(
        (c: any) => f.db.inventoryContainer.id.find(c.id).name,
      ),
    ).toEqual(names);
  });

  it("stops a player at their share of the crates, and everybody at the most of the world", () => {
    const f = makeFixture();
    f.as(OWNER);
    const place = (n: number) =>
        placeCargoContainer(f.ctx, {
          shipId: f.shipId,
          deckId: f.deckId,
          sizeClass: "cargo-crate-small",
          x: n,
          y: 0,
          quarterTurns: 0,
          label: "Parts",
          expectedRevision: f.db.ship.id.find(f.shipId).revision,
          operationId: `share-${n}`,
        }),
      only = (setting: typeof cratesOfOne, n: number, act: () => void) =>
        withEconomyFactors({ [setting.id]: { price: setting.factor(n) } }, act);
    place(0);
    place(1);
    // Those above a smaller share stay.
    only(cratesOfOne, 1, () =>
      expect(() => place(2)).toThrow("for one player: 1"),
    );
    expect(f.db.shipCargoContainer.rows).toHaveLength(2);
    only(cratesInWorld, 2, () => expect(() => place(2)).toThrow("no room"));
    only(cratesOfOne, 3, () => place(2));
    expect(f.db.shipCargoContainer.rows).toHaveLength(3);
  });

  it("places containers with bounds/overlap/CAS/idempotency checks and scopes ownShipCargoContainers by ACL", () => {
    const f = makeFixture();

    // Stranger is denied placement and sees nothing in view
    f.as(STRANGER);
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-small",
        x: 0,
        y: 0,
        quarterTurns: 0,
        label: "Hijack",
        expectedRevision: 1n,
        operationId: "stranger-place-1",
      }),
    ).toThrow("Ship cargo access denied");
    expect(ownShipCargoContainers(f.ctx)).toEqual([]);

    // Owner places a medium (2x1) cargo crate at (0,0)
    f.as(OWNER);
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      quarterTurns: 0,
      label: "Spare Parts",
      expectedRevision: 1n,
      operationId: "place-med-1",
    });

    // Idempotent replay is a clean no-op
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      quarterTurns: 0,
      label: "Spare Parts",
      expectedRevision: 1n,
      operationId: "place-med-1",
    });
    expect(f.db.shipCargoContainer.rows).toHaveLength(1);
    expect(f.db.ship.id.find(f.shipId).revision).toBe(2n);

    // Reusing operationId with different payload fails
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-small",
        x: 3,
        y: 0,
        quarterTurns: 0,
        label: "Different",
        expectedRevision: 2n,
        operationId: "place-med-1",
      }),
    ).toThrow("Operation ID reused");

    // Stale CAS expectedRevision is rejected
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-small",
        x: 3,
        y: 0,
        quarterTurns: 0,
        label: "Stale",
        expectedRevision: 1n,
        operationId: "place-stale-1",
      }),
    ).toThrow("Ship revision conflict");

    // Overlapping placement at (1,0) rejected
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-large",
        x: 1,
        y: 0,
        quarterTurns: 0,
        label: "Overlap",
        expectedRevision: 2n,
        operationId: "place-overlap-1",
      }),
    ).toThrow(/full, level stackable support surface/);

    // Out-of-bounds placement rejected
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-large",
        x: 15,
        y: 15,
        quarterTurns: 0,
        label: "OOB",
        expectedRevision: 2n,
        operationId: "place-oob-1",
      }),
    ).toThrow(/outside deck cargo bounds/);

    // Unknown size class rejected
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-titanic",
        x: 4,
        y: 0,
        quarterTurns: 0,
        label: "Bad",
        expectedRevision: 2n,
        operationId: "place-bad-size",
      }),
    ).toThrow(/Unknown cargo container size class/);

    // Grant active shipInventoryGrant to crew -> crew sees view & can place wall locker
    f.db.shipInventoryGrant.insert({
      id: `${f.shipId}:char-crew:inventory.transfer`,
      shipId: f.shipId,
      owner: Identity.fromString(OWNER),
      granteeId: "char-crew",
      granteeOwner: Identity.fromString(CREW),
      capability: "inventory.transfer",
      expiresMicros: f.raw.timestamp.microsSinceUnixEpoch + 60_000_000n,
      revoked: false,
      revision: 1n,
    });
    f.as(CREW);
    expect(ownShipCargoContainers(f.ctx)).toHaveLength(1);
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-locker-wall",
      x: 2,
      y: 0,
      quarterTurns: 0,
      label: "Crew Locker",
      expectedRevision: 2n,
      operationId: "crew-place-locker",
    });
    expect(ownShipCargoContainers(f.ctx)).toHaveLength(2);
    expect(
      ownShipCargoContainers(f.ctx)
        .map((r) => r.sizeClass)
        .sort(),
    ).toEqual(["cargo-crate-medium", "cargo-locker-wall"]);

    // Revoking crew grant immediately removes view visibility
    const grant = f.db.shipInventoryGrant.rows[0];
    f.db.shipInventoryGrant.id.update({ ...grant, revoked: true });
    expect(ownShipCargoContainers(f.ctx)).toEqual([]);
  });

  it("relocates and rotates cargo containers preserving UUID and stored contents", () => {
    const f = makeFixture();
    f.as(OWNER);
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      quarterTurns: 0,
      label: "Ammo Hold",
      expectedRevision: 1n,
      operationId: "place-1",
    });
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-small",
      x: 2,
      y: 0,
      quarterTurns: 0,
      label: "Blocker",
      expectedRevision: 2n,
      operationId: "place-2",
    });
    const crate = f.db.shipCargoContainer.rows[0];

    // Put medkit into the medium crate before moving it
    transferBetweenContainers(f.ctx, {
      itemId: "item-medkit-1",
      sourceContainerId: "pockets-owner",
      destinationContainerId: crate.id,
      quantity: 1,
      x: 0,
      y: 0,
      rotated: false,
      expectedSourceRevision: 1n,
      expectedDestinationRevision: 1n,
      operationId: "load-medkit",
    });
    expect(f.db.shipCargoContainer.id.find(crate.id).revision).toBe(2n);

    // Moving onto blocker (2,0) fails
    expect(() =>
      moveCargoContainer(f.ctx, {
        containerId: crate.id,
        deckId: f.deckId,
        x: 2,
        y: 0,
        quarterTurns: 1,
        expectedRevision: 2n,
        operationId: "move-overlap",
      }),
    ).toThrow(/full, level stackable support surface/);

    // Rotating in-place to 1x2 at (0,0) succeeds and keeps UUID + medkit intact
    moveCargoContainer(f.ctx, {
      containerId: crate.id,
      deckId: f.deckId,
      x: 0,
      y: 0,
      quarterTurns: 1,
      expectedRevision: 2n,
      operationId: "rotate-crate-1",
    });
    // Replay is idempotent
    moveCargoContainer(f.ctx, {
      containerId: crate.id,
      deckId: f.deckId,
      x: 0,
      y: 0,
      quarterTurns: 1,
      expectedRevision: 2n,
      operationId: "rotate-crate-1",
    });
    const moved = f.db.shipCargoContainer.id.find(crate.id);
    expect(moved).toMatchObject({
      id: crate.id,
      x: 0,
      y: 0,
      quarterTurns: 1,
      revision: 3n,
    });
    expect(f.db.inventoryItem.id.find("item-medkit-1")).toMatchObject({
      id: "item-medkit-1",
      containerId: crate.id,
    });
  });

  it("transfers full & partial stacks atomically across personal and cargo containers with ACL & CAS", () => {
    const f = makeFixture();
    f.as(OWNER);
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-small",
      x: 0,
      y: 0,
      quarterTurns: 0,
      label: "Crate A",
      expectedRevision: 1n,
      operationId: "place-a",
    });
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-large",
      x: 2,
      y: 0,
      quarterTurns: 0,
      label: "Crate B",
      expectedRevision: 2n,
      operationId: "place-b",
    });
    const crateA = f.db.shipCargoContainer.rows[0];
    const crateB = f.db.shipCargoContainer.rows[1];

    // Partial stack transfer: move 4 of 10 power cells from pockets -> Crate A
    transferBetweenContainers(f.ctx, {
      itemId: "item-cells-1",
      sourceContainerId: "pockets-owner",
      destinationContainerId: crateA.id,
      quantity: 4,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: 1n,
      expectedDestinationRevision: 1n,
      operationId: "split-to-a",
    });
    // Source item keeps its UUID with 6 remaining; new stack created in Crate A with quantity 4
    expect(f.db.inventoryItem.id.find("item-cells-1").quantity).toBe(6);
    const inCrateA = f.db.inventoryItem.rows.filter(
      (i: Row) => i.containerId === crateA.id,
    );
    expect(inCrateA).toHaveLength(1);
    expect(inCrateA[0].quantity).toBe(4);
    const splitId = inCrateA[0].id as string;

    // Move remaining 6 from pockets -> Crate A auto-merges into existing stack of 4 (= 10)
    transferBetweenContainers(f.ctx, {
      itemId: "item-cells-1",
      sourceContainerId: "pockets-owner",
      destinationContainerId: crateA.id,
      quantity: 6,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: 2n,
      expectedDestinationRevision: 2n,
      operationId: "merge-to-a",
    });
    expect(f.db.inventoryItem.id.find("item-cells-1")).toBeUndefined();
    expect(f.db.inventoryItem.id.find(splitId).quantity).toBe(10);

    // Full stack move Crate A -> Crate B preserves exact UUID `splitId`
    transferBetweenContainers(f.ctx, {
      itemId: splitId,
      sourceContainerId: crateA.id,
      destinationContainerId: crateB.id,
      quantity: 10,
      x: 0,
      y: 0,
      rotated: false,
      expectedSourceRevision: 3n,
      expectedDestinationRevision: 1n,
      operationId: "move-a-to-b",
    });
    // Replay is idempotent
    transferBetweenContainers(f.ctx, {
      itemId: splitId,
      sourceContainerId: crateA.id,
      destinationContainerId: crateB.id,
      quantity: 10,
      x: 0,
      y: 0,
      rotated: false,
      expectedSourceRevision: 3n,
      expectedDestinationRevision: 1n,
      operationId: "move-a-to-b",
    });
    expect(f.db.inventoryItem.id.find(splitId)).toMatchObject({
      id: splitId,
      containerId: crateB.id,
      quantity: 10,
    });

    // Stranger cannot transfer out of Crate B
    f.as(STRANGER);
    expect(() =>
      transferBetweenContainers(f.ctx, {
        itemId: splitId,
        sourceContainerId: crateB.id,
        destinationContainerId: "pockets-stranger",
        quantity: 1,
        x: -1,
        y: -1,
        rotated: false,
        expectedSourceRevision: 2n,
        expectedDestinationRevision: 1n,
        operationId: "stranger-steal",
      }),
    ).toThrow("Cargo container access denied");

    // Owner cannot transfer into another player's personal pockets
    f.as(OWNER);
    expect(() =>
      transferBetweenContainers(f.ctx, {
        itemId: splitId,
        sourceContainerId: crateB.id,
        destinationContainerId: "pockets-crew",
        quantity: 1,
        x: -1,
        y: -1,
        rotated: false,
        expectedSourceRevision: 2n,
        expectedDestinationRevision: 1n,
        operationId: "owner-into-crew-pockets",
      }),
    ).toThrow("Personal container access denied");

    // Stale CAS revision fails cleanly
    expect(() =>
      transferBetweenContainers(f.ctx, {
        itemId: splitId,
        sourceContainerId: crateB.id,
        destinationContainerId: "pockets-owner",
        quantity: 1,
        x: -1,
        y: -1,
        rotated: false,
        expectedSourceRevision: 1n,
        expectedDestinationRevision: 3n,
        operationId: "stale-transfer",
      }),
    ).toThrow("Source container revision conflict");
  });

  it("enforces monotonic unified revision under pre-existing scope/cargo drift and bumps source item membership on split", () => {
    const f = makeFixture();
    f.as(OWNER);
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-small",
      x: 0,
      y: 0,
      quarterTurns: 0,
      label: "Drifted Crate",
      expectedRevision: 1n,
      operationId: "place-drifted",
    });
    const crate = f.db.shipCargoContainer.rows[0];
    // Simulate pre-existing drift where inventoryContainerScope advanced ahead of shipCargoContainer.
    f.db.inventoryContainerScope.containerId.update({
      ...f.db.inventoryContainerScope.containerId.find(crate.id),
      revision: 6n,
    });
    expect(
      ownShipCargoContainers(f.ctx).find((c) => c.id === crate.id)?.revision,
    ).toBe(6n);
    // Stale expectedRevision=1n (old shipCargoContainer.revision) is refused on both move and transfer.
    expect(() =>
      moveCargoContainer(f.ctx, {
        containerId: crate.id,
        deckId: f.deckId,
        x: 0,
        y: 0,
        quarterTurns: 1,
        expectedRevision: 1n,
        operationId: "move-stale-drift",
      }),
    ).toThrow("Cargo container revision conflict");
    expect(() =>
      transferBetweenContainers(f.ctx, {
        itemId: "item-cells-1",
        sourceContainerId: "pockets-owner",
        destinationContainerId: crate.id,
        quantity: 3,
        x: -1,
        y: -1,
        rotated: false,
        expectedSourceRevision: 1n,
        expectedDestinationRevision: 1n,
        operationId: "transfer-stale-drift",
      }),
    ).toThrow("Destination container revision conflict");

    // Valid split at unified revision 6n advances BOTH rows to 7n and bumps source item membership revision.
    const itemRevBefore = f.db.inventoryItemMembership.itemId.find(
      "item-cells-1",
    ).revision as bigint;
    transferBetweenContainers(f.ctx, {
      itemId: "item-cells-1",
      sourceContainerId: "pockets-owner",
      destinationContainerId: crate.id,
      quantity: 3,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: 1n,
      expectedDestinationRevision: 6n,
      operationId: "transfer-heal-drift",
    });
    expect(f.db.shipCargoContainer.id.find(crate.id).revision).toBe(7n);
    expect(
      f.db.inventoryContainerScope.containerId.find(crate.id).revision,
    ).toBe(7n);
    expect(
      f.db.inventoryItemMembership.itemId.find("item-cells-1").revision,
    ).toBe(itemRevBefore + 1n);

    // Valid moveCargoContainer at 7n advances BOTH rows to 8n.
    moveCargoContainer(f.ctx, {
      containerId: crate.id,
      deckId: f.deckId,
      x: 0,
      y: 0,
      quarterTurns: 1,
      expectedRevision: 7n,
      operationId: "move-after-heal",
    });
    expect(f.db.shipCargoContainer.id.find(crate.id).revision).toBe(8n);
    expect(
      f.db.inventoryContainerScope.containerId.find(crate.id).revision,
    ).toBe(8n);
  });

  it("enforces half-metre snap, mixed-crate auto-stacking baseZM, framed sealed-fluid tanks, support locks, wall-locker exclusion, ceiling clearance, and stacked reachability (#225)", () => {
    const f = makeFixture();
    f.as(OWNER);

    // Off-snap coordinate rejected.
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-quarter",
        x: 0.25,
        y: 0,
        quarterTurns: 0,
        label: "Bad Snap",
        expectedRevision: 1n,
        operationId: "p225-bad-snap",
      }),
    ).toThrow(/0\.5 m/);

    // Place mixed floor supports at half-metre coordinates forming a complete 1x1 platform at z = 0.5 m:
    // half crate (1x0.5x0.5) at (0.5, 0.5) + two quarter crates (0.5x0.5x0.5) at (0.5, 1.0) & (1.0, 1.0).
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-half",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      label: "Half Base",
      expectedRevision: 1n,
      operationId: "p225-half",
    });
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-quarter",
      x: 0.5,
      y: 1.0,
      quarterTurns: 0,
      label: "Quarter Base A",
      expectedRevision: 2n,
      operationId: "p225-q1",
    });
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-quarter",
      x: 1.0,
      y: 1.0,
      quarterTurns: 0,
      label: "Quarter Base B",
      expectedRevision: 3n,
      operationId: "p225-q2",
    });

    // Stack a small framed sealed fluid freight tank (1x1x1) atop the mixed level support -> server derives baseZM = 0.5.
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-tank-small",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      label: "Sealed Coolant Frame",
      expectedRevision: 4n,
      operationId: "p225-tank",
    });

    const projected = ownShipCargoContainers(f.ctx);
    const halfRow = projected.find((c) => c.label === "Half Base")!;
    const tankRow = projected.find((c) => c.label === "Sealed Coolant Frame")!;
    expect(halfRow.x).toBe(0.5);
    expect(halfRow.y).toBe(0.5);
    expect(halfRow.baseZM).toBe(0);
    expect(tankRow.x).toBe(0.5);
    expect(tankRow.y).toBe(0.5);
    expect(tankRow.baseZM).toBe(0.5);

    // Framed tank is honest sealed fluid freight (standard grid container, not live fluid sim).
    const tankBacking = f.db.inventoryContainer.id.find(tankRow.id);
    expect(tankBacking.kind).toBe("grid");
    expect(tankBacking.capacityLitres).toBe(0);
    expect(tankBacking.amountLitres).toBe(0);
    expect(tankBacking.liquidType).toBe("");

    // Cannot move or rotate a supporting base crate while the tank rests on top of it.
    expect(() =>
      moveCargoContainer(f.ctx, {
        containerId: halfRow.id,
        deckId: f.deckId,
        x: 3,
        y: 0,
        quarterTurns: 0,
        expectedRevision: halfRow.revision,
        operationId: "p225-move-support",
      }),
    ).toThrow(/stacked cargo above/);

    // Ceiling check: stacking a 1.5 m tall crate atop the tank (top 1.5 m -> 3.0 m > 2.8125 m) is rejected.
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-tall",
        x: 0.5,
        y: 0.5,
        quarterTurns: 0,
        label: "Too Tall",
        expectedRevision: 5n,
        operationId: "p225-ceiling-fail",
      }),
    ).toThrow(/ceiling/);

    // Wall locker excluded: cannot stack a wall locker atop crates.
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-locker-wall",
        x: 0.5,
        y: 0.5,
        quarterTurns: 0,
        label: "Illegal Stack Locker",
        expectedRevision: 5n,
        operationId: "p225-locker-stack",
      }),
    ).toThrow(/Wall lockers cannot stack/);

    // Third tier flat crate (0.5 m) atop tank (top 1.5 m -> 2.0 m <= 2.8125 m) succeeds at baseZM = 1.5!
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-flat",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      label: "Top Flat",
      expectedRevision: 5n,
      operationId: "p225-tier3",
    });
    const tier3 = ownShipCargoContainers(f.ctx).find(
      (c) => c.label === "Top Flat",
    )!;
    expect(tier3.baseZM).toBe(1.5);

    // Transfer items into the stacked tank works cleanly.
    transferBetweenContainers(f.ctx, {
      itemId: "item-cells-1",
      sourceContainerId: "pockets-owner",
      destinationContainerId: tankRow.id,
      quantity: 2,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: 1n,
      expectedDestinationRevision: tankRow.revision,
      operationId: "p225-transfer-stacked",
    });

    // Moving the upper tiers off unlocks moving the base half crate!
    moveCargoContainer(f.ctx, {
      containerId: tier3.id,
      deckId: f.deckId,
      x: 4,
      y: 0,
      quarterTurns: 0,
      expectedRevision: tier3.revision,
      operationId: "p225-unstack-tier3",
    });
    expect(f.db.shipCargoContainer.id.find(tier3.id).baseZM).toBe(0);
    const updatedTank = ownShipCargoContainers(f.ctx).find(
      (c) => c.id === tankRow.id,
    )!;
    moveCargoContainer(f.ctx, {
      containerId: tankRow.id,
      deckId: f.deckId,
      x: 4,
      y: 2,
      quarterTurns: 0,
      expectedRevision: updatedTank.revision,
      operationId: "p225-unstack-tank",
    });
    expect(f.db.shipCargoContainer.id.find(tankRow.id).baseZM).toBe(0);

    // Base half crate is now free to move!
    moveCargoContainer(f.ctx, {
      containerId: halfRow.id,
      deckId: f.deckId,
      x: 3,
      y: 0,
      quarterTurns: 1,
      expectedRevision: halfRow.revision,
      operationId: "p225-move-freed-base",
    });
    const movedBase = f.db.shipCargoContainer.id.find(halfRow.id);
    expect(movedBase.x).toBe(3);
    expect(movedBase.y).toBe(0);
    expect(movedBase.baseZM).toBe(0);
    expect(movedBase.quarterTurns).toBe(1);
  });

  it("caps prefab ship cargo stacks at the grammar wall clear height (2.3125 m) even when stored ceiling is 3.0 m (#736)", () => {
    const f = makeFixture();
    f.as(OWNER);
    // Bind ship-owner as a prefab ship while keeping legacy stored deck.ceiling = 3.0.
    const doc = prefabConstructionDocument(
      BASTION_REPAIR_FIT,
      defaultPrefabComponentCatalog(),
    );
    f.db.constructionDeck.id.update({
      ...f.db.constructionDeck.id.find(f.deckId),
      sourceDeckId: PREFAB_DECK_ID,
      ceiling: 3.0,
    });
    f.db.constructionInstance.insert({
      id: f.shipId,
      kind: "ship",
      owner: Identity.fromString(OWNER),
      name: "Hauler One",
      revision: 1n,
      documentJson: JSON.stringify(doc),
    });

    // Find two non-overlapping clear 1 m x 1 m cargo spots on the prefab deck.
    const instance = f.db.constructionInstance.id.find(f.shipId);
    const frame = constructionCollision(f.ctx as any, instance, f.deckId)!;
    const protectedSegments = constructionProtectedOpenings(instance, f.deckId);
    const originM = prefabOrigin(BASTION_REPAIR_FIT);
    const spots: { x: number; y: number }[] = [];
    for (let y = 0; y <= 24 && spots.length < 2; y += 0.5) {
      for (let x = 0; x <= 24 && spots.length < 2; x += 0.5) {
        if (spots.some((s) => Math.abs(s.x - x) < 2 && Math.abs(s.y - y) < 2)) {
          continue;
        }
        const projected = projectCargoFootprintToShipLocal({
          x,
          y,
          width: 1,
          height: 1,
          quarterTurns: 0,
          prefabOriginM: originM,
        });
        const check = validateCargoDeckPlacement({
          ignoreObstacleIds: [],
          cellPolygonM: projected.cellPolygonM,
          polygonM: projected.polygonM,
          approachesM: projected.approachesM,
          frame,
          supportHeightM: CARGO_STANDING_OFFSET_M,
          crewPositionsM: [],
          protectedSegments,
        });
        if (check.ok) spots.push({ x, y });
      }
    }
    expect(spots.length).toBe(2);
    const [spotA, spotB] = spots;

    // Place a 1.5 m tall crate on the floor (baseZM = 0, top = 1.5 m).
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-tall",
      x: spotA.x,
      y: spotA.y,
      quarterTurns: 0,
      label: "Tall Base",
      expectedRevision: 1n,
      operationId: "p736-base",
    });

    // Stacking a 1.0 m small crate atop it (top = 2.5 m > 2.3125 m) is rejected even though deck.ceiling is 3.0 m.
    expect(() =>
      placeCargoContainer(f.ctx, {
        shipId: f.shipId,
        deckId: f.deckId,
        sizeClass: "cargo-crate-small",
        x: spotA.x,
        y: spotA.y,
        quarterTurns: 0,
        label: "Too High For Walls",
        expectedRevision: 2n,
        operationId: "p736-too-high",
      }),
    ).toThrow(/ceiling/);

    // Stacking a 0.5 m flat crate atop it (top = 2.0 m <= 2.3125 m) succeeds!
    placeCargoContainer(f.ctx, {
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-flat",
      x: spotA.x,
      y: spotA.y,
      quarterTurns: 0,
      label: "Fits Under Roof",
      expectedRevision: 2n,
      operationId: "p736-fits",
    });
    const placed = ownShipCargoContainers(f.ctx).find(
      (c) => c.label === "Fits Under Roof",
    )!;
    expect(placed.baseZM).toBe(1.5);

    // Pre-existing legacy stack above 2.3125 m can still be unstacked back onto the floor cleanly.
    f.db.shipCargoContainer.insert({
      id: "legacy-overhigh",
      shipId: f.shipId,
      deckId: f.deckId,
      sizeClass: "cargo-crate-small",
      x: spotA.x,
      y: spotA.y,
      baseZM: 2.0,
      quarterTurns: 0,
      label: "Legacy Top",
      revision: 1n,
      updatedMicros: 1n,
    });
    f.db.inventoryContainer.insert({
      id: "legacy-overhigh",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Legacy Top",
      width: 4,
      height: 4,
      maxMassKg: 500,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: f.shipId,
      localX: spotA.x,
      localY: spotA.y,
      carried: false,
    });
    moveCargoContainer(f.ctx, {
      containerId: "legacy-overhigh",
      deckId: f.deckId,
      x: spotB.x,
      y: spotB.y,
      quarterTurns: 0,
      expectedRevision: 1n,
      operationId: "p736-unstack-legacy",
    });
    expect(f.db.shipCargoContainer.id.find("legacy-overhigh").baseZM).toBe(0);
  });
});

it("a stack keeps its marks in a crate, and joins only stacks with the same marks", () => {
  const { ctx, db, shipId, deckId, as } = makeFixture();
  as(OWNER);
  placeCargoContainer(ctx, {
    shipId,
    deckId,
    sizeClass: "cargo-crate-small",
    x: 0,
    y: 0,
    quarterTurns: 0,
    label: "Stores",
    expectedRevision: 1n,
    operationId: "place-stores",
  });
  const crate = db.shipCargoContainer.rows[0].id;
  let nr = 0;
  const put = (itemId: string, quantity: number, back = false) => {
    const revision = (id: string) =>
        db.inventoryContainerScope.containerId.find(id).revision,
      [from, to] = back ? [crate, "pockets-owner"] : ["pockets-owner", crate];
    transferBetweenContainers(ctx, {
      itemId,
      sourceContainerId: from,
      destinationContainerId: to,
      quantity,
      x: -1,
      y: -1,
      rotated: false,
      expectedSourceRevision: revision(from),
      expectedDestinationRevision: revision(to),
      operationId: `marks-${nr++}`,
    });
  };
  const cells = "item-cells-1",
    pin = db.inventoryItemPin.itemId.find(cells);
  db.inventoryItemPin.itemId.update({ ...pin, source: "lent:job" });
  db.itemBinding.insert({ itemId: cells, characterId: "char-owner" });
  db.armouryCopy.insert({ itemId: cells, characterId: "char-owner" });
  put(cells, 3);
  const part = db.inventoryItem.rows.find((i: Row) => i.containerId === crate);
  expect(part.quantity).toBe(3);
  expect(db.inventoryItemPin.itemId.find(part.id).source).toBe("lent:job");
  expect(db.itemBinding.itemId.find(part.id).characterId).toBe("char-owner");
  expect(db.armouryCopy.itemId.find(part.id)).toBeDefined();

  // Ordinary cells of the same make lie beside them.
  db.inventoryItem.insert({ ...part, id: "plain", x: 1, quantity: 4 });
  db.inventoryItemPin.insert({ ...pin, itemId: "plain", source: "created" });
  put(cells, 2);
  expect(db.inventoryItem.id.find("plain").quantity).toBe(4);
  expect(db.inventoryItem.id.find(part.id).quantity).toBe(5);

  // A purchase cannot inherit sale XP or trial eligibility from its neighbours.
  const metal = "iron-ingot";
  for (const [x, source] of ["shop", "crafted", "created"].entries()) {
    const id = "metal-" + source;
    db.inventoryItem.insert({
      ...part,
      id,
      definitionId: metal,
      x,
      y: 2,
      containerId: "pockets-owner",
      characterId: "char-owner",
      quantity: 4,
    });
    db.inventoryItemPin.insert({
      ...pin,
      itemId: id,
      definitionId: metal,
      itemRevision: 1n,
      source,
    });
    put(id, 2);
  }
  const metals = () =>
    db.inventoryItem.rows.filter(
      (i: Row) => i.containerId === crate && i.definitionId === metal,
    );
  expect(metals()).toHaveLength(3);
  put("metal-shop", 2);
  expect(
    metals().map((i: Row) => [
      db.inventoryItemPin.itemId.find(i.id).source,
      i.quantity,
    ]),
  ).toEqual([
    ["shop", 4],
    ["crafted", 2],
    ["split", 2],
  ]);

  // The rest of the marked stack joins, and leaves nothing behind.
  put(cells, 5);
  expect(db.inventoryItem.id.find(part.id).quantity).toBe(10);
  for (const table of [db.inventoryItemPin, db.itemBinding, db.armouryCopy])
    expect(table.itemId.find(cells)).toBeUndefined();
});

it("the Albatross lifts a real crate once, stops over crew and on power loss, and resumes in place", () => {
  const f = makeFixture(),
    { shipId, deckId, ctx, db, raw } = f;
  const doc = prefabById("fed.l.albatross-plan")!;
  const binding = prefabConstructionDocument(
    doc,
    defaultPrefabComponentCatalog(),
  );
  db.constructionDeck.id.update({
    ...db.constructionDeck.id.find(deckId),
    sourceDeckId: PREFAB_DECK_ID,
    ceiling: 3,
  });
  db.constructionInstance.insert({
    id: shipId,
    kind: "ship",
    owner: Identity.fromString(OWNER),
    name: doc.name,
    revision: 55n,
    documentJson: JSON.stringify(binding),
  });
  const ready = vi.spyOn(power, "prefabPowerReady").mockReturnValue(false);
  try {
    placeCargoContainer(ctx, {
      shipId,
      deckId,
      sizeClass: "cargo-crate-small",
      x: 10,
      y: 6,
      quarterTurns: 0,
      label: "Parts",
      expectedRevision: 1n,
      operationId: "hold-crate",
    });
    const crate = db.shipCargoContainer.rows[0],
      containerId = crate.id;
    const order = {
      containerId,
      deckId,
      x: 23,
      y: 4,
      quarterTurns: 0,
      expectedRevision: 1n,
      operationId: "lift-crate",
    };
    expect(() => moveCargoContainer(ctx, order)).toThrow(/power/);
    ready.mockReturnValue(true);
    moveCargoContainer(ctx, order);
    moveCargoContainer(ctx, order);
    expect(db.shipHoldCrane.rows).toHaveLength(1);
    expect(ownShipCargoContainers(ctx)[0]?.lift?.x).toBe(23);
    f.as(STRANGER);
    expect(ownShipCargoContainers(ctx)).toEqual([]);
    f.as(OWNER);
    expect(() =>
      moveCargoContainer(ctx, {
        ...order,
        operationId: "twice",
        expectedRevision: 2n,
      }),
    ).toThrow(/crane/);
    const start = raw.timestamp.microsSinceUnixEpoch;
    const trip = holdTrip(crate.sizeClass, crate, { ...order, baseM: 0 })!;
    const { pose } = holdMotion(trip, 9);
    expect(pose.holds).toBe(true);
    const [localX, localY] = planToShipMetres(doc)(pose.at);
    db.constructionLocation.insert({
      characterId: "char-crew",
      instanceId: shipId,
      deckId,
    });
    const crew = db.character.id.find("char-crew");
    db.character.id.update({ ...crew, localX, localY });
    raw.timestamp.microsSinceUnixEpoch = start + 9000000n;
    stepHoldCranes(ctx);
    expect(db.shipHoldCrane.rows[0].pausedMicros).toBe(
      raw.timestamp.microsSinceUnixEpoch,
    );
    db.character.id.update(crew);
    ready.mockReturnValue(false);
    raw.timestamp.microsSinceUnixEpoch += 30000000n;
    stepHoldCranes(ctx);
    expect(db.shipCargoContainer.id.find(containerId).x).toBe(10);
    ready.mockReturnValue(true);
    stepHoldCranes(ctx);
    expect(db.shipHoldCrane.rows[0].pausedMicros).toBe(0n);
    raw.timestamp.microsSinceUnixEpoch += 30000000n;
    stepHoldCranes(ctx);
    expect(db.shipHoldCrane.rows).toEqual([]);
    expect(db.shipCargoContainer.rows).toEqual([
      expect.objectContaining({ id: containerId, x: 23, y: 4 }),
    ]);
    expect(db.inventoryContainer.id.find(containerId).localX).toBe(
      planToShipMetres(doc)([23.5, 4.5])[0],
    );
  } finally {
    ready.mockRestore();
  }
});
