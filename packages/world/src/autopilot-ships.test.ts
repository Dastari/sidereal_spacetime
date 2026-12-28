/** The autopilot between other ships and wrecks, on the real module (#1611). */
import { gateLook } from "@sidereal/content/jump-gates";
import { gateAdvice, gateToWorld, gateWait } from "@sidereal/sim/jump-gate";
import { DEFAULT_JUMP_GATE_SPEC } from "@sidereal/sim/transit-gate";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { registerTransitGate } from "./transit-gate";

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
    ...{ put, ship, order },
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
  const { put, fly, order } = between(43, 1),
    goal = { x: AT.x + 300, y: AT.y + 900 };
  put(0, goal);
  // What was ordered stays as given until the ship there can be seen (#2098).
  let asked: Point | undefined;
  const there = fly(goal, (tick) => {
    if (!tick) asked = { x: order().goalX, y: order().goalY };
  });
  expect(asked).toEqual(goal);
  expect(order()).not.toMatchObject({ goalX: goal.x, goalY: goal.y });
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

function placeRock(
  ship: ReturnType<typeof pilotedShip>,
  rock: Point,
  radius: number,
) {
  ship.operator(({ db }) => {
    const body = [...db.systemBody.iter()].find((b) => b.kind === "asteroid")!,
      motion = db.bodyWorldMotion.bodyId.find(body.id)!;
    db.systemBody.id.update({ ...body, radius });
    db.bodyWorldMotion.bodyId.update({
      ...{ ...motion, ...rock, vx: 0, vy: 0, omega: 0 },
      cellX: BigInt(Math.floor(rock.x / 400)),
      cellY: BigInt(Math.floor(rock.y / 400)),
    });
  });
}

test("it flies round a loose rock and stops beside one", () => {
  const { ship, fly } = between(53, 0),
    radius = 24,
    rock = { x: AT.x + 3, y: AT.y + 700 };
  placeRock(ship, rock, radius);
  const away = () =>
    Math.hypot(ship.motion().x - rock.x, ship.motion().y - rock.y) - radius;
  let room = Infinity;
  const past = fly({ x: AT.x, y: AT.y + 1_400 }, () => {
    room = Math.min(room, away());
  });
  expect(past.reason).toBe("Arrived");
  expect(room).toBeGreaterThan(10);

  expect(fly(rock).reason).toBe("Arrived");
  expect(away()).toBeGreaterThan(10);
  expect(away()).toBeLessThan(80);
}, 240_000);

test("behind a ship at the light of a gate it waits its turn, then goes to the light", () => {
  const { put, ship, order } = between(59, 2),
    look = gateLook("ring")!,
    gate = { x: AT.x, y: AT.y + 1_500, heading: 0 },
    wait = gateWait(gate, look),
    { systemId } = ship.motion();
  ship.operator((ctx) => {
    registerTransitGate(ctx, {
      ...{ operationId: "autopilot-queue-1", gateId: "a", name: "Near" },
      ...{ systemId, ...gate },
      specJson: JSON.stringify({ ...DEFAULT_JUMP_GATE_SPEC, look: "ring" }),
      destinationSystemId: systemId,
      ...{ destinationGateId: "b", destinationHeading: 0 },
      ...{ destinationX: 90_000, destinationY: 90_000 },
      ...{ powerAvailableMW: 100, powered: true, expectedRevision: 0n },
    });
    for (const host of [...ctx.db.stationPlanHost.iter()])
      if (host.stationId.startsWith("a-"))
        ctx.db.stationPlanHost.stationId.update({ ...host, stage: "public" });
  });
  // One at the light, one behind it.
  const second = gateToWorld(gate, [14, -look.waitM - 50]);
  put(0, wait);
  put(1, second);
  ship.move({ ...AT, heading: 0, vx: 0, vy: 0, omega: 0 });
  ship.stepWorldTicks(2);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      ...{ goalX: wait.x, goalY: wait.y, sequence: ship.next() },
    }),
  );
  let room = Infinity;
  const step = (until: () => boolean, most: number) => {
    for (let i = 0; i < most && !until(); i++) {
      ship.stepWorldTicks(1);
      const { x, y } = ship.motion();
      if (order().active)
        room = Math.min(room, Math.hypot(x - second.x, y - second.y));
    }
  };
  step(() => order().stage === "Queueing", 3_000);
  expect(order()).toMatchObject({
    active: true,
    stage: "Queueing",
    reason: "Waiting for a turn",
  });
  expect(room).toBeGreaterThan(30);
  expect(ship.motion().y).toBeLessThan(second.y);
  // A queue can last longer than the three-minute no-progress limit.
  ship.stepWorldTicks(3800);
  expect(order()).toMatchObject({
    active: true,
    stage: "Queueing",
    reason: "Waiting for a turn",
  });

  put(0, { x: AT.x + 9_000, y: AT.y });
  put(1, { x: AT.x - 9_000, y: AT.y });
  // A real obstacle can take the place of the ships. Keep the order but
  // change the explanation, then resume without another pilot command.
  placeRock(ship, wait, 12);
  step(
    () =>
      order().reason === "Rock in the gate lane" &&
      order().stage === "Queueing",
    1_000,
  );
  expect(order()).toMatchObject({
    active: true,
    stage: "Queueing",
    reason: "Rock in the gate lane",
  });
  expect(wait.y - ship.motion().y).toBeGreaterThan(22);
  placeRock(ship, { x: AT.x + 8000, y: AT.y }, 12);
  step(() => !order().active, 3_000);
  expect(order().reason).toBe("Arrived");
  expect(gateAdvice(gate, look, ship.motion())).toBeUndefined();
}, 240_000);
