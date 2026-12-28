import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  newAsteroidField,
  newSystemMap,
  MAP_WORKSPACE,
  type AsteroidField,
} from "@sidereal/content/system-map";
import { KEYSTONE_DEEP_FIELD } from "@sidereal/content/mapped-fields";
import { rockSightM } from "@sidereal/sim/rock-horizon";
import { isMassive } from "@sidereal/sim/rock-carving";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  SYSTEM_SPACE_LIMITS,
  stepSystemSpace,
} from "@sidereal/sim/system-space";
import {
  clearCompiledFieldCache,
  depleteFieldRock,
  massiveFieldRocksAlong,
  nearbyFieldPhysicsBodies,
  nearbyProceduralFieldRockVeins,
  fieldRocksForShot,
  nearbyFieldRocksForMover,
  stepFieldRespawns,
  touchFieldRock,
} from "./asteroid-fields";
import { applySystemMap, nearbyFieldAsteroids } from "./system-map";
import {
  clearPhysicsStepCursor,
  stepSharedWorld,
  type SharedPhysicsContext,
} from "./shared-world-physics";
import {
  LAB_FLIGHT_ACTUATORS,
  LAB_FLIGHT_COMPUTER,
  LAB_FLIGHT_MASS,
  LAB_FLIGHT_PROFILE,
  LAB_FLIGHT_SPEED,
} from "@sidereal/content/flight";
import { LAB_HULL } from "@sidereal/content/space";
import { deriveEnvelope } from "@sidereal/sim/ifcs";
import { SPATIAL_CELL_WIDTH_METERS } from "@sidereal/sim/spatial-cells";

function makeDb() {
  const owner = Identity.fromString("1".repeat(64));
  const writes = {
    rockStateInserts: 0,
    rockStateUpdates: 0,
    rockStateDeletes: 0,
  };
  const table = (
    key: string,
    indexes: Record<string, string | string[]> = {},
    trackRockState = false,
  ) => {
    const rows = new Map<string, any>();
    return {
      iter: () => rows.values(),
      insert: (r: any) => {
        if (rows.has(r[key])) throw Error("duplicate");
        if (trackRockState) writes.rockStateInserts++;
        rows.set(r[key], r);
      },
      [key]: {
        find: (id: any) => rows.get(id),
        update: (r: any) => {
          if (trackRockState) writes.rockStateUpdates++;
          rows.set(r[key], r);
        },
        delete: (id: any) => {
          if (trackRockState) writes.rockStateDeletes++;
          rows.delete(id);
        },
      },
      ...Object.fromEntries(
        Object.entries(indexes).map(([name, field]) => [
          name,
          {
            filter: (value: any) =>
              [...rows.values()].filter((r) =>
                Array.isArray(field)
                  ? field.every((f, i) => r[f] === value[i])
                  : r[field] === value,
              ),
          },
        ]),
      ),
    };
  };
  const db: any = {
    worldSystem: table("id"),
    systemZone: table("id", { by_system: "systemId" }),
    shipZoneState: table("shipId", { by_system: "systemId" }),
    systemMapDefinition: table("id"),
    systemMapEdit: table("id", { by_system: "systemId" }),
    systemBody: table("id", { by_system: "systemId" }),
    bodyWorldMotion: table("bodyId"),
    worldDrift: table("id"),
    shipWorldMotion: table("shipId", { by_system: "systemId" }),
    ship: table("id"),
    fieldAsteroid: table("id", {
      by_system: "systemId",
      by_cell: ["systemId", "cellX", "cellY"],
    }),
    asteroidRockState: table(
      "rockId",
      {
        by_system: "systemId",
        by_field: ["systemId", "fieldId"],
        by_cell: ["systemId", "cellX", "cellY"],
      },
      true,
    ),
    constructionGrant: table("id", { by_principal: "principal" }),
    constructionReceipt: table("id", { by_principal: "principal" }),
    worldAdmission: table("characterId", {
      by_owner: "owner",
      by_system: "systemId",
    }),
    character: table("id", { by_owner: "owner" }),
    station: table("shipId"),
    pilotInput: table("shipId"),
    actuatorOutput: table("id", { by_ship: "shipId" }),
    shipJetsShown: table("shipId"),
    shipEnginesShown: table("shipId"),
    shipAfterburner: table("shipId"),
    shipPropellant: table("id", { by_ship: "shipId" }),
    shipPowerDevice: table("id", { by_ship: "shipId" }),
    shipRunning: table("shipId"),
    shipCharge: table("shipId"),
    shipRunningOrder: table("shipId"),
  };
  for (const capability of ["draft.read", "draft.write"]) {
    db.constructionGrant.insert({
      id: capability,
      workspaceId: MAP_WORKSPACE,
      principal: owner,
      capability,
      revoked: false,
      expiresMicros: 10_000_000n,
    });
  }
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
  };
  return { ctx, db, owner, writes };
}

test("procedural field creates zero static rows, zero idle writes, and only sends/collides rocks near ships within body budget", () => {
  clearCompiledFieldCache();
  const { ctx, db, owner, writes } = makeDb();
  const doc = newSystemMap("sys-ring");
  doc.radius = 50_000;
  const field: AsteroidField = {
    ...newAsteroidField("big-ring", 0, 0),
    procedural: true,
    shape: "ring",
    innerRadius: 2000,
    outerRadius: 10_000,
    arcStartRad: 0,
    arcSweepRad: Math.PI * 2,
    depth: 10,
    density: 60,
    edgeFalloff: 0.2,
    minRadius: 4,
    maxRadius: 12,
    seed: 99,
    resources: [],
    materials: [
      {
        materialId: "iron-ore",
        chancePct: 100,
        richness: { small: 10, medium: 25, large: 50 },
      },
    ],
    finds: [{ kind: "loot-crate", chancePct: 10, rarity: "rare" }],
  };
  doc.fields = [field];

  applySystemMap(ctx, {
    documentJson: JSON.stringify(doc),
    expectedRevision: 0n,
    sourceFingerprint: constructionHash("[]"),
    operationId: "apply-ring",
  });

  // Thousands of virtual rocks exist, yet ZERO DB rows were inserted.
  expect([...db.fieldAsteroid.iter()]).toHaveLength(0);
  expect([...db.asteroidRockState.iter()]).toHaveLength(0);

  // Idle respawn step does zero DB writes.
  expect(stepFieldRespawns(db, "sys-ring", 10_000_000n)).toBe(0);
  expect(writes).toEqual({
    rockStateInserts: 0,
    rockStateUpdates: 0,
    rockStateDeletes: 0,
  });

  // Admit a player ship inside the ring band at (6000, 0).
  const shipPos = { x: 6000, y: 0 };
  const cell = spatialCell(shipPos);
  db.character.insert({
    id: "char-1",
    owner,
    connected: true,
    shipId: "ship-1",
  });
  db.worldAdmission.insert({
    characterId: "char-1",
    owner,
    shipId: "ship-1",
    systemId: "sys-ring",
    revision: 1n,
  });
  db.shipWorldMotion.insert({
    shipId: "ship-1",
    systemId: "sys-ring",
    x: shipPos.x,
    y: shipPos.y,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    serverTick: 1n,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
    motionId: 0,
  });

  // The silhouette never leaks private veins/finds.
  const visible = nearbyFieldAsteroids(ctx);
  expect(visible.length).toBeGreaterThan(0);
  expect(visible.length).toBeLessThanOrEqual(128);
  for (const r of visible) {
    expect(Math.hypot(r.x - shipPos.x, r.y - shipPos.y)).toBeLessThanOrEqual(
      rockSightM(r.radius),
    );
    expect("veins" in r).toBe(false);
    expect("find" in r).toBe(false);
  }

  // Physics body projection respects remaining 64-body budget (e.g. only 4 slots left beside 60 active ships).
  const movers = [
    { id: "ship-1", kind: "ship" as const, x: shipPos.x, y: shipPos.y },
  ];
  const capped = nearbyFieldPhysicsBodies(db, "sys-ring", movers, 4);
  expect(capped.length).toBeLessThanOrEqual(4);
  expect(capped.length).toBeGreaterThan(0);
  expect(nearbyFieldPhysicsBodies(db, "sys-ring", movers, 0)).toEqual([]);
  // Ship far outside the ring gets 0 physics rocks.
  expect(
    nearbyFieldPhysicsBodies(
      db,
      "sys-ring",
      [{ id: "ship-far", kind: "ship", x: 35_000, y: 35_000 }],
      16,
    ),
  ).toEqual([]);
  // Still ZERO DB writes!
  expect(writes).toEqual({
    rockStateInserts: 0,
    rockStateUpdates: 0,
    rockStateDeletes: 0,
  });

  // Touching & depleting one rock creates exactly ONE row, hides it from view & physics,
  // and respawns it at a relocated spot after 3 days.
  const targetSample = fieldRocksInCell(
    field,
    doc.bodies,
    cell.cellX,
    cell.cellY,
    {
      systemId: "sys-ring",
    },
  )[0]!;
  touchFieldRock(
    db,
    "sys-ring",
    targetSample,
    {
      veins: [
        { index: 0, materialId: "iron-ore", remainingUnits: 5, cutUnits: 5 },
      ],
    },
    1_000_000n,
  );
  expect([...db.asteroidRockState.iter()]).toHaveLength(1);

  depleteFieldRock(db, "sys-ring", targetSample, 1_000_000n);
  const afterDeplete = nearbyFieldAsteroids(ctx);
  expect(afterDeplete.some((r) => r.id === targetSample.id)).toBe(false);
  const physicsAfterDeplete = nearbyFieldPhysicsBodies(
    db,
    "sys-ring",
    [{ id: "ship-1", kind: "ship", x: targetSample.x, y: targetSample.y }],
    64,
  );
  expect(physicsAfterDeplete.some((b) => b.id === targetSample.id)).toBe(false);

  // Before 3 days: 0 respawns, 0 writes.
  const updatesBefore = writes.rockStateUpdates;
  expect(stepFieldRespawns(db, "sys-ring", 1_000_000n + 86_400_000_000n)).toBe(
    0,
  );
  expect(writes.rockStateUpdates).toBe(updatesBefore);

  // After 3 days: rock respawns with respawnCount = 1 at a new spot.
  const respawnAt =
    1_000_000n + BigInt(DEFAULT_FIELD_RESPAWN_SECONDS) * 1_000_000n;
  expect(stepFieldRespawns(db, "sys-ring", respawnAt)).toBe(1);
  const respawnedRow = db.asteroidRockState.rockId.find(targetSample.id)!;
  expect(respawnedRow.depleted).toBe(false);
  expect(respawnedRow.respawnCount).toBe(1);

  // Real physics step: flying ship colliding with a procedural rock is deflected,
  // and 60 active ships + field rocks stay strictly inside the 64-body budget (#361/#1169).
  const hitRock = fieldRocksInCell(field, doc.bodies, cell.cellX, cell.cellY, {
    systemId: "sys-ring",
  }).find((r) => r.id !== targetSample.id)!;
  const fixedNear = nearbyFieldPhysicsBodies(
    db,
    "sys-ring",
    [
      {
        id: "ship-hit",
        kind: "ship",
        x: hitRock.x - hitRock.radius - 4,
        y: hitRock.y,
      },
    ],
    SYSTEM_SPACE_LIMITS.bodies - 1,
  );
  expect(fixedNear.some((b) => b.id === hitRock.id)).toBe(true);
  const stepped = stepSystemSpace([
    {
      id: "ship-hit",
      x: hitRock.x - hitRock.radius - 8.5,
      y: hitRock.y,
      vx: 40,
      vy: 0,
      heading: 0,
      omega: 0,
      massKg: 40_000,
      inertia: 40_000 * 64,
      radius: 8,
      halfLength: 0,
    },
    ...fixedNear,
  ]);
  const shipAfter = stepped.bodies.find((b) => b.id === "ship-hit")!;
  expect(shipAfter.vx).toBeLessThan(40);
  expect(stepped.impacts).toBeGreaterThan(0);

  const sixtyMovers = Array.from({ length: 60 }, (_, i) => ({
    id: `ship-${i}`,
    kind: "ship" as const,
    x: Math.cos((i / 60) * Math.PI * 2) * 6000,
    y: Math.sin((i / 60) * Math.PI * 2) * 6000,
  }));
  const maxFixed = Math.max(0, SYSTEM_SPACE_LIMITS.bodies - sixtyMovers.length);
  const crowdedFixed = nearbyFieldPhysicsBodies(
    db,
    "sys-ring",
    sixtyMovers,
    maxFixed,
  );
  expect(sixtyMovers.length + crowdedFixed.length).toBeLessThanOrEqual(
    SYSTEM_SPACE_LIMITS.bodies,
  );
});

test("60 ships inside a procedural ring are all stopped by their own nearest rock outside the 64-body island", () => {
  clearCompiledFieldCache();
  clearPhysicsStepCursor();
  const { ctx, db, writes } = makeDb();
  const doc = newSystemMap("sys-ring-60");
  doc.radius = 50_000;
  const field: AsteroidField = {
    ...newAsteroidField("ring-60", 0, 0),
    procedural: true,
    shape: "ring",
    innerRadius: 2000,
    outerRadius: 10_000,
    arcStartRad: 0,
    arcSweepRad: Math.PI * 2,
    depth: 4,
    density: 50,
    edgeFalloff: 0.15,
    minRadius: 5,
    maxRadius: 14,
    seed: 777,
    resources: [],
    materials: [
      {
        materialId: "iron-ore",
        chancePct: 100,
        richness: { small: 10, medium: 25, large: 50 },
      },
    ],
  };
  doc.fields = [field];

  applySystemMap(ctx, {
    documentJson: JSON.stringify(doc),
    expectedRevision: 0n,
    sourceFingerprint: constructionHash("[]"),
    operationId: "apply-ring-60",
  });
  const sysRow = db.worldSystem.id.find("sys-ring-60");
  if (sysRow) {
    db.worldSystem.id.update({ ...sysRow, lastSimulationTick: 0n });
  } else {
    db.worldSystem.insert({
      id: "sys-ring-60",
      name: "Ring 60",
      seed: 777,
      lastSimulationTick: 0n,
    });
  }

  // Pick 60 well-separated flight-plane rocks around the ring (at least 120 m apart).
  const targetRocks: { id: string; x: number; y: number; radius: number }[] =
    [];
  const minCell = Math.floor(-10_000 / SPATIAL_CELL_WIDTH_METERS);
  const maxCell = Math.floor(10_000 / SPATIAL_CELL_WIDTH_METERS);
  outer: for (let cx = minCell; cx <= maxCell; cx++) {
    for (let cy = minCell; cy <= maxCell; cy++) {
      for (const rock of fieldRocksInCell(field, doc.bodies, cx, cy, {
        systemId: "sys-ring-60",
      })) {
        if (Math.abs(rock.height) > rock.radius + 12) continue;
        if (
          targetRocks.some((r) => Math.hypot(r.x - rock.x, r.y - rock.y) < 120)
        )
          continue;
        targetRocks.push(rock);
        if (targetRocks.length === 60) break outer;
      }
    }
  }
  expect(targetRocks).toHaveLength(60);

  // Place 60 ships, each aimed straight at its own rock at 60 m/s (+3 m per 50 ms tick).
  const shipBoundR = LAB_HULL.radius;
  const targets = new Map<
    string,
    { id: string; x: number; y: number; radius: number }
  >();
  for (let i = 0; i < 60; i++) {
    const rock = targetRocks[i]!;
    const shipId = `ship-${String(i).padStart(2, "0")}`;
    // Ship approaches along +X at heading = 0 (capsule spine along Y, radius along X).
    const startY = rock.y;
    // Beside the first stone on its way, which is no circle.
    const startX =
      Math.min(
        ...[-1, -0.5, 0, 0.5, 1].flatMap((aside) => {
          const y = rock.y + aside * shipBoundR,
            from = { x: rock.x - rock.radius - 1, y },
            to = { x: rock.x + rock.radius, y };
          return fieldRocksForShot(db, "sys-ring-60", from, to)
            .filter(({ id }) => id === rock.id)
            .map(({ x, radius }) => x - radius);
        }),
      ) -
      shipBoundR -
      0.8;
    const cell = spatialCell({ x: startX, y: startY });
    db.ship.insert({ id: shipId });
    db.shipWorldMotion.insert({
      shipId,
      systemId: "sys-ring-60",
      x: startX,
      y: startY,
      vx: 60,
      vy: 0,
      heading: 0,
      omega: 0,
      serverTick: 0n,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      motionId: 0,
    });
    targets.set(shipId, rock);
  }

  const envelope = deriveEnvelope(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS);
  const actuators = LAB_FLIGHT_ACTUATORS.map((a) => ({
    ...a,
    sourceDeviceId: a.id,
    placedObjectId: a.id,
    definitionRevision: 1,
    nozzleX: a.x,
    nozzleY: a.y,
    height: 0,
    exhaustX: Math.sin(a.rotation),
    exhaustY: -Math.cos(a.rotation),
  }));

  const report = stepSharedWorld(
    {
      ...ctx,
      timestamp: { microsSinceUnixEpoch: 100_000n },
    } as unknown as SharedPhysicsContext,
    "sys-ring-60",
    {
      recordConsumption: () => {},
      compileDirty: () => {},
      canPilot: () => false,
      definitionForShip: () => ({
        status: "ready",
        reason: "",
        kind: "construction",
        stationId: "",
        deckId: "",
        mass: LAB_FLIGHT_MASS,
        profile: LAB_FLIGHT_PROFILE,
        speed: LAB_FLIGHT_SPEED,
        hull: {
          ...LAB_HULL,
          id: "test-hull",
          revision: 1,
          lateralOffset: 0,
          authoredMidpointX: 0,
          authoredMidpointY: LAB_HULL.longitudinalOffset,
        },
        computer: LAB_FLIGHT_COMPUTER,
        envelope,
        actuators,
      }),
      fixedObstaclesForMover: (sysId, mover) =>
        nearbyFieldRocksForMover(db, sysId, mover),
    },
  );

  expect(report.status).toBe("stepped");
  expect(report.advanced).toBe(true);
  // Shared contact island held all 60 ships without using island slots for rocks.
  expect(report.bodyCount).toBe(60);
  expect(report.impacts).toBeGreaterThanOrEqual(60);

  let stopped = 0;
  for (const [shipId, rock] of targets) {
    const after = db.shipWorldMotion.shipId.find(shipId)!;
    // Thrown back, or aside by a corner, and kept outside the rock.
    if (after.vx < 45 && after.x < rock.x) stopped++;
  }
  expect(stopped).toBe(60);
  // Still ZERO DB writes to asteroid_rock_state.
  expect(writes).toEqual({
    rockStateInserts: 0,
    rockStateUpdates: 0,
    rockStateDeletes: 0,
  });
});

test("supercruise finds every massive rock on its way, and never looks in a field of small ones", () => {
  const way = (maxRadius: number) => {
    clearCompiledFieldCache();
    const { ctx, db } = makeDb(),
      doc = newSystemMap("sys-big");
    doc.radius = 50_000;
    doc.fields = [
      {
        ...newAsteroidField("big", 0, 0),
        procedural: true,
        shape: "ring",
        innerRadius: 2000,
        outerRadius: 10_000,
        arcStartRad: 0,
        arcSweepRad: Math.PI * 2,
        depth: 10,
        density: 60,
        minRadius: 10,
        maxRadius,
        seed: 7,
        resources: [],
        finds: [],
      },
    ];
    applySystemMap(ctx, {
      documentJson: JSON.stringify(doc),
      expectedRevision: 0n,
      sourceFingerprint: constructionHash("[]"),
      operationId: "apply-big",
    });
    const from = { x: -5000, y: -5000 },
      to = { x: 2000, y: 2200 };
    return {
      db,
      found: massiveFieldRocksAlong(db, "sys-big", from, to, 40),
      from,
      to,
    };
  };
  expect(way(16).found).toEqual([]);
  const { db, found, from, to } = way(120),
    far = Math.hypot(to.x - from.x, to.y - from.y),
    ids = new Set(found.map(({ id }) => id));
  expect(found.length).toBeGreaterThan(0);
  expect(found.every(({ radius }) => isMassive(radius))).toBe(true);
  // The same way in short pieces misses nothing either.
  for (let i = 0; i < 20; i++) {
    const at = (n: number) => ({
      x: from.x + ((to.x - from.x) * n) / 20,
      y: from.y + ((to.y - from.y) * n) / 20,
    });
    for (const { id } of massiveFieldRocksAlong(
      db,
      "sys-big",
      at(i),
      at(i + 1),
      40,
    ))
      expect(ids).toContain(id);
  }
  expect(far).toBeGreaterThan(10_000);
});

test("the wide helm sees distant silhouettes across negative cells without gaining close inspection or seeing through fog", () => {
  const { ctx, db, owner } = makeDb(),
    systemId = "sys-wide",
    doc = newSystemMap(systemId),
    field = { ...KEYSTONE_DEEP_FIELD };
  doc.fields = [field];
  const observer = { x: field.x, y: field.y + 1770 };
  const save = () => ({
    id: systemId,
    revision: 1n,
    documentJson: JSON.stringify(doc),
  });
  db.systemMapDefinition.insert(save());
  db.character.insert({ id: "pilot", shipId: "ship", owner, connected: true });
  db.worldAdmission.insert({
    characterId: "pilot",
    shipId: "ship",
    owner,
    systemId,
    revision: 1n,
  });
  db.shipWorldMotion.insert({ shipId: "ship", systemId, ...observer });
  const shown = nearbyFieldAsteroids(ctx);
  expect(shown.length).toBeGreaterThan(0);
  expect(
    shown.every((r) => Math.hypot(r.x - observer.x, r.y - observer.y) > 1000),
  ).toBe(true);
  expect(Object.keys(shown[0]!).sort()).toEqual([
    "height",
    "id",
    "radius",
    "seed",
    "systemId",
    "x",
    "y",
  ]);
  expect(
    nearbyProceduralFieldRockVeins(db, systemId, observer, () => false, 5000),
  ).toEqual([]);
  doc.ambience = { fog: { density: 1, clearM: 70, reachM: 270 } };
  db.systemMapDefinition.id.update({ ...save(), revision: 2n });
  expect(nearbyFieldAsteroids(ctx)).toEqual([]);
});
