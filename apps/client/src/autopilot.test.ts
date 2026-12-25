import { it, expect } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import {
  toCenterOfMassMotion,
  toAuthoredFrameMotion,
} from "@sidereal/sim/flight-frame";
import {
  pilotDesiredMotion,
  solveFlight,
  straightCruise,
} from "@sidereal/sim/ifcs";
import {
  flightInput,
  createAutopilot,
  cruiseSpeed,
  guidance,
  parseFlightEnvelope,
} from "./autopilot";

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
it("disarms on input, failed authority, changed ship, map edits and invalid data", () => {
  const a = createAutopilot();
  for (const [scope, relation, override] of [
    ["s", "seat", true],
    ["s", undefined, false],
    ["s", "seat2", false],
    ["t", "seat", false],
  ] as const) {
    a.set("s", { x: 100, y: 100 });
    a.toggle("s", "seat");
    expect(a.active).toBe(true);
    expect(a.step(scope, relation, ship, envelope, override)).toBeUndefined();
    expect(a.active).toBe(false);
  }
  a.toggle("s", "seat");
  a.set("s", { x: NaN, y: 10 });
  expect(a.active).toBe(false);
  expect(a.waypoint).toBeUndefined();
});
it("reads directional limits and disarms on missing or lost counter-torque", () => {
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
  const pilot = createAutopilot();
  pilot.set("s", { x: 100, y: 0 });
  for (const lost of [
    undefined,
    { ...envelope, angularPositive: 0 },
    { ...envelope, reverse: 0 },
  ]) {
    pilot.toggle("s", "helm");
    expect(pilot.step("s", "helm", ship, lost, false)).toBeUndefined();
    expect(pilot.active).toBe(false);
  }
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

it("scales autopilot demand against the same cruise ceiling at full speed and on approach", () => {
  const pilot = createAutopilot();
  pilot.set("s", { x: 0, y: 25_000 });
  pilot.toggle("s", "helm");
  const bastion = { ...envelope, reverse: 2.56, cruiseSpeed: 200 };
  expect(pilot.step("s", "helm", ship, bastion, false)).toMatchObject({
    sprint: true,
    throttle: 1,
  });
  expect(pilot.requestedSpeed).toBe(200);
  const braking = pilot.step(
    "s",
    "helm",
    { ...ship, y: 17_000, vy: 200 },
    bastion,
    false,
  )!;
  expect(braking.sprint).toBe(true);
  expect(pilot.requestedSpeed).toBeCloseTo(braking.throttle * 200);
  expect(pilot.requestedSpeed).toBeLessThan(180);
  expect(pilot.requestedSpeed).toBeGreaterThan(90);
});

it("eases down through cruise without dropping the speed modifier at every braking sample", () => {
  const goal = { x: 0, y: 370 };
  const a = createAutopilot();
  a.set("s", goal);
  a.toggle("s", "seat");
  for (const vy of [51, 49, 46, 44]) {
    const cmd = a.step(
      "s",
      "seat",
      { ...ship, vy },
      { ...envelope, reverse: 5.53 },
      false,
    )!;
    expect(cmd.sprint).toBe(true);
    expect(a.requestedSpeed).toBeGreaterThan(30);
    expect(a.requestedSpeed).toBeLessThan(44);
  }
});
it("keeps guidance through modal windows, clears held keys and yields on fresh manual input or suspension", () => {
  const pilot = createAutopilot();
  pilot.set("wren", { x: 0, y: 10000 });
  pilot.toggle("wren", "helm");
  const keys = new Set(["right"]);
  function step(open: boolean, suspended = false) {
    const { interrupt } = flightInput(keys, true, false, suspended, open);
    return pilot.step("wren", "helm", ship, envelope, interrupt);
  }
  expect(step(true)?.throttle).toBeGreaterThan(0);
  expect(keys.size).toBe(0);
  expect(step(false)?.throttle).toBeGreaterThan(0);
  keys.add("left");
  expect(step(false)).toBeUndefined();
  expect(pilot.active).toBe(false);
  pilot.toggle("wren", "helm");
  expect(step(true, true)).toBeUndefined();
  expect(pilot.active).toBe(false);
});
it("requests transit once after aligning, and keeps short routes local", () => {
  const a = createAutopilot();
  for (const y of [5000, 1000000]) {
    a.set("s", { x: 0, y });
    a.toggle("s", "seat");
    a.step("s", "seat", { ...ship, heading: 1 }, envelope, false);
    expect(a.takeTransit(ship)).toBeUndefined();
    a.step("s", "seat", ship, envelope, false);
    expect(a.takeTransit(ship)?.y).toBe(y === 5000 ? undefined : y);
    expect(a.takeTransit(ship)).toBeUndefined();
  }
});

it("keeps the route through a brief reading gap and a refused transit", () => {
  let now = 0;
  const a = createAutopilot(() => now);
  a.set("s", { x: 0, y: 1e6 });
  a.toggle("s", "seat");
  const before = a.step("s", "seat", ship, envelope, false)!;
  for (let i = 0; i < 15; i++)
    expect(
      a.step(
        i % 2 ? "s" : "",
        "seat",
        i % 3 ? ship : undefined,
        undefined,
        false,
      ),
    ).toEqual({ ...before, turn: 0 });
  expect(a.step("s", "seat", ship, undefined, false)).toBeUndefined();
  expect(a.active).toBe(false);

  a.toggle("s", "seat");
  for (let i = 0; i < 2; i++) {
    a.step("s", "seat", ship, envelope, false);
    expect(a.takeTransit(ship)).toBeTruthy();
    expect(a.transitRefused()).toBe(true);
    expect(a.takeTransit(ship)).toBeUndefined();
    now += 1000;
  }
  expect(a.takeTransit(ship)).toBeTruthy();
  expect(a.transitRefused()).toBe(false);
  expect(a.active).toBe(false);
});

it("suppresses walking during scene restore and resumes without keyboard repeat", () => {
  const keys = new Set(["forward"]);
  const before = flightInput(keys, false, true, false, false).intent;
  expect(before.vertical).not.toBe(0);
  expect(
    flightInput(keys, false, true, false, false, true).intent.vertical,
  ).toBe(0);
  expect(flightInput(keys, false, true, false, false).intent).toEqual(before);
  flightInput(keys, false, true, false, true, true);
  expect(keys.size).toBe(0);
  keys.add("forward");
  flightInput(keys, true, false, false, false, true);
  expect(keys.size).toBe(0);
});
