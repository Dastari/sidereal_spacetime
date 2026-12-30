import { markShipFlightDirty } from "./construction-flight-dirty";
import { expect, test } from "vitest";
import { pilotedShip } from "./pilot-test-support";
import * as world from "./index";
import { flightComputerOnline } from "./flight-computer";
import { shipPrefabBinding } from "./ship-logic";
import { wakeShipPower } from "./ship-rest";
import { burnerOf } from "./ship-running";

type Ship = ReturnType<typeof pilotedShip>;
const side = (ship: Ship, dx: number) =>
  ship.run(ship.pilot.auth, (ctx) =>
    world.setIntent(ctx, {
      sequence: ship.next(),
      dx,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
    }),
  );
const burner = (ship: Ship, enabled: boolean) =>
  ship.run(ship.pilot.auth, (ctx) =>
    world.setAfterburner(ctx, { enabled, sequence: ship.next() }),
  );
const fly = (ship: Ship) => {
  const { x, y } = ship.motion();
  ship.run(ship.pilot.auth, (ctx) =>
    world.startShipAutopilot(ctx, {
      goalX: x,
      goalY: y + 3_000,
      sequence: ship.next(),
    }),
  );
};

function disrupt(ship: Ship, on: boolean) {
  const { shipId } = ship;
  const mountId = shipPrefabBinding(ship.db, shipId)!.doc.mounts.find((m) =>
    m.component.startsWith("computer-core."),
  )!.id;
  const key = shipId + "|" + mountId;
  ship.operator((ctx) => {
    if (on)
      ctx.db.shipDisruption.insert({
        key,
        shipId,
        mountId,
        untilMicros: ctx.timestamp.microsSinceUnixEpoch + 10_000_000n,
      });
    else ctx.db.shipDisruption.key.delete(key);
    wakeShipPower(ctx.db, shipId);
  });
  ship.stepWorldTicks(1);
}

test("EMP cuts helm, IFCS braking and burner without erasing inertia or replaying input", () => {
  const ship = pilotedShip("flight-cut", undefined, 31851);
  const input = () => ship.db.input.characterId.find(ship.characterId);
  ship.move({ heading: 0, vx: 0, vy: 9, omega: 0 });
  const before = ship.motion();
  ship.intent(1, 1, true);
  burner(ship, true);
  disrupt(ship, true);
  expect(input()).toMatchObject({ throttle: 0, turn: 0, dx: 0, sprint: false });
  expect(burnerOf(ship.db, ship.shipId)?.requested).toBe(false);
  expect(ship.motion().y).toBeGreaterThan(before.y);
  expect(ship.motion().vy).toBeCloseTo(9, 4);
  expect(ship.motion().omega).toBeCloseTo(0, 5);
  expect(() => ship.intent(1)).toThrow();
  expect(() => side(ship, 1)).toThrow();
  expect(() => burner(ship, true)).toThrow();
  expect(() => fly(ship)).toThrow();
  ship.intent(0);
  burner(ship, false);
  disrupt(ship, false);
  expect(input()).toMatchObject({ throttle: 0, turn: 0, dx: 0, sprint: false });
  expect(ship.motion().vy).toBeLessThan(9);
  ship.intent(1);
  expect(input()?.throttle).toBe(1);
}, 60_000);

test("one offline step ends a ship order and requires a new command on recovery", () => {
  const ship = pilotedShip("flight-order-cut", undefined, 31852);
  const order = () => ship.db.shipAutopilot.shipId.find(ship.shipId);
  fly(ship);
  expect(order()?.active).toBe(true);
  disrupt(ship, true);
  expect(order()?.active).toBe(false);
  disrupt(ship, false);
  expect(order()?.active).toBe(false);
  fly(ship);
  expect(order()?.active).toBe(true);
}, 60_000);

test("lateral intent takes over, uses real jets, then releases on computer loss", () => {
  const ship = pilotedShip("flight-strafe", undefined, 31853);
  ship.move({ heading: Math.PI / 2, vx: 0, vy: 0, omega: 0 });
  fly(ship);
  for (let i = 0; i < 8; i++) {
    side(ship, 1);
    ship.stepWorldTicks(1);
  }
  expect(ship.db.shipAutopilot.shipId.find(ship.shipId)?.active).toBe(false);
  expect(ship.motion().vy).toBeGreaterThan(0);
  expect(Math.abs(ship.motion().omega)).toBeLessThan(0.05);
  disrupt(ship, true);
  expect(ship.db.input.characterId.find(ship.characterId)?.dx).toBe(0);
  disrupt(ship, false);
  expect(ship.db.input.characterId.find(ship.characterId)?.dx).toBe(0);
}, 60_000);

test("no flight order with a missing solve, dirty systems or a mismatched revision", () => {
  const ship = pilotedShip("flight-missing", undefined, 31854);
  const { shipId } = ship;
  ship.operator((ctx) => {
    expect(flightComputerOnline(ctx, shipId)).toBe(true);
    const power = ctx.db.shipPowerState.shipId.find(shipId)!;
    ctx.db.shipPowerState.shipId.delete(shipId);
    expect(flightComputerOnline(ctx, shipId)).toBe(false);
    ctx.db.shipPowerState.insert({
      ...power,
      instanceRevision: power.instanceRevision + 1n,
    });
    expect(flightComputerOnline(ctx, shipId)).toBe(false);
    ctx.db.shipPowerState.shipId.update(power);
    ctx.db.shipSystemsDirty.insert({
      shipId,
      reason: "damage",
      revision: ctx.timestamp.microsSinceUnixEpoch,
    });
    expect(flightComputerOnline(ctx, shipId)).toBe(false);
  });
  expect(() => fly(ship)).toThrow();
  expect(() => side(ship, -1)).toThrow();
}, 60_000);

test("a cargo mass refresh alone preserves a valid order", () => {
  const ship = pilotedShip("flight-mass", undefined, 31855);
  fly(ship);
  const order = () => ship.db.shipAutopilot.shipId.find(ship.shipId);
  ship.operator((ctx) => markShipFlightDirty(ctx, ship.shipId));
  ship.stepWorldTicks(2);
  expect(order()).toMatchObject({
    active: true,
    orderedBy: ship.characterId,
    lostMicros: 0n,
  });
}, 60_000);

test("a replacement solve cannot replay a held axis or an unattended order", () => {
  const ship = pilotedShip("flight-replace", undefined, 31856);
  const { shipId, db } = ship;
  const drop = () =>
    ship.operator((ctx) => {
      ctx.db.shipPowerLevel.shipId.delete(shipId);
      ctx.db.shipPowerState.shipId.delete(shipId);
      wakeShipPower(ctx.db, shipId);
    });
  side(ship, 1);
  drop();
  ship.stepWorldTicks(2);
  expect(db.input.characterId.find(ship.characterId)?.dx).toBe(0);
  fly(ship);
  ship.helm(false);
  drop();
  ship.stepWorldTicks(2);
  expect(db.shipAutopilot.shipId.find(shipId)?.active).toBe(false);
}, 60_000);
