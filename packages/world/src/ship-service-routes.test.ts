import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";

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

import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  SHIP_SERVICE_ROUTE_LIMITS,
  deriveDefaultPrefabServiceGraph,
} from "@sidereal/sim/ship-service-routes";
import {
  commitShipServiceGraph,
  editShipServiceFeedthrough,
  editShipServiceRoute,
  ownShipServiceFeedthroughs,
  ownShipServiceGraphState,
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
    inventoryContainer: mockTable({ by_character: "characterId" }),
    inventoryItem: mockTable({ by_container: "containerId" }),
    inventoryState: mockTable({}, "characterId"),
    shipMountSlot: mockTable(
      { by_ship: "shipId", by_item: "socketedItemId" },
      "key",
    ),
    shipServiceRoute: mockTable({ by_ship: "shipId" }, "key"),
    shipServiceFeedthrough: mockTable({ by_ship: "shipId" }, "key"),
    shipServiceGraphState: mockTable({}, "shipId"),
    shipServiceRouteReceipt: mockTable({ by_actor: "actorId" }, "key"),
    shipSystemsState: mockTable({}, "shipId"),
    shipSystemsDirty: mockTable({ by_revision: "revision" }, "shipId"),
    shipSystemsClock: mockTable({}, "id"),
    shipPowerDevice: mockTable({ by_ship: "shipId" }),
    shipDeviceSwitch: mockTable({ by_ship: "shipId" }, "deviceId"),
    shipPropellant: mockTable({ by_ship: "shipId" }),
    shipDisruption: mockTable({ by_ship: "shipId" }, "key"),
    shieldSector: mockTable({ by_ship: "shipId" }, "key"),
    shieldImpact: mockTable({ by_ship: "shipId" }, "key"),
    constructionFlightConsumption: mockTable({}, "shipId"),
    shipPowerInstallation: mockTable({}, "shipId"),
    shipRunning: mockTable({}, "shipId"),
    shipCharge: mockTable({}, "shipId"),
    shipRunningOrder: mockTable({}, "shipId"),
    shipPowerClock: mockTable({}, "id"),
    worldStep: mockTable({}, "id"),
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

  return { db, alice, bob, guest, ctxAs, advanceTick, wren, catalog };
}

test("commitShipServiceGraph atomically initializes Wren baseline graph, preserves 100% power, enforces CAS/idempotency/auth/views", () => {
  const { db, alice, bob, guest, ctxAs, advanceTick, wren, catalog } =
    fixture();
  const aliceCtx = ctxAs(alice);
  const bobCtx = ctxAs(bob);

  // Baseline power install before committing explicit routes.
  installPrefabPower(aliceCtx, "ship-a");
  compileShipSystemsFor(aliceCtx, "ship-a");
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(true);

  const baseline = deriveDefaultPrefabServiceGraph(wren, catalog, {
    deckIdBySourceDeckId: { "deck-0": "deck-a-0" },
  });
  const routesJson = JSON.stringify(
    baseline.routes.map(({ severed: _s, ...r }) => r),
  );
  const feedthroughsJson = JSON.stringify(
    baseline.feedthroughs.map(({ severed: _s, ...ft }) => ft),
  );

  // Non-owner rejected.
  expect(() =>
    commitShipServiceGraph(bobCtx, {
      shipId: "ship-a",
      routesJson,
      feedthroughsJson,
      expectedGraphRevision: 0n,
      operationId: "bob-commit",
    }),
  ).toThrow(/Ship ownership required/);

  // First atomic commit succeeds with expectedGraphRevision 0n.
  commitShipServiceGraph(ctxAs(alice), {
    shipId: "ship-a",
    routesJson,
    feedthroughsJson,
    expectedGraphRevision: 0n,
    operationId: "op-init-wren",
  });

  expect(ownShipServiceGraphState(ctxAs(alice))).toEqual([
    {
      shipId: "ship-a",
      revision: 1n,
      updatedMicros: 20_050_000n,
      paidJson: "{}",
    },
  ]);
  expect(ownShipServiceRoutes(aliceCtx)).toHaveLength(baseline.routes.length);

  // Idempotent replay succeeds as no-op without bumping revision.
  commitShipServiceGraph(aliceCtx, {
    shipId: "ship-a",
    routesJson,
    feedthroughsJson,
    expectedGraphRevision: 0n,
    operationId: "op-init-wren",
  });
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(1n);

  // Conflicting replay with same operationId fails.
  expect(() =>
    commitShipServiceGraph(aliceCtx, {
      shipId: "ship-a",
      routesJson: "[]",
      feedthroughsJson: "[]",
      expectedGraphRevision: 0n,
      operationId: "op-init-wren",
    }),
  ).toThrow(/Operation ID reused with different request/);

  // Stale expectedGraphRevision fails cleanly.
  expect(() =>
    commitShipServiceGraph(aliceCtx, {
      shipId: "ship-a",
      routesJson,
      feedthroughsJson,
      expectedGraphRevision: 0n,
      operationId: "op-stale",
    }),
  ).toThrow(/Service graph revision conflict/);

  // Live power + compiled ship systems remain 100% powered across core, helm, life, and engines!
  advanceTick();
  const livePower = currentShipPower(ctxAs(alice), "ship-a");
  expect(livePower?.corePowered).toBe(true);
  const supply = powerSupplyOf(ctxAs(alice), "ship-a");
  expect(supply["mount:core"]).toBe(1);
  expect(supply["mount:helm"]).toBe(1);
  expect(supply["mount:life"]).toBe(1);
  expect(supply["mount:main-c"]).toBe(1);

  // View scoping: owner sees graph state, stranger sees nothing, admitted crew see graph state.
  expect(ownShipServiceGraphState(bobCtx)).toHaveLength(0);
  expect(ownShipServiceGraphState(ctxAs(guest))).toHaveLength(0);
  access.crew.add("char-guest");
  expect(ownShipServiceGraphState(ctxAs(guest))).toHaveLength(1);
  expect(ownShipServiceRoutes(ctxAs(guest))).toHaveLength(
    baseline.routes.length,
  );
});

test("commitShipServiceGraph rejects unknown mounts, incompatible channels, out-of-bounds waypoints, and invalid decks with ZERO partial DB mutation", () => {
  const { db, alice, ctxAs } = fixture();
  const aliceCtx = ctxAs(alice);

  const validRoute = {
    routeId: "r-ok",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: "mount:reactor",
    toNodeId: "mount:core",
    waypoints: [
      [-2, -4.5],
      [-2, 2.5],
      [2.5, 2.5],
    ],
  };

  // Seed one valid graph so we can prove failed commits leave existing DB rows untouched.
  commitShipServiceGraph(aliceCtx, {
    shipId: "ship-a",
    routesJson: JSON.stringify([validRoute]),
    feedthroughsJson: "[]",
    expectedGraphRevision: 0n,
    operationId: "op-seed",
  });
  expect(db.shipServiceRoute.rows).toHaveLength(1);
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(1n);

  const badGraphs: [string, unknown[], RegExp][] = [
    [
      "unknown-mount",
      [
        validRoute,
        {
          routeId: "r-bad-1",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:ghost",
          waypoints: [
            [-2, -4.5],
            [0, -4.5],
          ],
        },
      ],
      /Unknown service endpoint/,
    ],
    [
      "bad-channel",
      [
        validRoute,
        {
          routeId: "r-bad-2",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:fuel",
          waypoints: [
            [-2, -4.5],
            [2.5, -4.5],
          ],
        },
      ],
      /does not support 'power'/,
    ],
    [
      "out-of-bounds",
      [
        validRoute,
        {
          routeId: "r-bad-3",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:helm",
          waypoints: [
            [-2, -4.5],
            [25, -4.5],
          ],
        },
      ],
      /outside ship bounds/,
    ],
    [
      "vacuum-outside-wing",
      [
        validRoute,
        {
          routeId: "r-bad-4",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:helm",
          waypoints: [
            [6, 5],
            [0, 5],
          ],
        },
      ],
      /outside ship bounds/,
    ],
    [
      "invalid-deck",
      [
        validRoute,
        {
          routeId: "r-bad-5",
          deckId: "deck-99",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:helm",
          waypoints: [
            [0, 0],
            [0, 4],
          ],
        },
      ],
      /does not exist on ship/,
    ],
  ];

  for (const [label, routes, pattern] of badGraphs) {
    expect(() =>
      commitShipServiceGraph(aliceCtx, {
        shipId: "ship-a",
        routesJson: JSON.stringify(routes),
        feedthroughsJson: "[]",
        expectedGraphRevision: 1n,
        operationId: `op-reject-${label}`,
      }),
    ).toThrow(pattern);
    // Zero partial mutation: original route & graph revision untouched.
    expect(db.shipServiceRoute.rows).toHaveLength(1);
    expect(db.shipServiceRoute.key.find("ship-a/r-ok").revision).toBe(1n);
    expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(1n);
  }
});

test("editShipServiceRoute blocks single-route first power edit on uninitialized Wren and validates geometry, endpoints, bounds, CAS, and feedthroughs", () => {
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

  // First single-route power edit on uninitialized prefab ship is REJECTED to prevent power bricking!
  expect(() =>
    editShipServiceRoute(aliceCtx, {
      shipId: "ship-a",
      routeId: "r-first-power",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:core",
      waypointsJson: "[[0,0],[4,0]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-first-power",
    }),
  ).toThrow(/commit_ship_service_graph/);
  expect(db.shipServiceRoute.rows).toHaveLength(0);

  // Initialize power routing atomically via commitShipServiceGraph.
  commitShipServiceGraph(aliceCtx, {
    shipId: "ship-a",
    routesJson: JSON.stringify([
      {
        routeId: "r-seed",
        deckId: "deck-a-0",
        networkKind: "power",
        fromNodeId: "mount:reactor",
        toNodeId: "mount:battery",
        waypoints: [
          [-2, -4.5],
          [1, -4.5],
        ],
      },
    ]),
    feedthroughsJson: "[]",
    expectedGraphRevision: 0n,
    operationId: "op-init-graph",
  });

  // Once initialized, valid individual route edits succeed & replay idempotently.
  editShipServiceRoute(aliceCtx, {
    shipId: "ship-a",
    routeId: "r-main",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: "reactor", // bare mount ID canonicalized to mount:reactor
    toNodeId: "mount:core",
    waypointsJson: "[[-2,-4.5],[-2,2.5],[2.5,2.5]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-r1",
  });
  editShipServiceRoute(aliceCtx, {
    shipId: "ship-a",
    routeId: "r-main",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: "reactor",
    toNodeId: "mount:core",
    waypointsJson: "[[-2,-4.5],[-2,2.5],[2.5,2.5]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-r1",
  });
  const savedMain = db.shipServiceRoute.key.find("ship-a/r-main");
  expect(savedMain.revision).toBe(1n);
  expect(savedMain.fromNodeId).toBe("mount:reactor");
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(2n);
  expect(db.shipSystemsDirty.shipId.find("ship-a")).toBeTruthy();

  // A line that ends short of its machine could never be cut there.
  expect(() =>
    editShipServiceRoute(aliceCtx, {
      shipId: "ship-a",
      routeId: "r-short",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:core",
      waypointsJson: "[[-2,-4.5],[-2,-3]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-r-short",
    }),
  ).toThrow(/does not reach the machines/);

  // Single-route edit rejects out-of-bounds waypoints and invalid endpoints on Wren.
  expect(() =>
    editShipServiceRoute(aliceCtx, {
      shipId: "ship-a",
      routeId: "r-oob",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:core",
      waypointsJson: "[[0,0],[50,0]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-r-oob",
    }),
  ).toThrow(/outside ship bounds/);
  expect(() =>
    editShipServiceRoute(aliceCtx, {
      shipId: "ship-a",
      routeId: "r-bad-ep",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:fuel",
      waypointsJson: "[[0,0],[2,0]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-r-bad-ep",
    }),
  ).toThrow(/does not support 'power'/);

  // Multi-deck feedthrough rejects same deck and out-of-bounds coords, accepts distinct valid decks.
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
  expect(() =>
    editShipServiceFeedthrough(aliceCtx, {
      shipId: "ship-a",
      feedthroughId: "ft-oob",
      fromDeckId: "deck-a-0",
      toDeckId: "deck-a-1",
      x: 30,
      y: 0,
      networkKind: "power",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-ft-oob",
    }),
  ).toThrow(/outside ship bounds/);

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
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(3n);

  // View filtering: owner sees routes & feedthroughs, stranger gets none, admitted crew see them.
  expect(ownShipServiceRoutes(aliceCtx)).toHaveLength(2);
  expect(ownShipServiceFeedthroughs(aliceCtx)).toHaveLength(1);
  expect(ownShipServiceRoutes(bobCtx)).toHaveLength(0);
  expect(ownShipServiceFeedthroughs(bobCtx)).toHaveLength(0);
  expect(ownShipServiceRoutes(ctxAs(guest))).toHaveLength(0);
  access.crew.add("char-guest");
  expect(ownShipServiceRoutes(ctxAs(guest))).toHaveLength(2);
  expect(ownShipServiceFeedthroughs(ctxAs(guest))).toHaveLength(1);
});

test("voxel breach severs routes & blocks free damage clearing; intact bypass route restores power; hull+route repair restores severed conduit", () => {
  const { db, alice, ctxAs, advanceTick, wren } = fixture();
  const ctx = ctxAs(alice);

  const reactorMount = wren.mounts.find((m) =>
    m.component.startsWith("reactor."),
  )!;
  const batteryMount = wren.mounts.find((m) =>
    m.component.startsWith("battery."),
  )!;
  const coreMount = wren.mounts.find((m) =>
    m.component.startsWith("computer-core."),
  )!;

  installPrefabPower(ctx, "ship-a");
  compileShipSystemsFor(ctx, "ship-a");
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(true);

  const initialRoutes = [
    {
      routeId: "pwr-bat",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: `mount:${reactorMount.id}`,
      toNodeId: `mount:${batteryMount.id}`,
      waypoints: [
        [-2, -4.5],
        [1, -4.5],
        [1, -5.5],
      ],
    },
    {
      routeId: "pwr-core",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: `mount:${reactorMount.id}`,
      toNodeId: `mount:${coreMount.id}`,
      waypoints: [
        [-2, -4.5],
        [-2, 0],
        [2.5, 0],
        [2.5, 2.5],
      ],
    },
  ];
  const initialFeedthroughs = [
    {
      feedthroughId: "ft-power",
      fromDeckId: "deck-a-0",
      toDeckId: "deck-a-1",
      x: 2,
      y: 0,
      networkKind: "power",
    },
  ];

  // Atomically commit initial routing graph.
  commitShipServiceGraph(ctxAs(alice), {
    shipId: "ship-a",
    routesJson: JSON.stringify(initialRoutes),
    feedthroughsJson: JSON.stringify(initialFeedthroughs),
    expectedGraphRevision: 0n,
    operationId: "op-graph-init",
  });
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(1n);

  // Intact conduits deliver full power to core.
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(true);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    1,
  );

  // Clear dirty marker to prove voxel breach dirties shipSystemsDirty.
  db.shipSystemsDirty.shipId.delete("ship-a");

  // Strike hull voxel at (2, 0, 0) on deck 0 -> severs pwr-core & ft-power, bumps graph revision!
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
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(2n);

  const severedRoute = db.shipServiceRoute.key.find("ship-a/pwr-core");
  const severedFt = db.shipServiceFeedthrough.key.find("ship-a/ft-power");
  expect(severedRoute.severed).toBe(true);
  expect(severedRoute.severedByCellJson).toContain('"deckId":"deck-a-0"');
  expect(db.shipServiceRoute.key.find("ship-a/pwr-bat").severed).toBe(false);
  expect(severedFt.severed).toBe(true);

  // Live power step after breach: severed conduit genuinely cuts power to computer core!
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(false);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    0,
  );

  // EXPLOIT PROTECTION 1: Cannot re-edit or remove severed route/feedthrough via single-item reducers.
  expect(() =>
    editShipServiceRoute(ctxAs(alice), {
      shipId: "ship-a",
      routeId: "pwr-core",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: `mount:${reactorMount.id}`,
      toNodeId: `mount:${coreMount.id}`,
      waypointsJson: "[[0,2],[3,2]]",
      remove: false,
      expectedRevision: severedRoute.revision,
      operationId: "op-exploit-edit-route",
    }),
  ).toThrow(/Repair severed service conduit/);

  expect(() =>
    editShipServiceRoute(ctxAs(alice), {
      shipId: "ship-a",
      routeId: "pwr-core",
      deckId: "",
      networkKind: "",
      fromNodeId: "",
      toNodeId: "",
      waypointsJson: "[]",
      remove: true,
      expectedRevision: severedRoute.revision,
      operationId: "op-exploit-del-route",
    }),
  ).toThrow(/Repair severed service conduit/);

  expect(() =>
    editShipServiceFeedthrough(ctxAs(alice), {
      shipId: "ship-a",
      feedthroughId: "ft-power",
      fromDeckId: "",
      toDeckId: "",
      x: 0,
      y: 0,
      networkKind: "",
      remove: true,
      expectedRevision: severedFt.revision,
      operationId: "op-exploit-del-ft",
    }),
  ).toThrow(/Repair severed service conduit/);

  // EXPLOIT PROTECTION 2: Cannot delete or modify severed route via commitShipServiceGraph.
  expect(() =>
    commitShipServiceGraph(ctxAs(alice), {
      shipId: "ship-a",
      routesJson: JSON.stringify([initialRoutes[0]]), // omits severed pwr-core
      feedthroughsJson: JSON.stringify(initialFeedthroughs),
      expectedGraphRevision: 2n,
      operationId: "op-exploit-graph-drop",
    }),
  ).toThrow(/Cannot modify or remove a severed service conduit/);

  expect(() =>
    commitShipServiceGraph(ctxAs(alice), {
      shipId: "ship-a",
      routesJson: JSON.stringify([
        initialRoutes[0],
        {
          ...initialRoutes[1],
          waypoints: [
            [-2, -4.5],
            [-2, 2.5],
            [2.5, 2.5],
          ],
        },
      ]),
      feedthroughsJson: JSON.stringify(initialFeedthroughs),
      expectedGraphRevision: 2n,
      operationId: "op-exploit-graph-move",
    }),
  ).toThrow(/Cannot modify or remove a severed service conduit/);

  // EXPLOIT PROTECTION 3: Cannot place a NEW route across the active breached cell (2, 0).
  expect(() =>
    commitShipServiceGraph(ctxAs(alice), {
      shipId: "ship-a",
      routesJson: JSON.stringify([
        ...initialRoutes,
        {
          routeId: "pwr-through-breach",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: `mount:${reactorMount.id}`,
          toNodeId: `mount:${coreMount.id}`,
          waypoints: [
            [-2, -4.5],
            [-2, 0],
            [2.5, 0],
            [2.5, 2.5],
          ],
        },
      ]),
      feedthroughsJson: JSON.stringify(initialFeedthroughs),
      expectedGraphRevision: 2n,
      operationId: "op-new-across-breach",
    }),
  ).toThrow(/crosses breached hull structure/);

  expect(() =>
    editShipServiceRoute(ctxAs(alice), {
      shipId: "ship-a",
      routeId: "pwr-single-breach",
      deckId: "deck-a-0",
      networkKind: "power",
      fromNodeId: `mount:${reactorMount.id}`,
      toNodeId: `mount:${coreMount.id}`,
      waypointsJson: "[[-2,-4.5],[-2,0],[2.5,0],[2.5,2.5]]",
      remove: false,
      expectedRevision: 0n,
      operationId: "op-single-across-breach",
    }),
  ).toThrow(/crosses breached hull structure/);

  // LEGITIMATE BYPASS: Keep severed pwr-core & ft-power unchanged and add an intact bypass around the breach!
  commitShipServiceGraph(ctxAs(alice), {
    shipId: "ship-a",
    routesJson: JSON.stringify([
      ...initialRoutes,
      {
        routeId: "pwr-core-bypass",
        deckId: "deck-a-0",
        networkKind: "power",
        fromNodeId: `mount:${reactorMount.id}`,
        toNodeId: `mount:${coreMount.id}`,
        waypoints: [
          [-2, -4.5],
          [-2, 2.5],
          [2.5, 2.5],
        ],
      },
    ]),
    feedthroughsJson: JSON.stringify(initialFeedthroughs),
    expectedGraphRevision: 2n,
    operationId: "op-add-bypass",
  });
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(3n);
  // Severed conduits stay severed!
  expect(db.shipServiceRoute.key.find("ship-a/pwr-core").severed).toBe(true);
  expect(db.shipServiceFeedthrough.key.find("ship-a/ft-power").severed).toBe(
    true,
  );
  // Power is restored via the bypass!
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(true);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    1,
  );

  // Remove the intact bypass so we can test hull+conduit repair restoring pwr-core directly.
  editShipServiceRoute(ctxAs(alice), {
    shipId: "ship-a",
    routeId: "pwr-core-bypass",
    deckId: "",
    networkKind: "",
    fromNodeId: "",
    toNodeId: "",
    waypointsJson: "[]",
    remove: true,
    expectedRevision: 1n,
    operationId: "op-remove-bypass",
  });
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(4n);
  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(false);

  // Attempting to repair pwr-core while hull voxel is still breached fails!
  expect(() =>
    repairShipServiceRoute(ctxAs(alice), {
      shipId: "ship-a",
      routeId: "pwr-core",
      expectedRevision: severedRoute.revision,
      operationId: "op-repair-too-early",
    }),
  ).toThrow(/Repair breached hull structure/);

  // Repair the breached voxel cell first (seed a carried patch kit for Alice).
  db.inventoryContainer.insert({
    id: "alice-pack",
    characterId: "char-alice",
    parentItemId: "",
    kind: "grid",
    name: "Pack",
    width: 4,
    height: 4,
    maxMassKg: 40,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "",
    localX: 0,
    localY: 0,
    carried: true,
  });
  db.inventoryItem.insert({
    id: "alice-patch-kit",
    characterId: "char-alice",
    definitionId: "patch-kit",
    containerId: "alice-pack",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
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

  // Splicing the severed service route with 0 patch kits is refused cleanly and leaves it severed (#422).
  expect(() =>
    repairShipServiceRoute(ctxAs(alice), {
      shipId: "ship-a",
      routeId: "pwr-core",
      expectedRevision: severedRoute.revision,
      operationId: "op-route-no-kits",
    }),
  ).toThrow(/Need 1 patch kit to repair \(have 0\)/);
  expect(db.shipServiceRoute.key.find("ship-a/pwr-core").severed).toBe(true);

  // Give Alice 1 patch kit -> splicing consumes it and restores power!
  db.inventoryItem.insert({
    id: "alice-patch-kit-route",
    characterId: "char-alice",
    definitionId: "patch-kit",
    containerId: "alice-pack",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  repairShipServiceRoute(ctxAs(alice), {
    shipId: "ship-a",
    routeId: "pwr-core",
    expectedRevision: severedRoute.revision,
    operationId: "op-route-fix",
  });
  expect(db.inventoryItem.id.find("alice-patch-kit-route")).toBeUndefined();
  expect(db.shipServiceRoute.key.find("ship-a/pwr-core").severed).toBe(false);
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(5n);

  advanceTick();
  expect(currentShipPower(ctxAs(alice), "ship-a")?.corePowered).toBe(true);
  expect(powerSupplyOf(ctxAs(alice), "ship-a")[`mount:${coreMount.id}`]).toBe(
    1,
  );

  // Direct severRoutesAtWorldCell call works cleanly and bumps graph revision to 6n.
  const direct = severRoutesAtWorldCell(
    ctxAs(alice),
    "ship-a",
    "deck-a-0",
    0,
    -4.5,
    0.2,
  );
  expect(direct.severedRoutes).toEqual(["pwr-bat"]);
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(6n);
});

test("rolling receipt pruning prevents permanent actor lockout at maxReceiptsPerActor", () => {
  const { db, alice, ctxAs } = fixture();
  const aliceCtx = ctxAs(alice);
  const limit = SHIP_SERVICE_ROUTE_LIMITS.maxReceiptsPerActor;

  // Fill Alice's receipt ledger to exact capacity (4096 rows, revisions 1..4096).
  for (let i = 1; i <= limit; i++) {
    db.shipServiceRouteReceipt.rows.push({
      key: `char-alice:old-${String(i).padStart(5, "0")}`,
      actorId: "char-alice",
      requestJson: `{"seq":${i}}`,
      revision: BigInt(i),
    });
  }
  expect(db.shipServiceRouteReceipt.rows).toHaveLength(limit);

  // New commit succeeds instead of failing with "ledger full"; oldest receipt (old-00001) is pruned FIFO!
  commitShipServiceGraph(aliceCtx, {
    shipId: "ship-a",
    routesJson: JSON.stringify([
      {
        routeId: "r-after-cap",
        deckId: "deck-a-0",
        networkKind: "power",
        fromNodeId: "mount:reactor",
        toNodeId: "mount:core",
        waypoints: [
          [-2, -4.5],
          [-2, 2.5],
          [2.5, 2.5],
        ],
      },
    ]),
    feedthroughsJson: "[]",
    expectedGraphRevision: 0n,
    operationId: "op-after-cap-1",
  });

  expect(db.shipServiceRouteReceipt.rows).toHaveLength(limit);
  expect(
    db.shipServiceRouteReceipt.key.find("char-alice:old-00001"),
  ).toBeUndefined();
  expect(
    db.shipServiceRouteReceipt.key.find("char-alice:old-00002"),
  ).toBeTruthy();
  const newest = db.shipServiceRouteReceipt.key.find(
    "char-alice:op-after-cap-1",
  );
  expect(newest).toBeTruthy();
  expect(newest.revision).toBe(BigInt(limit + 1));

  // Idempotent replay of the newly recorded operation still works!
  commitShipServiceGraph(aliceCtx, {
    shipId: "ship-a",
    routesJson: JSON.stringify([
      {
        routeId: "r-after-cap",
        deckId: "deck-a-0",
        networkKind: "power",
        fromNodeId: "mount:reactor",
        toNodeId: "mount:core",
        waypoints: [
          [-2, -4.5],
          [-2, 2.5],
          [2.5, 2.5],
        ],
      },
    ]),
    feedthroughsJson: "[]",
    expectedGraphRevision: 0n,
    operationId: "op-after-cap-1",
  });
  expect(db.shipServiceGraphState.shipId.find("ship-a").revision).toBe(1n);

  // Subsequent edit also succeeds and prunes old-00002.
  editShipServiceRoute(aliceCtx, {
    shipId: "ship-a",
    routeId: "r-after-cap-2",
    deckId: "deck-a-0",
    networkKind: "power",
    fromNodeId: "mount:reactor",
    toNodeId: "mount:helm",
    waypointsJson: "[[-2,-4.5],[-2,4],[0,4]]",
    remove: false,
    expectedRevision: 0n,
    operationId: "op-after-cap-2",
  });
  expect(db.shipServiceRouteReceipt.rows).toHaveLength(limit);
  expect(
    db.shipServiceRouteReceipt.key.find("char-alice:old-00002"),
  ).toBeUndefined();
  expect(
    db.shipServiceRouteReceipt.key.find("char-alice:op-after-cap-2"),
  ).toBeTruthy();
});
