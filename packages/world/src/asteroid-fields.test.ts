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
  nearbyFieldPhysicsBodies,
  stepFieldRespawns,
  touchFieldRock,
} from "./asteroid-fields";
import { applySystemMap, nearbyFieldAsteroids } from "./system-map";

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
    character: table("id"),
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

  // Nearby view projects only rocks within 400 m and never leaks private veins/finds.
  const visible = nearbyFieldAsteroids(ctx);
  expect(visible.length).toBeGreaterThan(0);
  expect(visible.length).toBeLessThanOrEqual(128);
  for (const r of visible) {
    expect(Math.hypot(r.x - shipPos.x, r.y - shipPos.y)).toBeLessThanOrEqual(
      400,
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
