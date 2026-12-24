/**
 * Real SpacetimeDB 2.19 module-harness tests for compartment atmosphere caching
 * and failed-reducer rollback safety (#892).
 */
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { metresToVoxel } from "@sidereal/sim/ship-voxel-damage";
import { SenderError } from "spacetimedb/server";
import { expect, test } from "vitest";
import {
  compartmentAtmosphereId,
  invalidateShipVoxelBreaches,
  isCompartmentSealed,
  isShipVoxelBreachCached,
  ownShipAtmosphere,
  shipLastAtmosphereStep,
  trackHullBreach,
} from "./compartment-pressure";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { applyShipVoxelDamage } from "./ship-voxel-damage";

test("real module harness: voxel breach cache and last-step state survive fresh ctx.db views across reducer calls (#892)", () => {
  const w = createWorldTestContext({ rngSeed: 89_201 });
  w.configureStarterPrefab(FED_WREN_PIN);
  const session = w.connectDevPlayer("air-cache-owner");
  const { shipId } = w.enterPlayer(session, "Breather");
  invalidateShipVoxelBreaches();

  // Prove spacetimedb/server/test-utils constructs fresh ctx.db / table views per reducer call.
  let tableA: unknown;
  let tableB: unknown;
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    tableA = ctx.db.shipVoxelDamage;
  });
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    tableB = ctx.db.shipVoxelDamage;
  });
  expect(tableA !== tableB).toBe(true);

  const binding = shipPrefabBinding(w.harness.db as any, shipId)!;
  const [ox, oy] = prefabOrigin(binding.doc);
  // Exterior hull wall of Wren's `hold` (plan [5..8, 0..3], edge y=0).
  const hullX = -(0 - oy);
  const hullY = 6.5 - ox;
  const hullZ = 1.2;

  // Apply 1 lost hull cell on a powered ship: stays breathable, and stepWorld populates the cache.
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const hit = applyShipVoxelDamage(ctx, shipId, {
      deckIndex: 0,
      x: hullX,
      y: hullY,
      z: hullZ,
      radiusM: 0.03,
      damage: 1,
      maxCells: 1,
    });
    expect(hit.breachedCount).toBe(1);
  });
  expect(isShipVoxelBreachCached(shipId)).toBe(false);

  w.stepWorldTicks(1);
  expect(isShipVoxelBreachCached(shipId)).toBe(true);
  const firstStep = shipLastAtmosphereStep(shipId);
  expect(firstStep).toBeDefined();

  // Subsequent ticks advance shipLastAtmosphereStep and keep the cache warm across fresh ctx.db views.
  w.stepWorldTicks(2);
  expect(isShipVoxelBreachCached(shipId)).toBe(true);
  expect(shipLastAtmosphereStep(shipId)!).toBeGreaterThan(firstStep!);

  const readRoom = (roomId: string) =>
    (ownShipAtmosphere as unknown as (ctx: object) => any[])(
      w.harness.viewContext(session.auth),
    ).find((r) => r.compartmentId === roomId)!;
  expect(readRoom("hold").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);

  // Because shipLastStep survives fresh ctx.db views, a 6 s step on an already-stepped vented room
  // advances by MAX_STEP_SECONDS (5 s -> empties) rather than misfiring firstStepAfterIdle (0.05 s).
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const id = compartmentAtmosphereId(shipId, "hold");
    const row = ctx.db.prefabCompartmentAtmosphere.id.find(id)!;
    ctx.db.prefabCompartmentAtmosphere.id.update({
      ...row,
      vented: true,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  });
  w.stepWorldTicks(1, 6_000_000n);
  // If firstStepAfterIdle had misfired (0.05 s cap), hold would still be > 99 kPa;
  // with MAX_STEP_SECONDS = 5 s (and hall feeding through Wren's open inner door), hold drops to ~60 kPa.
  expect(readRoom("hold").pressureKpa).toBeLessThan(70);
  // Restore hold & hall to nominal and unvented before testing the 16-cell hull breach.
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    for (const roomId of ["hold", "hall"]) {
      const id = compartmentAtmosphereId(shipId, roomId);
      const row = ctx.db.prefabCompartmentAtmosphere.id.find(id);
      if (row) {
        ctx.db.prefabCompartmentAtmosphere.id.update({
          ...row,
          vented: false,
          pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
          updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
      }
    }
  });

  // Add 15 more lost cells (16 total = 1.0 m breach): invalidates cache, next steps empty `hold`
  // while `engine` behind a closed door stays nominal.
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    for (let k = 1; k < 16; k++) {
      applyShipVoxelDamage(ctx, shipId, {
        deckIndex: 0,
        x: hullX,
        y: hullY + k * 0.0625,
        z: hullZ,
        radiusM: 0.03,
        damage: 1,
        maxCells: 1,
      });
    }
  });
  expect(isShipVoxelBreachCached(shipId)).toBe(false);

  // Step 20 seconds across 20 ticks (1 s each) to empty hold and rooms open to it;
  // `engine` behind its closed door stays at nominal pressure.
  for (let i = 0; i < 20; i++) w.stepWorldTicks(1, 1_000_000n);
  expect(isShipVoxelBreachCached(shipId)).toBe(true);
  expect(readRoom("hold").pressureKpa).toBe(0);
  expect(readRoom("engine").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
});

test("real module harness: a failed reducer rollback cannot poison voxelBreachCache (#892)", () => {
  const w = createWorldTestContext({ rngSeed: 89_202 });
  w.configureStarterPrefab(FED_WREN_PIN);
  const session = w.connectDevPlayer("air-rollback-owner");
  const { shipId } = w.enterPlayer(session, "SafeCrew");
  invalidateShipVoxelBreaches();

  const binding = shipPrefabBinding(w.harness.db as any, shipId)!;
  const [ox, oy] = prefabOrigin(binding.doc);
  const hullX = -(0 - oy);
  const hullY = 6.5 - ox;
  const hullZ = 1.2;

  // Give the ship a tracked nominal atmosphere row and warm the cache on an intact hull.
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    ctx.db.prefabCompartmentAtmosphere.insert({
      id: compartmentAtmosphereId(shipId, "hold"),
      shipId,
      compartmentId: "hold",
      pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
      vented: false,
      powered: true,
      revision: 0n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  });
  w.stepWorldTicks(1);
  expect(isShipVoxelBreachCached(shipId)).toBe(true);

  // Mutate shipVoxelDamage (16 breached cells), run trackHullBreach + isCompartmentSealed,
  // and abort the transaction with SenderError. SpacetimeDB rolls back the rows; module memory
  // must NOT retain the uncommitted breach.
  expect(() =>
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      for (let k = 0; k < 16; k++) {
        ctx.db.shipVoxelDamage.insert({
          id: `${shipId}:0:${metresToVoxel(hullX)}:${metresToVoxel(hullY) + k}:${metresToVoxel(hullZ)}`,
          shipId,
          deckIndex: 0,
          vx: metresToVoxel(hullX),
          vy: metresToVoxel(hullY) + k,
          vz: metresToVoxel(hullZ),
          integrity: 0,
          revision: 1n,
          updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
      }
      trackHullBreach(ctx, shipId);
      expect(isCompartmentSealed(ctx, shipId, "hold")).toBe(false);
      throw new SenderError("abort damage tx");
    }),
  ).toThrow("abort damage tx");

  // Rows rolled back, and cache was invalidated (never populated by the aborted reducer).
  expect([...w.harness.db.shipVoxelDamage.by_ship.filter(shipId)]).toEqual([]);
  expect(isShipVoxelBreachCached(shipId)).toBe(false);

  // Stepping the world sees the committed intact hull and keeps `hold` at nominal 101.3 kPa.
  for (let i = 0; i < 6; i++) w.stepWorldTicks(1, 500_000n);
  expect(isShipVoxelBreachCached(shipId)).toBe(true);
  const hold = (ownShipAtmosphere as unknown as (ctx: object) => any[])(
    w.harness.viewContext(session.auth),
  ).find((r) => r.compartmentId === "hold")!;
  expect(hold.pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
});
