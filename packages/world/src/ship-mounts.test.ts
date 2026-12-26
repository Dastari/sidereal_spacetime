import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);

const access = vi.hoisted(() => ({ crew: new Set<string>() }));
vi.mock("./construction-passenger-access", () => ({
  acceptedPassengerAccess: (_ctx: unknown, id: string) => ({
    readInterior: access.crew.has(id),
  }),
}));
// A guest who is not crew: "ship-crew-access.test.ts".
vi.mock("./ship-crew-access", () => ({
  isShipCrew: (_ctx: unknown, actor: { id: string }) =>
    access.crew.has(actor.id),
}));

import {
  installMountFrame,
  ownShipMountSlots,
  persistedMountSlotsOf,
  socketShipComponent,
  unsocketShipComponent,
} from "./ship-mounts";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabShipSystems } from "@sidereal/sim/prefab-ship-systems";
import { lifecycleEvents, lifecycleTestTables } from "./lifecycle-test-tables";

function mockTable(indexes: Record<string, string> = {}, primary = "id") {
  const rows: any[] = [];
  const same = (a: any, b: any) => (a?.isEqual ? a.isEqual(b) : a === b);
  const result: any = {
    rows,
    count: () => BigInt(rows.length),
    iter: () => rows.values(),
    insert: (r: any) => {
      if (rows.some((x) => same(x[primary], r[primary])))
        throw Error("duplicate primary key " + r[primary]);
      rows.push({ ...r });
      return r;
    },
    delete: (r: any) => {
      const i = rows.findIndex((x) => same(x[primary], r[primary]));
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
  };
  result[primary] = {
    find: (id: any) => rows.find((r) => same(r[primary], id)),
    update: (r: any) => {
      const i = rows.findIndex((x) => same(x[primary], r[primary]));
      if (i < 0) throw Error("missing " + r[primary]);
      rows[i] = { ...r };
    },
    delete: (id: any) => {
      const i = rows.findIndex((x) => same(x[primary], id));
      if (i >= 0) rows.splice(i, 1);
    },
  };
  for (const [name, column] of Object.entries(indexes)) {
    result[name] = {
      filter: (v: any) => rows.filter((r) => same(r[column], v)),
      find: (v: any) => rows.find((r) => same(r[column], v)),
    };
  }
  return result;
}

function fixture() {
  access.crew.clear();
  const alice = Identity.fromString("a".repeat(64));
  const bob = Identity.fromString("b".repeat(64));
  const guest = Identity.fromString("c".repeat(64));

  const db: any = {
    authSession: mockTable({ by_owner: "owner" }, "connectionId"),
    retiredIdentity: mockTable({}, "source"),
    componentCatalogSnapshot: mockTable({}, "pin"),
    ship: mockTable({ by_owner: "owner" }),
    constructionInstance: mockTable({ by_owner: "owner" }),
    constructionDeck: mockTable({ by_instance: "instanceId" }),
    character: mockTable({ by_owner: "owner", by_ship: "shipId" }),
    characterVitals: mockTable({}, "characterId"),
    constructionLocation: mockTable(
      { by_instance: "instanceId" },
      "characterId",
    ),
    constructionPassengerVisit: mockTable({ by_ship: "shipId" }, "characterId"),
    evaBody: mockTable({}, "characterId"),
    shipWorldMotion: mockTable({}, "shipId"),
    constructionFlightBinding: mockTable({}, "shipId"),
    constructionFlightDirty: mockTable({ by_revision: "revision" }, "shipId"),
    shipSystemsDirty: mockTable({ by_revision: "revision" }, "shipId"),
    inventoryState: mockTable({}, "characterId"),
    inventoryItem: mockTable({ by_character: "characterId" }),
    inventoryContainer: mockTable({
      by_character: "characterId",
      by_ship: "shipId",
    }),
    inventoryHotbar: mockTable({ by_character: "characterId" }),
    inventoryContainerScope: mockTable(
      { by_root: "rootContainerId" },
      "containerId",
    ),
    inventoryItemMembership: mockTable(
      { by_root: "rootContainerId", by_container: "containerId" },
      "itemId",
    ),
    inventoryItemPin: mockTable({}, "itemId"),
    contentDefinition: mockTable({}, "definitionRef"),
    contentDefinitionHead: mockTable({}, "definitionKey"),
    shipMountSlot: mockTable(
      { by_ship: "shipId", by_item: "socketedItemId" },
      "key",
    ),
    shipMountReceipt: mockTable({ by_actor: "actorId" }, "key"),
    ...lifecycleTestTables(),
  };

  db.authSession.insert({
    connectionId: "conn-alice",
    owner: alice,
    kind: "development",
    game: true,
    expiresMicros: 999_999_999n,
  });
  db.authSession.insert({
    connectionId: "conn-bob",
    owner: bob,
    kind: "development",
    game: true,
    expiresMicros: 999_999_999n,
  });
  db.authSession.insert({
    connectionId: "conn-guest",
    owner: guest,
    kind: "development",
    game: true,
    expiresMicros: 999_999_999n,
  });

  db.ship.insert({
    id: "ship-a",
    owner: alice,
    name: "Wren A",
    revision: 1n,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });
  db.constructionFlightBinding.insert({ shipId: "ship-a", revision: 1n });
  db.constructionDeck.insert({
    id: "deck-a-0",
    instanceId: "ship-a",
    sourceDeckId: "deck-0",
  });
  db.character.insert({
    id: "char-alice",
    owner: alice,
    name: "Alice",
    shipId: "ship-a",
    localX: 0,
    localY: 0,
    connected: true,
  });
  db.inventoryState.insert({
    characterId: "char-alice",
    revision: 1n,
    kitGranted: true,
  });

  // Personal carried backpack & ship cargo crate.
  db.inventoryContainer.insert({
    id: "cont-pockets",
    characterId: "char-alice",
    parentItemId: "",
    kind: "grid",
    name: "Pockets",
    width: 4,
    height: 4,
    maxMassKg: 20,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "ship-a",
    localX: 0,
    localY: 0,
    carried: true,
  });
  db.inventoryContainer.insert({
    id: "cont-ship-crate",
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Engineering Locker",
    width: 8,
    height: 8,
    maxMassKg: 5000,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "ship-a",
    localX: 1,
    localY: 1,
    carried: false,
  });
  db.inventoryContainerScope.insert({
    containerId: "cont-ship-crate",
    rootContainerId: "cont-ship-crate",
    revision: 1n,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: "ship-a",
    deckId: "deck-a-0",
    placedObjectId: "crate-1",
    instanceRevision: 1n,
    definitionRevision: "v1",
    accessX: 1,
    accessY: 1,
    accessZ: 0,
    lifecycle: "active",
  });

  // Physical items with stable UUIDs.
  db.inventoryItem.insert({
    id: "item-uuid-cell-1",
    characterId: "char-alice",
    definitionId: "power-cell",
    containerId: "cont-pockets",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  db.inventoryItemMembership.insert({
    itemId: "item-uuid-cell-1",
    revision: 1n,
    containerId: "cont-pockets",
    rootContainerId: "cont-pockets",
    rootCharacterId: "char-alice",
  });
  db.inventoryHotbar.insert({
    id: "char-alice:0",
    characterId: "char-alice",
    slot: 0,
    itemId: "item-uuid-cell-1",
  });

  db.inventoryItem.insert({
    id: "item-uuid-pistol-1",
    characterId: "char-alice",
    definitionId: "compact-pistol",
    containerId: "cont-pockets",
    equipmentSlot: "",
    x: 2,
    y: 0,
    rotated: false,
    quantity: 1,
  });

  db.inventoryItem.insert({
    id: "item-uuid-reactor-lg",
    characterId: "",
    definitionId: "reactor.lg",
    containerId: "cont-ship-crate",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  db.inventoryItemMembership.insert({
    itemId: "item-uuid-reactor-lg",
    revision: 1n,
    containerId: "cont-ship-crate",
    rootContainerId: "cont-ship-crate",
    rootCharacterId: "",
  });

  // Bob owns ship-b and tries unauthorized access.
  db.ship.insert({ id: "ship-b", owner: bob, name: "Wren B", revision: 1n });
  db.character.insert({
    id: "char-bob",
    owner: bob,
    name: "Bob",
    shipId: "ship-b",
    localX: 0,
    localY: 0,
    connected: true,
  });

  // Guest aboard ship-a as admitted passenger.
  db.character.insert({
    id: "char-guest",
    owner: guest,
    name: "Guest",
    shipId: "ship-a",
    localX: 0,
    localY: 0,
    connected: true,
  });
  db.constructionPassengerVisit.insert({
    characterId: "char-guest",
    shipId: "ship-a",
    visitId: "visit-1",
  });

  const ctxAs = (sender: Identity) =>
    ({
      db,
      sender,
      timestamp: { microsSinceUnixEpoch: 50_000_000n },
    }) as any;

  return { db, alice, bob, guest, ctxAs };
}

test("installMountFrame -> socketShipComponent -> unsocketShipComponent preserves exact item UUID, marks dirty, and logs lifecycle", () => {
  const { db, alice, ctxAs } = fixture();
  const ctx = ctxAs(alice);

  // 1. Install mount frame.
  installMountFrame(ctx, {
    shipId: "ship-a",
    mountId: "aux-bat-1",
    deckId: "deck-a-0",
    frameKind: "interior.sm",
    expectedRevision: 0n,
    operationId: "op-frame-1",
  });
  const slot1 = db.shipMountSlot.key.find("ship-a/aux-bat-1");
  expect(slot1).toMatchObject({
    shipId: "ship-a",
    mountId: "aux-bat-1",
    deckId: "deck-a-0",
    frameKind: "interior.sm",
    socketedItemId: "",
    componentDefinitionId: "",
    revision: 1n,
  });

  // Replay is an idempotent no-op; reusing operationId with different payload throws.
  installMountFrame(ctx, {
    shipId: "ship-a",
    mountId: "aux-bat-1",
    deckId: "deck-a-0",
    frameKind: "interior.sm",
    expectedRevision: 0n,
    operationId: "op-frame-1",
  });
  expect(db.shipMountSlot.key.find("ship-a/aux-bat-1").revision).toBe(1n);
  expect(() =>
    installMountFrame(ctx, {
      shipId: "ship-a",
      mountId: "aux-bat-1",
      deckId: "deck-a-0",
      frameKind: "interior.md",
      expectedRevision: 0n,
      operationId: "op-frame-1",
    }),
  ).toThrow(/Operation ID reused/);

  // Clear dirty markers so we verify socketing marks both dirty.
  db.constructionFlightDirty.shipId.delete("ship-a");
  db.shipSystemsDirty.shipId.delete("ship-a");

  // 2. Socket physical power-cell UUID into mount frame.
  socketShipComponent(ctx, {
    shipId: "ship-a",
    mountId: "aux-bat-1",
    itemId: "item-uuid-cell-1",
    expectedRevision: 1n,
    operationId: "op-socket-1",
  });

  const slot2 = db.shipMountSlot.key.find("ship-a/aux-bat-1");
  expect(slot2.socketedItemId).toBe("item-uuid-cell-1");
  expect(slot2.componentDefinitionId).toBe("battery.sm");
  expect(slot2.revision).toBe(2n);

  // Physical item row kept its exact UUID, detached from container & membership & hotbar.
  const detachedItem = db.inventoryItem.id.find("item-uuid-cell-1");
  expect(detachedItem).toMatchObject({
    id: "item-uuid-cell-1",
    definitionId: "power-cell",
    containerId: "",
    characterId: "",
  });
  expect(
    db.inventoryItemMembership.itemId.find("item-uuid-cell-1"),
  ).toBeUndefined();
  expect(db.inventoryHotbar.id.find("char-alice:0").itemId).toBe("");
  expect(db.constructionFlightDirty.shipId.find("ship-a")).toBeTruthy();
  expect(db.shipSystemsDirty.shipId.find("ship-a")).toBeTruthy();

  const eventsAfterSocket = lifecycleEvents(db);
  const socketEvt = eventsAfterSocket.find(
    (e) =>
      e.objectId === "item-uuid-cell-1" &&
      e.kind === "object.updated" &&
      JSON.parse(e.payloadJson).action === "mount.socketed",
  );
  expect(socketEvt).toBeTruthy();

  // Replay of socketShipComponent is an idempotent no-op.
  socketShipComponent(ctx, {
    shipId: "ship-a",
    mountId: "aux-bat-1",
    itemId: "item-uuid-cell-1",
    expectedRevision: 1n,
    operationId: "op-socket-1",
  });
  expect(db.shipMountSlot.key.find("ship-a/aux-bat-1").revision).toBe(2n);

  // Clear dirty markers before unsocketing.
  db.constructionFlightDirty.shipId.delete("ship-a");
  db.shipSystemsDirty.shipId.delete("ship-a");

  // 3. Unsocket the exact preserved UUID into ship engineering locker.
  unsocketShipComponent(ctx, {
    shipId: "ship-a",
    mountId: "aux-bat-1",
    targetContainerId: "cont-ship-crate",
    expectedRevision: 2n,
    operationId: "op-unsocket-1",
  });

  const slot3 = db.shipMountSlot.key.find("ship-a/aux-bat-1");
  expect(slot3.socketedItemId).toBe("");
  expect(slot3.componentDefinitionId).toBe("");
  expect(slot3.revision).toBe(3n);

  const restoredItem = db.inventoryItem.id.find("item-uuid-cell-1");
  expect(restoredItem.id).toBe("item-uuid-cell-1");
  expect(restoredItem.containerId).toBe("cont-ship-crate");
  expect(
    db.inventoryItemMembership.itemId.find("item-uuid-cell-1"),
  ).toMatchObject({
    itemId: "item-uuid-cell-1",
    containerId: "cont-ship-crate",
    rootContainerId: "cont-ship-crate",
  });
  expect(db.constructionFlightDirty.shipId.find("ship-a")).toBeTruthy();
  expect(db.shipSystemsDirty.shipId.find("ship-a")).toBeTruthy();

  const unsocketEvt = lifecycleEvents(db).find(
    (e) =>
      e.objectId === "item-uuid-cell-1" &&
      e.kind === "object.updated" &&
      JSON.parse(e.payloadJson).action === "mount.unsocketed",
  );
  expect(unsocketEvt).toBeTruthy();
});

test("rejects incompatible items, oversized components, CAS conflicts, and unauthorized actors", () => {
  const { alice, bob, ctxAs } = fixture();
  const aliceCtx = ctxAs(alice);
  const bobCtx = ctxAs(bob);

  // Stranger cannot install a mount frame on Alice's ship.
  expect(() =>
    installMountFrame(bobCtx, {
      shipId: "ship-a",
      mountId: "m-1",
      deckId: "deck-a-0",
      frameKind: "interior.sm",
      expectedRevision: 0n,
      operationId: "bob-op-1",
    }),
  ).toThrow(/Ship ownership required/);

  // Invalid deck rejected.
  expect(() =>
    installMountFrame(aliceCtx, {
      shipId: "ship-a",
      mountId: "m-1",
      deckId: "deck-99",
      frameKind: "interior.sm",
      expectedRevision: 0n,
      operationId: "alice-bad-deck",
    }),
  ).toThrow(/does not exist/);

  installMountFrame(aliceCtx, {
    shipId: "ship-a",
    mountId: "m-1",
    deckId: "deck-a-0",
    frameKind: "interior.sm",
    expectedRevision: 0n,
    operationId: "alice-frame-1",
  });

  // Non-mountable pistol rejected.
  expect(() =>
    socketShipComponent(aliceCtx, {
      shipId: "ship-a",
      mountId: "m-1",
      itemId: "item-uuid-pistol-1",
      expectedRevision: 1n,
      operationId: "alice-pistol",
    }),
  ).toThrow(/Not a part of a ship/);

  // Oversized LG reactor rejected in SM frame.
  expect(() =>
    socketShipComponent(aliceCtx, {
      shipId: "ship-a",
      mountId: "m-1",
      itemId: "item-uuid-reactor-lg",
      expectedRevision: 1n,
      operationId: "alice-oversize",
    }),
  ).toThrow(/Too large/);

  // CAS mismatch rejected.
  expect(() =>
    socketShipComponent(aliceCtx, {
      shipId: "ship-a",
      mountId: "m-1",
      itemId: "item-uuid-cell-1",
      expectedRevision: 99n,
      operationId: "alice-cas-bad",
    }),
  ).toThrow(/revision conflict/);
});

test("ownShipMountSlots view filters strictly to owned and admitted ships with auth.canReadGame", () => {
  const { db, alice, bob, guest, ctxAs } = fixture();
  installMountFrame(ctxAs(alice), {
    shipId: "ship-a",
    mountId: "m-view",
    deckId: "deck-a-0",
    frameKind: "roof.fixed.sm",
    expectedRevision: 0n,
    operationId: "op-view-1",
  });

  // Owner sees it.
  expect(ownShipMountSlots(ctxAs(alice))).toHaveLength(1);
  // Stranger Bob gets none.
  expect(ownShipMountSlots(ctxAs(bob))).toHaveLength(0);
  // Unadmitted guest gets none; admitted crew see it.
  expect(ownShipMountSlots(ctxAs(guest))).toHaveLength(0);
  access.crew.add("char-guest");
  expect(ownShipMountSlots(ctxAs(guest))).toHaveLength(1);

  // Unauthenticated principal gets none.
  const unauth = Identity.fromString("f".repeat(64));
  expect(ownShipMountSlots(ctxAs(unauth))).toHaveLength(0);
  expect(db.shipMountSlot.rows).toHaveLength(1);
});

test("persisted socketed mount slot contributes component stats to compilePrefabShipSystems", () => {
  const { db, alice, ctxAs } = fixture();
  const ctx = ctxAs(alice);
  const wren = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog().revision;

  const baseline = compilePrefabShipSystems(wren, catalog);

  installMountFrame(ctx, {
    shipId: "ship-a",
    mountId: "extra-bat",
    deckId: "deck-a-0",
    frameKind: "interior.sm",
    expectedRevision: 0n,
    operationId: "op-comp-frame",
  });
  socketShipComponent(ctx, {
    shipId: "ship-a",
    mountId: "extra-bat",
    itemId: "item-uuid-cell-1",
    expectedRevision: 1n,
    operationId: "op-comp-socket",
  });

  const withMount = compilePrefabShipSystems(wren, catalog, [], {
    mountSlots: persistedMountSlotsOf(db, "ship-a"),
  });
  expect(withMount.report.power.storageKwh).toBeGreaterThan(
    baseline.report.power.storageKwh,
  );
  expect(withMount.inputHash).not.toBe(baseline.inputHash);

  unsocketShipComponent(ctx, {
    shipId: "ship-a",
    mountId: "extra-bat",
    targetContainerId: "cont-ship-crate",
    expectedRevision: 2n,
    operationId: "op-comp-unsocket",
  });

  const afterUnsocket = compilePrefabShipSystems(wren, catalog, [], {
    mountSlots: persistedMountSlotsOf(db, "ship-a"),
  });
  expect(afterUnsocket.report.power.storageKwh).toBe(
    baseline.report.power.storageKwh,
  );
});

test("drive slots refuse side guns and hull.gun slots enforce whole-tile and barrel clearance (#1056)", () => {
  const { db, alice, ctxAs } = fixture();
  const ctx = ctxAs(alice);
  const catalog = defaultPrefabComponentCatalog().revision;
  const base = prefabById("rj.m.marauder-plan")!;
  const doc = {
    ...base,
    mounts: [
      ...base.mounts,
      {
        id: "side-ok",
        component: "side-cannon.lg",
        attach: "face" as const,
        at: [11.5, -6] as [number, number],
        normal: "starboard" as const,
      },
      {
        id: "side-half",
        component: "side-cannon.lg",
        attach: "face" as const,
        at: [12, -6] as [number, number],
        normal: "starboard" as const,
      },
      {
        id: "side-blocked",
        component: "side-cannon.lg",
        attach: "face" as const,
        at: [2.5, -6] as [number, number],
        normal: "starboard" as const,
      },
    ],
  };
  db.constructionInstance.insert({
    id: "ship-a",
    owner: alice,
    blueprintId: "player:ship",
    revision: 1n,
    documentJson: JSON.stringify({ prefab: { document: doc, catalog } }),
  });

  db.inventoryItem.insert({
    id: "item-side-gun",
    characterId: "",
    definitionId: "side-cannon.lg",
    containerId: "cont-ship-crate",
    equipmentSlot: "",
    x: 4,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  db.inventoryItemMembership.insert({
    itemId: "item-side-gun",
    revision: 1n,
    containerId: "cont-ship-crate",
    rootContainerId: "cont-ship-crate",
    rootCharacterId: "",
  });

  // A frame never takes the place of a part in the ship's plan: the part would be gone.
  for (const { id } of doc.mounts)
    expect(() =>
      installMountFrame(ctx, {
        shipId: "ship-a",
        mountId: id,
        deckId: "deck-a-0",
        frameKind: "hull.gun.lg",
        expectedRevision: 0n,
        operationId: "op-over-" + id,
      }),
    ).toThrow(/already stands here/);
  expect(db.shipMountSlot.rows).toEqual([]);
  /** Frames from before that rule still take parts. */
  const frame = (mountId: string, frameKind: string) =>
    db.shipMountSlot.insert({
      key: "ship-a/" + mountId,
      shipId: "ship-a",
      mountId,
      deckId: "deck-a-0",
      frameKind,
      socketedItemId: "",
      componentDefinitionId: "",
      installedMicros: 0n,
      revision: 1n,
    });

  // 1. Drive slot (hull.face.lg) refuses a side gun with a clear reason.
  frame("drive-slot", "hull.face.lg");
  expect(() =>
    socketShipComponent(ctx, {
      shipId: "ship-a",
      mountId: "drive-slot",
      itemId: "item-side-gun",
      expectedRevision: 1n,
      operationId: "op-1056-drive-gun",
    }),
  ).toThrow(/This slot is for a drive/);

  // 2. hull.gun.lg rejects half-tile placement (mount.face-grid).
  frame("side-half", "hull.gun.lg");
  expect(() =>
    socketShipComponent(ctx, {
      shipId: "ship-a",
      mountId: "side-half",
      itemId: "item-side-gun",
      expectedRevision: 1n,
      operationId: "op-1056-half-gun",
    }),
  ).toThrow(/whole tiles/);

  // 3. hull.gun.lg rejects barrels pointing into the hull (mount.barrels).
  frame("side-blocked", "hull.gun.lg");
  expect(() =>
    socketShipComponent(ctx, {
      shipId: "ship-a",
      mountId: "side-blocked",
      itemId: "item-side-gun",
      expectedRevision: 1n,
      operationId: "op-1056-blocked-gun",
    }),
  ).toThrow(/points into the hull/);

  // 4. hull.gun.lg accepts a valid whole-tile, clear side-gun placement.
  frame("side-ok", "hull.gun.lg");
  socketShipComponent(ctx, {
    shipId: "ship-a",
    mountId: "side-ok",
    itemId: "item-side-gun",
    expectedRevision: 1n,
    operationId: "op-1056-ok-gun",
  });
  expect(
    db.shipMountSlot.key.find("ship-a/side-ok").componentDefinitionId,
  ).toBe("side-cannon.lg");
});
