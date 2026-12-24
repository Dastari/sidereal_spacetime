import { describe, expect, test } from "vitest";
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { currentShipPower } from "./ship-power";
import { shipRestOf } from "./ship-rest";
import { resolveShipStrike } from "./ship-shields";
import { cycleShipVent } from "./compartment-pressure";
import { fireShipLogic, shipPrefabBinding } from "./ship-logic";
import { setShipEngineEnabled } from "./ship-switches";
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
});
