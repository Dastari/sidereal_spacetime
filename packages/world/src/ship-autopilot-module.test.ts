import { afterEach, expect, test, vi } from "vitest";
import { gateLook } from "@sidereal/content/jump-gates";
import { gateAdvice, gateWait, inGate } from "@sidereal/sim/jump-gate";
import { DEFAULT_JUMP_GATE_SPEC } from "@sidereal/sim/transit-gate";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { AUTOPILOT } from "./ship-autopilot";
import { settleShip } from "./ship-running";
import { updatePart } from "./ship-parts-kept";
import { registerTransitGate } from "./transit-gate";

afterEach(() => vi.restoreAllMocks());

type Ship = ReturnType<typeof pilotedShip>;
const order = (ship: Ship) => ship.db.shipAutopilot.shipId.find(ship.shipId);
const fly = (ship: Ship, by = ship.pilot, ahead = 60_000) => {
  const { x, y, heading } = ship.motion(),
    goal = {
      goalX: x - Math.sin(heading) * ahead,
      goalY: y + Math.cos(heading) * ahead,
    };
  ship.run(by.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, { ...goal, sequence: ship.next() }),
  );
  return { x: goal.goalX, y: goal.goalY };
};
/** Steps until this holds, and says after how many ticks. */
const until = (ship: Ship, done: () => boolean, most: number) => {
  for (let i = 0; i < most; i++) {
    if (done()) return i;
    ship.stepWorldTicks(1);
  }
  throw Error(
    `Not within ${most} ticks: ${JSON.stringify(order(ship)?.stage)}`,
  );
};

test("the ship flies on when the pilot stands up, and stops at its goal with nobody at the helm", () => {
  const ship = pilotedShip("autopilot-stands-up");
  const goal = fly(ship),
    field = () => ship.db.shipTransit.shipId.find(ship.shipId);
  until(ship, () => (field()?.speed ?? 0) > 5_000, 600);
  ship.helm(false);
  expect(ship.db.station.shipId.find(ship.shipId)?.occupantId).toBeUndefined();
  // Whoever is not at the helm neither starts, nor changes, nor stops it.
  expect(() => fly(ship)).toThrow("Occupy the helm first");
  expect(() =>
    ship.run(ship.pilot.auth, (ctx) =>
      worldModule.stopShipAutopilot(ctx, { sequence: ship.next() }),
    ),
  ).toThrow("Occupy the helm first");
  expect(order(ship)).toMatchObject({ active: true, goalX: goal.x });

  until(ship, () => !order(ship)!.active, 2_400);
  expect(order(ship)!.reason).toBe("Arrived");
  const { x, y, vx, vy, omega } = ship.motion();
  expect(Math.hypot(x - goal.x, y - goal.y)).toBeLessThan(5);
  expect([vx, vy, omega]).toEqual([0, 0, 0]);
  expect(field()).toBeNull();
}, 120_000);

test("a hand on the controls takes over, and lost power ends it", () => {
  const ship = pilotedShip("autopilot-power");
  fly(ship, ship.pilot, 3_000);
  until(ship, () => Math.hypot(ship.motion().vx, ship.motion().vy) > 5, 600);
  ship.intent(0, 0);
  expect(order(ship)!.active).toBe(true);
  ship.intent(0, 0.5);
  expect(order(ship)).toMatchObject({
    active: false,
    reason: "Manual control",
  });

  fly(ship, ship.pilot, 3_000);
  ship.stepWorldTicks(10);
  ship.helm(false);
  ship.operator((ctx) => {
    settleShip(ctx.db, ship.shipId);
    for (const device of [
      ...ctx.db.shipPowerDevice.by_ship.filter(ship.shipId),
    ]) {
      updatePart(ctx.db, "shipPowerDevice", { ...device, energyJ: 0 });
      ctx.db.shipDeviceSwitch.insert({
        ...{ deviceId: device.id, shipId: ship.shipId },
        ...{ enabled: false, revision: 1n },
      });
    }
  });
  const ticks = until(ship, () => !order(ship)!.active, 200);
  expect(ticks).toBeGreaterThanOrEqual(Number(AUTOPILOT.lostMicros / 50_000n));
  expect(order(ship)!.reason).toBe("No power");
}, 120_000);

test("with everybody logged out the ship brakes to a stop", () => {
  const ship = pilotedShip("autopilot-alone");
  fly(ship, ship.pilot, 9_000);
  until(ship, () => Math.hypot(ship.motion().vx, ship.motion().vy) > 20, 600);
  ship.disconnectPlayer(ship.pilot);
  ship.stepWorldTicks(100);
  expect(order(ship)).toMatchObject({ active: true, reason: "" });
  until(ship, () => !order(ship)!.active, 1_500);
  expect(order(ship)!.reason).toBe("Nobody aboard");
  expect(ship.motion()).toMatchObject({ vx: 0, vy: 0, omega: 0 });
}, 120_000);

test("from behind a gate it flies round it and stops before the light, ready to open it", () => {
  const ship = pilotedShip("autopilot-to-a-gate"),
    { x, y, systemId } = ship.motion(),
    look = gateLook("ring")!,
    // The ship is behind the gate and a little aside.
    gate = { x: x + 60, y: y - 900, heading: 0 };
  ship.operator((ctx) => {
    registerTransitGate(ctx, {
      ...{
        operationId: "autopilot-gate-1",
        gateId: "a",
        systemId,
        name: "Near",
      },
      ...gate,
      specJson: JSON.stringify({ ...DEFAULT_JUMP_GATE_SPEC, look: "ring" }),
      ...{ destinationSystemId: systemId, destinationGateId: "b" },
      ...{ destinationX: 90_000, destinationY: 90_000, destinationHeading: 0 },
      ...{ powerAvailableMW: 100, powered: true, expectedRevision: 0n },
    });
    for (const host of [...ctx.db.stationPlanHost.iter()])
      if (host.stationId.startsWith("a-"))
        ctx.db.stationPlanHost.stationId.update({ ...host, stage: "public" });
  });
  const wait = gateWait(gate, look);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      ...{ goalX: wait.x, goalY: wait.y, sequence: ship.next() },
    }),
  );
  let nearest = Infinity;
  until(
    ship,
    () => {
      const at = inGate(gate, ship.motion());
      if (at.along > -look.waitM)
        nearest = Math.min(nearest, Math.hypot(at.side, at.along));
      return !order(ship)!.active;
    },
    6_000,
  );
  expect(order(ship)!.reason).toBe("Arrived");
  // Never through the rings or their walls.
  expect(nearest).toBeGreaterThan(150);
  expect(gateAdvice(gate, look, ship.motion())).toBeUndefined();

  // The depot of Acubens lies at its gate: beside the gate a ship is still in its range, and not in the
  // way of those that come out.
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      ...{ goalX: gate.x, goalY: gate.y, sequence: ship.next() },
    }),
  );
  until(ship, () => !order(ship)!.active, 6_000);
  expect(order(ship)!.reason).toBe("Arrived");
  const beside = inGate(gate, ship.motion());
  expect(Math.hypot(beside.side, beside.along)).toBeLessThan(250);
  expect(Math.abs(beside.side)).toBeGreaterThan(50);
}, 120_000);
