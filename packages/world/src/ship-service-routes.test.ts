import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});

const access = vi.hoisted(() => ({ crew: new Set<string>() }));
vi.mock("./construction-passenger-access", () => ({
  acceptedPassengerAccess: (_ctx: unknown, id: string) => ({
    readInterior: access.crew.has(id),
  }),
}));

import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  editShipServiceFeedthrough,
  editShipServiceRoute,
  ownShipServiceFeedthroughs,
  ownShipServiceRoutes,
  repairShipServiceRoute,
  severRoutesAtWorldCell,
} from "./ship-service-routes";
import { applyShipVoxelDamage, repairShipVoxel } from "./ship-voxel-damage";
import { compileShipSystemsFor, stepShipSystems } from "./ship-systems";
import {
  currentShipPower,
  installPrefabPower,
  powerSupplyOf,
  stepShipPower,
} from "./ship-power";
import { lifecycleTestTables } from "./lifecycle-test-tables";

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
      filter: (v: any) =>
        name === "by_revision"
          ? [...rows].sort((a, b) =>
              a.revision < b.revision ? -1 : a.revision > b.revision ? 1 : 0,
            )
          : rows.filter((r) => same(r[column], v)),
      find: (v: any) => rows.find((r) => same(r[column], v)),
    };
  }
  return result;
}

function fixture() {
  access.crew.clear();
  let uuid = 0;
  const alice = Identity.fromString("a".repeat(64));
  const bob = Identity.fromString("b".repeat(64));
  const guest = Identity.fromString("c".repeat(64));
  const wren = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog().revision;

  const db: any = {
    authSession: mockTable({ by_owner: "owner" }, "connectionId"),
    retiredIdentity: mockTable({}, "source"),
    componentCatalogSnapshot: mockTable({}, "pin"),
    ship: mockTable({ by_owner: "owner" }),
    constructionInstance: mockTable({ by_owner: "owner" }),
    constructionDeck: mockTable({ by_instance: "instanceId" }),
    gameShipAccess: mockTable({}, "shipId"),
    character: mockTable({ by_owner: "owner", by_ship: "shipId" }),
    input: mockTable({}, "characterId"),
    characterVitals: mockTable({}, "characterId"),
    constructionLocation: mockTable(
      { by_instance: "instanceId" },
      "characterId",
    ),
    constructionPassengerVisit: mockTable({ by_ship: "shipId" }, "characterId"),
    evaBody: mockTable({}, "characterId"),
    shipWorldMotion: mockTable({ by_system: "systemId" }, "shipId"),
    constructionFlightBinding: mockTable({}, "shipId"),
    constructionFlightDirty: mockTable({ by_revision: "revision" }, "shipId"),
    shipComponentDamage: mockTable({ by_ship: "shipId" }),
    shipVoxelDamage: mockTable({ by_ship: "shipId" }),
    shipVoxelRepairReceipt: mockTable(
      { by_principal: "principal" },
      "operationId",
    ),
    shipMountSlot: mockTable(
      { by_ship: "shipId", by_item: "socketedItemId" },
      "key",
    ),
    shipServiceRoute: mockTable({ by_ship: "shipId" }, "key"),
    shipServiceFeedthrough: mockTable({ by_ship: "shipId" }, "key"),
    shipServiceRouteReceipt: mockTable({ by_actor: "actorId" }, "key"),
    shipSystemsState: mockTable({}, "shipId"),
    shipSystemsDirty: mockTable({ by_revision: "revision" }, "shipId"),
    shipSystemsClock: mockTable({}, "id"),
    shipPowerDevice: mockTable({ by_ship: "shipId" }),
    shipPropellant: mockTable({ by_ship: "shipId" }),
    shipDisruption: mockTable({ by_ship: "shipId" }, "key"),
    shieldSector: mockTable({ by_ship: "shipId" }, "key"),
    shieldImpact: mockTable({ by_ship: "shipId" }, "key"),
    constructionFlightConsumption: mockTable({}, "shipId"),
    shipPowerInstallation: mockTable({}, "shipId"),
    shipPowerClock: mockTable({}, "id"),
    shipPowerState: mockTable({}, "shipId"),
    ...lifecycleTestTables(),
  };

  for (const [conn, owner] of [
    ["c-a", alice],
    ["c-b", bob],
    ["c-g", guest],
  ] as const) {
    db.authSession.insert({
      connectionId: conn,
      owner,
      kind: "development",
      game: true,
      expiresMicros: 999_999_999n,
    });
  }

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
  db.shipWorldMotion.insert({
    shipId: "ship-a",
    systemId: SHARED_SYSTEM_SEED.systemId,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    serverTick: 1n,
  });
  db.constructionInstance.insert({
    id: "ship-a",
    owner: alice,
    revision: 1n,
    blueprintSha256: "wren-sha",
    createdMicros: 1_000_000n,
    documentJson: JSON.stringify({ prefab: { document: wren, catalog } }),
  });
  db.gameShipAccess.insert({ shipId: "ship-a", owner: alice });
  db.constructionDeck.insert({
    id: "deck-a-0",
    instanceId: "ship-a",
    sourceDeckId: "deck-0",
  });
  db.constructionDeck.insert({
    id: "deck-a-1",
    instanceId: "ship-a",
    sourceDeckId: "deck-1",
  });

  db.character.insert({
    id: "char-alice",
    owner: alice,
    name: "Alice",
    shipId: "ship-a",
    localX: 2.0,
    localY: 0.0,
    connected: true,
  });
  db.constructionLocation.insert({
    characterId: "char-alice",
    visitId: "v-a",
    instanceId: "ship-a",
    deckId: "deck-a-0",
    revision: 1n,
  });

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
    visitId: "v-g",
  });

  let now = 20_000_000n;
  const ctxAs = (sender: Identity) =>
    ({
      db,
      sender,
      timestamp: { microsSinceUnixEpoch: now },
      newUuidV4: () => ({ toString: () => `uuid-${++uuid}` }),
    }) as any;
  const advanceTick = (dt = 50_000n) => {
    now += dt;
    const c = ctxAs(alice);
    stepShipSystems(c);
    stepShipPower(c);
    return c;
  };

  return { db, alice, bob, guest, ctxAs, advanceTick, wren };
}

test("editShipServiceRoute & editShipServiceFeedthrough validate geometry, CAS, idempotency, and views", () => {
  const { db, alice, bob, guest, ctxAs } = fixture();
  const aliceCtx = ctxAs(alice);
  const bobCtx = ctxAs(bob);

  // Diagonal waypoints rejected.
  expect(() =>
    editShipServiceRoute(aliceCtx, {
      shipId: "ship-a",
      routeId: "r-diag",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:core",
      waypointsJson: "[[0,0],[2,2]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-diag",
    }),
  ).toThrow(/orthogonal/);

  // Stranger rejected.
  expect(() =>
    editShipServiceRoute(bobCtx, {
      shipId: "ship-a",
      routeId: "r-main",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:core",
      waypointsJson: "[[0,0],[4,0]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "bob-r",
    }),
  ).toThrow(/Ship ownership required/);

  // Valid route created & replayed idempotently.
  editShipServiceRoute(aliceCtx, {
    shipId: "ship-a",
    routeId: "r-main",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: "mount:reactor",
    toNodeId: "mount:core",
    waypointsJson: "[[0,0],[4,0]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-r1",
  });
  editShipServiceRoute(aliceCtx, {
    shipId: "ship-a",
    routeId: "r-main",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: "mount:reactor",
    toNodeId: "mount:core",
    waypointsJson: "[[0,0],[4,0]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-r1",
  });
  expect(db.shipServiceRoute.key.find("ship-a/r-main").revision).toBe(1n);
  expect(db.shipSystemsDirty.shipId.find("ship-a")).toBeTruthy();

  // Multi-deck feedthrough rejects same deck, accepts distinct valid decks.
  expect(() =>
    editShipServiceFeedthrough(aliceCtx, {
      shipId: "ship-a",
      feedthroughId: "ft-1",
      fromDeckId: "deck-a-0",
      toDeckId: "deck-a-0",
      x: 2,
      y: 0,
      networkKind: "power",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-ft-bad",
    }),
  ).toThrow(/two distinct decks/);

  editShipServiceFeedthrough(aliceCtx, {
    shipId: "ship-a",
    feedthroughId: "ft-1",
    fromDeckId: "deck-a-0",
    toDeckId: "deck-a-1",
    x: 2,
    y: 0,
    networkKind: "power",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-ft-1",
  });

  // View filtering: owner sees routes & feedthroughs, stranger gets none, admitted guest sees them.
  expect(ownShipServiceRoutes(aliceCtx)).toHaveLength(1);
  expect(ownShipServiceFeedthroughs(aliceCtx)).toHaveLength(1);
  expect(ownShipServiceRoutes(bobCtx)).toHaveLength(0);
  expect(ownShipServiceFeedthroughs(bobCtx)).toHaveLength(0);
  expect(ownShipServiceRoutes(ctxAs(guest))).toHaveLength(0);
  access.crew.add("char-guest");
  expect(ownShipServiceRoutes(ctxAs(guest))).toHaveLength(1);
  expect(ownShipServiceFeedthroughs(ctxAs(guest))).toHaveLength(1);
});

test("voxel breach severs intersecting routes & cuts live power via allocateConstructionServices; hull+route repair restores power", () => {
  const { db, alice, ctxAs, advanceTick, wren } = fixture();
  const ctx = ctxAs(alice);

  // Locate Wren's actual reactor, battery, and computer-core mount IDs.
  const reactorMount = wren.mounts.find((m) =>
    m.component.startsWith("reactor."),
  )!;
  const batteryMount = wren.mounts.find((m) =>
    m.component.startsWith("battery."),
  )!;
  const coreMount = wren.mounts.find((m) =>
    m.component.startsWith("computer-core."),
  )!;

  // Baseline (0 persisted routes): compile & power work with default bus mode.
  installPrefabPower(ctx, "ship-a");
  compileShipSystemsFor(ctx, "ship-a");
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(true);

  // Now author explicit under-floor power routes feeding reactor -> battery and reactor -> core.
  editShipServiceRoute(ctxAs(alice), {
    shipId: "ship-a",
    routeId: "pwr-bat",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: `mount:${reactorMount.id}`,
    toNodeId: `mount:${batteryMount.id}`,
    waypointsJson: "[[-2,-2],[-2,0]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-pwr-bat",
  });
  editShipServiceRoute(ctxAs(alice), {
    shipId: "ship-a",
    routeId: "pwr-core",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: `mount:${reactorMount.id}`,
    toNodeId: `mount:${coreMount.id}`,
    waypointsJson: "[[0,0],[4,0]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-pwr-core",
  });
  // Also add a feedthrough at (2, 0).
  editShipServiceFeedthrough(ctxAs(alice), {
    shipId: "ship-a",
    feedthroughId: "ft-power",
    fromDeckId: "deck-a-0",
    toDeckId: "deck-a-1",
    x: 2,
    y: 0,
    networkKind: "power",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-ft-pwr",
  });

  // Recompile & step live power: intact conduits deliver full power to core!
  advanceTick();
  const intactPower = currentShipPower(ctxAs(alice), "ship-a");
  expect(intactPower?.corePowered).toBe(true);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    1,
  );

  // Clear dirty marker to prove voxel breach dirties shipSystemsDirty.
  db.shipSystemsDirty.shipId.delete("ship-a");

  // Strike hull voxel at (2, 0, 0) on deck 0 with full breach damage -> severs pwr-core & ft-power, leaves pwr-bat intact!
  const dmg = applyShipVoxelDamage(ctxAs(alice), "ship-a", {
    deckIndex: 0,
    x: 2.0,
    y: 0.0,
    z: 0.0,
    radiusM: 0.08,
    damage: 1.0,
    maxCells: 1,
  });
  expect(dmg.breachedCount).toBe(1);
  expect(db.shipSystemsDirty.shipId.find("ship-a")).toBeTruthy();

  const severedRoute = db.shipServiceRoute.key.find("ship-a/pwr-core");
  expect(severedRoute.severed).toBe(true);
  expect(severedRoute.severedByCellJson).toContain('"deckId":"deck-a-0"');
  expect(db.shipServiceRoute.key.find("ship-a/pwr-bat").severed).toBe(false);
  expect(db.shipServiceFeedthrough.key.find("ship-a/ft-power").severed).toBe(
    true,
  );

  // Live power step after breach: severed conduit genuinely cuts power to computer core!
  advanceTick();
  const severedPower = currentShipPower(ctxAs(alice), "ship-a");
  expect(severedPower?.corePowered).toBe(false);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    0,
  );

  // Attempting to repair the conduit while the intersecting hull voxel is still breached fails!
  expect(() =>
    repairShipServiceRoute(ctxAs(alice), {
      shipId: "ship-a",
      routeId: "pwr-core",
      expectedRevision: severedRoute.revision,
      operationId: "op-repair-too-early",
    }),
  ).toThrow(/Repair breached hull structure/);

  // Repair the breached voxel cell first.
  const breachedVoxel = db.shipVoxelDamage.rows[0];
  repairShipVoxel(ctxAs(alice), {
    shipId: "ship-a",
    deckIndex: breachedVoxel.deckIndex,
    vx: breachedVoxel.vx,
    vy: breachedVoxel.vy,
    vz: breachedVoxel.vz,
    amount: 1.0,
    expectedRevision: breachedVoxel.revision,
    operationId: "op-voxel-fix",
  });
  expect(db.shipVoxelDamage.rows).toHaveLength(0);

  // Now repair the severed service route.
  repairShipServiceRoute(ctxAs(alice), {
    shipId: "ship-a",
    routeId: "pwr-core",
    expectedRevision: severedRoute.revision,
    operationId: "op-route-fix",
  });
  expect(db.shipServiceRoute.key.find("ship-a/pwr-core").severed).toBe(false);

  // Recompile & step live power: computer core power is restored!
  advanceTick();
  const restoredPower = currentShipPower(ctxAs(alice), "ship-a");
  expect(restoredPower?.corePowered).toBe(true);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    1,
  );

  // Direct severRoutesAtWorldCell call works cleanly too.
  const direct = severRoutesAtWorldCell(
    ctxAs(alice),
    "ship-a",
    "deck-a-0",
    -2,
    -1,
    0.2,
  );
  expect(direct.severedRoutes).toEqual(["pwr-bat"]);
});
