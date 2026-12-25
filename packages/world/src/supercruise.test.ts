import { afterEach, expect, test, vi } from "vitest";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { hitInField } from "./supercruise";

afterEach(() => vi.restoreAllMocks());

/** At the helm in supercruise, at this speed or more. */
function inField(name: string, speed: number) {
  const ship = pilotedShip(name);
  const press = (enabled: boolean) =>
    ship.run(ship.pilot.auth, (ctx) =>
      worldModule.setSupercruise(ctx, {
        enabled,
        goalX: undefined,
        goalY: undefined,
        sequence: ship.next(),
      }),
    );
  const field = () => ship.db.shipTransit.shipId.find(ship.shipId);
  const forward = () => {
    const { vx, vy, heading } = ship.motion();
    return vy * Math.cos(heading) - vx * Math.sin(heading);
  };
  press(true);
  for (let i = 0; i < 400 && (field()?.speed ?? 0) < speed; i++) {
    ship.intent(0, 0);
    ship.stepWorldTicks(1);
  }
  expect(field()?.speed).toBeGreaterThanOrEqual(speed);
  return { ship, press, field, forward };
}

test("no supercruise at the clamps of a berth: the shields keep their power", () => {
  const ship = pilotedShip("supercruise-berth");
  ship.db.stationBerthClaim.insert({
    shipId: ship.shipId,
    stationId: "station",
    berthKey: "station/1",
    berthId: "1",
    wantedBerthId: "",
    entryId: "",
    kind: "collar",
    characterId: ship.characterId,
    phase: "docked",
    collarM: 0,
    shiftM: 0,
    fromX: 0,
    fromY: 0,
    fromVx: 0,
    fromVy: 0,
    fromHeading: 0,
    fromOmega: 0,
    toX: 0,
    toY: 0,
    toHeading: 0,
    moveSeconds: 0,
    collarOut: true,
    doorOpened: false,
    queuedMicros: 0n,
    phaseMicros: 0n,
    expiresMicros: 0n,
    revision: 1n,
  });
  expect(() =>
    ship.run(ship.pilot.auth, (ctx) =>
      worldModule.setSupercruise(ctx, {
        enabled: true,
        goalX: undefined,
        goalY: undefined,
        sequence: ship.next(),
      }),
    ),
  ).toThrow("Undock first");
  expect(ship.db.shipTransit.shipId.find(ship.shipId)).toBeNull();
});

test("a pilot who lets go is in ordinary cruise when the field has run down, and can brake", () => {
  const { ship, press, field, forward } = inField("supercruise-let-go", 50_000);
  press(false);
  expect(field()).toMatchObject({ reason: "", ending: "Let go" });
  expect(() => press(true)).toThrow("still running down");
  let ticks = 0,
    last = field()!.speed;
  while (field() && ++ticks < 100) {
    ship.stepWorldTicks(1);
    const now = field()?.speed ?? forward();
    expect(now).toBeLessThan(last);
    last = now;
  }
  // Half the run-up: about half of the three seconds.
  expect(ticks).toBeGreaterThan(20);
  expect(ticks).toBeLessThan(45);
  const cruise = forward();
  expect(cruise).toBeGreaterThan(80);
  ship.intent(0, 0);
  ship.stepWorldTicks(20);
  expect(forward()).toBeLessThan(cruise);
}, 120_000);

test("a hit breaks the field, but not the run-up before it", () => {
  const slow = inField("supercruise-hit-early", 20);
  hitInField(slow.ship.db, slow.ship.shipId);
  expect(slow.field()).toMatchObject({ reason: "", ending: "" });
  const { ship, field, forward } = inField("supercruise-hit", 50_000);
  hitInField(ship.db, ship.shipId);
  expect(field()).toMatchObject({ reason: "", ending: "Hit" });
  let ticks = 0;
  while (!field()!.reason && ++ticks < 40) ship.stepWorldTicks(1);
  expect(ticks).toBeLessThan(15);
  expect(field()).toMatchObject({ reason: "Hit", speed: 0 });
  expect(forward()).toBeGreaterThan(80);
}, 120_000);
