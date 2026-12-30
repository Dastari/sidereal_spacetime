import { afterEach, expect, test, vi } from "vitest";
import { gateLook } from "@sidereal/content/jump-gates";
import {
  GATE_LANE_M,
  gateAdvice,
  gateToWorld,
  gateWait,
  inGate,
} from "@sidereal/sim/jump-gate";
import { POWER_HELP } from "@sidereal/sim/power-help";
import { DEFAULT_JUMP_GATE_SPEC } from "@sidereal/sim/transit-gate";
import * as worldModule from "./index";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { pilotedShip } from "./pilot-test-support";
import { STALE_SHIP_POWER_ERROR } from "./pilot-intent-guard";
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
  expect(ticks).toBe(1);
  expect(order(ship)!.reason).toBe(`No power. ${POWER_HELP}`);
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

function flyToRing(
  ship: Ship,
  gate: { x: number; y: number; heading: number },
) {
  const { systemId } = ship.motion(),
    look = gateLook("ring")!;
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
}

test.each([
  [235, 204, 198, 0, 1],
  [350, -3, 181, 180, -1],
])(
  "the Mule lines up from %i m without manual thrust",
  (range, offset, bow, direction, along) => {
    const ship = pilotedShip(
        "approach-" + range,
        SHIP_PLAN_PINS.find((p) => p.prefabId === "ind.m.mule-plan")!,
        range,
      ),
      gate = { x: 30_000, y: -30_000, heading: (direction * Math.PI) / 180 },
      // The target card measures to the waiting point. The world marker
      // distinguishes the near (outbound) and far (return) sides of it.
      at = gateToWorld(gate, [
        GATE_LANE_M + offset,
        -gateLook("ring")!.waitM + along * Math.sqrt(range ** 2 - offset ** 2),
      ]);
    ship.move({
      ...at,
      heading: (-bow * Math.PI) / 180,
      vx: 0,
      vy: 0,
      omega: 0,
    });
    flyToRing(ship, gate);
    // A busy server takes one 50 ms step even when the timer runs every 500 ms.
    for (let i = 0; i < 2_400 && order(ship)!.active; i++)
      ship.stepWorldTicks(1, 500_000n);
    expect(order(ship)!.reason).toBe("Arrived");
    expect(gateAdvice(gate, gateLook("ring")!, ship.motion())).toBeUndefined();
  },
  240_000,
);

test("from behind a gate it flies round it and stops before the light, ready to open it", () => {
  const ship = pilotedShip("autopilot-to-a-gate"),
    { x, y } = ship.motion(),
    look = gateLook("ring")!,
    // The ship is behind the gate and a little aside.
    gate = { x: x + 60, y: y - 900, heading: 0 };
  flyToRing(ship, gate);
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

test("a ship that nobody flies comes to rest by itself, a dead one drifts on", () => {
  const ship = pilotedShip("autopilot-left", undefined, 31),
    speed = () => Math.hypot(ship.motion().vx, ship.motion().vy);
  ship.intent(1, 0.3);
  ship.stepWorldTicks(4);
  // The pilot is only out of touch for a moment: nothing takes the ship.
  ship.stepWorldTicks(40);
  expect(order(ship)).toBeNull();
  ship.move({ vx: 20, vy: 5, omega: 0.4 });
  ship.helm(false);
  ship.stepWorldTicks(2);
  expect(order(ship)).toMatchObject({ active: true, orderedBy: "" });
  // Whoever sits down and touches the controls has the ship at once.
  ship.helm(true);
  ship.intent(1);
  expect(order(ship)).toMatchObject({ active: false });
  ship.helm(false);
  const rows = new Set<string>(),
    seen = () => {
      const { active, stage, stageMicros } = order(ship)!;
      rows.add([active, stage, stageMicros].join());
      return !active;
    };
  ship.stepWorldTicks(1);
  until(ship, seen, 1_200);
  expect(order(ship)!.reason).toBe("Nobody at the helm");
  expect(ship.motion()).toMatchObject({ vx: 0, vy: 0, omega: 0 });
  // At rest it costs nothing: no more orders, not one new row of the ship, and the step leaves it out.
  const { serverTick } = ship.motion();
  ship.stepWorldTicks(100);
  seen();
  expect(ship.motion().serverTick).toBe(serverTick);
  expect(ship.db.shipRest.shipId.find(ship.shipId)?.flight).toBe(true);
  // One row when it begins, one when it ends; the first is the row that the pilot ended.
  expect(rows.size).toBeLessThanOrEqual(3);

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
  ship.stepWorldTicks(60);
  ship.move({ vx: 6, vy: 0, omega: 0 });
  ship.stepWorldTicks(200);
  expect(speed()).toBeCloseTo(6);
  expect(order(ship)!.active).toBe(false);
}, 120_000);

test("stale power rejects autopilot and gate orders until a fresh solve", () => {
  const ship = pilotedShip("autopilot-behind");
  const gate = () =>
    ship.run(ship.pilot.auth, (ctx) =>
      worldModule.requestShipTransit(ctx, {
        ...{ operationId: "behind-gate", gateId: "no-such-gate" },
        shipId: ship.shipId,
      }),
    );
  ship.advanceMicros(150_000n);
  expect(() => fly(ship)).toThrow(STALE_SHIP_POWER_ERROR);
  expect(order(ship)).toBeNull();
  expect(gate).toThrow("control station required");
  ship.stepWorldTicks(1);
  fly(ship);
  expect(order(ship)).toMatchObject({ active: true });
  expect(gate).toThrow("Transit gate not found");
  ship.stepWorldTicks(1);
  ship.helm(false);
  ship.advanceMicros(150_000n);
  expect(gate).toThrow("control station required");
}, 120_000);
