import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import {
  cruiseSpeed,
  guidance,
  parseFlightEnvelope,
  routeLeg,
} from "./autopilot";
import { toAuthoredFrameMotion, toCenterOfMassMotion } from "./flight-frame";
import { pilotDesiredMotion, solveFlight, straightCruise } from "./ifcs";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { compilePrefabFlight } from "./prefab-handling";

const envelope = {
  forward: 7,
  reverse: 5,
  left: 1,
  right: 1,
  angularPositive: 1,
  angularNegative: 1,
};
const ship = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
it("wraps headings, finishes at rest and requests no boost in a drift", () => {
  expect(
    guidance(
      { ...ship, heading: Math.PI * 2 - 0.04 },
      { x: 0, y: 1e4 },
      envelope,
    ).turn,
  ).toBeGreaterThan(0);
  expect(guidance({ ...ship, vx: 5 }, { x: 0, y: 1e4 }, envelope).sprint).toBe(
    false,
  );
  expect(guidance({ ...ship, vy: 55 }, { x: 0, y: 2 }, envelope).stage).toBe(
    "Braking",
  );
  expect(guidance(ship, ship, envelope).stage).toBe("Arrived");
});
it("reads directional limits", () => {
  expect(parseFlightEnvelope(JSON.stringify(envelope))).toEqual(envelope);
  for (const json of [
    undefined,
    "null",
    "{}",
    "bad",
    JSON.stringify({ ...envelope, left: -1 }),
    JSON.stringify({ ...envelope, cruiseSpeed: 201 }),
  ])
    expect(parseFlightEnvelope(json)).toBeUndefined();
});
it("limits yaw by the opposite jets and leaves room for stopping", () => {
  const weak = { ...envelope, angularNegative: 0.04 };
  const left = guidance(ship, { x: -100, y: 100 }, weak);
  const right = guidance(ship, { x: 100, y: 100 }, weak);
  expect(left.turn).toBeGreaterThan(0);
  expect(left.turn).toBeLessThan(-right.turn);
  const rate = left.turn * PREFAB_FLIGHT_PROFILE.maxAngularSpeed;
  expect(rate ** 2 / (2 * weak.angularNegative) + 0.2 * rate).toBeLessThan(
    Math.PI / 4,
  );
  // At a bearing crossing, zero turn requests active angular braking.
  const crossing = guidance({ ...ship, omega: 0.02 }, { x: 0, y: 1500 }, weak);
  expect(crossing).toEqual({
    stage: "Aligning",
    throttle: 0,
    turn: 0,
    sprint: false,
  });
  expect(guidance({ ...ship, omega: 0.25 }, ship, weak).stage).toBe("Braking");
});
it.each([
  ["fed.s.wren", 0, 1500, 50],
  ["fed.l.bastion", 2, 1500, 66],
  ["fed.l.bastion", 4, 1500, 66],
  ["fed.l.albatross-fleet", 2, 1500, 120],
  ["fed.l.bastion", 4, 25_000, 230],
] as const)(
  "flies %s with %i ticks of delay to a %i m off-axis fix",
  (id, lag, distance, limit) => {
    const d = compilePrefabFlight(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    );
    const goal = { x: distance * 0.6, y: -distance * 0.8 };
    const bearing = Math.atan2(-goal.x, goal.y);
    const history = [ship];
    let m = ship,
      peak = 0,
      overshoot = 0,
      aligned = Infinity,
      arrived = Infinity;
    for (let i = 0; i < limit * 20; i++) {
      const cmd = guidance(history[Math.max(0, i - lag)], goal, d.envelope);
      if (cmd.stage === "Arrived") {
        arrived = i / 20;
        break;
      }
      if (cmd.throttle && !Number.isFinite(aligned)) aligned = i / 20;
      // The shared world consumes a command for three 60 Hz substeps at
      // the centre of mass, then publishes the authored frame to the helm.
      const speed = straightCruise(m, cmd)
        ? cruiseSpeed(d.envelope)
        : SHIP_FLIGHT_SPEED.forward;
      let body = toCenterOfMassMotion(m, d.mass);
      for (let j = 0; j < 3; j++) {
        const desired = pilotDesiredMotion(
          body,
          cmd,
          speed,
          SHIP_FLIGHT_SPEED.reverse,
          PREFAB_FLIGHT_PROFILE.maxAngularSpeed,
        );
        body = solveFlight(
          body,
          desired,
          d.mass,
          d.actuators,
          true,
          PREFAB_FLIGHT_PROFILE,
          d.envelope,
        ).motion;
      }
      m = toAuthoredFrameMotion(body, d.mass);
      history.push(m);
      peak = Math.max(peak, Math.hypot(m.vx, m.vy));
      if (i / 20 < aligned + 1) {
        const delta = bearing - m.heading;
        overshoot = Math.max(
          overshoot,
          Math.atan2(Math.sin(delta), Math.cos(delta)),
        );
      }
    }
    expect((overshoot * 180) / Math.PI).toBeLessThan(0.5);
    expect(aligned).toBeLessThan(id === "fed.l.albatross-fleet" ? 16 : 10);
    if (id !== "fed.l.albatross-fleet")
      expect(peak).toBeGreaterThan(SHIP_FLIGHT_SPEED.forward);
    if (distance === 25_000) {
      expect(peak).toBeCloseTo(200, 5);
      // Braking completes on the near side of the fix even with stale poses.
      expect(
        Math.max(...history.map((p) => 0.6 * p.x - 0.8 * p.y)),
      ).toBeLessThan(distance);
    }
    expect(arrived).toBeLessThan(limit);
    expect(Math.hypot(goal.x - m.x, goal.y - m.y)).toBeLessThan(4);
    expect(Math.hypot(m.vx, m.vy)).toBeLessThan(0.45);
  },
  15000,
);
it("eases down through cruise without dropping the speed modifier at every braking sample", () => {
  for (const vy of [51, 49, 46, 44]) {
    const command = guidance(
      { ...ship, vy },
      { x: 0, y: 370 },
      { ...envelope, reverse: 5.53 },
    );
    expect(command.sprint).toBe(true);
    expect(command.throttle * cruiseSpeed(envelope)).toBeGreaterThan(30);
    expect(command.throttle * cruiseSpeed(envelope)).toBeLessThan(44);
  }
});
it("goes around what stands in the way, and still reaches a goal beside it", () => {
  const stands = [
    { x: 0, y: 5_000, radius: 400 },
    { x: 700, y: 5_000, radius: 200 },
  ];
  const gap = (a: { x: number; y: number }, b: typeof a, o: typeof a) => {
    const t = Math.max(
      0,
      Math.min(
        1,
        ((o.x - a.x) * (b.x - a.x) + (o.y - a.y) * (b.y - a.y)) /
          ((b.x - a.x) ** 2 + (b.y - a.y) ** 2),
      ),
    );
    return Math.hypot(a.x + t * (b.x - a.x) - o.x, a.y + t * (b.y - a.y) - o.y);
  };
  for (const [from, goal] of [
    [
      { x: 10, y: 0 },
      { x: 0, y: 9_000 },
    ],
    // Its goal is on the far side, close to the wall.
    [
      { x: 0, y: 0 },
      { x: 0, y: 5_250 },
    ],
    // It has just left its berth, on the wrong side.
    [
      { x: 0, y: 4_800 },
      { x: 0, y: 20_000 },
    ],
  ]) {
    const near = Math.min(400, Math.hypot(goal.x, goal.y - 5_000));
    let at = from,
      legs = 0;
    for (; ; legs++) {
      const next = routeLeg(at, goal, stands) ?? goal;
      // Straight out first, when it starts inside.
      if (legs || from.y === 0)
        expect(gap(at, next, stands[0])).toBeGreaterThanOrEqual(near - 1.01);
      at = next;
      if (at === goal || legs > 9) break;
    }
    expect(at).toBe(goal);
    expect(legs).toBeGreaterThan(0);
    expect(legs).toBeLessThan(7);
  }
  expect(routeLeg({ x: 0, y: 0 }, { x: 0, y: 4_500 }, stands)).toBeUndefined();
});
it("goes round two rocks that leave no way between them, and does not turn from one to the other", () => {
  const goal = { x: 0, y: 300 },
    rocks = [
      { x: -25, y: 0, radius: 42 },
      { x: 28, y: 40, radius: 42 },
    ];
  let at = { x: 0, y: -200 },
    steps = 0;
  for (; at !== goal && steps < 200; steps++) {
    const to = routeLeg(at, goal, rocks) ?? goal,
      part = 5 / Math.hypot(to.x - at.x, to.y - at.y);
    at =
      to === goal && part >= 1
        ? goal
        : { x: at.x + (to.x - at.x) * part, y: at.y + (to.y - at.y) * part };
  }
  // 500 m straight on would be 100 steps.
  expect(steps).toBeLessThan(115);
});
