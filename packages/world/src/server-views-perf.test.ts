import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Identity } from "spacetimedb";
import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { MAP_BACKGROUNDS, newSystemMap } from "@sidereal/content/system-map";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { SHIP_RIGHT } from "@sidereal/sim/passenger-admission";
import { RESCUE_SUIT_LOOK } from "@sidereal/content/crew-wardrobe";
import { trustedPrefabTemplateFor } from "./prefab-ship-authority";
import {
  admittedSystemScapes,
  checkSystemScapes,
  putSystemMap,
  systemScape,
} from "./system-map";
import { ownCargoResaleOffers } from "./ship-cargo-sale";
import { stationPeopleSeenFromSpace } from "./station-outside";
import { WREN_PLAN_JSON, gridCorner } from "./grid-storage-test-fixture";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";
import { placedShips } from "./ship-place";
import {
  headedInstances,
  insertInstance,
  saveInstance,
} from "./construction-instance-head";
import {
  constructionCollision,
  instancePrefabOrigin,
} from "./construction-doors";
import { deckVisibilityGraphFor } from "./interior-visibility";
import { guestSight, visitorShell } from "./visitor-ship";
import { bodyPresentation } from "./crew-presentation";
import { itemDefinitions } from "./item-definitions";
import { ownShipVoxelDamage } from "./ship-voxel-damage";
import { prefabBindingOf } from "./combat-damage";
import { shipSeatsOf } from "./seat-reach";
import { markNow } from "./view-marks";

function memTable(
  key: string,
  indexes: Record<string, string | string[]> = {},
): any {
  const rows = new Map<string, any>();
  return {
    iter: () => rows.values(),
    count: () => rows.size,
    insert: (r: any) => {
      rows.set(r[key], r);
    },
    [key]: {
      find: (id: any) => rows.get(id),
      update: (r: any) => rows.set(r[key], r),
      delete: (id: any) => rows.delete(id),
    },
    ...Object.fromEntries(
      Object.entries(indexes).map(([name, field]) => [
        name,
        {
          filter: (value: any) =>
            [...rows.values()].filter((r) =>
              Array.isArray(field)
                ? field.every((f, i) => r[f] === value[i])
                : typeof value?.isEqual === "function"
                  ? r[field]?.isEqual?.(value)
                  : r[field] === value,
            ),
        },
      ]),
    ),
  };
}

test("admittedSystemScapes caches multiple systems by mark without re-reading documentJson", () => {
  const a = Identity.fromString("a".repeat(64));
  const b = Identity.fromString("b".repeat(64));
  const db: any = {
    stationPlanHost: memTable("stationId", { by_system: "systemId" }),
    stationTester: memTable("owner"),
    worldSystem: memTable("id"),
    systemZone: memTable("id", { by_system: "systemId" }),
    shipZoneState: memTable("shipId", { by_system: "systemId" }),
    systemMapDefinition: memTable("id"),
    systemMapEdit: memTable("id", { by_system: "systemId" }),
    systemBody: memTable("id", { by_system: "systemId" }),
    bodyWorldMotion: memTable("bodyId"),
    worldDrift: memTable("id"),
    shipWorldMotion: memTable("shipId", { by_system: "systemId" }),
    shipPlace: memTable("shipId"),
    ship: memTable("id"),
    fieldAsteroid: memTable("id", {
      by_system: "systemId",
      by_cell: ["systemId", "cellX", "cellY"],
    }),
    worldAdmission: memTable("characterId", {
      by_owner: "owner",
      by_system: "systemId",
    }),
    character: memTable("id"),
    viewMark: memTable("id"),
  };
  const op: any = { db, sender: a, timestamp: { microsSinceUnixEpoch: 1n } };
  const doc1 = newSystemMap("sys-1");
  const doc2 = newSystemMap("sys-2");
  putSystemMap(op, doc1, "init-1");
  putSystemMap(op, doc2, "init-2");
  db.character.insert({ id: "ca", owner: a, shipId: "sa", connected: true });
  db.character.insert({ id: "cb", owner: b, shipId: "sb", connected: true });
  db.worldAdmission.insert({
    characterId: "ca",
    owner: a,
    shipId: "sa",
    systemId: "sys-1",
  });
  db.worldAdmission.insert({
    characterId: "cb",
    owner: b,
    shipId: "sb",
    systemId: "sys-2",
  });
  db.shipPlace.insert({ shipId: "sa", systemId: "sys-1" });
  db.shipPlace.insert({ shipId: "sb", systemId: "sys-2" });

  let mapReads = 0;
  const origFind = db.systemMapDefinition.id.find;
  db.systemMapDefinition.id.find = (id: string) => {
    mapReads++;
    return origFind(id);
  };
  const viewDb = Object.create(db, placedShips(db));
  // First read warms both systems independently (no single-entry cache thrashing).
  const r1 = admittedSystemScapes({ db: viewDb, sender: a } as any);
  const r2 = admittedSystemScapes({ db: viewDb, sender: b } as any);
  expect(r1).toHaveLength(1);
  expect(r2).toHaveLength(1);
  expect(mapReads).toBe(2);

  // Subsequent reads hit the multi-system cache via viewMark without reading systemMapDefinition.
  expect(admittedSystemScapes({ db: viewDb, sender: a } as any)).toEqual(r1);
  expect(admittedSystemScapes({ db: viewDb, sender: b } as any)).toEqual(r2);
  expect(mapReads).toBe(2);

  // Publishing an update bumps the mark and invalidates only that system.
  doc1.backgroundId = "orion-veil";
  putSystemMap(op, doc1, "update-1");
  const r1After = admittedSystemScapes({ db: viewDb, sender: a } as any);
  expect(r1After[0]!.backgroundId).toBe("orion-veil");
  expect(admittedSystemScapes({ db: viewDb, sender: b } as any)).toEqual(r2);
});

test("ownCargoResaleOffers ignores stationBerthClaim.by_station so unrelated docking never invalidates it", () => {
  const owner = Identity.fromString("1".repeat(64));
  const friend = Identity.fromString("2".repeat(64));
  let byStationCalls = 0;
  const baseBerths = memTable("shipId", { by_station: "stationId" });
  const db: any = {
    ...itemDefinitionTestTables(),
    ...lifecycleTestTables(),
    character: memTable("id", { by_owner: "owner" }),
    stationVisit: memTable("characterId"),
    stationPlanHost: memTable("stationId"),
    stationDoorState: memTable("id", { by_station: "stationId" }),
    stationLiftState: memTable("id", { by_station: "stationId" }),
    stationBerthClaim: {
      ...baseBerths,
      by_station: {
        filter: (id: string) => {
          byStationCalls++;
          return baseBerths.by_station.filter(id);
        },
      },
    },
    ship: memTable("id", { by_owner: "owner" }),
    constructionInstance: memTable("id"),
    constructionDeck: memTable("id"),
    constructionPassengerGrant: memTable("id", {
      by_ship: "shipId",
      by_grantee: "granteeOwner",
    }),
    shipCargoContainer: memTable("id", { by_ship: "shipId" }),
    inventoryContainer: memTable("id", {
      by_parent_item: "parentItemId",
    }),
    inventoryItem: memTable("id", { by_container: "containerId" }),
    inventoryItemPin: memTable("itemId"),
    instanceInventoryBinding: memTable("containerId", {
      by_instance: "instanceId",
    }),
  };
  db.stationPlanHost.insert({
    stationId: "test:keystone",
    planId: KEYSTONE_PLAN.id,
    stage: "public",
    systemId: "home",
    x: 0,
    y: 0,
    heading: 0,
    revision: 1n,
  });
  db.character.insert({
    id: "me",
    owner,
    shipId: "own-ship",
    connected: true,
    localX: 0,
    localY: 0,
  });
  // Own ship + friend's ship with accepted sell grant + unrelated NPC ship docked at same station.
  for (const [shipId, shipOwner] of [
    ["own-ship", owner],
    ["friend-ship", friend],
    ["npc-ship", Identity.fromString("9".repeat(64))],
  ] as const) {
    db.ship.insert({ id: shipId, owner: shipOwner, name: shipId });
    db.constructionInstance.insert({
      id: shipId,
      revision: 1n,
      documentJson: WREN_PLAN_JSON,
    });
    db.stationBerthClaim.insert({
      shipId,
      stationId: "test:keystone",
      phase: "docked",
    });
  }
  db.constructionPassengerGrant.insert({
    id: "g-sell",
    shipId: "friend-ship",
    owner: friend,
    granteeId: "me",
    granteeOwner: owner,
    accepted: true,
    rights: SHIP_RIGHT.board | SHIP_RIGHT.sell,
    instanceRevision: 1n,
    expiresMicros: 100n,
  });
  for (const shipId of ["own-ship", "friend-ship"]) {
    const cid = `crate-${shipId}`;
    db.shipCargoContainer.insert({
      id: cid,
      shipId,
      deckId: "main",
      sizeClass: "cargo-crate-small",
      ...gridCorner(db, shipId),
      quarterTurns: 0,
      revision: 1n,
    });
    db.inventoryContainer.insert({
      id: cid,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Hold",
      width: 8,
      height: 8,
      maxMassKg: 1200,
      shipId,
      carried: false,
    });
    const iid = `item-${shipId}`;
    db.inventoryItem.insert({
      id: iid,
      characterId: "",
      definitionId: "heavy-handgun",
      containerId: cid,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryItemPin.insert({
      itemId: iid,
      definitionId: "heavy-handgun",
      itemRevision: 1n,
      weaponRevision: 1n,
      source: "shop",
      pinnedMicros: 0n,
    });
  }

  const offers = ownCargoResaleOffers({
    db,
    sender: owner,
    env: { SIDEREAL_SHOP_TEST_PLAN: KEYSTONE_PLAN.id },
  } as any);
  expect(offers.map((o) => o.itemId).sort()).toEqual([
    "item-friend-ship",
    "item-own-ship",
  ]);
  expect(byStationCalls).toBe(0);
});

test("stationPeopleSeenFromSpace skips viewer.point when ship cell is far from stations", () => {
  const viewerOwner = Identity.fromString("3".repeat(64));
  let motionReads = 0;
  const motions = memTable("shipId");
  const db: any = {
    character: memTable("id", { by_owner: "owner" }),
    worldAdmission: memTable("characterId"),
    stationPlanHost: memTable("stationId", { by_system: "systemId" }),
    stationTester: memTable("owner"),
    shipPlace: memTable("shipId"),
    shipCell: memTable("shipId"),
    shipWorldMotion: {
      ...motions,
      shipId: {
        ...motions.shipId,
        find: (id: string) => {
          motionReads++;
          return motions.shipId.find(id);
        },
      },
    },
  };
  db.character.insert({
    id: "pilot",
    owner: viewerOwner,
    shipId: "ship-far",
    connected: true,
  });
  db.worldAdmission.insert({
    characterId: "pilot",
    owner: viewerOwner,
    shipId: "ship-far",
    systemId: "home",
  });
  db.stationPlanHost.insert({
    stationId: "keystone",
    planId: KEYSTONE_PLAN.id,
    systemId: "home",
    x: 3000,
    y: 0,
    heading: 0,
    revision: 1n,
  });
  db.shipPlace.insert({ shipId: "ship-far", systemId: "home" });
  db.shipCell.insert({ shipId: "ship-far", cellX: 0n, cellY: 0n });
  db.shipWorldMotion.insert({
    shipId: "ship-far",
    systemId: "home",
    x: 10,
    y: 10,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    cellX: 0n,
    cellY: 0n,
  });
  const viewDb = Object.create(db, placedShips(db));
  const seen = stationPeopleSeenFromSpace({
    db: viewDb,
    sender: viewerOwner,
  } as any);
  expect(seen).toEqual([]);
  // Ship cell (0, 0) is ~3000 m from Keystone, so exact shipWorldMotion was never read.
  expect(motionReads).toBe(0);
});

test("saveInstance bumps revision when documentJson changes with equal hash, and no other world file writes constructionInstance directly", () => {
  const owner = Identity.fromString("4".repeat(64));
  const rawInstances = memTable("id", { by_owner: "owner" });
  const heads = memTable("id", { by_owner: "owner" });
  let documentReads = 0;
  const db: any = {
    constructionInstance: {
      ...rawInstances,
      id: {
        ...rawInstances.id,
        find: (id: string) => {
          documentReads++;
          return rawInstances.id.find(id);
        },
      },
    },
    constructionInstanceHead: heads,
    constructionDoor: memTable("id", { by_deck: "deckId" }),
    constructionCargoAssembly: memTable("id", { by_instance: "instanceId" }),
    constructionCargoPlacement: memTable("id", { by_instance: "instanceId" }),
    shipCargoContainer: memTable("id", { by_ship: "shipId" }),
    shipFurnishingState: memTable("shipId"),
    shipLogicState: memTable("key"),
    factoryLine: memTable("id", { by_instance: "instanceId" }),
    surfaceDamage: memTable("id", { by_open: "shipId" }),
    viewMark: memTable("id"),
  };
  const catalog = defaultPrefabComponentCatalog();
  const wrenDoc = JSON.parse(
    trustedPrefabTemplateFor(prefabById("fed.s.wren-plan")!, catalog).snapshot
      .canonical,
  );
  const wayfarerDoc = JSON.parse(
    trustedPrefabTemplateFor(prefabById("fed.m.wayfarer-plan")!, catalog)
      .snapshot.canonical,
  );
  const deckId = wrenDoc.layout.decks[0].id as string;
  // Give the second document the same deck id so we compare collision/seats on the same deck.
  wayfarerDoc.layout.decks[0].id = deckId;
  for (const w of wayfarerDoc.layout.walls ?? [])
    if (w.deckId) w.deckId = deckId;
  for (const r of wayfarerDoc.layout.rooms ?? [])
    if (r.deckId) r.deckId = deckId;
  const baseRow: any = {
    id: "ship-hash-guard",
    owner,
    workspaceId: "ws",
    blueprintId: "bp-1",
    blueprintSha256: "same-sha-256",
    name: "Wren",
    revision: 1n,
    documentJson: JSON.stringify(wrenDoc),
    idMapJson: "{}",
    spawnDeckId: deckId,
    spawnX: 0,
    spawnY: 0,
    createdMicros: 1n,
  };
  insertInstance({ db }, baseRow);

  const readsInView = () => {
    const viewDb = Object.create(db, {
      ...placedShips(db),
      constructionInstance: { value: headedInstances(db) },
    });
    const inst = viewDb.constructionInstance.id.find(baseRow.id)!;
    const frame = constructionCollision({ db: viewDb } as any, inst, deckId);
    const seats = shipSeatsOf({ db: viewDb } as any, inst);
    return { frame, seats };
  };

  // First read parses documentJson; second read hits warm cache with 0 raw document reads.
  const first = readsInView();
  documentReads = 0;
  readsInView();
  expect(documentReads).toBe(0);

  // Mutate documentJson to a different prefab while keeping revision and blueprintSha256 equal.
  saveInstance(
    { db },
    { ...baseRow, documentJson: JSON.stringify(wayfarerDoc) },
  );
  // saveInstance automatically raised revision and synced constructionInstanceHead.
  expect(rawInstances.id.find(baseRow.id)!.revision).toBe(2n);
  expect(heads.id.find(baseRow.id)!.revision).toBe(2n);

  const updated = readsInView();
  expect(updated.frame).not.toBe(first.frame);
  expect(updated.seats).not.toEqual(first.seats);

  // Static invariant: every write to constructionInstance in packages/world/src goes through
  // construction-instance-head.ts (insertInstance / saveInstance).
  const srcDir = dirname(fileURLToPath(import.meta.url));
  const offenders: string[] = [];
  for (const file of readdirSync(srcDir)) {
    if (
      !file.endsWith(".ts") ||
      file.endsWith(".test.ts") ||
      file === "construction-instance-head.ts"
    )
      continue;
    const text = readFileSync(join(srcDir, file), "utf8");
    if (/\bconstructionInstance\.(insert|id\.update)\s*\(/.test(text))
      offenders.push(file);
  }
  expect(offenders).toEqual([]);
});

test("checkSystemScapes keeps existing systems cached and wakes views on manual SQL edits and deletes", () => {
  const db: any = {
    stationPlanHost: memTable("stationId", { by_system: "systemId" }),
    stationTester: memTable("owner"),
    systemMapDefinition: memTable("id"),
    viewMark: memTable("id"),
  };
  const initialBg = MAP_BACKGROUNDS[0]!.id;
  const editedBg = MAP_BACKGROUNDS[1]!.id;
  for (let i = 0; i < 70; i++) {
    const id = `evict-sys-${i}`;
    db.systemMapDefinition.insert({
      id,
      revision: 1n,
      documentJson: JSON.stringify({
        ...newSystemMap(id),
        backgroundId: initialBg,
      }),
      updatedMicros: 1n,
    });
  }
  checkSystemScapes(db);
  const viewer = Identity.fromString("5".repeat(64));
  const viewDb = Object.create(db, placedShips(db));
  // Read all 70 existing systems; none are evicted while they exist.
  for (let i = 0; i < 70; i++) {
    const scape = systemScape(
      { db: viewDb, sender: viewer } as any,
      `evict-sys-${i}`,
    );
    expect(scape?.backgroundId).toBe(initialBg);
  }

  const mark0Before = markNow(db, "system-scape|evict-sys-0");
  const mark1Before = markNow(db, "system-scape|evict-sys-1");
  expect(mark0Before).toBeDefined();
  expect(mark1Before).toBeDefined();

  // No-op checkSystemScapes must not bump marks for untouched systems.
  checkSystemScapes(db);
  expect(markNow(db, "system-scape|evict-sys-0")).toBe(mark0Before);
  expect(markNow(db, "system-scape|evict-sys-1")).toBe(mark1Before);

  // Manual SQL edit on evict-sys-0, read by a view BEFORE the 1 s check, then checked:
  // the cached entry is never evicted, so the 1 s check still detects the change and wakes views.
  db.systemMapDefinition.id.update({
    id: "evict-sys-0",
    revision: 1n,
    documentJson: JSON.stringify({
      ...newSystemMap("evict-sys-0"),
      backgroundId: editedBg,
    }),
    updatedMicros: 2n,
  });
  expect(
    systemScape({ db: viewDb, sender: viewer } as any, "evict-sys-0")
      ?.backgroundId,
  ).toBe(initialBg);
  db.systemMapDefinition.id.delete("evict-sys-1");

  checkSystemScapes(db);
  expect(markNow(db, "system-scape|evict-sys-0")).not.toBe(mark0Before);
  expect(markNow(db, "system-scape|evict-sys-1")).not.toBe(mark1Before);

  // View wakes and serves the SQL-edited backgroundId for evict-sys-0 and undefined for deleted evict-sys-1.
  expect(
    systemScape({ db: viewDb, sender: viewer } as any, "evict-sys-0")
      ?.backgroundId,
  ).toBe(editedBg);
  expect(
    systemScape({ db: viewDb, sender: viewer } as any, "evict-sys-1"),
  ).toBeUndefined();
});

test("warm headed-instance caches in interior-visibility, visitor-ship, combat-damage and origin skip raw documentJson/idMapJson ABI reads and invalidate on idMapJson change", () => {
  const owner = Identity.fromString("6".repeat(64));
  const rawInstances = memTable("id", { by_owner: "owner" });
  const heads = memTable("id", { by_owner: "owner" });
  let documentReads = 0;
  const db: any = {
    constructionInstance: {
      ...rawInstances,
      id: {
        ...rawInstances.id,
        find: (id: string) => {
          documentReads++;
          return rawInstances.id.find(id);
        },
      },
    },
    constructionInstanceHead: heads,
    viewMark: memTable("id"),
  };
  const catalog = defaultPrefabComponentCatalog();
  const wrenDoc = JSON.parse(
    trustedPrefabTemplateFor(prefabById("fed.s.wren-plan")!, catalog).snapshot
      .canonical,
  );
  const deckId = wrenDoc.layout.decks[0].id as string;
  const baseRow: any = {
    id: "ship-headed-warm-caches",
    owner,
    workspaceId: "ws",
    blueprintId: "bp-wren",
    blueprintSha256: "sha-wren-warm",
    name: "Wren",
    revision: 1n,
    documentJson: JSON.stringify(wrenDoc),
    idMapJson: JSON.stringify({ openings: [], rooms: [] }),
    spawnDeckId: deckId,
    spawnX: 0,
    spawnY: 0,
    createdMicros: 1n,
  };
  insertInstance({ db }, baseRow);

  const runWarm = () => {
    const viewDb = Object.create(db, {
      ...placedShips(db),
      constructionInstance: { value: headedInstances(db) },
    });
    const inst = viewDb.constructionInstance.id.find(baseRow.id)!;
    const graph = deckVisibilityGraphFor(inst, { id: deckId });
    const shell = visitorShell(inst);
    const binding = prefabBindingOf(inst);
    const origin = instancePrefabOrigin(inst);
    return { graph, shell, binding, origin };
  };

  // Cold pass populates all four caches.
  const cold = runWarm();
  expect(cold.graph).not.toBeNull();
  expect(cold.shell).toBeTruthy();
  expect(cold.binding).toBeDefined();
  expect(cold.origin).toBeDefined();

  // Warm pass must hit every cache via headedInstance without touching raw constructionInstance.
  documentReads = 0;
  const warm = runWarm();
  expect(documentReads).toBe(0);
  expect(warm.graph).toBe(cold.graph);
  expect(warm.shell?.documentJson).toBe(cold.shell?.documentJson);
  expect(warm.binding).toBe(cold.binding);
  expect(warm.origin).toEqual(cold.origin);

  // Manual SQL update to documentJson (same revision/hash) followed by checkShipParts mark bump invalidates caches.
  const renamedWren = JSON.parse(baseRow.documentJson);
  renamedWren.prefab.document.rooms[0].label = "SQL Renamed Room";
  rawInstances.id.update({
    ...baseRow,
    documentJson: JSON.stringify(renamedWren),
  });
  db.viewMark.id.update({
    id: `parts|${baseRow.id}`,
    mark: (db.viewMark.id.find(`parts|${baseRow.id}`)?.mark ?? 0n) + 1n,
  });
  documentReads = 0;
  const afterSql = runWarm();
  expect(documentReads).toBeGreaterThan(0);
  expect(afterSql.binding?.doc.rooms[0]?.label).toBe("SQL Renamed Room");

  // Updating idMapJson with equal (revision, blueprintSha256) automatically bumps revision and invalidates.
  saveInstance(
    { db },
    {
      ...baseRow,
      idMapJson: JSON.stringify({
        openings: [{ sourceId: "opening-1", instanceId: "inst-opening-1" }],
        rooms: [],
      }),
    },
  );
  expect(rawInstances.id.find(baseRow.id)!.revision).toBe(2n);
  expect(heads.id.find(baseRow.id)!.revision).toBe(2n);
  documentReads = 0;
  const afterIdMap = runWarm();
  expect(documentReads).toBeGreaterThan(0);
  expect(afterIdMap.graph).not.toBe(cold.graph);
});

test("ownCargoResaleOffers skips child-container scans for non-container items and reads itemRoll at most once per item", () => {
  const owner = Identity.fromString("7".repeat(64));
  let parentItemFilterCalls = 0;
  let itemRollFindCalls = 0;
  const baseContainers = memTable("id", { by_parent_item: "parentItemId" });
  const baseRolls = memTable("itemId");
  const db: any = {
    ...itemDefinitionTestTables(),
    ...lifecycleTestTables(),
    character: memTable("id", { by_owner: "owner" }),
    stationVisit: memTable("characterId"),
    stationPlanHost: memTable("stationId"),
    stationDoorState: memTable("id", { by_station: "stationId" }),
    stationLiftState: memTable("id", { by_station: "stationId" }),
    stationBerthClaim: memTable("shipId", { by_station: "stationId" }),
    ship: memTable("id", { by_owner: "owner" }),
    constructionInstance: memTable("id"),
    constructionDeck: memTable("id"),
    constructionPassengerGrant: memTable("id", {
      by_ship: "shipId",
      by_grantee: "granteeOwner",
    }),
    shipCargoContainer: memTable("id", { by_ship: "shipId" }),
    inventoryContainer: {
      ...baseContainers,
      by_parent_item: {
        filter: (id: string) => {
          parentItemFilterCalls++;
          return baseContainers.by_parent_item.filter(id);
        },
      },
    },
    inventoryItem: memTable("id", { by_container: "containerId" }),
    inventoryItemPin: memTable("itemId"),
    itemRoll: {
      ...baseRolls,
      itemId: {
        ...baseRolls.itemId,
        find: (id: string) => {
          itemRollFindCalls++;
          return baseRolls.itemId.find(id);
        },
      },
    },
    instanceInventoryBinding: memTable("containerId", {
      by_instance: "instanceId",
    }),
  };
  db.stationPlanHost.insert({
    stationId: "test:keystone",
    planId: KEYSTONE_PLAN.id,
    stage: "public",
    systemId: "home",
    x: 0,
    y: 0,
    heading: 0,
    revision: 1n,
  });
  db.character.insert({
    id: "seller",
    owner,
    shipId: "seller-ship",
    connected: true,
    localX: 0,
    localY: 0,
  });
  db.ship.insert({ id: "seller-ship", owner, name: "Seller" });
  db.constructionInstance.insert({
    id: "seller-ship",
    revision: 1n,
    documentJson: WREN_PLAN_JSON,
  });
  db.stationBerthClaim.insert({
    shipId: "seller-ship",
    stationId: "test:keystone",
    phase: "docked",
  });
  const cid = "crate-seller";
  db.shipCargoContainer.insert({
    id: cid,
    shipId: "seller-ship",
    deckId: "main",
    sizeClass: "cargo-crate-small",
    ...gridCorner(db, "seller-ship"),
    quarterTurns: 0,
    revision: 1n,
  });
  db.inventoryContainer.insert({
    id: cid,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Hold",
    width: 8,
    height: 8,
    maxMassKg: 1200,
    shipId: "seller-ship",
    carried: false,
  });
  for (let i = 0; i < 4; i++) {
    const iid = `gun-${i}`;
    db.inventoryItem.insert({
      id: iid,
      characterId: "",
      definitionId: "heavy-handgun",
      containerId: cid,
      equipmentSlot: "",
      x: i,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryItemPin.insert({
      itemId: iid,
      definitionId: "heavy-handgun",
      itemRevision: 1n,
      weaponRevision: 1n,
      source: "shop",
      pinnedMicros: 0n,
    });
  }

  const offers = ownCargoResaleOffers({
    db,
    sender: owner,
    env: { SIDEREAL_SHOP_TEST_PLAN: KEYSTONE_PLAN.id },
  } as any);
  expect(offers).toHaveLength(4);
  expect(parentItemFilterCalls).toBe(0);
  expect(itemRollFindCalls).toBe(4);
});

test("ownShipVoxelDamage skips guestSight when ship has no damaged voxels and guestSight resolves visibility lazily at most once", () => {
  const owner = Identity.fromString("8".repeat(64));
  const guest = Identity.fromString("9".repeat(64));
  let sightReads = 0;
  const baseSight = memTable("id");
  const catalog = defaultPrefabComponentCatalog();
  const wrenDoc = JSON.parse(
    trustedPrefabTemplateFor(prefabById("fed.s.wren-plan")!, catalog).snapshot
      .canonical,
  );
  const deckId = wrenDoc.layout.decks[0].id as string;
  const db: any = {
    authSession: memTable("connectionId", { by_owner: "owner" }),
    retiredIdentity: memTable("source"),
    gameReadAccess: memTable("owner"),
    activeCharacterSession: memTable("owner"),
    character: memTable("id", { by_owner: "owner" }),
    ship: memTable("id", { by_owner: "owner" }),
    worldAdmission: memTable("characterId", { by_owner: "owner" }),
    constructionInstance: memTable("id", { by_owner: "owner" }),
    constructionDeck: memTable("id", { by_instance: "instanceId" }),
    constructionLocation: memTable("characterId", {
      by_instance: "instanceId",
    }),
    constructionFlightBinding: memTable("shipId"),
    shipWorldMotion: memTable("shipId"),
    evaBody: memTable("characterId"),
    characterVitals: memTable("characterId"),
    stationVisitorAdmission: memTable("characterId"),
    constructionPassengerGrant: memTable("id", {
      by_ship: "shipId",
      by_grantee: "granteeOwner",
    }),
    constructionPassengerVisit: memTable("characterId", { by_ship: "shipId" }),
    constructionDoor: memTable("id", { by_instance: "instanceId" }),
    shipLogicState: memTable("key"),
    surfaceDamage: memTable("id", { by_open: "shipId" }),
    shipVoxelDamage: memTable("id", { by_ship: "shipId" }),
    characterSight: {
      ...baseSight,
      id: {
        ...baseSight.id,
        find: (id: string) => {
          sightReads++;
          return baseSight.id.find(id);
        },
      },
    },
  };
  db.gameReadAccess.insert({ owner: guest, allowed: true });
  db.authSession.insert({
    connectionId: "conn-guest",
    owner: guest,
    kind: "development",
    game: true,
    expiresMicros: 9999999999999999n,
  });
  db.character.insert({
    id: "guest-char",
    owner: guest,
    shipId: "ship-v",
    connected: true,
    localX: 0,
    localY: 0,
  });
  db.ship.insert({ id: "ship-v", owner, name: "Wren" });
  db.constructionInstance.insert({
    id: "ship-v",
    owner,
    revision: 1n,
    blueprintSha256: "sha-v",
    documentJson: JSON.stringify(wrenDoc),
    idMapJson: "{}",
    spawnDeckId: deckId,
  });
  db.constructionDeck.insert({
    id: deckId,
    instanceId: "ship-v",
    sourceDeckId: "deck-0",
    elevation: 0,
  });
  db.worldAdmission.insert({
    characterId: "guest-char",
    owner: guest,
    shipId: "ship-v",
    systemId: "home",
    visitId: "v-1",
    lifecycle: "active",
    revision: 1n,
  });
  db.constructionFlightBinding.insert({
    shipId: "ship-v",
    instanceId: "ship-v",
    deckId,
    owner,
    instanceRevision: 1n,
    blueprintSha256: "sha-v",
    lifecycle: "active",
    revision: 1n,
  });
  db.shipWorldMotion.insert({
    shipId: "ship-v",
    systemId: "home",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });
  db.constructionLocation.insert({
    characterId: "guest-char",
    instanceId: "ship-v",
    deckId,
    visitId: "v-1",
    revision: 1n,
  });
  db.constructionPassengerGrant.insert({
    id: "grant-v",
    shipId: "ship-v",
    owner,
    granteeId: "guest-char",
    granteeOwner: guest,
    deckId,
    instanceRevision: 1n,
    expiresMicros: 9999999999999999n,
    revision: 1n,
    accepted: true,
    rights: SHIP_RIGHT.board,
  });
  db.constructionPassengerVisit.insert({
    characterId: "guest-char",
    owner: guest,
    shipId: "ship-v",
    deckId,
    visitId: "v-1",
    grantId: "grant-v",
    grantRevision: 1n,
    admissionRevision: 1n,
    revision: 1n,
    recoveryReason: "",
  });

  // With 0 voxel damage rows, ownShipVoxelDamage never resolves guest visibility.
  expect(ownShipVoxelDamage({ db, sender: guest } as any)).toEqual([]);
  expect(sightReads).toBe(0);

  // Creating guestSight alone is lazy until mount/point/room is queried, and resolves at most once.
  const sight = guestSight({ db, sender: guest } as any, "ship-v");
  expect(sight).toBeDefined();
  expect(sightReads).toBe(0);
  sight!.point(0, 0);
  const afterPoint = sightReads;
  expect(afterPoint).toBeGreaterThan(0);
  sight!.room(0, 0);
  sight!.mount("mount:nonexistent");
  expect(sightReads).toBe(afterPoint);
});

test("bodyPresentation reads evaSuit and rescueSuit once per body and preserves visorOpen/lamp", () => {
  const owner = Identity.fromString("a".repeat(64));
  let evaReads = 0;
  let rescueReads = 0;
  let stationReads = 0;
  const baseEva = memTable("characterId");
  const baseRescue = memTable("characterId");
  const baseStation = memTable("shipId");
  const db: any = {
    ...itemDefinitionTestTables(),
    character: memTable("id"),
    characterVitals: memTable("characterId"),
    couchSeat: memTable("characterId"),
    constructionPilotSeat: memTable("characterId"),
    station: {
      ...baseStation,
      shipId: {
        ...baseStation.shipId,
        find: (id: string) => {
          stationReads++;
          return baseStation.shipId.find(id);
        },
      },
    },
    combatAim: memTable("characterId"),
    combatImpact: memTable("characterId"),
    characterAppearance: memTable("characterId"),
    inventoryItem: memTable("id", { by_character: "characterId" }),
    inventoryItemPin: memTable("itemId"),
    itemRoll: memTable("itemId"),
    itemAttachment: memTable("id", { by_parent: "parentItemId" }),
    evaBody: memTable("characterId"),
    evaSuit: {
      ...baseEva,
      characterId: {
        ...baseEva.characterId,
        find: (id: string) => {
          evaReads++;
          return baseEva.characterId.find(id);
        },
      },
    },
    rescueSuit: {
      ...baseRescue,
      characterId: {
        ...baseRescue.characterId,
        find: (id: string) => {
          rescueReads++;
          return baseRescue.characterId.find(id);
        },
      },
    },
  };
  db.character.insert({ id: "c1", owner, shipId: "s1", connected: true });
  db.characterAppearance.insert({
    characterId: "c1",
    appearanceJson: JSON.stringify({ skin: 1 }),
  });
  db.evaSuit.insert({ characterId: "c1", helmetSealed: false, lamp: true });
  const helmetDefId = RESCUE_SUIT_LOOK.helmet;
  db.inventoryItem.insert({
    id: "i-helmet",
    characterId: "c1",
    definitionId: helmetDefId,
    containerId: "",
    equipmentSlot: "helmet",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  db.inventoryItem.insert({
    id: "i-carbine",
    characterId: "c1",
    definitionId: "carbine",
    containerId: "",
    equipmentSlot: "hand",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });

  const defs = itemDefinitions({ db });
  const row = bodyPresentation(
    { db },
    { id: "c1", shipId: "s1" },
    defs,
    undefined,
    () => null,
  );
  expect(evaReads).toBe(1);
  expect(rescueReads).toBe(1);
  expect(stationReads).toBe(0);
  expect(JSON.parse(row.appearanceJson)).toMatchObject({
    skin: 1,
    visorOpen: true,
    lamp: true,
  });
  expect(JSON.parse(row.equipmentJson)).toEqual({
    helmet: helmetDefId,
    hand: "carbine",
  });
});
