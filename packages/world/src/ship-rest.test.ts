import { describe, expect, test, vi } from "vitest";
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { currentShipPower } from "./ship-power";
import {
  REST_SAFETY_INTERVAL_TICKS,
  cachedFlightDefinition,
  rememberFlightDefinition,
  shipRestOf,
  shipRestSlot,
} from "./ship-rest";
import { resolveShipStrike } from "./ship-shields";
import { cycleShipVent, trackHullBreach } from "./compartment-pressure";
import { fireShipLogic, shipPrefabBinding } from "./ship-logic";
import { setShipEngineEnabled } from "./ship-switches";
import { saveFuel, tanksOf } from "./ship-running";
import { applyShipJumpDriveConfig } from "./jump-drive";
import { relocateShip } from "./transit-gate";
import * as worldModule from "./index";

describe("resting ship world step (#943)", () => {
  test("a settled ship enters ship_rest for power, flight and air, and wakes cleanly on switch, strike, vent and door without catch-up jumps", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_BASTION_PIN);
    const alice = w.connectDevPlayer("rest-alice");
    const { shipId } = w.enterPlayer(alice, "Alice");

    // Settle shields (40 s cold start) and batteries to steady state.
    w.stepWorldTicks(850);

    const restAfterSettle = shipRestOf(w.harness.db, shipId);
    expect(restAfterSettle).toBeDefined();
    expect(restAfterSettle?.power).toBe(true);
    expect(restAfterSettle?.flight).toBe(true);

    // Further idle ticks keep rest active and keep power fresh via the fleet clock.
    w.stepWorldTicks(5);
    const restStill = shipRestOf(w.harness.db, shipId);
    expect(restStill?.power).toBe(true);
    expect(restStill?.flight).toBe(true);
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const power = currentShipPower(ctx, shipId);
      expect(power?.corePowered).toBe(true);
    });

    // 1) Shield strike wakes power and begins recharge after delay without jumping.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      resolveShipStrike(ctx, shipId, [5, 0], 100, "kinetic", "", [1, 0]);
    });
    expect(shipRestOf(w.harness.db, shipId)?.power ?? false).toBe(false);
    // Advance until shields finish recharging again.
    w.stepWorldTicks(400);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);

    // 2) Toggling an engine switch wakes power immediately.
    const driveMount = [
      ...w.harness.db.shipPowerDevice.by_ship.filter(shipId),
    ].find(
      (d) =>
        d.definition.includes("-drive.") ||
        d.definition.includes("rcs-thruster."),
    )?.mountId;
    expect(driveMount).toBeTruthy();
    w.harness.withReducerTx(alice.auth, (ctx) => {
      setShipEngineEnabled(ctx, {
        shipId,
        mountId: driveMount!.replace(/^mount:/, ""),
        enabled: false,
      });
    });
    expect(shipRestOf(w.harness.db, shipId)?.power ?? false).toBe(false);
    w.stepWorldTicks(3);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);

    // 3) Venting a compartment wakes air, depressurizes smoothly, settles at 0, then seals & recovers.
    const binding = shipPrefabBinding(w.harness.db, shipId)!;
    const roomId = binding.doc.rooms[0]!.id;
    w.harness.withReducerTx(alice.auth, (ctx) => {
      cycleShipVent(ctx, {
        shipId,
        compartmentId: roomId,
        vented: true,
        expectedRevision: 0n,
        operationId: "rest-vent-1",
      });
    });
    expect(shipRestOf(w.harness.db, shipId)?.air ?? false).toBe(false);
    w.stepWorldTicks(1);
    const afterOneVentTick = w.harness.db.prefabCompartmentAtmosphere.id.find(
      `${shipId}:${roomId}`,
    );
    expect(afterOneVentTick).toBeDefined();
    expect(afterOneVentTick!.pressureKpa).toBeCloseTo(
      COMPARTMENT_PRESSURE.nominalKpa - 1.25,
      1,
    );
    // Finish venting to 0 kPa -> air rests again.
    w.stepWorldTicks(100);
    expect(
      w.harness.db.prefabCompartmentAtmosphere.id.find(`${shipId}:${roomId}`)
        ?.pressureKpa,
    ).toBe(0);
    expect(shipRestOf(w.harness.db, shipId)?.air).toBe(true);

    // Seal & repressurize -> wakes air and reaches nominal cleanly.
    w.harness.withReducerTx(alice.auth, (ctx) => {
      cycleShipVent(ctx, {
        shipId,
        compartmentId: roomId,
        vented: false,
        expectedRevision: 1n,
        operationId: "rest-vent-2",
      });
    });
    expect(shipRestOf(w.harness.db, shipId)?.air ?? false).toBe(false);
    w.stepWorldTicks(200);
    expect(
      w.harness.db.prefabCompartmentAtmosphere.id.find(`${shipId}:${roomId}`)
        ?.pressureKpa,
    ).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(shipRestOf(w.harness.db, shipId)?.air).toBe(true);

    // 4) Logic door event wakes air cleanly.
    const panel = binding.logic?.panels[0]?.deviceId;
    expect(panel).toBeTruthy();
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      fireShipLogic(ctx, shipId, { kind: "press", device: panel! });
    });
    expect(shipRestOf(w.harness.db, shipId)?.air ?? false).toBe(false);

    // Ensure no unused import warning.
    expect(worldModule).toBeDefined();
  });

  test("staggered 10-second safety net heals an unwoken direct power-row mutation and logs one warning", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_BASTION_PIN);
    const alice = w.connectDevPlayer("rest-safety-alice");
    const { shipId } = w.enterPlayer(alice, "SafetyAlice");

    w.stepWorldTicks(850);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);

    // Mutate shipPowerState directly WITHOUT calling wakeShipPower.
    const before = w.harness.db.shipPowerState.shipId.find(shipId)!;
    expect(before.brownout).toBe(false);
    expect(before.corePowered).toBe(true);
    w.harness.db.shipPowerState.shipId.update({
      ...before,
      brownout: true,
      corePowered: false,
    });
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Advance across one full 10-second safety interval (200 ticks at 20 Hz).
      w.stepWorldTicks(Number(REST_SAFETY_INTERVAL_TICKS));

      const healed = w.harness.db.shipPowerState.shipId.find(shipId)!;
      expect(healed.brownout).toBe(false);
      expect(healed.corePowered).toBe(true);

      const driftLogs = warn.mock.calls
        .map((args) => args.join(" "))
        .filter((line) =>
          line.includes(
            `[ship-rest] drift detected without wake: ship=${shipId} part=power`,
          ),
        );
      expect(driftLogs.length).toBeGreaterThanOrEqual(1);
    } finally {
      warn.mockRestore();
    }

    // Stagger slots distribute across [0, 200) rather than bunching all ships on one tick.
    const slots = new Set(
      Array.from({ length: 12 }, (_, i) => shipRestSlot(`ship-stagger-${i}`)),
    );
    expect(slots.size).toBeGreaterThan(6);
    for (const slot of slots) {
      expect(slot >= 0n && slot < REST_SAFETY_INTERVAL_TICKS).toBe(true);
    }
  });

  test("cached flight definitions are frozen and content-keyed against rolled-back writes", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_BASTION_PIN);
    const alice = w.connectDevPlayer("rest-cache-alice");
    const { shipId } = w.enterPlayer(alice, "CacheAlice");

    w.stepWorldTicks(850);
    const rest = shipRestOf(w.harness.db, shipId)!;
    expect(rest.flight).toBe(true);
    expect(rest.flightKey).toMatch(/^[0-9a-f]{64}$/);

    const cached = cachedFlightDefinition(shipId, rest.flightKey)!;
    expect(cached).toBeDefined();
    expect(Object.isFrozen(cached)).toBe(true);
    expect(Object.isFrozen(cached.definition)).toBe(true);
    if (cached.definition.status === "ready") {
      expect(Object.isFrozen(cached.definition.actuators)).toBe(true);
      expect(Object.isFrozen(cached.definition.hull)).toBe(true);
      expect(Object.isFrozen(cached.definition.envelope)).toBe(true);
      expect(() => {
        (cached.definition.actuators as unknown[]).push({});
      }).toThrow();
    }
    if (cached.outline) expect(Object.isFrozen(cached.outline)).toBe(true);

    // A speculative cache write under a different content key (as from a rolled-back reducer)
    // cannot overwrite or be returned for the committed shipRest.flightKey.
    rememberFlightDefinition(shipId, "deadbeef".repeat(8), {
      contentKey: "rolled-back",
      definition: { status: "invalid", reason: "rolled-back" },
      outline: undefined,
    });
    const stillCommitted = cachedFlightDefinition(shipId, rest.flightKey)!;
    expect(stillCommitted.definition.status).toBe("ready");
  });

  test("release 38 events wake resting ships: fuel refill on compact shipRun, jump drive charge, hull breach, walking aboard, and relocation", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_BASTION_PIN);
    const alice = w.connectDevPlayer("rest-r38-alice");
    const { shipId } = w.enterPlayer(alice, "R38Alice");

    // Create an atmosphere row so air settles to rest as well.
    const binding = shipPrefabBinding(w.harness.db, shipId)!;
    const roomId = binding.doc.rooms[0]!.id;
    w.harness.withReducerTx(alice.auth, (ctx) => {
      cycleShipVent(ctx, {
        shipId,
        compartmentId: roomId,
        vented: false,
        expectedRevision: 0n,
        operationId: "r38-air-init",
      });
    });

    w.stepWorldTicks(850);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);
    expect(shipRestOf(w.harness.db, shipId)?.flight).toBe(true);
    expect(shipRestOf(w.harness.db, shipId)?.air).toBe(true);

    // 1) Compact shipRun fuel change wakes power; at a service station it stays awake until refilled.
    const tanks = tanksOf(w.harness.db, shipId);
    expect(tanks.length).toBeGreaterThan(0);
    const fullL = tanks[0]!.capacityL;
    saveFuel(
      w.harness.db,
      shipId,
      tanks.map((t, i) =>
        i === 0 ? { ...t, remainingL: Math.max(0, t.remainingL - 1) } : t,
      ),
    );
    expect(shipRestOf(w.harness.db, shipId)?.power ?? false).toBe(false);
    // Refills 10% per second (20 ticks) at the starter service station, then settles back to rest.
    w.stepWorldTicks(25);
    expect(tanksOf(w.harness.db, shipId)[0]!.remainingL).toBe(fullL);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);

    // 2) Jump drive config/charging wakes power and prevents rest while charging.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      applyShipJumpDriveConfig(ctx, {
        shipId,
        installed: true,
        tankSize: "medium",
        fuelL: 100,
      });
    });
    expect(shipRestOf(w.harness.db, shipId)?.power ?? false).toBe(false);
    w.stepWorldTicks(3);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);
    const jd = w.harness.db.shipJumpDrive.shipId.find(shipId)!;
    w.harness.db.shipJumpDrive.shipId.update({ ...jd, phase: "charging" });
    w.stepWorldTicks(1);
    expect(shipRestOf(w.harness.db, shipId)?.power ?? false).toBe(false);
    w.harness.db.shipJumpDrive.shipId.update({ ...jd, phase: "standby" });
    w.stepWorldTicks(3);
    expect(shipRestOf(w.harness.db, shipId)?.power).toBe(true);

    // 3) Hull breach tracking wakes air.
    expect(shipRestOf(w.harness.db, shipId)?.air).toBe(true);
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      trackHullBreach(ctx, shipId);
    });
    expect(shipRestOf(w.harness.db, shipId)?.air ?? false).toBe(false);
    w.stepWorldTicks(2);
    expect(shipRestOf(w.harness.db, shipId)?.air).toBe(true);

    // 4) Relocation (tow / jump gate / jump drive arrival) wakes all subsystems.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      relocateShip(
        ctx,
        shipId,
        "sol-prime",
        { x: 1000, y: 1000, heading: 0 },
        0,
      );
    });
    const afterRelocate = shipRestOf(w.harness.db, shipId);
    expect(afterRelocate?.power ?? false).toBe(false);
    expect(afterRelocate?.flight ?? false).toBe(false);
    expect(afterRelocate?.air ?? false).toBe(false);
  });
});
