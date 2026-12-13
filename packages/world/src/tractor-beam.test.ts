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
import {
  engageTractorBeam,
  ownTractorBeamLinks,
  releaseTractorBeam,
  snapTractorCargoToGrid,
  stepTractorBeams,
  updateTractorTarget,
  visibleTractorBeamLinks,
} from "./tractor-beam";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  tractorBeamLink: "characterId",
  tractorBeamReceipt: "key",
  characterVitals: "characterId",
  evaBody: "characterId",
  constructionLocation: "characterId",
  worldAdmission: "characterId",
  shipWorldMotion: "shipId",
  inventoryContainerScope: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  storageBinding: "containerId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  constructionFlightBinding: "shipId",
  constructionFlightDirty: "shipId",
  constructionTraversal: "characterId",
  constructionStairWalk: "characterId",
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
    timestamp: { microsSinceUnixEpoch: now },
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
      y: 3,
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
});
