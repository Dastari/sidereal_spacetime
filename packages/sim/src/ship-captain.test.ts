import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { expect, test } from "vitest";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import {
  CAPTAIN,
  convoyThrottle,
  facePast,
  fleeSteering,
  holdsTrigger,
  nextCaptainStage,
  partToAimAt,
  patrolSteering,
  roundRocks,
  shieldTurn,
  type CaptainFacts,
} from "./ship-captain";

const calm: CaptainFacts = {
  ...{ stage: "patrol", inStageS: 0, stuckS: 0, guns: 1, mains: 1 },
  ...{ loaded: true, recalled: false },
};
const next = (facts: Partial<CaptainFacts>) =>
  nextCaptainStage({ ...calm, ...facts });

test("a captain warns, fights, breaks off and gives up in this order", () => {
  const prey = { cargo: true, shotFirst: false, inSight: true, spared: false },
    far = { ...prey, inSight: false };
  expect(next({})).toBe("patrol");
  expect(next({ target: { ...prey, cargo: false } })).toBe("patrol");
  // What only its scanner has seen gets no word yet, but nobody shakes it off by a few metres.
  expect(next({ target: far })).toBe("patrol");
  expect(next({ stage: "warning", inStageS: 19, target: far })).toBe("warning");
  expect(next({ stage: "attack", target: far })).toBe("attack");
  expect(next({ target: prey })).toBe("warning");
  // A crew below its level is only told so, unless it shoots.
  const spared = { ...prey, spared: true };
  expect(next({ stage: "watching", inStageS: 60, target: spared })).toBe(
    "watching",
  );
  expect(next({ stage: "watching", target: prey })).toBe("warning");
  expect(next({ target: { ...spared, shotFirst: true } })).toBe("attack");
  expect(next({ stage: "warning", inStageS: 19, target: prey })).toBe(
    "warning",
  );
  expect(next({ stage: "warning", inStageS: 20, target: prey })).toBe("attack");
  expect(next({ target: { ...far, cargo: false, shotFirst: true } })).toBe(
    "attack",
  );
  // Half of its guns, half of its thrust, no round left, or called home.
  for (const lost of [
    { guns: 0.5 },
    { mains: 0.5 },
    { loaded: false },
    { recalled: true },
  ])
    expect(next({ stage: "attack", target: prey, ...lost })).toBe("leaving");
  expect(next({ stage: "leaving", target: prey })).toBe("leaving");
  expect(next({ stage: "leaving", stuckS: 5 })).toBe("beaten");
  expect(next({ stage: "attack", mains: 0, target: prey })).toBe("beaten");
  expect(next({ stage: "beaten", target: prey })).toBe("beaten");
});

const part = (id: string, kind: "gun" | "main", y: number, works = true) => ({
  ...{ id, kind, x: 0, y, works },
});
test("it aims at guns, then at engines, stays on a part until it is gone, and then stops", () => {
  const parts = [
      part("e", "main", 1),
      part("a", "gun", 9),
      part("b", "gun", 5),
    ],
    me = { x: 0, y: 0 };
  expect(partToAimAt(parts, me, "")?.id).toBe("b");
  expect(partToAimAt(parts, me, "a")?.id).toBe("a");
  const disarmed = parts.map((p) => ({ ...p, works: p.kind === "main" }));
  expect(partToAimAt(disarmed, me, "a")?.id).toBe("e");
  expect(
    partToAimAt(
      disarmed.map((p) => ({ ...p, works: false })),
      me,
      "e",
    ),
  ).toBeUndefined();
});

test("it does not shoot past the helm at a part, while another part is free", () => {
  const me = { x: 0, y: 0 },
    parts = [part("behind the helm", "gun", 10), part("free", "main", 30)];
  parts[1] = { ...parts[1], x: 20 };
  const helm = [{ x: parts[0].x, y: parts[0].y - 3 }];
  expect(partToAimAt(parts, me, "", helm)?.id).toBe("free");
  // With no choice it takes what is left.
  expect(partToAimAt([parts[0]], me, "", helm)?.id).toBe("behind the helm");
});

test("it fires a volley at once, and leaves time to answer", () => {
  const second = [0, 1, 2, 3, 4, 5].map((s) => holdsTrigger(s + 0.2));
  expect(second).toEqual([true, false, false, true, false, false]);
});

test("a rock does not stop it: it flies round to a ship behind it, on its rounds and in flight", () => {
  const envelope = {
      ...{ forward: 7, reverse: 5, left: 1, right: 1 },
      ...{ angularPositive: 1, angularNegative: 1 },
    },
    rocks = [
      { x: 0, y: 0, radius: 17 },
      { x: 70, y: -10, radius: 12 },
    ],
    wide = 15;
  type Stick = { turn: number; throttle: number };
  /** Flies for so many seconds, without inertia, and says how near it came to a rock. */
  const fly = (
    from: { x: number; y: number; heading: number },
    seconds: number,
    steer: (
      ship: typeof from & { vx: number; vy: number; omega: number },
    ) => Stick,
  ) => {
    const ship = { ...from, vx: 0, vy: 0, omega: 0 };
    let room = Infinity;
    for (let t = 0; t < seconds; t += 0.05) {
      const { turn, throttle } = steer(ship);
      ship.heading += turn * PREFAB_FLIGHT_PROFILE.maxAngularSpeed * 0.05;
      ship.vx = -Math.sin(ship.heading) * throttle * SHIP_FLIGHT_SPEED.forward;
      ship.vy = Math.cos(ship.heading) * throttle * SHIP_FLIGHT_SPEED.forward;
      ship.x += ship.vx * 0.05;
      ship.y += ship.vy * 0.05;
      for (const r of rocks)
        room = Math.min(
          room,
          Math.hypot(ship.x - r.x, ship.y - r.y) - r.radius,
        );
    }
    return { ...ship, room };
  };
  const south = { x: 5, y: -200, heading: 0 },
    round = (ship: { x: number; y: number }) => (goal: typeof ship) =>
      roundRocks(ship, goal, rocks, wide);
  // The other ship keeps close to the rock, on the far side of it.
  const prey = { x: 0, y: 30, vx: 0, vy: 0 };
  const hunter = fly(south, 60, (ship) =>
    facePast(ship, prey, prey, CAPTAIN.fightM, envelope, rocks, wide),
  );
  expect(hunter.room).toBeGreaterThan(wide);
  for (const r of rocks) {
    const x = prey.x - hunter.x,
      y = prey.y - hunter.y;
    const beside =
      Math.abs((r.x - hunter.x) * y - (r.y - hunter.y) * x) / Math.hypot(x, y);
    const behind = (r.x - hunter.x) * x + (r.y - hunter.y) * y <= 0;
    expect(behind || beside > r.radius).toBe(true);
  }
  const guard = fly(south, 60, (ship) =>
    patrolSteering(ship, { x: 0, y: 500 }, envelope, round(ship)),
  );
  expect(guard.room).toBeGreaterThan(wide);
  expect(guard.y).toBeGreaterThan(60);
  const runner = fly(south, 20, (ship) =>
    fleeSteering(ship, { x: 5, y: -400 }, envelope, round(ship)),
  );
  expect(runner.room).toBeGreaterThan(wide);
  expect(runner.y).toBeGreaterThan(200);
  // At rest beside a rock, out of sight already: cruise alone never got it away from there.
  const depot = { x: 0, y: 0 },
    ice = [
      { x: 1_099, y: 983, radius: 8 },
      { x: 1_207, y: 1_065, radius: 14 },
    ];
  const stuck = fly({ x: 1_072, y: 948, heading: -1.77 }, 60, (ship) =>
    fleeSteering(ship, depot, envelope, (goal) =>
      roundRocks(ship, goal, ice, wide),
    ),
  );
  expect(Math.hypot(stuck.x, stuck.y)).toBeGreaterThan(2_000);
});

test("a captain keeps a clear stern and turns the stronger shoulder into fire", () => {
  const ship = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 },
    enemy = { ...ship, y: 100 };
  const envelope = {
    forward: 7,
    reverse: 5,
    left: 1,
    right: 1,
    angularPositive: 1,
    angularNegative: 1,
  };
  const aim = (rocks: { x: number; y: number; radius: number }[]) =>
    facePast(ship, enemy, enemy, 230, envelope, rocks, 12);
  expect(aim([]).throttle).toBeLessThan(0);
  expect(aim([{ x: 0, y: -35, radius: 12 }]).throttle).toBe(0);
  expect(shieldTurn(ship, enemy, envelope, 1).turn).toBeGreaterThan(0);
  expect(shieldTurn(ship, enemy, envelope, -1).turn).toBeLessThan(0);
});

test("orders set the warning, damage threshold and spacing of volleys", () => {
  const target = {
    cargo: true,
    shotFirst: false,
    inSight: true,
    spared: false,
  };
  expect(
    nextCaptainStage({ ...calm, stage: "warning", target, inStageS: 22 }, 25),
  ).toBe("warning");
  expect(nextCaptainStage({ ...calm, mains: 0.6 }, 20, 0.7)).toBe("leaving");
  expect(holdsTrigger(0.6, 0.85, 3.15)).toBe(true);
  expect(holdsTrigger(0.6, 0.4, 2.6)).toBe(false);
});

test("a convoy brakes for the stopped leader, not for a ship abeam or astern", () => {
  const ship = { x: 0, y: 0, vx: 0, vy: 30, heading: 0, omega: 0 };
  const envelope = {
    forward: 7,
    reverse: 5,
    left: 1,
    right: 1,
    angularPositive: 1,
    angularNegative: 1,
  };
  const limit = (x: number, y: number, vy = 0) =>
    convoyThrottle(ship, { ...ship, x, y, vy }, 90, envelope);
  expect(limit(0, 90)).toBe(0);
  expect(limit(0, 150)).toBeLessThan(1);
  expect(limit(0, 150, 30)).toBe(1);
  expect(limit(100, 20)).toBe(1);
  expect(limit(0, -10)).toBe(1);
});
