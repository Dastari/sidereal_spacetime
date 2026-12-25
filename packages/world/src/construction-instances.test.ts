import { test, expect, vi } from "vitest";
import { Identity } from "spacetimedb";
import { lifecycleEvents, lifecycleTestTables } from "./lifecycle-test-tables";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: () => ({ kind: "oidc" }),
  canReadGame: () => true,
}));
vi.mock("./combat", () => ({ clearAim: vi.fn() }));
import { shipPrefabBinding } from "./ship-logic";
import {
  spawnBlueprint,
  captureBlueprint,
  refitInstance,
  ownInstances,
  ownDecks,
  enterReview,
  switchReview,
  leaveReview,
  stepActor,
  ownLocation,
} from "./construction-instances";
import { emptyLayout, stampTile } from "@sidereal/content/ship-layout";
import { bindConstructionLayout } from "@sidereal/sim/construction-layout";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import { CONSTRUCTION_BOUNDARY_PIN } from "@sidereal/content/construction-boundary";
import {
  clearConstructionCollisionCache,
  requestDoor,
  stepDoors,
  ownDoors,
  constructionCollision,
} from "./construction-doors";
import { defaultDeviceState } from "@sidereal/sim/ship-logic";
import {
  canOccupyDeck,
  sweepDeckCircle,
} from "@sidereal/sim/construction-collision";
function table(indexes: Record<string, string> = {}, primary = "id") {
  const rows: any[] = [];
  const result: any = {
    rows,
    iter: () => rows.values(),
    insert: (r: any) => {
      if (rows.some((x) => x[primary] === r[primary])) throw Error("duplicate");
      rows.push(r);
      return r;
    },
  };
  result[primary] = {
    find: (id: string) => rows.find((r) => r[primary] === id),
    update: (r: any) => {
      const i = rows.findIndex((x) => x[primary] === r[primary]);
      if (i < 0) throw Error("missing");
      rows[i] = r;
    },
    delete: (id: string) => {
      const i = rows.findIndex((r) => r[primary] === id);
      if (i >= 0) rows.splice(i, 1);
    },
  };
  for (const [name, key] of Object.entries(indexes))
    result[name] = {
      filter: (v: any) => rows.filter((r) => String(r[key]) === String(v)),
      find: (v: any) => rows.find((r) => String(r[key]) === String(v)),
    };
  return result;
}

function fixture() {
  const owner = Identity.fromString("1".repeat(64)),
    other = Identity.fromString("2".repeat(64));
  const layout = emptyLayout("template", "deck");
  layout.tiles.push(stampTile("f", "deck", "rectangle", [0, 0]));
  const snapshot = compileConstruction(
    JSON.stringify(bindConstructionLayout(layout).document),
  );
  const db: any = {
    ...lifecycleTestTables(),
    constructionFlightBinding: { shipId: { find: () => undefined } },
    constructionFlightCompiled: { shipId: { find: () => undefined } },
    constructionCargoAssembly: table(
      { by_instance: "instanceId" },
      "containerId",
    ),
    constructionPilotSeat: table({}, "characterId"),
    constructionFlightReview: table({}, "characterId"),
    constructionStairLink: table({
      by_instance: "instanceId",
      by_owner: "owner",
    }),
    constructionStairWalk: table(
      { by_owner: "owner", by_instance: "instanceId" },
      "characterId",
    ),
    constructionStairReservation: table(
      { by_instance: "instanceId" },
      "stairId",
    ),
    constructionStairAudit: table({ by_owner: "owner" }),
    constructionBlueprint: table({ by_workspace: "workspaceId" }),
    constructionGrant: table({ by_principal: "principal" }),
    constructionReceipt: table({ by_principal: "principal" }),
    constructionInstance: table({ by_owner: "owner" }),
    constructionDeck: table({ by_instance: "instanceId" }),
    constructionLocation: table({ by_instance: "instanceId" }, "characterId"),
    constructionNativePressure: table({ by_owner: "owner", by_door: "doorId" }),
    constructionAtmosphere: table({ by_owner: "owner" }),
    constructionAtmosphereClock: table(),
    constructionTraversalLink: table({
      by_owner: "owner",
      by_instance: "instanceId",
    }),
    constructionTraversal: table(
      { by_owner: "owner", by_instance: "instanceId" },
      "characterId",
    ),
    constructionTraversalReservation: table(
      { by_instance: "instanceId" },
      "linkId",
    ),
    constructionTraversalClock: table(),
    constructionTraversalAudit: table({ by_owner: "owner" }),
    constructionReviewOrigin: table({}, "characterId"),
    constructionAirlock: table({ by_owner: "owner", by_active: "active" }),
    shipLogicState: table({ by_ship: "shipId" }, "key"),
    constructionDoor: table({
      by_instance: "instanceId",
      by_deck: "deckId",
      by_moving: "moving",
    }),
    character: table({ by_owner: "owner" }),
    ship: table(),
    station: table({ shipId: "shipId" }),
    couchSeat: table({ objectId: "objectId" }, "characterId"),
    interactionObject: table({ by_ship: "shipId" }),
    interactionReceipt: table({ by_character: "characterId" }),
    constructionInteractionBinding: table(
      {
        by_instance: "instanceId",
        by_recovery: "recoveryRequested",
        placedObjectId: "placedObjectId",
      },
      "objectId",
    ),
    input: table({}, "characterId"),
    inventoryItem: table({ by_character: "characterId" }),
    inventoryContainer: table({ by_character: "characterId" }),
    inventoryContainerScope: table({}, "containerId"),
    instanceInventoryBinding: table(
      { by_instance: "instanceId" },
      "placedObjectId",
    ),
  };
  db.constructionBlueprint.insert({
    id: "blueprint",
    workspaceId: "w",
    sourceRevision: 1n,
    ...snapshot,
  });
  for (const capability of ["draft.read", "instance.spawn"])
    db.constructionGrant.insert({
      id: capability,
      principal: owner,
      workspaceId: "w",
      capability,
      expiresMicros: 100n,
      revoked: false,
    });
  let n = 0;
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: 10n },
    newUuidV4: () => ({
      toString: () =>
        `00000000-0000-4000-8000-${(++n).toString().padStart(12, "0")}`,
    }),
  };
  return {
    ctx,
    other,
    args: {
      blueprintId: "blueprint",
      expectedSha256: snapshot.sha256,
      sourceDeckId: "deck",
      operationId: "spawn-1",
    },
  };
}
test("two server spawns are independent, replay-safe and scoped to their owner", () => {
  const { ctx, other, args } = fixture();
  spawnBlueprint(ctx, args);
  spawnBlueprint(ctx, args);
  expect(ownInstances(ctx)).toHaveLength(1);
  spawnBlueprint(ctx, { ...args, operationId: "spawn-2" });
  const rows = ownInstances(ctx);
  expect(rows).toHaveLength(2);
  expect(rows[0].id).not.toBe(rows[1].id);
  const a = JSON.parse(rows[0].documentJson),
    b = JSON.parse(rows[1].documentJson);
  expect(a.floors[0].id).not.toBe(b.floors[0].id);
  expect(a.floors[0].id).toBe(a.layout.tiles[0].id);
  expect(ownDecks(ctx)).toHaveLength(2);
  expect(ownInstances({ ...ctx, sender: other })).toEqual([]);
  expect(ownDecks({ ...ctx, sender: other })).toEqual([]);
  expect(ctx.db.constructionBlueprint.rows[0].canonical).not.toContain(
    rows[0].id,
  );
});
test("lifecycle: a spawn is one creation; replays and rejected spawns log nothing", () => {
  const { ctx, other, args } = fixture();
  spawnBlueprint(ctx, args);
  spawnBlueprint(ctx, args); // replay
  expect(() => spawnBlueprint({ ...ctx, sender: other }, args)).toThrow();
  expect(() =>
    spawnBlueprint(ctx, { ...args, operationId: "x", sourceDeckId: "no" }),
  ).toThrow();
  const [row] = ownInstances(ctx);
  const events = lifecycleEvents(ctx.db);
  expect(events.map((e) => [e.objectId, e.kind, e.sequence])).toEqual([
    [row.id, "object.created", 1n],
  ]);
  expect(events[0]).toMatchObject({
    objectKind: "ship",
    frameId: row.id,
    causationId: `spawn:${row.id}:${args.operationId}`,
  });
  expect(ctx.db.objectLifecycle.objectId.find(row.id).definitionRef).toBe(
    args.blueprintId,
  );
});
test("wrong revision, missing grant and expired replay cannot create instances", () => {
  const { ctx, other, args } = fixture();
  expect(() =>
    spawnBlueprint(ctx, { ...args, expectedSha256: "0".repeat(64) }),
  ).toThrow("SHA");
  expect(() => spawnBlueprint({ ...ctx, sender: other }, args)).toThrow(
    "grant",
  );
  expect(ctx.db.constructionInstance.rows).toEqual([]);
  spawnBlueprint(ctx, args);
  ctx.timestamp.microsSinceUnixEpoch = 100n;
  expect(() => spawnBlueprint(ctx, args)).toThrow("grant");
  expect(ownInstances(ctx)).toHaveLength(1);
});
test("unknown deck fails before inserting live state", () => {
  const { ctx, args } = fixture();
  expect(() =>
    spawnBlueprint(ctx, { ...args, sourceDeckId: "missing" }),
  ).toThrow("deck");
  expect(ctx.db.constructionInstance.rows).toEqual([]);
  expect(ctx.db.constructionDeck.rows).toEqual([]);
});

test("review walking uses authored perimeter, clears controls and rejects stale return from an earlier visit", () => {
  const { ctx, args } = fixture();
  spawnBlueprint(ctx, args);
  const instance = ownInstances(ctx)[0];
  ctx.db.character.insert({
    id: "actor",
    owner: ctx.sender,
    shipId: "legacy",
    localX: 8,
    localY: 9,
    connected: true,
    sprinting: false,
  });
  ctx.db.ship.insert({ id: "legacy" });
  ctx.db.input.insert({
    characterId: "actor",
    sequence: 9n,
    dx: 1,
    dy: 1,
    throttle: 1,
    turn: 1,
    sprint: true,
  });
  enterReview(ctx, {
    instanceId: instance.id,
    expectedShipId: "legacy",
    operationId: "enter-1",
  });
  const first = ownLocation(ctx)[0];
  expect(ctx.db.input.characterId.find("actor")).toMatchObject({
    sequence: 9n,
    dx: 0,
    dy: 0,
    throttle: 0,
    turn: 0,
  });
  for (let i = 0; i < 80; i++)
    stepActor(
      ctx,
      ctx.db.character.id.find("actor"),
      {
        dx: 1,
        dy: 0,
        sprint: true,
      },
      ordinaryHooks,
    );
  expect(ctx.db.character.id.find("actor").localX).toBeLessThanOrEqual(
    1.7000001,
  );
  expect(ctx.db.character.id.find("actor").localX).toBeGreaterThan(1.69);
  const atWall = ctx.db.character.id.find("actor");
  const updateActor = vi.spyOn(ctx.db.character.id, "update");
  for (let i = 0; i < 20; i++)
    stepActor(
      ctx,
      ctx.db.character.id.find("actor"),
      {
        dx: 1,
        dy: 0,
        sprint: true,
      },
      ordinaryHooks,
    );
  expect(ctx.db.character.id.find("actor")).toEqual(atWall);
  expect(updateActor).not.toHaveBeenCalled();
  updateActor.mockRestore();
  leaveReview(ctx, {
    expectedVisitId: first.visitId,
    expectedRevision: first.revision,
    operationId: "leave-1",
  });
  expect(ctx.db.character.id.find("actor")).toMatchObject({
    shipId: "legacy",
    localX: 8,
    localY: 9,
  });
  enterReview(ctx, {
    instanceId: instance.id,
    expectedShipId: "legacy",
    operationId: "enter-2",
  });
  expect(ownLocation(ctx)[0].visitId).not.toBe(first.visitId);
  expect(() =>
    leaveReview(ctx, {
      expectedVisitId: first.visitId,
      expectedRevision: 1n,
      operationId: "delayed-leave",
    }),
  ).toThrow("return");
  ctx.timestamp.microsSinceUnixEpoch = 100n;
  const current = ownLocation(ctx)[0];
  leaveReview(ctx, {
    expectedVisitId: current.visitId,
    expectedRevision: current.revision,
    operationId: "leave-after-expiry",
  });
  expect(ownLocation(ctx)).toEqual([]);
});
test("review entry denies seating and stale source frame without mutating character", () => {
  const { ctx, args } = fixture();
  spawnBlueprint(ctx, args);
  const instance = ownInstances(ctx)[0];
  ctx.db.character.insert({
    id: "actor",
    owner: ctx.sender,
    shipId: "legacy",
    connected: true,
  });
  ctx.db.ship.insert({ id: "legacy" });
  ctx.db.station.insert({ id: "helm", shipId: "legacy", occupantId: "actor" });
  expect(() =>
    enterReview(ctx, {
      instanceId: instance.id,
      expectedShipId: "legacy",
      operationId: "seat",
    }),
  ).toThrow("Stand up");
  expect(ownLocation(ctx)).toEqual([]);
  ctx.db.station.id.update({ id: "helm", shipId: "legacy" });
  expect(() =>
    enterReview(ctx, {
      instanceId: instance.id,
      expectedShipId: "stale",
      operationId: "frame",
    }),
  ).toThrow("location");
});

function doorFixture() {
  const f = fixture(),
    layout = emptyLayout("door-template", "deck");
  for (let x = 0; x < 2; x++)
    for (let y = 0; y < 2; y++)
      layout.tiles.push(
        stampTile(`f-${x}-${y}`, "deck", "rectangle", [x * 64, y * 64]),
      );
  layout.partitions.push({
    id: "partition",
    deckId: "deck",
    a: [64, 0],
    b: [64, 128],
    seal: "design-sealed",
  });
  layout.openings.push({
    id: "door",
    deckId: "deck",
    partitionId: "partition",
    a: [64, 12],
    b: [64, 52],
    kind: "door",
    clearance: 16,
    sill: 0,
  });
  const document = bindConstructionLayout(layout).document;
  document.boundaryKit = { ...CONSTRUCTION_BOUNDARY_PIN };
  const snapshot = compileConstruction(JSON.stringify(document));
  f.ctx.db.constructionBlueprint.id.update({
    id: "blueprint",
    workspaceId: "w",
    sourceRevision: 1n,
    ...snapshot,
  });
  let n = 1000;
  f.ctx.newUuidV4 = () => ({
    toString: () =>
      `00000000-0000-4000-8000-${(++n).toString().padStart(12, "0")}`,
  });
  f.args.expectedSha256 = snapshot.sha256;
  spawnBlueprint(f.ctx, f.args);
  const instance = ownInstances(f.ctx)[0];
  f.ctx.db.character.insert({
    id: "door-actor",
    owner: f.ctx.sender,
    shipId: "legacy",
    localX: 8,
    localY: 9,
    connected: true,
  });
  f.ctx.db.ship.insert({ id: "legacy" });
  enterReview(f.ctx, {
    instanceId: instance.id,
    expectedShipId: "legacy",
    operationId: "enter-door",
  });
  const actor = f.ctx.db.character.id.find("door-actor");
  f.ctx.db.character.id.update({ ...actor, localX: 1, localY: 1 });
  return {
    ...f,
    instance,
    door: ownDoors(f.ctx)[0],
    visit: ownLocation(f.ctx)[0],
  };
}
test("native door motion, passability and physical open leaf are authoritative and instance scoped", () => {
  const { ctx, other, instance, door, visit, args } = doorFixture();
  const command = {
    openingId: door.id,
    expectedVisitId: visit.visitId,
    expectedRevision: door.revision,
    open: true,
    operationId: "open",
  };
  expect(ownDoors({ ...ctx, sender: other })).toEqual([]);
  expect(() => requestDoor({ ...ctx, sender: other }, command)).toThrow();
  requestDoor(ctx, command);
  requestDoor(ctx, command);
  expect(ownDoors(ctx)[0].revision).toBe(2n);
  for (let i = 0; i < 10; i++) stepDoors(ctx);
  expect(ownDoors(ctx)[0].fraction).toBeCloseTo(0.5);
  const location = {
    shipId: instance.id,
    deckId: visit.deckId,
    position: [2, 1] as [number, number],
  };
  expect(
    canOccupyDeck(
      constructionCollision(
        ctx,
        ctx.db.constructionInstance.id.find(instance.id),
        visit.deckId,
      ),
      location,
      0.3,
    ),
  ).toBe(false);
  for (let i = 0; i < 10; i++) stepDoors(ctx);
  expect(ownDoors(ctx)[0].fraction).toBe(1);
  const frame = constructionCollision(
    ctx,
    ctx.db.constructionInstance.id.find(instance.id),
    visit.deckId,
  );
  expect(canOccupyDeck(frame, location, 0.3)).toBe(true);
  expect(
    canOccupyDeck(frame, { ...location, position: [2.8, 0.35] }, 0.3),
  ).toBe(false);
  spawnBlueprint(ctx, { ...args, operationId: "second-native" });
  const doors = ownDoors(ctx);
  expect(doors).toHaveLength(2);
  expect(doors[1].id).not.toBe(doors[0].id);
  expect(doors[1].fraction).toBe(0);
  expect(() =>
    requestDoor(ctx, {
      ...command,
      openingId: doors[1].id,
      operationId: "remote",
    }),
  ).toThrow("instance");
});
test("door obstruction retains state until clear, with stale visit/revision and remote reach rejected", () => {
  const { ctx, door, visit } = doorFixture();
  let actor = ctx.db.character.id.find("door-actor");
  const command = {
    openingId: door.id,
    expectedVisitId: visit.visitId,
    expectedRevision: door.revision,
    open: true,
    operationId: "open",
  };
  expect(() =>
    requestDoor(ctx, { ...command, expectedVisitId: "old" }),
  ).toThrow();
  expect(() => requestDoor(ctx, { ...command, expectedRevision: 99n })).toThrow(
    "revision",
  );
  ctx.db.character.id.update({ ...actor, localX: 0.5, localY: 3.5 });
  expect(() => requestDoor(ctx, command)).toThrow("reach");
  ctx.db.character.id.update(actor);
  requestDoor(ctx, command);
  ctx.db.character.id.update({ ...actor, localX: 2.8, localY: 1 });
  stepDoors(ctx);
  expect(ownDoors(ctx)[0]).toMatchObject({
    fraction: 0,
    blocked: true,
    moving: true,
  });
  ctx.db.character.id.update(actor);
  for (let i = 0; i < 20; i++) stepDoors(ctx);
  expect(ownDoors(ctx)[0]).toMatchObject({
    fraction: 1,
    blocked: false,
    moving: false,
  });
  // Rejected requests logged nothing; motion steps are not events, phase changes are.
  const doorEvents = lifecycleEvents(ctx.db).filter(
    (e) => e.objectId === door.id,
  );
  expect(doorEvents.map((e) => [e.payload.door, e.sequence])).toEqual([
    ["opening", 1n],
    ["blocked", 2n],
    ["opening", 3n],
    ["open", 4n],
  ]);
  expect(doorEvents[0]).toMatchObject({
    kind: "object.updated",
    objectKind: "door",
    actorId: "door-actor",
    causationId: "door-actor:open",
  });
  expect(doorEvents[1]!.actorId).toBe("");
});

const ordinaryHooks = {
  physicalChanged: () => {},
  mayConsumeMovement: () => false,
  mayEnter: () => true,
  incompatibleActivity: () => false,
  clearControls: () => {},
  suspendCombat: () => {},
  completeSafeEgress: () => {},
  otherAcceptedPosition: () => undefined,
};

import {
  applyShipDraftOperation,
  shipDraftFurnishingPolygonShip,
} from "@sidereal/sim/ship-draft-ops";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import { prefabConstructionObstacles } from "@sidereal/sim/prefab-deck-objects";
test("a spawned prefab ship retains its derived collision after UUID remap and reload", () => {
  const f = fixture(),
    document = prefabConstructionDocument(
      prefabById("fed.s.wren")!,
      defaultPrefabComponentCatalog(),
    ),
    snapshot = compileConstruction(JSON.stringify(document));
  let qualifiedId = 0;
  f.ctx.newUuidV4 = () => ({
    toString: () =>
      `11111111-0000-4000-8000-${(++qualifiedId).toString().padStart(12, "0")}`,
  });
  f.ctx.db.constructionBlueprint.id.update({
    ...f.ctx.db.constructionBlueprint.id.find("blueprint"),
    ...snapshot,
  });
  const args = {
    ...f.args,
    expectedSha256: snapshot.sha256,
    sourceDeckId: PREFAB_DECK_ID,
  };
  spawnBlueprint(f.ctx, args);
  spawnBlueprint(f.ctx, { ...args, operationId: "second-qualified" });
  const instances = f.ctx.db.constructionInstance.rows;
  expect(instances).toHaveLength(2);
  expect(instances[0].id).not.toBe(instances[1].id);
  const sourceObstacles = prefabConstructionObstacles(document)!;
  expect(sourceObstacles.length).toBeGreaterThan(0);
  // A furniture/module blocker's centroid (ship-local metres) is never standable.
  const blocker = sourceObstacles[0].vertices;
  const centroid: [number, number] = [
    blocker.reduce((sum, v) => sum + v[0], 0) / blocker.length,
    blocker.reduce((sum, v) => sum + v[1], 0) / blocker.length,
  ];
  for (const instance of instances) {
    const frame = constructionCollision(f.ctx, instance, instance.spawnDeckId);
    expect(frame.obstacles).toHaveLength(sourceObstacles.length);
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: instance.id,
          deckId: instance.spawnDeckId,
          position: centroid,
        },
        0.3,
      ),
    ).toBe(false);
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: instance.id,
          deckId: instance.spawnDeckId,
          position: [instance.spawnX, instance.spawnY],
        },
        0.3,
      ),
    ).toBe(true);
  }
  // Spawn gives openings new UUIDs, while persisted logic rows retain
  // device keys. Closing the Wren's inner hatch must seal only that ship.
  function crossInner(instance: (typeof instances)[number]) {
    const frame = constructionCollision(f.ctx, instance, instance.spawnDeckId);
    return sweepDeckCircle(
      frame,
      { shipId: instance.id, deckId: instance.spawnDeckId, position: [2, 0] },
      [-1, 0],
      0.3,
    ).position[0];
  }
  expect(crossInner(instances[0])).toBeCloseTo(1);
  const key = instances[0].id + "/door-inner";
  f.ctx.db.shipLogicState.insert({
    key,
    shipId: instances[0].id,
    deviceId: "door-inner",
    instanceRevision: instances[0].revision,
    stateJson: JSON.stringify(defaultDeviceState("door")),
  });
  clearConstructionCollisionCache();
  expect(crossInner(instances[0])).toBeCloseTo(1.8);
  expect(crossInner(instances[1])).toBeCloseTo(1);
  f.ctx.db.shipLogicState.key.delete(key);
  expect(crossInner(instances[0])).toBeCloseTo(1);
  const floors = JSON.parse(instances[0].idMapJson).floors as {
    sourceId: string;
    instanceId: string;
  }[];
  expect(floors).toHaveLength(document.floors.length);
  expect(floors.every((m) => m.instanceId !== m.sourceId)).toBe(true);
});

test("atomic test-ship switch preserves home and inventory, rejects stale/unsafe targets and replays exactly", () => {
  const { ctx, args } = fixture();
  spawnBlueprint(ctx, args);
  spawnBlueprint(ctx, { ...args, operationId: "spawn-b" });
  const [a, b] = ownInstances(ctx);
  ctx.db.character.insert({
    id: "tester",
    owner: ctx.sender,
    shipId: "home",
    localX: 8,
    localY: 9,
    connected: true,
    sprinting: false,
  });
  ctx.db.ship.insert({ id: "home" });
  ctx.db.inventoryItem.insert({
    id: "kept-item",
    characterId: "tester",
    amount: 3,
  });
  enterReview(ctx, {
    instanceId: a.id,
    expectedShipId: "home",
    operationId: "enter-a",
  });
  const visit = ctx.db.constructionLocation.characterId.find("tester");
  const request = {
    instanceId: b.id,
    expectedInstanceRevision: b.revision,
    expectedVisitId: visit.visitId,
    expectedRevision: visit.revision,
    operationId: "switch-b",
  };
  expect(() =>
    switchReview(ctx, { ...request, expectedRevision: 99n }),
  ).toThrow(/revision/i);
  ctx.db.couchSeat.insert({ characterId: "tester" });
  expect(() => switchReview(ctx, request)).toThrow(/Stand/);
  ctx.db.couchSeat.characterId.delete("tester");
  const current = ctx.db.constructionInstance.id.find(b.id);
  ctx.db.constructionInstance.id.update({
    ...current,
    revision: current.revision + 1n,
  });
  expect(() => switchReview(ctx, request)).toThrow(/revision/);
  ctx.db.constructionInstance.id.update(current);
  const spawnGrant = ctx.db.constructionGrant.rows.find(
    (g: any) => g.capability === "instance.spawn",
  );
  spawnGrant.revoked = true;
  expect(() => switchReview(ctx, request)).toThrow();
  spawnGrant.revoked = false;
  ctx.db.character.id.update({
    ...ctx.db.character.id.find("tester"),
    connected: false,
  });
  expect(() => switchReview(ctx, request)).toThrow(/connected/);
  ctx.db.character.id.update({
    ...ctx.db.character.id.find("tester"),
    connected: true,
  });
  ctx.db.character.insert({
    id: "occupant",
    localX: current.spawnX,
    localY: current.spawnY,
  });
  ctx.db.constructionLocation.insert({
    characterId: "occupant",
    instanceId: b.id,
    deckId: b.spawnDeckId,
  });
  expect(() => switchReview(ctx, request)).toThrow(/occupied/);
  ctx.db.constructionLocation.characterId.delete("occupant");
  ctx.db.character.id.delete("occupant");
  switchReview(ctx, request);
  const next = ctx.db.constructionLocation.characterId.find("tester");
  expect(next).toMatchObject({
    instanceId: b.id,
    returnShipId: "home",
    returnX: 8,
    returnY: 9,
    revision: 2n,
  });
  expect(next.visitId).not.toBe(visit.visitId);
  switchReview(ctx, request);
  expect(ctx.db.constructionLocation.characterId.find("tester")).toEqual(next);
  expect(ctx.db.inventoryItem.rows).toEqual([
    { id: "kept-item", characterId: "tester", amount: 3 },
  ]);
  leaveReview(ctx, {
    expectedVisitId: next.visitId,
    expectedRevision: next.revision,
    operationId: "return-home",
  });
  expect(ctx.db.character.id.find("tester")).toMatchObject({
    shipId: "home",
    localX: 8,
    localY: 9,
  });
  expect(ownInstances(ctx)).toHaveLength(2);
});

test("multi-deck spawn, captureBlueprint (instance.capture) and refitInstance (instance.refit) preserve identity safely", () => {
  const { ctx, other } = fixture();
  const db = ctx.db;
  const owner = ctx.sender;
  const otherCtx = { ...ctx, sender: other };
  for (const cap of ["instance.capture", "blueprint.publish", "instance.refit"])
    db.constructionGrant.insert({
      id: `g-${cap}`,
      principal: owner,
      workspaceId: "w",
      capability: cap,
      expiresMicros: 1000n,
      revoked: false,
    });

  const catalog = defaultPrefabComponentCatalog();
  const wren = structuredClone(prefabById("fed.s.wren")!);
  const hull0 = wren.volumes.find((v) => v.kind === "hull" && v.deck === 0)!;
  const twoDeck = {
    ...wren,
    id: "custom.s.wren-2d",
    name: "Wren Two-Deck",
    mounts: wren.mounts.filter((m) => m.attach !== "top"),
    mountTiles: [],
    skylights: [],
    decks: [
      { index: 0, name: "Main deck" },
      { index: 1, name: "Upper deck" },
    ],
    volumes: [
      ...wren.volumes,
      {
        ...structuredClone(hull0),
        id: "hull-d2",
        deck: 1,
        spine: false,
        logo: false,
      },
    ],
    rooms: [
      ...wren.rooms,
      ...wren.rooms.map((r) => ({
        ...structuredClone(r),
        id: `${r.id}-d2`,
        deck: 1,
        type: r.type === "bridge" ? ("quarters" as const) : r.type,
      })),
    ],
    edges: [
      ...wren.edges,
      ...wren.edges
        .filter((e) => e.type !== "canopy")
        .map((e) => ({ ...structuredClone(e), id: `${e.id}-d2`, deck: 1 })),
    ],
  };

  const snap1 = compileConstruction(
    JSON.stringify(prefabConstructionDocument(wren, catalog)),
  );
  const snap2 = compileConstruction(
    JSON.stringify(
      prefabConstructionDocument(twoDeck, catalog, { allowMultiDeck: true }),
    ),
  );
  const snapLarge = compileConstruction(
    JSON.stringify(
      prefabConstructionDocument(prefabById("fed.l.albatross-fleet")!, catalog),
    ),
  );
  db.constructionBlueprint.insert({
    id: "bp-1d",
    workspaceId: "w",
    draftId: "d-1d",
    sourceRevision: 1n,
    canonical: snap1.canonical,
    sha256: snap1.sha256,
    readinessJson: JSON.stringify(snap1.readiness),
    publishedBy: owner,
  });
  db.constructionBlueprint.insert({
    id: "bp-2d",
    workspaceId: "w",
    draftId: "d-2d",
    sourceRevision: 2n,
    canonical: snap2.canonical,
    sha256: snap2.sha256,
    readinessJson: JSON.stringify(snap2.readiness),
    publishedBy: owner,
  });
  db.constructionBlueprint.insert({
    id: "bp-large",
    workspaceId: "w",
    draftId: "d-large",
    sourceRevision: 1n,
    canonical: snapLarge.canonical,
    sha256: snapLarge.sha256,
    readinessJson: JSON.stringify(snapLarge.readiness),
    publishedBy: owner,
  });

  // Spawn 1-deck instance
  spawnBlueprint(ctx, {
    blueprintId: "bp-1d",
    expectedSha256: snap1.sha256,
    sourceDeckId: "deck-0",
    operationId: "spawn-1d",
  });
  const inst = ownInstances(ctx)[0];
  const deck0Before = ownDecks(ctx).find((d) => d.instanceId === inst.id)!;

  // Non-owner cannot refit or capture
  expect(() =>
    refitInstance(otherCtx, {
      instanceId: inst.id,
      blueprintId: "bp-2d",
      expectedBlueprintSha256: snap2.sha256,
      expectedInstanceRevision: 1n,
      sourceDeckId: "deck-0",
      operationId: "other-refit",
    }),
  ).toThrow(/Owned/);

  // Size-class change during refit is rejected
  expect(() =>
    refitInstance(ctx, {
      instanceId: inst.id,
      blueprintId: "bp-large",
      expectedBlueprintSha256: snapLarge.sha256,
      expectedInstanceRevision: 1n,
      sourceDeckId: "deck-0",
      operationId: "refit-widen",
    }),
  ).toThrow(/fixed at creation/);

  // An active flight binding names the revision, so the parsed ship is found without its document.
  const flights = new Map([
    [inst.id, { shipId: inst.id, instanceRevision: 1n, lifecycle: "active" }],
  ]);
  Object.assign(db, {
    constructionFlightBinding: {
      shipId: {
        find: (id: string) => flights.get(id),
        update: (row: { shipId: string }) =>
          flights.set(row.shipId, row as never),
      },
    },
  });
  const decksOf = () => shipPrefabBinding(db, inst.id)!.doc.decks.length;
  expect(decksOf()).toBe(1);
  const documents = vi.spyOn(db.constructionInstance.id, "find");
  expect(decksOf()).toBe(1);
  expect(documents).not.toHaveBeenCalled();
  documents.mockRestore();

  // Refit 1-deck -> 2-deck preserves instance id & deck-0 UUID, adds deck-1 at 2.75 m
  refitInstance(ctx, {
    instanceId: inst.id,
    blueprintId: "bp-2d",
    expectedBlueprintSha256: snap2.sha256,
    expectedInstanceRevision: 1n,
    sourceDeckId: "deck-0",
    operationId: "refit-2d",
  });
  // Idempotent replay succeeds
  refitInstance(ctx, {
    instanceId: inst.id,
    blueprintId: "bp-2d",
    expectedBlueprintSha256: snap2.sha256,
    expectedInstanceRevision: 1n,
    sourceDeckId: "deck-0",
    operationId: "refit-2d",
  });
  const afterRefit = ownInstances(ctx)[0];
  expect(afterRefit.id).toBe(inst.id);
  expect(afterRefit.revision).toBe(2n);
  expect(afterRefit.blueprintSha256).toBe(snap2.sha256);
  expect(decksOf()).toBe(2);
  Object.assign(db, { constructionFlightBinding: undefined });
  const decksAfter = ownDecks(ctx)
    .filter((d) => d.instanceId === inst.id)
    .sort((a, b) => a.elevation - b.elevation);
  expect(decksAfter).toHaveLength(2);
  expect(decksAfter[0].id).toBe(deck0Before.id);
  expect(decksAfter[0].elevation).toBe(0);
  expect(decksAfter[1].sourceDeckId).toBe("deck-1");
  expect(decksAfter[1].elevation).toBeCloseTo(2.75, 6);

  // Capture the 2-deck instance back into an immutable blueprint matching snap2's sha256
  captureBlueprint(ctx, {
    instanceId: inst.id,
    workspaceId: "w",
    draftId: "captured-2d",
    expectedInstanceRevision: 2n,
    operationId: "cap-2d",
  });
  // Idempotent replay does not duplicate blueprint
  const bpCount = db.constructionBlueprint.rows.length;
  captureBlueprint(ctx, {
    instanceId: inst.id,
    workspaceId: "w",
    draftId: "captured-2d",
    expectedInstanceRevision: 2n,
    operationId: "cap-2d",
  });
  expect(db.constructionBlueprint.rows.length).toBe(bpCount);
  const captured = db.constructionBlueprint.rows.find(
    (b: any) => b.draftId === "captured-2d",
  );
  expect(captured.sha256).toBe(snap2.sha256);
  expect(JSON.parse(captured.canonical).layout.source).toBeNull();

  // Refitting back to 1-deck removes deck-1 cleanly and keeps deck-0 UUID
  refitInstance(ctx, {
    instanceId: inst.id,
    blueprintId: "bp-1d",
    expectedBlueprintSha256: snap1.sha256,
    expectedInstanceRevision: 2n,
    sourceDeckId: "deck-0",
    operationId: "refit-back-1d",
  });
  const decksFinal = ownDecks(ctx).filter((d) => d.instanceId === inst.id);
  expect(decksFinal).toHaveLength(1);
  expect(decksFinal[0].id).toBe(deck0Before.id);
  expect(ownInstances(ctx)[0].revision).toBe(3n);

  // Cosmetic per-room dressing choices survive publish -> spawn -> capture -> live refit
  // while leaving collision frame, deck UUIDs, and furnishings completely unchanged.
  const wrenSeeded = structuredClone(wren);
  wrenSeeded.rooms[0]!.dressingSeed = 77;
  wrenSeeded.rooms[1]!.dressingSeed = null;
  const snapSeeded = compileConstruction(
    JSON.stringify(prefabConstructionDocument(wrenSeeded, catalog)),
  );
  db.constructionBlueprint.insert({
    id: "bp-dressed",
    workspaceId: "w",
    draftId: "d-dressed",
    sourceRevision: 1n,
    canonical: snapSeeded.canonical,
    sha256: snapSeeded.sha256,
    readinessJson: JSON.stringify(snapSeeded.readiness),
    publishedBy: owner,
  });

  const geometryOf = (frame: ReturnType<typeof constructionCollision>) => ({
    elevationM: frame.elevationM,
    floors: frame.floors,
    obstacles: frame.obstacles,
    segments: frame.segments.map((s) => [s.a, s.b, s.halfWidthM]),
  });
  const collisionBefore = geometryOf(
    constructionCollision(
      ctx,
      db.constructionInstance.id.find(inst.id),
      deck0Before.id,
    ),
  );
  refitInstance(ctx, {
    instanceId: inst.id,
    blueprintId: "bp-dressed",
    expectedBlueprintSha256: snapSeeded.sha256,
    expectedInstanceRevision: 3n,
    sourceDeckId: "deck-0",
    operationId: "refit-dressed",
  });
  const instDressed = ownInstances(ctx)[0];
  expect(instDressed.revision).toBe(4n);
  expect(instDressed.furnishingsJson).toBe("{}");
  const dressedDoc = JSON.parse(instDressed.documentJson);
  expect(dressedDoc.prefab.document.rooms[0].dressingSeed).toBe(77);
  expect(dressedDoc.prefab.document.rooms[1].dressingSeed).toBeNull();
  expect(dressedDoc.prefab.furnishings).toBeUndefined();
  expect(
    geometryOf(
      constructionCollision(
        ctx,
        db.constructionInstance.id.find(inst.id),
        deck0Before.id,
      ),
    ),
  ).toEqual(collisionBefore);

  // Capture live instance preserves per-room dressingSeed verbatim (exact SHA match).
  captureBlueprint(ctx, {
    instanceId: inst.id,
    workspaceId: "w",
    draftId: "captured-dressed",
    expectedInstanceRevision: 4n,
    operationId: "cap-dressed",
  });
  const capturedDressed = db.constructionBlueprint.rows.find(
    (b: any) => b.draftId === "captured-dressed",
  );
  expect(capturedDressed.sha256).toBe(snapSeeded.sha256);
  const capturedDressedDoc = JSON.parse(capturedDressed.canonical);
  expect(capturedDressedDoc.prefab.document.rooms[0].dressingSeed).toBe(77);
  expect(capturedDressedDoc.prefab.document.rooms[1].dressingSeed).toBeNull();
});

test("persisted prefab.furnishings collide and allow walkaround on spawned playable decks without touching live furnishing overrides", () => {
  clearConstructionCollisionCache();
  const { ctx } = fixture();
  const db = ctx.db;
  const owner = ctx.sender;
  for (const cap of ["instance.capture", "blueprint.publish", "instance.refit"])
    db.constructionGrant.insert({
      id: `g-pf-${cap}`,
      principal: owner,
      workspaceId: "w",
      capability: cap,
      expiresMicros: 1000n,
      revoked: false,
    });

  const catalog = defaultPrefabComponentCatalog();
  const base = blankShipPrefab(
    "custom.s.furn",
    "Furnished Test",
    "S",
    "federation",
  );
  base.volumes[0].tiles = Array.from({ length: 12 }, (_, x) =>
    Array.from({ length: 8 }, (_, y) => ({
      x,
      y,
      shape: "square" as const,
      rot: 0 as const,
      reflected: false,
    })),
  ).flat();
  base.rooms = [
    {
      id: "main",
      label: "MAIN DECK",
      type: "corridor",
      deck: 0,
      rect: [0, 0, 8, 8],
    },
    {
      id: "bridge",
      label: "BRIDGE",
      type: "bridge",
      deck: 0,
      rect: [8, 0, 12, 8],
    },
  ];
  base.edges = [];
  base.mounts = [];
  base.skylights = [];

  let placedState = applyShipDraftOperation(
    base,
    {
      kind: "place_furnishing",
      deckIndex: 0,
      placementId: "diag-bench",
      objectId: "prop.props_workrooms.workbench",
      x: 4,
      y: 4,
      yaw: Math.PI / 4,
      footprintM: [2.0, 0.8],
    },
    catalog,
  );
  placedState = applyShipDraftOperation(
    placedState,
    {
      kind: "place_furnishing",
      deckIndex: 0,
      placementId: "flat-table",
      objectId: "pale-studless.table.standard",
      x: 4,
      y: 1.5,
      yaw: 0,
    },
    catalog,
  );
  const compiled1 = prefabConstructionDocument(
    placedState.document,
    catalog,
    undefined,
    { furnishings: placedState.furnishings },
  );
  const snap1 = compileConstruction(JSON.stringify(compiled1));
  db.constructionBlueprint.insert({
    id: "bp-furn-1",
    workspaceId: "w",
    draftId: "d-furn-1",
    sourceRevision: 1n,
    canonical: snap1.canonical,
    sha256: snap1.sha256,
    readinessJson: JSON.stringify(snap1.readiness),
    publishedBy: owner,
  });

  spawnBlueprint(ctx, {
    blueprintId: "bp-furn-1",
    expectedSha256: snap1.sha256,
    sourceDeckId: "deck-0",
    operationId: "spawn-furn-1",
  });
  const inst = ownInstances(ctx)[0];
  expect(inst.furnishingsJson).toBe("{}");
  expect(inst.furnishingRevision).toBe(0n);

  const rawInst = db.constructionInstance.id.find(inst.id);
  const frame = constructionCollision(ctx, rawInst, inst.spawnDeckId);
  const bench = placedState.furnishings.find(
    (f) => f.placementId === "diag-bench",
  )!;
  const obs = frame.obstacles.find(
    (o) => o.id === "prefab-furnishing:diag-bench",
  );
  expect(obs).toBeDefined();
  expect(obs!.definitionId).toBe("prop.props_workrooms.workbench");
  expect(obs!.vertices).toEqual(
    shipDraftFurnishingPolygonShip(placedState.document, bench),
  );
  expect(
    canOccupyDeck(
      frame,
      {
        shipId: inst.id,
        deckId: inst.spawnDeckId,
        position: [rawInst.spawnX, rawInst.spawnY],
      },
      0.3,
    ),
  ).toBe(true);

  // Enter review and test both direct dead-stop collision (axis-aligned table) and
  // exact rotated edge sliding/walkaround (45° bench) without writing ship_furnishing_state.
  db.ship.insert({ id: "home-furn" });
  db.character.insert({
    id: "walker",
    owner,
    shipId: "home-furn",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  enterReview(ctx, {
    instanceId: inst.id,
    expectedShipId: "home-furn",
    operationId: "enter-furn-1",
  });

  const toShip = prefabToShipMetres(placedState.document);

  // 1. Direct walk into axis-aligned flat-table (center [4, 1.5], width 1.5 m along plan X -> ship Y):
  // stops squarely outside the exact table edge (halfWidth 0.75 + bodyRadius 0.3 = 1.05 m).
  const [flatStartX, flatStartY] = toShip([2, 1.5]);
  const [flatCenterX, flatCenterY] = toShip([4, 1.5]);
  db.character.id.update({
    ...db.character.id.find("walker"),
    localX: flatStartX,
    localY: flatStartY,
  });
  for (let tick = 0; tick < 30; tick++) {
    stepActor(
      ctx,
      db.character.id.find("walker"),
      { dx: 0, dy: 1, sprint: false },
      ordinaryHooks,
    );
  }
  const stoppedFlat = db.character.id.find("walker");
  expect(stoppedFlat.localX).toBeCloseTo(flatCenterX, 5);
  expect(stoppedFlat.localY).toBeCloseTo(flatCenterY - 0.75 - 0.3, 4);
  expect(
    canOccupyDeck(
      frame,
      {
        shipId: inst.id,
        deckId: inst.spawnDeckId,
        position: [stoppedFlat.localX, stoppedFlat.localY],
      },
      0.3,
    ),
  ).toBe(true);

  // 2. Walk directly toward the 45°-rotated bench: actor deflects/slides smoothly along the exact
  // angled face, shifting sideways past the obstacle while staying strictly outside its footprint.
  const [startX, startY] = toShip([1.5, 4]);
  const [, centerY] = toShip([4, 4]);
  db.character.id.update({
    ...db.character.id.find("walker"),
    localX: startX,
    localY: startY,
  });
  for (let tick = 0; tick < 35; tick++) {
    stepActor(
      ctx,
      db.character.id.find("walker"),
      { dx: 0, dy: 1, sprint: false },
      ordinaryHooks,
    );
    const cur = db.character.id.find("walker");
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: inst.id,
          deckId: inst.spawnDeckId,
          position: [cur.localX, cur.localY],
        },
        0.3,
      ),
    ).toBe(true);
  }
  const slid = db.character.id.find("walker");
  expect(Math.abs(slid.localX - startX)).toBeGreaterThan(0.5);
  expect(slid.localY).toBeGreaterThan(centerY);

  // Capture preserves prefab.furnishings verbatim (exact SHA match).
  captureBlueprint(ctx, {
    instanceId: inst.id,
    workspaceId: "w",
    draftId: "cap-furn-1",
    expectedInstanceRevision: 1n,
    operationId: "cap-furn-op-1",
  });
  const captured = db.constructionBlueprint.rows.find(
    (b: any) => b.draftId === "cap-furn-1",
  );
  expect(captured.sha256).toBe(snap1.sha256);
  expect(JSON.parse(captured.canonical).prefab.furnishings).toEqual(
    placedState.furnishings,
  );

  // Refit adding a second furnishing directly where the character is standing safely relocates
  // the character to the validated spawn point and updates live collision immediately.
  const standingActor = db.character.id.find("walker");
  const [relocX, relocY] = toShip([1.5, 4]);
  db.character.id.update({
    ...standingActor,
    localX: relocX,
    localY: relocY,
  });

  const refitState = applyShipDraftOperation(
    placedState,
    {
      kind: "place_furnishing",
      deckIndex: 0,
      placementId: "crate-on-actor",
      objectId: "cargo.standard.medium",
      x: 1.5,
      y: 4,
      yaw: 0,
    },
    catalog,
  );
  const snap2 = compileConstruction(
    JSON.stringify(
      prefabConstructionDocument(refitState.document, catalog, undefined, {
        furnishings: refitState.furnishings,
      }),
    ),
  );
  db.constructionBlueprint.insert({
    id: "bp-furn-2",
    workspaceId: "w",
    draftId: "d-furn-2",
    sourceRevision: 2n,
    canonical: snap2.canonical,
    sha256: snap2.sha256,
    readinessJson: JSON.stringify(snap2.readiness),
    publishedBy: owner,
  });

  refitInstance(ctx, {
    instanceId: inst.id,
    blueprintId: "bp-furn-2",
    expectedBlueprintSha256: snap2.sha256,
    expectedInstanceRevision: 1n,
    sourceDeckId: "deck-0",
    operationId: "refit-furn-2",
  });
  const afterRefitInst = db.constructionInstance.id.find(inst.id);
  const afterRefitFrame = constructionCollision(
    ctx,
    afterRefitInst,
    afterRefitInst.spawnDeckId,
  );
  expect(
    afterRefitFrame.obstacles.some(
      (o) => o.id === "prefab-furnishing:crate-on-actor",
    ),
  ).toBe(true);
  const relocatedActor = db.character.id.find("walker");
  expect([relocatedActor.localX, relocatedActor.localY]).toEqual([
    afterRefitInst.spawnX,
    afterRefitInst.spawnY,
  ]);
  expect(
    canOccupyDeck(
      afterRefitFrame,
      {
        shipId: inst.id,
        deckId: afterRefitInst.spawnDeckId,
        position: [relocatedActor.localX, relocatedActor.localY],
      },
      0.3,
    ),
  ).toBe(true);
  expect(ownInstances(ctx)[0].furnishingsJson).toBe("{}");
});

test.each([
  ["paint", { theme: "security", markings: { emblem: "none" } }],
  ["emblem", { theme: "federation", markings: { emblem: "lamp" } }],
])(
  "a player cannot spawn or refit a ship with the Common Watch's %s",
  (_, document) => {
    const { ctx, args } = fixture();
    ctx.senderAuth = { jwt: { fullPayload: {} } };
    spawnBlueprint(ctx, args);
    const [ship] = ownInstances(ctx);
    ctx.db.constructionGrant.insert({
      ...ctx.db.constructionGrant.rows[0],
      id: "refit",
      capability: "instance.refit",
    });
    ctx.db.constructionBlueprint.insert({
      ...ctx.db.constructionBlueprint.rows[0],
      id: "watch",
      canonical: JSON.stringify({ prefab: { document } }),
    });
    const before = JSON.stringify(ownInstances(ctx), (_, v) =>
      typeof v === "bigint" ? `${v}` : v,
    );
    expect(() =>
      spawnBlueprint(ctx, {
        ...args,
        blueprintId: "watch",
        operationId: "watch",
      }),
    ).toThrow(/belongs to a faction/);
    expect(() =>
      refitInstance(ctx, {
        instanceId: ship!.id,
        blueprintId: "watch",
        expectedBlueprintSha256: args.expectedSha256,
        expectedInstanceRevision: 1n,
        sourceDeckId: args.sourceDeckId,
        operationId: "refit-watch",
      }),
    ).toThrow(/belongs to a faction/);
    expect(
      JSON.stringify(ownInstances(ctx), (_, v) =>
        typeof v === "bigint" ? `${v}` : v,
      ),
    ).toBe(before);
  },
);
