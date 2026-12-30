import {
  LAB_FLIGHT_MASS,
  LAB_FLIGHT_ACTUATORS,
  LAB_FLIGHT_PROFILE,
} from "@sidereal/content/flight";
import { expect, test } from "vitest";
import {
  pilotDesiredMotion,
  solveFlight,
  compileMass,
  actuatorWrench,
  allocateThrust,
  desiredWrench,
  deriveEnvelope,
  integrateWrench,
  type Actuator,
} from "./ifcs";
const mass = compileMass([
  { id: "deck", massKg: 1000, x: 0, y: 0, inertiaKgM2: 8000 },
]);
const engine = (
  id: string,
  x: number,
  rotation = 0,
  availability = 1,
): Actuator => ({ id, x, y: 0, rotation, maxThrustN: 2000, availability });
test("moving cargo shifts center of mass and inertia without changing mass", () => {
  const hull = { id: "hull", massKg: 1000, x: 0, y: 0, inertiaKgM2: 8000 };
  const a = compileMass([
    hull,
    { id: "cargo", massKg: 1000, x: 0, y: 0, inertiaKgM2: 20 },
  ]);
  const b = compileMass([
    hull,
    { id: "cargo", massKg: 1000, x: 4, y: 0, inertiaKgM2: 20 },
  ]);
  expect(b.massKg).toBe(a.massKg);
  expect(b.centerX).toBe(2);
  expect(b.inertiaKgM2 - a.inertiaKgM2).toBe(8000);
  expect(() => compileMass([hull, hull])).toThrow();
  expect(() => compileMass([{ ...hull, massKg: NaN }])).toThrow();
});
test("mount offset and nozzle rotation create real torque and directional force", () => {
  expect(actuatorWrench(engine("port", -2), mass)).toEqual({
    fx: -0,
    fy: 2000,
    torque: -4000,
  });
  const reverse = actuatorWrench(engine("retro", 0, Math.PI), mass);
  expect(reverse.fy).toBeCloseTo(-2000);
  const side = actuatorWrench(engine("side", 0, Math.PI / 2), mass);
  expect(side.fx).toBeCloseTo(-2000);
  expect(side.fy).toBeCloseTo(0);
});
test("no engines, disabled engines and uncovered axes invent no force", () => {
  const request = { fx: 2000, fy: -2000, torque: 0 };
  expect(allocateThrust([], mass, request).achieved).toEqual({
    fx: 0,
    fy: 0,
    torque: 0,
  });
  const result = allocateThrust(
    [engine("forward", 0), engine("dead", 0, Math.PI, 0)],
    mass,
    request,
  );
  expect(result.achieved.fy).toBe(0);
  expect(result.residual).toEqual(request);
});
test("balanced engines share translation, saturate correctly and solve independent of row order", () => {
  const parts = [engine("port", -2), engine("starboard", 2)],
    request = { fx: 0, fy: 3000, torque: 0 };
  const a = allocateThrust(parts, mass, request),
    b = allocateThrust([...parts].reverse(), mass, request);
  expect(a).toEqual(b);
  expect(a.achieved.fy).toBeCloseTo(3000, 4);
  expect(a.achieved.torque).toBeCloseTo(0, 4);
  for (const command of a.commands)
    expect(command.throttle).toBeCloseTo(0.75, 4);
  const saturated = allocateThrust(parts, mass, { fx: 0, fy: 9000, torque: 0 });
  expect(saturated.achieved.fy).toBe(4000);
  expect(saturated.residual.fy).toBe(5000);
});
test("a damaged engine constrains yaw-free translation rather than granting phantom thrust", () => {
  const result = allocateThrust(
    [engine("port", -2, 0, 0.25), engine("starboard", 2)],
    mass,
    { fx: 0, fy: 1000, torque: 0 },
  );
  expect(result.achieved.fy).toBeCloseTo(1000, 3);
  expect(result.achieved.torque).toBeCloseTo(0, 3);
  expect(result.commands.find((c) => c.id === "port")?.throttle).toBeCloseTo(
    1,
    3,
  );
});
test("heading demand wraps the short way, and zero angular demand actively brakes", () => {
  const state = { x: 0, y: 0, vx: 0, vy: 0, heading: Math.PI - 0.01, omega: 0 };
  expect(
    desiredWrench(state, { vx: 0, vy: 0, heading: -Math.PI + 0.01 }, mass)
      .torque,
  ).toBeGreaterThan(0);
  expect(
    desiredWrench(
      { ...state, omega: 0.3 },
      { vx: 0, vy: 0, angularVelocity: 0 },
      mass,
    ).torque,
  ).toBeLessThan(0);
});
test("closed loop converges on requested world velocity and heading with actual opposing actuators", () => {
  const parts = [
    engine("a", -2),
    engine("b", 2),
    engine("c", -2, Math.PI),
    engine("d", 2, Math.PI),
    engine("e", 0, Math.PI / 2),
    engine("f", 0, -Math.PI / 2),
  ];
  let state = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
  for (let i = 0; i < 1200; i++) {
    const request = desiredWrench(state, { vx: 2, vy: 3, heading: 0.65 }, mass);
    state = integrateWrench(
      state,
      mass,
      allocateThrust(parts, mass, request).achieved,
    );
  }
  expect(state.vx).toBeCloseTo(2, 2);
  expect(state.vy).toBeCloseTo(3, 2);
  expect(state.heading).toBeCloseTo(0.65, 2);
  expect(state.omega).toBeCloseTo(0, 2);
  const coast = integrateWrench(state, mass, { fx: 0, fy: 0, torque: 0 });
  expect(coast.vx).toBe(state.vx);
  expect(coast.vy).toBe(state.vy);
});

test("pilot release commands opposing engines until rotation and translation settle", () => {
  let state = { x: 0, y: 0, vx: 3, vy: 8, heading: 0.4, omega: 0.5 };
  const initial = solveFlight(
    state,
    pilotDesiredMotion(state, { throttle: 0, turn: 0 }, 30, 12, 0.65),
    LAB_FLIGHT_MASS,
    LAB_FLIGHT_ACTUATORS,
    true,
    LAB_FLIGHT_PROFILE,
  );
  expect(initial.achieved.torque).toBeLessThan(0);
  expect(
    initial.commands.some(
      (c) => c.id.startsWith("drives-retro") && c.throttle > 0,
    ),
  ).toBe(true);
  for (let i = 0; i < 900; i++) {
    state = solveFlight(
      state,
      pilotDesiredMotion(state, { throttle: 0, turn: 0 }, 30, 12, 0.65),
      LAB_FLIGHT_MASS,
      LAB_FLIGHT_ACTUATORS,
      true,
      LAB_FLIGHT_PROFILE,
    ).motion;
  }
  expect(Math.hypot(state.vx, state.vy)).toBeLessThan(0.001);
  expect(Math.abs(state.omega)).toBeLessThan(0.001);
});
test("lost grant/computer and absent engines coast even with an active setpoint", () => {
  const state = { x: 0, y: 0, vx: 3, vy: 8, heading: 0.4, omega: 0.5 };
  for (const [enabled, parts] of [
    [false, LAB_FLIGHT_ACTUATORS],
    [true, []],
  ] as const) {
    const result = solveFlight(
      state,
      { vx: 0, vy: 0, heading: 1 },
      LAB_FLIGHT_MASS,
      parts,
      enabled,
    );
    expect(result.achieved).toEqual({ fx: 0, fy: 0, torque: 0 });
    expect(result.motion.vx).toBe(state.vx);
    expect(result.motion.vy).toBe(state.vy);
    expect(result.motion.omega).toBe(state.omega);
  }
});
test("fixture captures a heading by applying reverse torque before arrival", () => {
  let state = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
  let counterthrust = false;
  for (let i = 0; i < 900; i++) {
    const result = solveFlight(
      state,
      { vx: 0, vy: 0, heading: 1 },
      LAB_FLIGHT_MASS,
      LAB_FLIGHT_ACTUATORS,
      true,
      LAB_FLIGHT_PROFILE,
    );
    counterthrust ||=
      state.heading < 1 && state.omega > 0.05 && result.achieved.torque < 0;
    state = result.motion;
  }
  expect(counterthrust).toBe(true);
  expect(state.heading).toBeCloseTo(1, 3);
  expect(state.omega).toBeCloseTo(0, 3);
});

test("allocator preserves physical commands under ID renaming, including redundant nozzles", () => {
  const renamed = LAB_FLIGHT_ACTUATORS.map((a, i) => ({
    ...a,
    id: `renamed-${99 - i}`,
  }));
  for (const request of [
    { fx: 0, fy: 18000, torque: 0 },
    { fx: 8000, fy: 14000, torque: -19000 },
    { fx: -13000, fy: -25000, torque: 8000 },
  ]) {
    const original = allocateThrust(
      LAB_FLIGHT_ACTUATORS,
      LAB_FLIGHT_MASS,
      request,
    );
    const changed = allocateThrust(renamed, LAB_FLIGHT_MASS, request);
    LAB_FLIGHT_ACTUATORS.forEach((a, i) =>
      expect(
        changed.commands.find((c) => c.id === renamed[i].id)?.throttle,
      ).toBe(original.commands.find((c) => c.id === a.id)?.throttle),
    );
    expect(changed.achieved).toEqual(original.achieved);
    expect(changed.converged).toBe(true);
    expect(changed.passes).toBeLessThanOrEqual(80);
  }
});

test("single off-centre nozzle cannot trade unrequested yaw for translation", () => {
  const result = allocateThrust([engine("off-centre", 3)], mass, {
    fx: 0,
    fy: 1000,
    torque: 0,
  });
  expect(result.achieved).toEqual({ fx: 0, fy: 0, torque: 0 });
  expect(result.residual).toEqual({ fx: 0, fy: 1000, torque: 0 });
  expect(result.converged).toBe(true);
});

test("minimum newtons beats throttle minimisation with unequal and oblique engines", () => {
  const parts = [
    { ...engine("small-efficient", 0), maxThrustN: 1000 },
    { ...engine("huge-diagonal-left", 0, Math.PI / 4), maxThrustN: 100000 },
    { ...engine("huge-diagonal-right", 0, -Math.PI / 4), maxThrustN: 100000 },
  ];
  const result = allocateThrust(parts, mass, { fx: 0, fy: 1000, torque: 0 });
  expect(result.achieved.fy).toBeCloseTo(1000, 8);
  expect(
    result.commands.find((c) => c.id === "small-efficient")?.throttle,
  ).toBeCloseTo(1, 10);
  expect(
    result.commands
      .filter((c) => c.id.startsWith("huge"))
      .every((c) => c.throttle < 1e-12),
  ).toBe(true);
  const spent = result.commands.reduce(
    (sum, c) => sum + parts.find((a) => a.id === c.id)!.maxThrustN * c.throttle,
    0,
  );
  expect(spent).toBeCloseTo(1000, 8);
});

test("quadratic tie balancing keeps exact wrench and minimum N for unequal equivalent engines", () => {
  const parts = [
    { ...engine("large", 0), maxThrustN: 2000 },
    { ...engine("small", 0), maxThrustN: 1000 },
  ];
  const result = allocateThrust(
    parts,
    mass,
    { fx: 0, fy: 1000, torque: 0 },
    undefined,
    1,
  );
  expect(result.achieved.fy).toBeCloseTo(1000, 10);
  expect(result.commands[0].throttle).toBeCloseTo(0.4, 12);
  expect(result.commands[1].throttle).toBeCloseTo(0.2, 12);
});

test("unreachable torque is clamped with honest residual before translation", () => {
  const result = allocateThrust([engine("off-centre", 3)], mass, {
    fx: 0,
    fy: 0,
    torque: 10000,
  });
  expect(result.achieved.torque).toBeCloseTo(6000);
  expect(result.residual.torque).toBeCloseTo(4000);
  expect(result.achieved.fy).toBeCloseTo(2000);
});

test("seeded reachable mixed-axis requests preserve wrench across varied physical layouts", () => {
  let seed = 117;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (const count of [4, 9, 16, 64, 256]) {
    const parts = Array.from({ length: count }, (_, i) => ({
      id: `test-${i}`,
      x: random() * 10 - 5,
      y: random() * 20 - 10,
      rotation: random() * 2 * Math.PI,
      maxThrustN: 2000 + random() * 10000,
      availability: random(),
    }));
    const request = { fx: 0, fy: 0, torque: 0 };
    let spent = 0;
    for (const a of parts) {
      const throttle = random(),
        w = actuatorWrench(a, mass);
      request.fx += w.fx * throttle;
      request.fy += w.fy * throttle;
      request.torque += w.torque * throttle;
      spent += a.maxThrustN * a.availability * throttle;
    }
    const result = allocateThrust(parts, mass, request);
    expect(
      Math.hypot(
        result.residual.fx,
        result.residual.fy,
        result.residual.torque,
      ),
    ).toBeLessThan(1e-6);
    const actual = result.commands.reduce((sum, c) => {
      const a = parts.find((a) => a.id === c.id)!;
      return sum + c.throttle * a.maxThrustN * a.availability;
    }, 0);
    expect(actual).toBeLessThanOrEqual(spent + 1e-6);
    expect(result.converged).toBe(true);
    expect(result.passes).toBeLessThanOrEqual(80);
  }
});

test("minimum-effort optimum shares a yaw-free burn across center and offset main engines", () => {
  const result = allocateThrust(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS, {
    fx: 0,
    fy: 18000,
    torque: 0,
  });
  const factor = 18000 / (2 * 14000 ** 2 + 8000 ** 2);
  for (const a of LAB_FLIGHT_ACTUATORS) {
    const actual = result.commands.find((c) => c.id === a.id)!.throttle;
    expect(actual).toBeCloseTo(
      a.id.startsWith("drives-main") ? a.maxThrustN * factor : 0,
      10,
    );
  }
  expect(result.converged).toBe(true);
});

test("derived envelope describes pure-axis physical authority and validates inputs", () => {
  const envelope = deriveEnvelope(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS);
  expect(envelope.forward).toBeCloseTo(3, 10);
  expect(envelope.reverse).toBeCloseTo(3, 10);
  expect(envelope.left).toBeCloseTo(32000 / 12000, 10);
  expect(envelope.right).toBeCloseTo(32000 / 12000, 10);
  expect(envelope.angularPositive).toBeCloseTo(envelope.angularNegative, 10);
  const isolated = deriveEnvelope([engine("off-centre", 3)], mass);
  expect(Object.values(isolated).every((v) => v === 0)).toBe(true);
  expect(() =>
    deriveEnvelope([engine("duplicate", 0), engine("duplicate", 0)], mass),
  ).toThrow();
  expect(() =>
    deriveEnvelope(
      Array.from({ length: 257 }, (_, i) => engine(String(i), 0)),
      mass,
    ),
  ).toThrow();
  expect(() => deriveEnvelope([], { ...mass, inertiaKgM2: 0 })).toThrow();
  expect(() =>
    compileMass([{ id: "point", massKg: 1, x: 0, y: 0, inertiaKgM2: 0 }]),
  ).toThrow(/positive inertia/);
});

test("combined controller request is feasible while guidance shortfall stays visible", () => {
  const state = { x: 0, y: 0, vx: -100, vy: -100, heading: 0, omega: -10 };
  const result = solveFlight(
    state,
    { vx: 30, vy: 30, angularVelocity: 1 },
    LAB_FLIGHT_MASS,
    LAB_FLIGHT_ACTUATORS,
    true,
  );
  const repeat = allocateThrust(
    LAB_FLIGHT_ACTUATORS,
    LAB_FLIGHT_MASS,
    result.requested,
  );
  expect(
    Math.hypot(repeat.residual.fx, repeat.residual.fy, repeat.residual.torque),
  ).toBeLessThan(1e-6);
  expect(result.guidanceResidual.fx).toBeCloseTo(
    result.guidanceRequested.fx - result.achieved.fx,
    8,
  );
  expect(result.guidanceResidual.fy).toBeCloseTo(
    result.guidanceRequested.fy - result.achieved.fy,
    8,
  );
  expect(result.guidanceResidual.torque).toBeCloseTo(
    result.guidanceRequested.torque - result.achieved.torque,
    8,
  );
  expect(
    Math.hypot(result.guidanceResidual.fx, result.guidanceResidual.fy),
  ).toBeGreaterThan(1);
});

test("pilot yaw intent turns the nose by allocated torque while drives swing the velocity after it", () => {
  let state = { x: 0, y: 0, vx: 0, vy: 30, heading: 0, omega: 0 };
  const profile = LAB_FLIGHT_PROFILE;
  for (let i = 0; i < 480; i++)
    state = solveFlight(
      state,
      pilotDesiredMotion(state, { throttle: 1, turn: 1 }, 30, 12, 0.65),
      LAB_FLIGHT_MASS,
      LAB_FLIGHT_ACTUATORS,
      true,
      profile,
    ).motion;
  expect(Math.hypot(state.vx, state.vy)).toBeLessThan(29);
  expect(state.omega).toBeGreaterThan(0.3);
  expect(() =>
    desiredWrench(state, { vx: 0, vy: 0 }, mass, {
      ...profile,
      effortWeight: -1,
    }),
  ).toThrow();
  const envelope = deriveEnvelope(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS);
  expect(() =>
    desiredWrench(state, { vx: 0, vy: 0 }, mass, profile, {
      ...envelope,
      left: -1,
    }),
  ).toThrow();
});

test("yaw-free braking never injects residual rotation through cancellation roundoff", () => {
  let state = {
    x: 0,
    y: 0,
    vx: -0.09173,
    vy: 1.8921,
    heading: 0.0317,
    omega: 0,
  };
  for (let i = 0; i < 1500; i++) {
    const result = solveFlight(
      state,
      { vx: 0, vy: 0, angularVelocity: 0 },
      LAB_FLIGHT_MASS,
      LAB_FLIGHT_ACTUATORS,
      true,
      LAB_FLIGHT_PROFILE,
    );
    expect(result.achieved.torque).toBe(0);
    expect(result.motion.omega).toBe(0);
    state = result.motion;
  }
});

test("roundoff handling preserves real tiny forces and torques rather than imposing a dead zone", () => {
  const force = allocateThrust([engine("center", 0)], mass, {
    fx: 0,
    fy: 1e-18,
    torque: 0,
  });
  expect(force.achieved.fy / 1e-18).toBeCloseTo(1, 10);
  expect(force.commands[0].throttle).toBeGreaterThan(0);
  const torque = allocateThrust([engine("offset", 2)], mass, {
    fx: 0,
    fy: 1e-18,
    torque: 2e-18,
  });
  expect(torque.achieved.torque / 2e-18).toBeCloseTo(1, 10);
});

test("an off-centre pilot pivot stays still through spin-up, steady turn and braking when thrust is available", () => {
  let state = { x: -1, y: 2, vx: 0, vy: 0, heading: 0, omega: 0 };
  const pivot = [1, -2] as const;
  for (let i = 0; i < 260; i++) {
    const desired = {
      vx: 0,
      vy: 0,
      angularVelocity: i < 160 ? 0.33 : 0,
      pivot,
    };
    const wrench = desiredWrench(state, desired, mass);
    if (i === 0) {
      expect(Math.hypot(wrench.fx, wrench.fy)).toBeGreaterThan(0);
      expect(desiredWrench(state, { ...desired, pivot: [0, 0] }, mass).fx).toBe(
        0,
      );
      expect(solveFlight(state, desired, mass, [], true).motion).toEqual(state);
    }
    state = integrateWrench(state, mass, wrench);
    const c = Math.cos(state.heading),
      s = Math.sin(state.heading);
    expect(state.x + c + 2 * s).toBeCloseTo(0, 7);
    expect(state.y + s - 2 * c).toBeCloseTo(0, 7);
  }
});

test("the same request again gets the same answer, and nobody can change the remembered one", () => {
  const list = [engine("left", -2), engine("right", 2), engine("mid", 0)],
    ask = { fx: 0, fy: 1500, torque: 300 },
    first = allocateThrust(list, mass, ask),
    clean = structuredClone(first);
  first.commands[0].throttle = 9;
  first.achieved.fy = 9;
  expect(allocateThrust(list, mass, ask)).toEqual(clean);
  // Anything else is worked out anew.
  const other = { ...ask, torque: -300 };
  expect(allocateThrust(list, mass, other)).toEqual(
    allocateThrust([...list], mass, other),
  );
});

test("switching demands on one layout exactly matches fresh solves and leaves earlier commands intact", () => {
  const list = [
    engine("left", -2),
    engine("right", 2),
    engine("middle", 0),
    engine("retro", 0, Math.PI),
    engine("damaged", 1, Math.PI / 2, 0.4),
  ];
  const requests = [
    { fx: 0, fy: 1500, torque: 0 },
    { fx: -300, fy: -400, torque: -250 },
    { fx: 8000, fy: -20000, torque: 50000 },
    { fx: -0, fy: 0, torque: -0 },
    { fx: -1e-11, fy: 2e-9, torque: 3e-8 },
    { fx: 0, fy: 4000, torque: -2000 },
  ];
  const sequence = [...requests, ...requests.slice().reverse(), ...requests];
  const actual = sequence.map((ask) => allocateThrust(list, mass, ask));
  expect(actual).toStrictEqual(
    sequence.map((ask) => allocateThrust([...list], mass, ask)),
  );
});

test("strafe rotates with the hull and commands no yaw or extra diagonal speed", () => {
  const move = (heading: number, strafe: number, throttle = 0) =>
    pilotDesiredMotion(
      { x: 0, y: 0, vx: 0, vy: 0, heading, omega: 0 },
      { throttle, turn: 0, strafe },
      30,
      12,
      1,
    );
  expect(move(0, -1)).toMatchObject({ vx: -12, angularVelocity: 0 });
  expect(move(Math.PI / 2, 1).vy).toBeCloseTo(12);
  expect(move(Math.PI / 2, 1).vx).toBeCloseTo(0);
  const diagonal = move(0, 1, 1);
  expect(Math.hypot(diagonal.vx, diagonal.vy)).toBeLessThanOrEqual(30);
  expect(() => move(0, NaN)).toThrow();
});
