/** The autopilot between other ships and wrecks, on the real module (#1611). */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";

type Point = { x: number; y: number };
const AT = { x: 30_000, y: -30_000 };

function between(seed: number, others: number) {
  const ship = pilotedShip("autopilot-ships", FED_WREN_PLAN_PIN, seed),
    ids = Array.from({ length: others }, (_, i) => {
      const session = ship.connectDevPlayer(`autopilot-other-${i}`);
      return ship.enterPlayer(session, `Other ${i}`).shipId;
    }),
    order = () => ship.db.shipAutopilot.shipId.find(ship.shipId)!,
    motionOf = (id: string) => shipMotionOf<ShipMotionRow>(ship.db, id)!;
  const put = (i: number, at: Point & { vx?: number; vy?: number }) =>
    ship.operator((ctx) =>
      saveShipMotion(ctx.db, {
        ...shipMotionOf<ShipMotionRow>(ctx.db, ids[i]!)!,
        ...{ heading: 0, omega: 0, vx: 0, vy: 0, ...at },
        cellX: BigInt(Math.floor(at.x / 512)),
        cellY: BigInt(Math.floor(at.y / 512)),
      }),
    );
  return {
    put,
    fly(goal: Point, during: (tick: number, y: number) => void = () => {}) {
      ship.move({ ...AT, heading: 0, vx: 0, vy: 0, omega: 0 });
      ship.stepWorldTicks(2);
      ship.run(ship.pilot.auth, (ctx) =>
        worldModule.startShipAutopilot(ctx, {
          ...{ goalX: goal.x, goalY: goal.y, sequence: ship.next() },
        }),
      );
      let room = Infinity,
        ticks = 0,
        legs = 0,
        leg: number | undefined;
      for (; order().active && ticks < 4_000; ticks++) {
        during(ticks, ship.motion().y);
        ship.stepWorldTicks(1);
        const at = ship.motion();
        for (const id of ids) {
          const other = motionOf(id);
          room = Math.min(room, Math.hypot(at.x - other.x, at.y - other.y));
        }
        if (order().legX !== leg) legs++;
        leg = order().legX;
      }
      const { x, y } = ship.motion();
      return { x, y, room, legs, reason: order().reason, s: ticks / 20 };
    },
  };
}

test("it flies round ships that lie in its way, and past one that crosses it", () => {
  const { put, fly } = between(41, 2),
    goal = { x: AT.x, y: AT.y + 1_500 };
  put(0, { x: AT.x + 4, y: AT.y + 500 });
  put(1, { x: AT.x - 60, y: AT.y + 640 });
  const round = fly(goal);
  expect(round.reason).toBe("Arrived");
  expect(round.room).toBeGreaterThan(30);
  expect(Math.hypot(round.x - goal.x, round.y - goal.y)).toBeLessThan(10);

  // It crosses the way just when the ship would come by; its pilot does not care.
  put(1, { x: AT.x + 9_000, y: AT.y });
  put(0, { x: AT.x - 9_000, y: AT.y });
  let when = 0;
  const free = fly(goal, (tick, y) => {
    if (!when && y > AT.y + 700) when = tick;
  });
  expect(free.legs).toBe(0);
  const past = fly(goal, (tick) =>
    put(0, { x: AT.x + (tick - when) * 1.25, y: AT.y + 700, vx: 25 }),
  );
  expect(past).toMatchObject({ reason: "Arrived" });
  expect(past.room).toBeGreaterThan(30);
  // A few legs, not a new row for each metre that the other ship flies.
  expect(round.legs + past.legs).toBeLessThan(12);
}, 240_000);

test("a wreck on the way of a supercruise run does not end the flight", () => {
  const { put, fly } = between(47, 1);
  put(0, { x: AT.x + 5, y: AT.y + 20_000 });
  const run = fly({ x: AT.x, y: AT.y + 40_000 });
  expect(run).toMatchObject({ reason: "Arrived" });
  // The field ends close before it; no hull has touched the other.
  expect(run.room).toBeGreaterThan(25);
}, 240_000);

test("an order to fly to a ship arrives beside it, also when it stopped there later", () => {
  const { put, fly } = between(43, 1),
    goal = { x: AT.x + 300, y: AT.y + 900 };
  put(0, goal);
  const there = fly(goal);
  expect(there).toMatchObject({ reason: "Arrived" });
  expect(there.room).toBeGreaterThan(30);
  expect(there.room).toBeLessThan(100);

  put(0, { x: AT.x + 9_000, y: AT.y });
  const late = fly(goal, (tick) => {
    if (tick === 100) put(0, goal);
  });
  expect(late).toMatchObject({ reason: "Arrived" });
  expect(late.room).toBeGreaterThan(30);
  expect(late.room).toBeLessThan(100);
}, 240_000);
