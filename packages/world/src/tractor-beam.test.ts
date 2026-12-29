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

import { SenderError } from "spacetimedb/server";
import {
  engageTractorBeam,
  ownTractorBeamLinks,
  releaseTractorBeam,
  snapTractorCargoToGrid,
  stepTractorBeams,
  updateTractorTarget,
  visibleTractorBeamLinks,
} from "./tractor-beam";
import WREN_R2 from "./fixtures/fed-s-wren-r2.prefab.json";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  tractorBeamLink: "characterId",
  tractorBeamReceipt: "key",
  tractorBeamMotion: "characterId",
  characterVitals: "characterId",
  evaBody: "characterId",
  evaSuit: "characterId",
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
  bodyWorldMotion: "bodyId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  storageBinding: "containerId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  constructionFlightBinding: "shipId",
  constructionFlightDirty: "shipId",
  couchSeat: "characterId",
  constructionPilotSeat: "characterId",
  station: "shipId",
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
  by_instance: "instanceId",
};

const OWNER = Identity.fromString("11".repeat(32));
const CREW = Identity.fromString("22".repeat(32));
const STRANGER = Identity.fromString("33".repeat(32));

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

  // Seed ship, characters, cargo crate, scope, flight binding.
  db.ship.insert({
    id: "ship-1",
    owner: OWNER,
    name: "Wren",
    revision: 1n,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 10000,
    thrustN: 50000,
    turnAcceleration: 1,
    tick: 1n,
  });
  db.constructionFlightBinding.insert({ shipId: "ship-1" });
  db.worldSystem.insert({ id: "sys-1" });
  db.shipWorldMotion.insert({
    shipId: "ship-1",
    systemId: "sys-1",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    cellX: 0n,
    cellY: 0n,
    serverTick: 1n,
  });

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
  db.character.insert({
    id: "char-crew",
    owner: CREW,
    name: "Deckhand",
    shipId: "ship-1",
    localX: 3,
    localY: 2,
    connected: true,
    sprinting: false,
  });
  db.character.insert({
    id: "char-stranger",
    owner: STRANGER,
    name: "Outsider",
    shipId: "ship-1",
    localX: 2.5,
    localY: 2.5,
    connected: true,
    sprinting: false,
  });

  db.shipInventoryGrant.insert({
    id: "grant-crew",
    shipId: "ship-1",
    owner: OWNER,
    granteeId: "char-crew",
    granteeOwner: CREW,
    capability: "inventory.transfer",
    expiresMicros: 9_000_000_000n,
    revoked: false,
    revision: 1n,
  });

  db.shipCargoContainer.insert({
    id: "crate-1",
    shipId: "ship-1",
    deckId: "deck-1",
    sizeClass: "cargo-crate-small",
    x: 4,
    y: 2,
    quarterTurns: 0,
    label: "Parts Crate",
    revision: 1n,
    updatedMicros: 1_000_000n,
  });
  db.inventoryContainer.insert({
    id: "crate-1",
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Parts Crate",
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
  db.inventoryContainerScope.insert({
    containerId: "crate-1",
    rootContainerId: "crate-1",
    revision: 1n,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: "ship-1",
    deckId: "deck-1",
    placedObjectId: "cargo:crate-1",
    instanceRevision: 1n,
    definitionRevision: "cargo-container:cargo-crate-small",
    accessX: 4.5,
    accessY: 1.5,
    accessZ: 0.9,
    lifecycle: "active",
  });

  let now = 2_000_000n;
  const ctxFor = (sender: Identity, live = true): any => ({
    sender,
    live,
    db,
    timestamp: {
      get microsSinceUnixEpoch() {
        return now;
      },
    },
  });

  return {
    db,
    ctxFor,
    setNow: (next: bigint) => {
      now = next;
    },
  };
}

describe("tractor-beam world authority", () => {
  it("engages, updates, and releases a tractor beam link with CAS and idempotency", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);

    engageTractorBeam(ctx, {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-engage-1",
    });

    const link = db.tractorBeamLink.characterId.find("char-owner");
    expect(link).toMatchObject({
      characterId: "char-owner",
      targetKind: "cargo_crate",
      targetId: "crate-1",
      active: true,
      revision: 1n,
    });

    // Idempotent replay succeeds without bumping revision.
    engageTractorBeam(ctx, {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-engage-1",
    });
    expect(db.tractorBeamLink.characterId.find("char-owner").revision).toBe(1n);

    // Reused operationId with different payload throws SenderError.
    expect(() =>
      engageTractorBeam(ctx, {
        targetKind: "cargo_crate",
        targetId: "crate-2",
        expectedRevision: 0n,
        operationId: "op-engage-1",
      }),
    ).toThrow(SenderError);

    // Update hold point within range.
    updateTractorTarget(ctx, {
      holdX: 5,
      holdY: 3,
      holdZ: 0.5,
      holdRotation: Math.PI / 2,
      expectedRevision: 1n,
      operationId: "op-update-1",
    });
    expect(db.tractorBeamLink.characterId.find("char-owner")).toMatchObject({
      holdX: 5,
      holdY: 3,
      holdZ: 0.5,
      revision: 2n,
    });

    // Stale expectedRevision rejected with SenderError.
    expect(() =>
      updateTractorTarget(ctx, {
        holdX: 5.5,
        holdY: 3,
        holdZ: 0.5,
        holdRotation: 0,
        expectedRevision: 1n,
        operationId: "op-update-stale",
      }),
    ).toThrow(SenderError);

    // Out-of-range hold point rejected with SenderError.
    expect(() =>
      updateTractorTarget(ctx, {
        holdX: 50,
        holdY: 0,
        holdZ: 0,
        holdRotation: 0,
        expectedRevision: 2n,
        operationId: "op-update-far",
      }),
    ).toThrow(SenderError);

    // Non-finite hold point rejected with SenderError.
    expect(() =>
      updateTractorTarget(ctx, {
        holdX: Number.NaN,
        holdY: 0,
        holdZ: 0,
        holdRotation: 0,
        expectedRevision: 2n,
        operationId: "op-update-nan",
      }),
    ).toThrow(SenderError);

    // Views show active link to owner and crew on same ship, redacting owner identity.
    const ownView = ownTractorBeamLinks(ctxFor(OWNER));
    expect(ownView).toHaveLength(1);
    expect(ownView[0]).not.toHaveProperty("owner");
    const crewVisible = visibleTractorBeamLinks(ctxFor(CREW));
    expect(crewVisible).toHaveLength(1);
    expect(crewVisible[0]!.characterId).toBe("char-owner");
    expect(ownTractorBeamLinks(ctxFor(OWNER, false))).toEqual([]);
    expect(visibleTractorBeamLinks(ctxFor(CREW, false))).toEqual([]);

    // Release with CAS.
    expect(() =>
      releaseTractorBeam(ctx, {
        expectedRevision: 1n,
        operationId: "op-rel-bad",
      }),
    ).toThrow(SenderError);

    releaseTractorBeam(ctx, {
      expectedRevision: 2n,
      operationId: "op-rel-1",
    });
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();
    expect(ownTractorBeamLinks(ctxFor(OWNER))).toEqual([]);
  });

  it("enforces exclusive lock per target, ACL, dead actor, and range caps", () => {
    const { db, ctxFor } = makeFixture();

    const parcel = {
      id: "floor:loose",
      kind: "scrap",
      shipId: "ship-1",
      deckId: "",
      x: 3,
      y: 2,
      containerId: "crate-1",
      expiresMicros: 2n ** 62n,
    };
    db.salvageContainer.insert(parcel);
    const grab = {
      targetKind: "salvage_container",
      targetId: parcel.id,
      expectedRevision: 0n,
      operationId: "grab",
    } as const;
    expect(() => engageTractorBeam(ctxFor(STRANGER), grab)).toThrow(
      SenderError,
    );
    expect(
      db.tractorBeamLink.characterId.find("char-stranger"),
    ).toBeUndefined();
    // Stranger cannot tractor owner's ship cargo crate.
    expect(() =>
      engageTractorBeam(ctxFor(STRANGER), {
        targetKind: "cargo_crate",
        targetId: "crate-1",
        expectedRevision: 0n,
        operationId: "op-stranger",
      }),
    ).toThrow(SenderError);

    // Owner engages crate-1.
    engageTractorBeam(ctxFor(OWNER), {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-owner-hold",
    });

    // Crew with grant still cannot steal a target already held by another actor.
    expect(() =>
      engageTractorBeam(ctxFor(CREW), {
        targetKind: "cargo_crate",
        targetId: "crate-1",
        expectedRevision: 0n,
        operationId: "op-crew-steal",
      }),
    ).toThrow(SenderError);

    // Owner cannot engage a second target without releasing first.
    db.shipCargoContainer.insert({
      id: "crate-2",
      shipId: "ship-1",
      deckId: "deck-1",
      sizeClass: "cargo-crate-small",
      x: 6,
      y: 2,
      quarterTurns: 0,
      label: "Second Crate",
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: "crate-2",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Second Crate",
      width: 4,
      height: 2,
      maxMassKg: 250,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 6.5,
      localY: 2.5,
      carried: false,
    });
    expect(() =>
      engageTractorBeam(ctxFor(OWNER), {
        targetKind: "cargo_crate",
        targetId: "crate-2",
        expectedRevision: 1n,
        operationId: "op-double",
      }),
    ).toThrow(SenderError);

    // Dead crew member cannot engage crate-2.
    db.characterVitals.insert({
      characterId: "char-crew",
      state: "dead",
      health: 0,
      maxHealth: 100,
    });
    expect(() =>
      engageTractorBeam(ctxFor(CREW), {
        targetKind: "cargo_crate",
        targetId: "crate-2",
        expectedRevision: 0n,
        operationId: "op-dead",
      }),
    ).toThrow(SenderError);

    // Target beyond 12 m is rejected.
    db.characterVitals.characterId.delete("char-crew");
    db.inventoryContainer.id.update({
      ...db.inventoryContainer.id.find("crate-2"),
      localX: 30,
      localY: 2,
    });
    expect(() =>
      engageTractorBeam(ctxFor(CREW), {
        targetKind: "cargo_crate",
        targetId: "crate-2",
        expectedRevision: 0n,
        operationId: "op-too-far",
      }),
    ).toThrow(SenderError);
  });

  it("snaps held cargo crate to 0.5 m grid, syncs scope & flight dirty, and releases beam", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);

    engageTractorBeam(ctx, {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-engage-snap",
    });

    // Reject out-of-bounds snap.
    expect(() =>
      snapTractorCargoToGrid(ctx, {
        containerId: "crate-1",
        gridX: 99,
        gridY: 2,
        quarterTurns: 1,
        expectedRevision: 1n,
        operationId: "op-snap-oob",
      }),
    ).toThrow(SenderError);

    // Valid 0.5 m snapped placement within default 16x16 bounds and 12 m reach.
    snapTractorCargoToGrid(ctx, {
      containerId: "crate-1",
      gridX: 6.24,
      gridY: 3.26,
      quarterTurns: 5,
      expectedRevision: 1n,
      operationId: "op-snap-ok",
    });

    // Tractor beam released cleanly.
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();

    // shipCargoContainer updated with bumped revision & canonical quarterTurns (5 % 4 === 1).
    const crate = db.shipCargoContainer.id.find("crate-1");
    expect(crate).toMatchObject({
      x: 6,
      y: 3.5,
      baseZM: 0,
      quarterTurns: 1,
      revision: 2n,
    });

    // Backing inventoryContainer updated with projected centre (snapped 6.0, 3.5 -> centre 6.5, 4.0).
    const backing = db.inventoryContainer.id.find("crate-1");
    expect(backing.localX).toBeCloseTo(6.5, 5);
    expect(backing.localY).toBeCloseTo(4.0, 5);

    // inventoryContainerScope synchronized and revision bumped.
    const scope = db.inventoryContainerScope.containerId.find("crate-1");
    expect(scope.revision).toBe(2n);
    expect(Number.isFinite(scope.accessX)).toBe(true);
    expect(Number.isFinite(scope.accessY)).toBe(true);

    // Ship flight marked dirty.
    expect(db.constructionFlightDirty.shipId.find("ship-1")).toBeDefined();
  });

  it("supports ground_item and salvage_container targets and auto-releases in tick", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);

    // Seed a ground item on ship-1.
    db.inventoryContainer.insert({
      id: "ground-c1",
      characterId: "char-owner",
      parentItemId: "",
      kind: "grid",
      name: "Ground",
      width: 2,
      height: 2,
      maxMassKg: 50,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 3,
      localY: 2,
      carried: false,
    });
    db.storageBinding.insert({
      containerId: "ground-c1",
      placementId: "ground:legacy",
    });
    db.inventoryItem.insert({
      id: "item-g1",
      characterId: "char-owner",
      definitionId: "medkit",
      containerId: "ground-c1",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });

    engageTractorBeam(ctx, {
      targetKind: "ground_item",
      targetId: "item-g1",
      expectedRevision: 0n,
      operationId: "op-ground-1",
    });
    expect(db.tractorBeamLink.characterId.find("char-owner")?.targetId).toBe(
      "item-g1",
    );

    // Moving actor out of 12 m range auto-releases on tick.
    db.character.id.update({
      ...db.character.id.find("char-owner"),
      localX: 25,
    });
    stepTractorBeams(ctx);
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();

    // Move back, engage a salvage container, then disconnect -> auto-releases on tick.
    db.character.id.update({
      ...db.character.id.find("char-owner"),
      localX: 2,
    });
    db.salvageContainer.insert({
      id: "salv-1",
      kind: "corpse",
      sourceId: "char-other",
      sourceName: "Pilot's Corpse",
      systemId: "sys-1",
      shipId: "ship-1",
      deckId: "deck-1",
      x: 4,
      y: 2,
      cellX: 0n,
      cellY: 0n,
      containerId: "salv-c1",
      expiresMicros: 9_000_000_000n,
      revision: 1n,
    });
    db.inventoryContainer.insert({
      id: "salv-c1",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Pilot's Corpse",
      width: 8,
      height: 8,
      maxMassKg: 500,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 4,
      localY: 2,
      carried: false,
    });

    engageTractorBeam(ctx, {
      targetKind: "salvage_container",
      targetId: "salv-1",
      expectedRevision: 0n,
      operationId: "op-salv-1",
    });
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeDefined();

    db.character.id.update({
      ...db.character.id.find("char-owner"),
      connected: false,
    });
    stepTractorBeams(ctx);
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();
  });

  it("computes tractor target mass via container index even with >16,384 unrelated items and nested containers", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);

    // Populate 17,000 unrelated inventory rows in other containers before target items.
    for (let i = 0; i < 17_000; i++) {
      db.inventoryItem.rows.push({
        id: `noise-item-${i}`,
        characterId: "char-noise",
        definitionId: "medkit",
        containerId: `other-container-${i % 32}`,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
    }

    // Add 1,500 kg of cargo directly inside crate-1 (tare + 1500 > 1500 kg cap).
    db.inventoryItem.insert({
      id: "heavy-crate-item",
      characterId: "",
      definitionId: "ore-block",
      containerId: "crate-1",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1500,
    });

    // Must NOT undercount mass due to the 17,000 unrelated rows.
    expect(() =>
      engageTractorBeam(ctx, {
        targetKind: "cargo_crate",
        targetId: "crate-1",
        expectedRevision: 0n,
        operationId: "op-heavy-indexed",
      }),
    ).toThrow(/mass cap/);

    // Reduce direct item to 500 kg, then put a nested container holding 1,100 kg inside it.
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find("heavy-crate-item"),
      quantity: 500,
    });
    db.inventoryContainer.insert({
      id: "nested-pack-1",
      characterId: "",
      parentItemId: "heavy-crate-item",
      kind: "grid",
      name: "Nested Pack",
      width: 4,
      height: 4,
      maxMassKg: 2000,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 4.5,
      localY: 2.5,
      carried: false,
    });
    db.inventoryItem.insert({
      id: "nested-heavy-item",
      characterId: "",
      definitionId: "ore-block",
      containerId: "nested-pack-1",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1100,
    });

    // Combined tare + 500 + 1100 > 1500 kg -> rejected accurately via by_parent_item.
    expect(() =>
      engageTractorBeam(ctx, {
        targetKind: "cargo_crate",
        targetId: "crate-1",
        expectedRevision: 0n,
        operationId: "op-nested-heavy",
      }),
    ).toThrow(/mass cap/);

    // Lower nested contents under cap -> engages cleanly.
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find("nested-heavy-item"),
      quantity: 200,
    });
    engageTractorBeam(ctx, {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-nested-ok",
    });
    expect(db.tractorBeamLink.characterId.find("char-owner")?.active).toBe(
      true,
    );
  });

  it("fails closed when target container mass calculation overflows safety caps or cycles", () => {
    const { db, ctxFor } = makeFixture();
    const ctx = ctxFor(OWNER);

    // Exceed MAX_CONTAINER_MASS_ITEMS (4096) in a single target container.
    for (let i = 0; i < 4097; i++) {
      db.inventoryItem.rows.push({
        id: `overflow-item-${i}`,
        characterId: "",
        definitionId: "bolt",
        containerId: "crate-1",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 0,
      });
    }
    expect(() =>
      engageTractorBeam(ctx, {
        targetKind: "cargo_crate",
        targetId: "crate-1",
        expectedRevision: 0n,
        operationId: "op-mass-overflow",
      }),
    ).toThrow(/item scan limit exceeded/);

    // Replace with a container nesting cycle (crate-1 -> item-cyc -> cyc-c -> item-cyc-2 -> crate-1).
    db.inventoryItem.rows.length = 0;
    db.inventoryItem.insert({
      id: "item-cyc-1",
      characterId: "",
      definitionId: "pack",
      containerId: "crate-1",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryContainer.insert({
      id: "cyc-container",
      characterId: "",
      parentItemId: "item-cyc-1",
      kind: "grid",
      name: "Cycle",
      width: 2,
      height: 2,
      maxMassKg: 10,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 4.5,
      localY: 2.5,
      carried: false,
    });
    db.inventoryItem.insert({
      id: "item-cyc-2",
      characterId: "",
      definitionId: "pack",
      containerId: "cyc-container",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryContainer.id.update({
      ...db.inventoryContainer.id.find("crate-1"),
      parentItemId: "item-cyc-2",
    });

    expect(() =>
      engageTractorBeam(ctx, {
        targetKind: "cargo_crate",
        targetId: "crate-1",
        expectedRevision: 0n,
        operationId: "op-mass-cycle",
      }),
    ).toThrow(/cycle detected/);
  });

  it("advances held targets authoritatively with stepTractorPull, scales by mass, and is idempotent per tick", () => {
    const { db, ctxFor, setNow } = makeFixture();
    const ctx = ctxFor(OWNER);

    engageTractorBeam(ctx, {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-pull-engage",
    });
    updateTractorTarget(ctx, {
      holdX: 8.5,
      holdY: 2.5,
      holdZ: 0,
      holdRotation: 0,
      expectedRevision: 1n,
      operationId: "op-pull-target",
    });

    const initialX = db.inventoryContainer.id.find("crate-1").localX;
    expect(initialX).toBeCloseTo(4.5, 6);

    // Same-timestamp tick does not move (idempotent).
    stepTractorBeams(ctx);
    expect(db.inventoryContainer.id.find("crate-1").localX).toBeCloseTo(4.5, 6);

    // Advance one 50 ms tick -> crate moves toward 8.5, scope syncs, shipCargoContainer revision stays 1n.
    setNow(2_050_000n);
    stepTractorBeams(ctx);
    const afterOneTick = db.inventoryContainer.id.find("crate-1").localX;
    expect(afterOneTick).toBeGreaterThan(4.5);
    expect(afterOneTick).toBeLessThan(8.5);
    expect(
      db.inventoryContainerScope.containerId.find("crate-1").accessX,
    ).toBeCloseTo(afterOneTick, 6);
    expect(db.shipCargoContainer.id.find("crate-1").revision).toBe(1n);

    // Calling stepTractorBeams again at the same timestamp is idempotent.
    stepTractorBeams(ctx);
    expect(db.inventoryContainer.id.find("crate-1").localX).toBeCloseTo(
      afterOneTick,
      6,
    );

    // Advance 60 more 50 ms ticks (3 s total) -> converges cleanly onto holdX = 8.5.
    for (let i = 2; i <= 62; i++) {
      setNow(2_000_000n + BigInt(i) * 50_000n);
      stepTractorBeams(ctx);
    }
    expect(db.inventoryContainer.id.find("crate-1").localX).toBeCloseTo(8.5, 2);
    expect(db.tractorBeamLink.characterId.find("char-owner")?.active).toBe(
      true,
    );

    // Compare mass scaling: a heavy crate moves less in the first 50 ms than a light crate.
    const lightDelta = afterOneTick - 4.5;
    db.shipCargoContainer.insert({
      id: "crate-heavy",
      shipId: "ship-1",
      deckId: "deck-1",
      sizeClass: "cargo-crate-small",
      x: 4,
      y: 6,
      quarterTurns: 0,
      label: "Heavy Crate",
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: "crate-heavy",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Heavy Crate",
      width: 4,
      height: 2,
      maxMassKg: 2000,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 4.5,
      localY: 6.5,
      carried: false,
    });
    db.inventoryItem.insert({
      id: "heavy-load",
      characterId: "",
      definitionId: "ore",
      containerId: "crate-heavy",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1400,
    });
    setNow(5_000_000n);
    engageTractorBeam(ctxFor(CREW), {
      targetKind: "cargo_crate",
      targetId: "crate-heavy",
      expectedRevision: 0n,
      operationId: "op-heavy-engage",
    });
    updateTractorTarget(ctxFor(CREW), {
      holdX: 8.5,
      holdY: 6.5,
      holdZ: 0,
      holdRotation: 0,
      expectedRevision: 1n,
      operationId: "op-heavy-target",
    });
    setNow(5_050_000n);
    stepTractorBeams(ctxFor(CREW));
    const heavyDelta =
      db.inventoryContainer.id.find("crate-heavy").localX - 4.5;
    expect(heavyDelta).toBeGreaterThan(0);
    expect(heavyDelta).toBeLessThan(lightDelta);
  });

  it("does not pull a pile through a hull", () => {
    const { db, ctxFor } = makeFixture();
    db.constructionInstance.insert({
      id: "between",
      revision: 1n,
      documentJson: JSON.stringify({
        prefab: { document: WREN_R2, catalog: "ship-components-v1@1" },
      }),
    });
    db.shipWorldMotion.insert({
      systemId: "sys-1",
      cellX: 0n,
      cellY: 0n,
      x: 100,
      y: 100,
      heading: 0,
      shipId: "between",
      vx: 0,
      vy: 0,
      omega: 0,
    });
    const at = { systemId: "sys-1", y: 100 };
    db.evaBody.insert({ ...at, characterId: "char-owner", x: 94.5 });
    db.evaSuit.insert({
      characterId: "char-owner",
      owner: OWNER,
      powerJ: 10,
      revision: 1n,
    });
    db.salvageContainer.insert({
      ...at,
      id: "pile",
      kind: "scrap",
      sourceId: "",
      sourceName: "Scrap",
      shipId: "",
      deckId: "",
      x: 105.5,
      containerId: "pile-c",
      expiresMicros: 99_000_000_000n,
      revision: 1n,
    });
    const engage = (operationId: string) =>
      engageTractorBeam(ctxFor(OWNER), {
        targetKind: "salvage_container",
        targetId: "pile",
        expectedRevision: 0n,
        operationId,
      });
    expect(() => engage("through")).toThrow("A hull is in the way");
    db.shipWorldMotion.shipId.delete("between");
    engage("free");
    expect(db.tractorBeamLink.characterId.find("char-owner").active).toBe(true);
  });

  it("pulls EVA salvage containers updating spatial cells, and stops/releases on obstacle collision or power drop", () => {
    const { db, ctxFor, setNow } = makeFixture();

    // Put char-owner in EVA with suit power and a space wreck nearby.
    db.evaBody.insert({
      characterId: "char-owner",
      systemId: "sys-1",
      x: 100,
      y: 100,
    });
    db.evaSuit.insert({
      characterId: "char-owner",
      owner: OWNER,
      powerJ: 10,
      revision: 1n,
    });
    db.salvageContainer.insert({
      id: "wreck-eva-1",
      kind: "ship_wreck",
      sourceId: "ship-dead",
      sourceName: "Dead Ship Wreck",
      systemId: "sys-1",
      shipId: "",
      deckId: "",
      x: 106,
      y: 100,
      cellX: 0n,
      cellY: 0n,
      containerId: "wreck-c1",
      expiresMicros: 99_000_000_000n,
      revision: 1n,
    });
    db.inventoryContainer.insert({
      id: "wreck-c1",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Dead Ship Wreck",
      width: 8,
      height: 8,
      maxMassKg: 2000,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "",
      localX: 106,
      localY: 100,
      carried: false,
    });

    const ctx = ctxFor(OWNER);
    engageTractorBeam(ctx, {
      targetKind: "salvage_container",
      targetId: "wreck-eva-1",
      expectedRevision: 0n,
      operationId: "op-eva-engage",
    });
    updateTractorTarget(ctx, {
      holdX: 102,
      holdY: 100,
      holdZ: 0,
      holdRotation: 0,
      expectedRevision: 1n,
      operationId: "op-eva-pull",
    });

    // Step 250 ms: wreck moves toward x = 102, suit power drains by 4 * 0.25 = 1 J.
    setNow(2_250_000n);
    stepTractorBeams(ctx);
    const wreckAfter = db.salvageContainer.id.find("wreck-eva-1");
    expect(wreckAfter.x).toBeLessThan(106);
    expect(wreckAfter.x).toBeGreaterThan(102);
    // Its contents are the same, so it can still be looted.
    expect(wreckAfter.revision).toBe(1n);
    expect(db.inventoryContainer.id.find("wreck-c1").localX).toBeCloseTo(
      wreckAfter.x,
      6,
    );
    expect(db.evaSuit.characterId.find("char-owner").powerJ).toBeCloseTo(9, 6);

    // Place a celestial body ahead of the wreck (at x = 102, radius = 1 -> 2 m clearance zone [100, 104])
    // -> stops before entering clearance zone and releases link.
    db.systemBody.insert({
      id: "asteroid-1",
      systemId: "sys-1",
      radius: 1.0,
    });
    db.bodyWorldMotion.insert({
      bodyId: "asteroid-1",
      systemId: "sys-1",
      x: 102.0,
      y: 100,
    });
    const xBeforeBlock = wreckAfter.x;
    expect(Math.hypot(xBeforeBlock - 102.0, 0)).toBeGreaterThan(2.0);
    for (let i = 1; i <= 20; i++) {
      setNow(2_250_000n + BigInt(i) * 50_000n);
      stepTractorBeams(ctx);
      if (!db.tractorBeamLink.characterId.find("char-owner")) break;
    }
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();
    expect(db.tractorBeamMotion.characterId.find("char-owner")).toBeUndefined();
    // Never entered the body radius + 1 m clearance zone.
    const wreckStopped = db.salvageContainer.id.find("wreck-eva-1");
    expect(wreckStopped.x).toBeLessThanOrEqual(xBeforeBlock);
    expect(
      Math.hypot(wreckStopped.x - 102.0, wreckStopped.y - 100),
    ).toBeGreaterThanOrEqual(2.0 - 1e-6);

    // Drain suit power to 0 -> engaging fails closed with SenderError.
    db.bodyWorldMotion.bodyId.delete("asteroid-1");
    db.evaSuit.characterId.update({
      ...db.evaSuit.characterId.find("char-owner"),
      powerJ: 0,
    });
    expect(() =>
      engageTractorBeam(ctx, {
        targetKind: "salvage_container",
        targetId: "wreck-eva-1",
        expectedRevision: 0n,
        operationId: "op-no-power",
      }),
    ).toThrow(/Insufficient power/);

    // Small power (0.5 J) allows engage, then drains to 0 during pull and auto-releases.
    db.evaSuit.characterId.update({
      ...db.evaSuit.characterId.find("char-owner"),
      powerJ: 0.5,
    });
    setNow(5_000_000n);
    engageTractorBeam(ctx, {
      targetKind: "salvage_container",
      targetId: "wreck-eva-1",
      expectedRevision: 0n,
      operationId: "op-low-power",
    });
    setNow(5_250_000n); // 0.25 s * 4 J/s = 1.0 J drain > 0.5 J remaining
    stepTractorBeams(ctx);
    expect(db.evaSuit.characterId.find("char-owner").powerJ).toBe(0);
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();
  });

  it("stops and releases cargo crate pull on collision with another crate on deck", () => {
    const { db, ctxFor, setNow } = makeFixture();
    const ctx = ctxFor(OWNER);

    // Blocking crate right next to crate-1 at x = 6.5, y = 2.5.
    db.shipCargoContainer.insert({
      id: "crate-blocker",
      shipId: "ship-1",
      deckId: "deck-1",
      sizeClass: "cargo-crate-small",
      x: 6,
      y: 2,
      quarterTurns: 0,
      label: "Blocker",
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: "crate-blocker",
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Blocker",
      width: 4,
      height: 2,
      maxMassKg: 250,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship-1",
      localX: 6.5,
      localY: 2.5,
      carried: false,
    });

    engageTractorBeam(ctx, {
      targetKind: "cargo_crate",
      targetId: "crate-1",
      expectedRevision: 0n,
      operationId: "op-col-engage",
    });
    updateTractorTarget(ctx, {
      holdX: 7.5,
      holdY: 2.5,
      holdZ: 0,
      holdRotation: 0,
      expectedRevision: 1n,
      operationId: "op-col-target",
    });

    for (let i = 1; i <= 20; i++) {
      setNow(2_000_000n + BigInt(i) * 50_000n);
      stepTractorBeams(ctx);
      if (!db.tractorBeamLink.characterId.find("char-owner")) break;
    }

    // Stopped before overlapping blocker and released cleanly.
    expect(db.tractorBeamLink.characterId.find("char-owner")).toBeUndefined();
    const finalX = db.inventoryContainer.id.find("crate-1").localX;
    expect(finalX).toBeLessThanOrEqual(5.5 + 1e-6);
  });
});
