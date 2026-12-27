import { describe, expect, it, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { LET_GO } from "@sidereal/sim/supercruise";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { ZoneBudgetError } from "@sidereal/sim/zones";
vi.mock("./character-sight", () => ({ syncSight: () => {} }));
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { joinSharedSystem, ensureCanonicalSystem } from "./shared-world";
import {
  clearPhysicsStepCursor,
  stepSharedWorld as stepCompiledSharedWorld,
  type SharedPhysicsContext,
} from "./shared-world-physics";
import { fixture, other, owner, table } from "./shared-world-test-fixture";
import {
  clearRestCaches,
  rememberFlightDefinition,
  setShipRest,
  shipRestSlot,
  REST_SAFETY_INTERVAL_TICKS,
} from "./ship-rest";
import {
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
  SHARED_SYSTEM_SEED,
} from "@sidereal/content/shared-system";
import {
  LAB_FLIGHT_ACTUATORS,
  LAB_FLIGHT_COMPUTER,
  LAB_FLIGHT_MASS,
  LAB_FLIGHT_PROFILE,
  LAB_FLIGHT_SPEED,
} from "@sidereal/content/flight";
import { LAB_HULL } from "@sidereal/content/space";
import { deriveEnvelope } from "@sidereal/sim/ifcs";
import * as systemSpace from "@sidereal/sim/system-space";
// Explicit test-only hook preserves this adapter suite's independent baseline.
// Production must supply the authoritative compiled reader and dirty queue.
const labDefinition = () =>
  ({
    status: "ready",
    reason: "",
    kind: "construction",
    stationId: "",
    deckId: "",
    mass: LAB_FLIGHT_MASS,
    profile: LAB_FLIGHT_PROFILE,
    speed: LAB_FLIGHT_SPEED,
    hull: {
      ...LAB_HULL,
      id: "test-hull",
      revision: 1,
      lateralOffset: 0,
      authoredMidpointX: 0,
      authoredMidpointY: LAB_HULL.longitudinalOffset,
    },
    computer: LAB_FLIGHT_COMPUTER,
    envelope: deriveEnvelope(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS),
    actuators: LAB_FLIGHT_ACTUATORS.map((a) => ({
      ...a,
      sourceDeviceId: a.id,
      placedObjectId: a.id,
      definitionRevision: 1,
      nozzleX: a.x,
      nozzleY: a.y,
      height: 0,
      exhaustX: Math.sin(a.rotation),
      exhaustY: -Math.cos(a.rotation),
    })),
  }) as const;
function stepSharedWorld(
  ctx: SharedPhysicsContext,
  recordConsumption: Parameters<
    typeof stepCompiledSharedWorld
  >[2]["recordConsumption"] = () => {},
  extra: Partial<Parameters<typeof stepCompiledSharedWorld>[2]> = {},
) {
  return stepCompiledSharedWorld(ctx, undefined, {
    recordConsumption,
    compileDirty: () => {},
    canPilot: () => true,
    definitionForShip: () => labDefinition(),
    ...extra,
  });
}
function setup() {
  const f = fixture();
  joinSharedSystem(f.ctx(), f.args());
  joinSharedSystem(f.ctx(2, other), f.args(2));
  const physics = () =>
    ({
      ...f.ctx(),
      timestamp: { microsSinceUnixEpoch: 100000n },
    }) as unknown as SharedPhysicsContext;
  return { ...f, physics };
}
function rest(f: ReturnType<typeof setup>) {
  for (const row of f.db.shipWorldMotion.rows.values())
    f.db.shipWorldMotion.shipId.update({ ...row, vx: 0, vy: 0, omega: 0 });
}
function pilot(f: ReturnType<typeof setup>, n = 1) {
  const identity = n === 1 ? owner : other;
  f.db.station.insert({
    id: `seat${n}`,
    shipId: `ship${n}`,
    occupantId: `actor${n}`,
    operational: true,
  });
  f.db.inputControl.insert({
    characterId: `actor${n}`,
    owner: identity,
    connectionId: `c${n}`,
    sequence: 0n,
  });
  f.db.input.characterId.update({
    ...f.db.input.characterId.find(`actor${n}`),
    throttle: 1,
    updatedMicros: 100n,
  });
}
it("accepted consumption advances the sample clock even with unchanged motion and outputs", () => {
  const f = setup();
  const record = vi.fn();
  const solve = vi
    .spyOn(systemSpace, "stepSystemSpace")
    .mockImplementationOnce((bodies) => ({
      bodies,
      trace: [],
      changedBodyIds: [],
      commands: [],
      impacts: 0,
      exhausted: false,
      completedSubsteps: 3,
      consumption: [
        {
          bodyId: "ship1",
          actuators: [{ id: LAB_FLIGHT_ACTUATORS[0].id, newtonSeconds: 2 }],
        },
      ],
    }));
  try {
    const first = stepSharedWorld(f.physics(), record);
    expect(first.changedMotions).toBe(0);
    expect(first.changedOutputs).toBe(0);
    expect(record).toHaveBeenCalledTimes(1);
    expect(stepSharedWorld(f.physics(), record).reason).toBe(
      "sample-already-applied",
    );
    expect(record).toHaveBeenCalledTimes(1);
    expect(solve).toHaveBeenCalledTimes(1);
  } finally {
    solve.mockRestore();
  }
});
/** Does any engine of a ship fire, as its crew sees it? */
const firing = (f: ReturnType<typeof setup>) =>
  [...f.db.shipEnginesShown.rows.values()].some((row: any) =>
    row.percent.some((percent: number) => percent > 0),
  );
describe("authoritative once-per-system adapter", () => {
  it("two ships advance one shared rock exactly once and leave legacy rows untouched", () => {
    const f = setup(),
      id = SHARED_SYSTEM_SEED.bodies[0].id;
    const rock = f.db.bodyWorldMotion.bodyId.find(id);
    f.db.bodyWorldMotion.bodyId.update({ ...rock, vx: 10 });
    const old = f.db.spaceBody.writes,
      shipWrites = f.db.ship.writes;
    const result = stepSharedWorld(f.physics());
    expect(f.db.bodyWorldMotion.bodyId.find(id).x - rock.x).toBeCloseTo(
      0.5,
      10,
    );
    expect(f.db.bodyWorldMotion.bodyId.find(id).serverTick).toBe(2n);
    expect(result.changedMotions).toBe(3);
    expect(f.db.spaceBody.writes).toBe(old);
    expect(f.db.ship.writes).toBe(shipWrites);
  });
  it("initializes the complete engine telemetry once then keeps resting samples write-free", () => {
    const f = setup();
    rest(f);
    expect(stepSharedWorld(f.physics())).toMatchObject({
      changedMotions: 0,
      changedOutputs: 18,
    });
    expect(f.db.actuatorOutput.rows.size).toBe(18);
    expect(firing(f)).toBe(false);
    const before = f.writes();
    for (let i = 1; i <= 100; i++) {
      expect(
        stepSharedWorld({
          ...f.physics(),
          timestamp: { microsSinceUnixEpoch: 100_000n + BigInt(i) * 50_000n },
        }),
      ).toMatchObject({
        status: "idle",
        changedMotions: 0,
        changedOutputs: 0,
      });
    }
    expect(f.writes()).toBe(before);
    expect(f.db.actuatorOutput.rows.size).toBe(18);
  });
  it("only the occupied operational station and current admitted input-holder connection supply thrust", () => {
    const f = setup();
    rest(f);
    pilot(f);
    const result = stepSharedWorld(f.physics());
    expect(result.changedMotions).toBe(1);
    expect(result.changedOutputs).toBeGreaterThan(0);
    expect(firing(f)).toBe(true);
    expect(f.db.shipWorldMotion.shipId.find("ship1").vy).toBeGreaterThan(0);
    expect(f.db.shipWorldMotion.shipId.find("ship2").vy).toBe(0);
    f.db.authSession.connectionId.update({
      ...f.db.authSession.connectionId.find("c1"),
      expiresMicros: 99n,
    });
    const before = f.db.shipWorldMotion.shipId.find("ship1").vy;
    f.physics = () =>
      ({
        ...f.ctx(),
        timestamp: { microsSinceUnixEpoch: 150000n },
      }) as unknown as SharedPhysicsContext;
    stepSharedWorld(f.physics());
    expect(f.db.shipWorldMotion.shipId.find("ship1").vy).toBeCloseTo(
      before,
      12,
    );
    expect(f.db.inputControl.characterId.find("actor1")).toBeUndefined();
    expect(firing(f)).toBe(false);
  });
  it("future/stale intent and operational or membership loss cannot actuate", () => {
    for (const reason of ["future", "stale", "station", "admission"] as const) {
      const f = setup();
      rest(f);
      pilot(f);
      if (reason === "future" || reason === "stale")
        f.db.input.characterId.update({
          ...f.db.input.characterId.find("actor1"),
          updatedMicros: reason === "future" ? 100001n : 0n,
        });
      if (reason === "stale")
        f.physics = () =>
          ({
            ...f.ctx(),
            timestamp: { microsSinceUnixEpoch: 400000n },
          }) as unknown as SharedPhysicsContext;
      if (reason === "station")
        f.db.station.shipId.update({
          ...f.db.station.shipId.find("ship1"),
          operational: false,
        });
      if (reason === "admission")
        f.db.worldAdmission.characterId.delete("actor1");
      expect(stepSharedWorld(f.physics()).changedMotions).toBe(0);
    }
  });
  it("updates negative cell keys only when motion crosses their floor boundary", () => {
    const f = setup();
    rest(f);
    const ship = f.db.shipWorldMotion.shipId.find("ship1");
    f.db.shipWorldMotion.shipId.update({
      ...ship,
      x: -399.9,
      y: -200,
      vx: -10,
      cellX: -1n,
      cellY: -1n,
    });
    stepSharedWorld(f.physics());
    expect(f.db.shipWorldMotion.shipId.find("ship1")).toMatchObject({
      cellX: -2n,
      cellY: -1n,
      serverTick: 2n,
    });
  });
  it("halts the whole island only past the total-system hard safety ceiling", () => {
    clearPhysicsStepCursor();
    const f = setup();
    rest(f);
    const model = f.db.shipWorldMotion.shipId.find("ship1");
    for (let i = 0; i < SHARED_SYSTEM_MAX_TOTAL_SHIPS - 1; i++)
      f.db.shipWorldMotion.insert({
        ...model,
        shipId: `crowd${i}`,
        x: 1000 + i * 50,
      });
    const before = f.db.shipWorldMotion.writes;
    expect(stepSharedWorld(f.physics())).toMatchObject({
      status: "exhausted",
      reason: "island-admission-budget",
    });
    expect(f.db.shipWorldMotion.writes).toBe(before);
  });
  it("resting ships do not count against the 60-ship active budget and wake on proximity (#361)", () => {
    clearPhysicsStepCursor();
    clearRestCaches();
    const f = setup();
    rest(f);
    f.db.shipRest = table("shipId");
    const model = f.db.shipWorldMotion.shipId.find("ship1");
    const cachedDef = {
      status: "ready" as const,
      reason: "",
      kind: "construction" as const,
      stationId: "",
      deckId: "",
      mass: LAB_FLIGHT_MASS,
      profile: LAB_FLIGHT_PROFILE,
      speed: LAB_FLIGHT_SPEED,
      hull: {
        ...LAB_HULL,
        id: "test-hull",
        revision: 1,
        lateralOffset: 0,
        authoredMidpointX: 0,
        authoredMidpointY: LAB_HULL.longitudinalOffset,
      },
      computer: LAB_FLIGHT_COMPUTER,
      envelope: deriveEnvelope(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS),
      actuators: LAB_FLIGHT_ACTUATORS.map((a) => ({
        ...a,
        sourceDeviceId: a.id,
        placedObjectId: a.id,
        definitionRevision: 1,
        nozzleX: a.x,
        nozzleY: a.y,
        height: 0,
        exhaustX: Math.sin(a.rotation),
        exhaustY: -Math.cos(a.rotation),
      })),
    };
    // Place 98 resting ships on a real 50 m berth grid (100 ships total in system), leaving ship1 & ship2 active.
    for (let i = 0; i < 98; i++) {
      const id = `rest-${i}`;
      f.db.ship.insert({ id, owner });
      f.db.shipWorldMotion.insert({
        ...model,
        shipId: id,
        x: 50_000 + (i % 10) * 50,
        y: 50_000 + Math.floor(i / 10) * 50,
        vx: 0,
        vy: 0,
        omega: 0,
      });
      const key = `rest-key-${id}`;
      setShipRest(f.db, id, { flight: true, flightKey: key, checkedTick: 1n });
      rememberFlightDefinition(id, key, {
        contentKey: key,
        definition: cachedDef,
        outline: undefined,
      });
    }
    // ship1 flies actively while 98 resting ships sit idle.
    f.db.shipWorldMotion.shipId.update({
      ...model,
      x: -5000,
      y: -5000,
      vx: 20,
      vy: 0,
    });
    const r1 = stepSharedWorld(f.physics());
    expect(r1.status).toBe("stepped");
    // Only the 2 active ships + 4 asteroids (+ at most 1 staggered safety recheck) enter the solver.
    expect(r1.bodyCount).toBeLessThanOrEqual(8);
    expect(f.db.shipWorldMotion.shipId.find("ship1").x).toBeCloseTo(-4999, 6);

    // Move ship1 right next to rest-0 heading into it: proximity wake pulls rest-0 in for
    // deterministic impact WITHOUT domino-waking the other 97 berthed ships across 50 m aisles!
    const target = f.db.shipWorldMotion.shipId.find("rest-0");
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship1"),
      x: target.x - (LAB_HULL.radius * 2 + 0.4),
      y: target.y,
      vx: 40,
      vy: 0,
    });
    const r2 = stepSharedWorld({
      ...f.physics(),
      timestamp: { microsSinceUnixEpoch: 150_000n },
    });
    expect(r2.status).toBe("stepped");
    expect(r2.impacts).toBeGreaterThan(0);
    expect(r2.bodyCount).toBeLessThanOrEqual(16);
    expect(f.db.shipWorldMotion.shipId.find("rest-0").vx).toBeGreaterThan(0);
  });
  it("steps >60 actively moving ships fairly in bounded slices without freezing (#361)", () => {
    clearPhysicsStepCursor();
    const f = setup();
    rest(f);
    const model = f.db.shipWorldMotion.shipId.find("ship1");
    // 68 actively moving ships well separated (>60 active budget AND >1024 actuators if 18 each).
    const allIds = ["ship1", "ship2"];
    f.db.shipWorldMotion.shipId.update({
      ...model,
      shipId: "ship1",
      x: 0,
      y: 5000,
      vx: 10,
      vy: 0,
    });
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship2"),
      x: 1000,
      y: 5000,
      vx: 10,
      vy: 0,
    });
    for (let i = 0; i < 66; i++) {
      const id = `mover-${String(i).padStart(2, "0")}`;
      allIds.push(id);
      f.db.ship.insert({ id, owner });
      f.db.shipWorldMotion.insert({
        ...model,
        shipId: id,
        x: (i + 2) * 1000,
        y: 5000,
        vx: 10,
        vy: 0,
      });
    }
    const startX = new Map(
      allIds.map((id) => [id, f.db.shipWorldMotion.shipId.find(id).x]),
    );
    const stepsPerShip = new Map(allIds.map((id) => [id, 0]));
    const prevX = new Map(startX);
    // Run 10 ticks: every tick must succeed (never exhausted), stay <=64 bodies, and advance every ship fairly.
    for (let t = 0; t < 10; t++) {
      const rep = stepSharedWorld({
        ...f.physics(),
        timestamp: { microsSinceUnixEpoch: 100_000n + BigInt(t) * 50_000n },
      });
      expect(rep.status).toBe("stepped");
      expect(rep.bodyCount).toBeLessThanOrEqual(64);
      for (const id of allIds) {
        const x = f.db.shipWorldMotion.shipId.find(id).x;
        if (x > prevX.get(id)!) {
          stepsPerShip.set(id, stepsPerShip.get(id)! + 1);
          prevX.set(id, x);
        }
      }
    }
    const counts = [...stepsPerShip.values()];
    const minSteps = Math.min(...counts);
    const maxSteps = Math.max(...counts);
    // 60/68 per tick over 10 ticks -> every ship advances 8 or 9 times (spread <= 1, zero starvation).
    expect(minSteps).toBeGreaterThanOrEqual(8);
    expect(maxSteps - minSteps).toBeLessThanOrEqual(1);
    // Deferred ships coast-catch-up in clear space so every ship covers the exact full
    // distance for the 10-tick window (10 * 0.5 m = 5.0 m) when stepped, with zero speed dip.
    for (const id of allIds) {
      const m = f.db.shipWorldMotion.shipId.find(id);
      const elapsedTicks = Number(m.serverTick - 1n);
      expect(m.x - startX.get(id)!).toBeCloseTo(elapsedTicks * 0.5, 6);
    }
  });
  it("uses one active-system clock write and skips repeated samples without confusing a new admission stamp", () => {
    const f = setup();
    const ship = f.db.shipWorldMotion.shipId.find("ship1");
    f.db.shipWorldMotion.shipId.update({ ...ship, serverTick: 2n });
    const clockBefore = f.db.worldSystem.writes;
    expect(stepSharedWorld(f.physics()).changedMotions).toBeGreaterThan(0);
    expect(f.db.worldSystem.writes - clockBefore).toBe(1);
    ensureCanonicalSystem(f.db);
    expect(f.db.worldSystem.writes - clockBefore).toBe(1);
    const after = f.writes();
    expect(stepSharedWorld(f.physics())).toMatchObject({
      status: "idle",
      reason: "sample-already-applied",
    });
    expect(f.writes()).toBe(after);
    expect(
      stepSharedWorld({
        ...f.physics(),
        timestamp: { microsSinceUnixEpoch: 50000n },
      }),
    ).toMatchObject({ status: "exhausted", reason: "sample-regressed" });
  });
});

it("rechecks a stopped ship across stale and fresh neutral helm inputs and wakes on thrust", () => {
  clearRestCaches();
  clearPhysicsStepCursor();
  const f = setup();
  rest(f);
  pilot(f);
  const shipId = "ship1",
    db = f.db;
  db.authSession.connectionId.update({
    ...db.authSession.connectionId.find("c1"),
    expiresMicros: 100_000_000n,
  });
  db.shipRest = table("shipId");
  db.constructionFlightBinding.insert({
    shipId,
    instanceRevision: 1n,
    revision: 1n,
  });
  db.constructionFlightCompiled = table("shipId");
  db.constructionFlightCompiled.insert({ shipId, revision: 1n });
  const check = shipRestSlot(shipId) + REST_SAFETY_INTERVAL_TICKS;
  function step(tick: bigint, throttle?: number) {
    const now = tick * 50_000n;
    if (throttle !== undefined)
      db.input.characterId.update({
        ...db.input.characterId.find("actor1"),
        updatedMicros: now,
        throttle,
        sprint: false,
        dx: 0,
      });
    return stepSharedWorld({
      ...f.physics(),
      timestamp: { microsSinceUnixEpoch: now },
    });
  }
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    step(check - 1n);
    const key = db.shipRest.shipId.find(shipId)?.flightKey;
    expect(key).toBeTruthy();
    step(check, 0);
    expect(db.shipRest.shipId.find(shipId)).toMatchObject({
      flightKey: key,
      flight: true,
    });
    expect(warning).not.toHaveBeenCalled();
    // A changed compiled row without a wake is still drift.
    db.constructionFlightCompiled.shipId.update({ shipId, revision: 2n });
    step(check + REST_SAFETY_INTERVAL_TICKS, 0);
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining(`ship=${shipId} part=flight`),
    );
    warning.mockClear();
    // A real command can land on the next safety slot too (#1927).
    expect(
      step(check + 2n * REST_SAFETY_INTERVAL_TICKS, 1).changedMotions,
    ).toBeGreaterThan(0);
    expect(warning).not.toHaveBeenCalled();
    expect(db.shipRest.shipId.find(shipId)?.flight).toBeFalsy();
  } finally {
    warning.mockRestore();
    clearRestCaches();
  }
});

it("real stock flight brakes to exact rest and then emits no motion, actuator or clock writes", () => {
  const f = setup();
  rest(f);
  pilot(f);
  f.db.authSession.connectionId.update({
    ...f.db.authSession.connectionId.find("c1"),
    expiresMicros: 1_000_000_000_000n,
  });
  let now = 100_000n;
  const step = (throttle: number, turn: number) => {
    now += 50_000n;
    f.db.input.characterId.update({
      ...f.db.input.characterId.find("actor1"),
      throttle,
      turn,
      updatedMicros: now,
    });
    return stepSharedWorld({
      ...f.physics(),
      timestamp: { microsSinceUnixEpoch: now },
    });
  };
  for (let i = 0; i < 15; i++) step(1, 0.3);
  expect(
    Math.hypot(
      f.db.shipWorldMotion.shipId.find("ship1").vx,
      f.db.shipWorldMotion.shipId.find("ship1").vy,
    ),
  ).toBeGreaterThan(0.1);
  for (let i = 0; i < 500; i++) step(0, 0);
  expect(f.db.shipWorldMotion.shipId.find("ship1")).toMatchObject({
    vx: 0,
    vy: 0,
    omega: 0,
  });
  expect(firing(f)).toBe(false);
  const writes = () =>
    f.db.shipRunning.writes +
    f.db.shipRunningOrder.writes +
    f.db.shipJetsShown.writes +
    f.db.shipEnginesShown.writes +
    f.db.shipWorldMotion.writes +
    f.db.bodyWorldMotion.writes +
    f.db.actuatorOutput.writes +
    f.db.worldSystem.writes;
  const before = writes(),
    motion = f.db.shipWorldMotion.shipId.find("ship1");
  for (let i = 0; i < 100; i++)
    expect(step(0, 0)).toMatchObject({
      status: "idle",
      changedMotions: 0,
      changedOutputs: 0,
    });
  expect(writes()).toBe(before);
  expect(f.db.shipWorldMotion.shipId.find("ship1")).toEqual(motion);
  expect(step(1, 0).changedMotions).toBeGreaterThan(0);
});

import { compileFlightDefinition } from "@sidereal/sim/flight-definition";
import { toCenterOfMassMotion } from "@sidereal/sim/flight-frame";
import {
  BASE_FLIGHT_PROFILE,
  SHIP_FLIGHT_SPEED,
} from "@sidereal/content/physical-definitions";
function asymmetricDefinition(cargoX: number) {
  const compiled = compileFlightDefinition({
    catalog: {
      id: "adapter-test-physical",
      revision: 1,
      definitions: [
        {
          id: "hull",
          revision: 1,
          kind: "hull",
          massKg: 1000,
          centroid: [0, 0],
          inertiaKgM2: 2000,
        },
      ],
    },
    parts: [
      {
        id: "installed-hull",
        definitionId: "hull",
        revision: 1,
        position: [0, 0, 0],
        rotation: 0,
        flipped: false,
      },
    ],
    fittings: [],
    cargo: [{ containerId: "cargo", massKg: 200, position: [cargoX, 2] }],
    crew: [{ characterId: "walking-passenger", massKg: 80, position: [-1, 1] }],
    hull: {
      id: "authored-hull",
      revision: 1,
      radius: 1,
      halfLength: 2,
      center: [0, 0],
    },
  });
  if (compiled.status !== "ready") throw Error(compiled.reason);
  return {
    status: "ready" as const,
    kind: "construction" as const,
    reason: "",
    stationId: "",
    deckId: "",
    mass: compiled.mass,
    hull: compiled.hull,
    actuators: [],
    envelope: compiled.envelope,
    computer: {
      id: "absent",
      definitionId: "absent",
      installed: false,
      powered: false,
    },
    profile: BASE_FLIGHT_PROFILE,
    speed: SHIP_FLIGHT_SPEED,
  };
}
it("compiled asymmetric engine-less ships coast about COM and persist the authored origin", () => {
  const f = setup();
  rest(f);
  pilot(f);
  const definition = asymmetricDefinition(3),
    row = f.db.shipWorldMotion.shipId.find("ship1");
  f.db.shipWorldMotion.shipId.update({
    ...row,
    vx: 3,
    vy: -2,
    omega: 0.2,
    heading: 0.3,
  });
  const before = f.db.shipWorldMotion.shipId.find("ship1"),
    com = toCenterOfMassMotion(before, definition.mass);
  const result = stepCompiledSharedWorld(f.physics(), undefined, {
    recordConsumption: () => {},
    compileDirty: () => {},
    canPilot: () => true,
    definitionForShip: () => definition,
  });
  expect(result.reason).toBeUndefined();
  const after = f.db.shipWorldMotion.shipId.find("ship1"),
    nextCom = toCenterOfMassMotion(after, definition.mass);
  expect(nextCom.x).toBeCloseTo(com.x + com.vx * 0.05, 10);
  expect(nextCom.y).toBeCloseTo(com.y + com.vy * 0.05, 10);
  expect(nextCom.vx).toBeCloseTo(com.vx, 12);
  expect(nextCom.vy).toBeCloseTo(com.vy, 12);
  expect(after.omega).toBeCloseTo(0.2, 12);
  expect(f.db.actuatorOutput.rows.size).toBe(0);
});
it("cargo recompilation does not translate resting ship or passenger authored coordinates", () => {
  const f = setup();
  rest(f);
  const before = { ...f.db.shipWorldMotion.shipId.find("ship1") },
    actor = { ...f.db.character.id.find("actor1") };
  let definition = asymmetricDefinition(-3),
    compiled = false;
  const oldCenter = definition.mass.centerX;
  stepCompiledSharedWorld(f.physics(), undefined, {
    recordConsumption: () => {},
    compileDirty: () => {
      definition = asymmetricDefinition(3);
      compiled = true;
    },
    canPilot: () => false,
    definitionForShip: () => definition,
  });
  expect(compiled).toBe(true);
  expect(definition.mass.centerX).not.toBe(oldCenter);
  expect(f.db.shipWorldMotion.shipId.find("ship1")).toEqual(before);
  expect(f.db.character.id.find("actor1")).toEqual(actor);
});
it("initial invalid definitions reject the island and erase stale burn telemetry", () => {
  const f = setup();
  rest(f);
  f.db.actuatorOutput.insert({
    id: "old-output",
    shipId: "ship2",
    actuatorId: "removed",
    throttle: 1,
    tick: 1n,
  });
  const before = { ...f.db.shipWorldMotion.shipId.find("ship1") };
  const result = stepCompiledSharedWorld(f.physics(), undefined, {
    recordConsumption: () => {},
    compileDirty: () => {},
    canPilot: () => true,
    definitionForShip: () => ({
      status: "invalid",
      reason: "missing-physical-definition",
    }),
  });
  expect(result).toMatchObject({
    status: "exhausted",
    reason: "missing-physical-definition",
    changedOutputs: 1,
    changedMotions: 0,
  });
  expect(f.db.actuatorOutput.rows.size).toBe(0);
  expect(f.db.shipWorldMotion.shipId.find("ship1")).toEqual(before);
});

// Zone hooks (main's system-map/zone work) combined with compiled IFCS stepping.
it("zone-only commits stamp the sample and cannot replay at the same tick", () => {
  const f = setup();
  rest(f);
  stepSharedWorld(f.physics());
  const zones = vi.fn(() => true),
    ctx = { ...f.physics(), timestamp: { microsSinceUnixEpoch: 150000n } },
    extra = { canPilot: () => false, zones };
  expect(stepSharedWorld(ctx, undefined, extra).changedMotions).toBe(0);
  expect(zones).toHaveBeenCalledOnce();
  expect(stepSharedWorld(ctx, undefined, extra).reason).toBe(
    "sample-already-applied",
  );
  expect(zones).toHaveBeenCalledOnce();
});

it("zone work exhaustion preserves pre-step motions", () => {
  const f = setup(),
    before = [...f.db.shipWorldMotion.rows.values()].map((r) => ({ ...r })),
    report = stepSharedWorld(f.physics(), undefined, {
      canPilot: () => false,
      zones: () => {
        throw new ZoneBudgetError();
      },
    });
  expect(report.reason).toBe("zone-work-budget");
  expect(report.status).toBe("exhausted");
  expect([...f.db.shipWorldMotion.rows.values()]).toEqual(before);
});

it.each([
  ["fed.l.bastion", true, 180, 1],
  ["fed.l.bastion", true, 200, 0],
  ["fed.l.bastion", false, 180, -1],
  ["fed.s.wren", true, 180, -1],
] as const)(
  "applies installed cruise limits to %s (cruise %s, entry %i m/s)",
  (id, sprint, vy, direction) => {
    const f = setup();
    rest(f);
    pilot(f);
    f.db.input.characterId.update({
      ...f.db.input.characterId.find("actor1"),
      sprint,
    });
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship1"),
      x: 15000,
      y: 0,
      heading: 0,
      vy,
    });
    const d = compilePrefabFlight(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    );
    const result = stepSharedWorld(f.physics(), undefined, {
      definitionForShip: () => ({
        ...d,
        kind: "construction",
        reason: "",
        stationId: "helm",
        deckId: "deck",
        profile: PREFAB_FLIGHT_PROFILE,
        speed: SHIP_FLIGHT_SPEED,
        computer: d.computers[0],
        // An older compiled row lacks the new speed field. Authority can always
        // derive it from the current fitted, powered and available actuators.
        envelope: deriveEnvelope(d.actuators, d.mass),
        actuators: d.actuators.map((a) => ({ ...a, sourceDeviceId: a.id })),
      }),
    });
    expect(result.reason).toBeUndefined();
    const delta = f.db.shipWorldMotion.shipId.find("ship1").vy - vy;
    if (direction) expect(delta * direction).toBeGreaterThan(0);
    else expect(delta).toBeCloseTo(0, 6);
    expect(Math.abs(delta)).toBeLessThanOrEqual(
      PREFAB_FLIGHT_PROFILE.maxAcceleration * 0.05 + 1e-6,
    );
  },
);

it("gives the cruise limit to a fresh and authorized pilot, also in a turn", () => {
  const solve = vi.spyOn(systemSpace, "stepSystemSpace");
  try {
    for (const [turn, omega, updatedMicros, allowed, factor] of [
      [0, 0, 100n, true, 3],
      [0.2, 0, 100n, true, 3],
      [0, 0.2, 100n, true, 3],
      [0, 0, -500000n, true, 1],
      [0, 0, 100n, false, 1],
    ] as const) {
      const f = setup();
      rest(f);
      pilot(f);
      f.db.input.characterId.update({
        ...f.db.input.characterId.find("actor1"),
        sprint: true,
        turn,
        updatedMicros,
      });
      f.db.shipWorldMotion.shipId.update({
        ...f.db.shipWorldMotion.shipId.find("ship1"),
        omega,
      });
      stepSharedWorld(f.physics(), undefined, { canPilot: () => allowed });
      const control = solve.mock.calls
        .at(-1)?.[1]
        ?.find((c) => c.bodyId === "ship1");
      expect(control?.maxForwardSpeed).toBe(LAB_FLIGHT_SPEED.forward * factor);
      expect(control?.maxReverseSpeed).toBe(LAB_FLIGHT_SPEED.reverse);
    }
  } finally {
    solve.mockRestore();
  }
});

it.each([
  ["integrates the admitted top-down outline in the contact island", "", 1],
  ["lets a ship pass through one that a gate has in its light", "ship1", 0],
])("%s", (_name, inTheLight, impacts) => {
  const f = setup();
  const hull = prefabEvaModel(
    prefabById("fed.s.wren")!,
    defaultPrefabComponentCatalog(),
  );
  for (const id of ["ship1", "ship2"]) {
    const row = f.db.shipWorldMotion.shipId.find(id);
    f.db.shipWorldMotion.shipId.update({
      ...row,
      x: 15000,
      y: id === "ship1" ? 0 : 12.15,
      vx: 0,
      vy: id === "ship1" ? 0 : -2,
      heading: 0,
      omega: 0,
    });
  }
  const result = stepSharedWorld(f.physics(), undefined, {
    hullForShip: () => hull,
    untouchable: (id) => id === inTheLight,
  });
  expect(result.status).toBe("stepped");
  expect(result.impacts).toBe(impacts);
  expect(f.db.shipWorldMotion.shipId.find("ship1").vy < 0).toBe(!!impacts);
});

it("keeps field momentum outside contacts, bills installed drives, traces zones and drops on power loss", () => {
  const f = setup();
  rest(f);
  pilot(f);
  const ctx = f.physics();
  const start = {
    ...f.db.shipWorldMotion.shipId.find("ship1"),
    x: 1e6,
    y: 1e6,
    heading: 0,
  };
  f.db.shipWorldMotion.shipId.update(start);
  const row = {
    shipId: "ship1",
    systemId: start.systemId,
    characterId: "actor1",
    connectionId: "c1",
    speed: 200000,
    initialHeading: 0,
    goalX: undefined,
    goalY: undefined,
    reason: "",
  };
  const write = vi.fn(),
    record = vi.fn(),
    zones = vi.fn(() => false);
  const transit = {
    read: (id: string) => (id === "ship1" ? row : undefined),
    write,
    ready: () => true,
  };
  const report = stepSharedWorld(ctx, record, { transit, zones });
  expect(report.status).toBe("stepped");
  const next = f.db.shipWorldMotion.shipId.find("ship1");
  expect(next).toMatchObject({
    x: start.x,
    y: start.y + 10000,
    vx: 0,
    vy: 0,
    omega: 0,
    cellY: 2525n,
  });
  expect(
    record.mock.calls[0][1]
      .find((r: { bodyId: string }) => r.bodyId === "ship1")
      .actuators.some((a: { newtonSeconds: number }) => a.newtonSeconds > 0),
  ).toBe(true);
  expect(zones).toHaveBeenCalledWith(
    start.systemId,
    expect.anything(),
    expect.arrayContaining([
      expect.objectContaining({
        bodyId: "ship1",
        to: { x: start.x, y: start.y + 10000 },
      }),
    ]),
    2n,
  );
  expect(write).not.toHaveBeenCalled();
  ctx.timestamp.microsSinceUnixEpoch += 50000n;
  stepSharedWorld(ctx, record, { transit: { ...transit, ready: () => false } });
  // Without a drive the field falls together, but not in one step.
  const fallen = write.mock.calls[0][0];
  expect(fallen).toMatchObject({ reason: "", ending: "Drive offline" });
  expect(fallen.speed).toBeGreaterThan(150000);
  expect(f.db.shipWorldMotion.shipId.find("ship1").y).toBeCloseTo(
    next.y + (200000 + fallen.speed) * 0.025,
    1,
  );
});

describe("cruise continuity and engine overdrive", () => {
  function flying(motion: object = {}) {
    const f = setup();
    rest(f);
    pilot(f);
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship1"),
      x: 1e6,
      y: 1e6,
      heading: 0,
      ...motion,
    });
    const ctx = f.physics();
    const tick = (extra: Parameters<typeof stepSharedWorld>[2]) => {
      const report = stepSharedWorld(ctx, undefined, extra);
      expect(["stepped", "idle"]).toContain(report.status);
      ctx.timestamp.microsSinceUnixEpoch += 50000n;
      // Keep the ordinary 300 ms lease fresh, as a held key does.
      f.db.input.characterId.update({
        ...f.db.input.characterId.find("actor1"),
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch - 1n,
      });
      return f.db.shipWorldMotion.shipId.find("ship1");
    };
    return { ...f, tick };
  }
  function field() {
    let row = {
      shipId: "ship1",
      systemId: SHARED_SYSTEM_SEED.systemId as string,
      characterId: "actor1",
      connectionId: "c1",
      speed: 200000,
      initialHeading: 0,
      goalX: undefined,
      goalY: undefined,
      reason: "",
      holdTicks: 0,
      ending: "",
    };
    return {
      get row() {
        return row;
      },
      hooks: (ready: boolean, holds = true) => ({
        read: (id: string) => (id === "ship1" ? row : undefined),
        write: (next: object) => void (row = { ...row, ...next }),
        ready: () => ready,
        holds: () => holds,
      }),
    };
  }

  function until(
    f: ReturnType<typeof flying>,
    t: ReturnType<typeof field>,
    extra: Parameters<typeof stepSharedWorld>[2],
  ) {
    for (let ticks = 1; ticks < 200; ticks++) {
      const ship = f.tick(extra);
      if (t.row.reason) return { ship, ticks };
    }
    throw new Error("the field never ended");
  }

  it("coasts through a short missing reading, then drops if it persists", () => {
    const f = flying(),
      t = field();
    const y = f.db.shipWorldMotion.shipId.find("ship1").y;
    for (let i = 1; i <= 3; i++)
      expect(f.tick({ transit: t.hooks(false) }).y).toBe(y + i * 10000);
    expect(t.row).toMatchObject({ reason: "", speed: 200000, holdTicks: 3 });
    f.tick({ transit: t.hooks(true) });
    expect(t.row).toMatchObject({ reason: "", holdTicks: 0 });
    for (let i = 0; i < 6; i++) f.tick({ transit: t.hooks(false) });
    expect(t.row).toMatchObject({ reason: "", holdTicks: 6 });
    f.tick({ transit: t.hooks(false) });
    expect(t.row).toMatchObject({ reason: "", ending: "Drive offline" });
    const left = until(f, t, { transit: t.hooks(false) });
    expect(left.ticks).toBeLessThan(21);
    expect(t.row).toMatchObject({ reason: "Drive offline", speed: 0 });
    // The ship keeps the way of ordinary cruise.
    expect(left.ship.vy).toBeGreaterThan(80);
    expect(left.ship.vy).toBeLessThanOrEqual(200);
  });

  it("runs down in three seconds when it is let go, into ordinary cruise", () => {
    const f = flying(),
      t = field();
    t.row.ending = LET_GO;
    // Whoever lets go may stand up: it runs down all the same.
    f.db.station.shipId.update({
      ...f.db.station.shipId.find("ship1"),
      occupantId: undefined,
    });
    const left = until(f, t, { transit: t.hooks(true) });
    expect(left.ticks).toBe(60);
    expect(t.row).toMatchObject({ reason: LET_GO, speed: 0 });
    expect(left.ship.vy).toBeGreaterThan(80);
  });

  it("lets go where an area is slow, and the drives keep to its speed", () => {
    const t = field();
    until(flying(), t, { transit: t.hooks(true), speedLimit: () => 40 });
    expect(t.row).toMatchObject({ reason: LET_GO, speed: 0 });
    const speeds = [Infinity, 10].map((mps) => {
      const f = flying({ vy: 12 });
      let ship;
      for (let i = 0; i < 300; i++) ship = f.tick({ speedLimit: () => mps });
      return ship.vy;
    });
    expect(speeds[0]).toBeGreaterThan(12);
    expect(speeds[1]).toBeLessThan(11);
  });

  it("stops in front of what stands in its way in this step, and asks only in the field", () => {
    const f = flying(),
      t = field(),
      from = f.db.shipWorldMotion.shipId.find("ship1").y,
      cruiseObstacles = vi.fn(() => [
        { x: 1e6, y: from + 6000, radius: 200, kind: "Traffic" },
      ]);
    f.tick({ cruiseObstacles });
    expect(cruiseObstacles).not.toHaveBeenCalled();
    const { y } = f.tick({ transit: t.hooks(true), cruiseObstacles });
    expect(t.row).toMatchObject({ reason: "Traffic", speed: 0 });
    expect(y - from).toBeGreaterThan(5700);
    expect(y - from).toBeLessThan(5800);
  });

  it("stops in front of a parked ship that the contact step leaves out", () => {
    clearRestCaches();
    const f = flying(),
      t = field(),
      model = f.db.shipWorldMotion.shipId.find("ship1"),
      definition = labDefinition();
    f.db.shipRest = table("shipId");
    f.db.ship.insert({ id: "parked", owner });
    f.db.shipWorldMotion.insert({
      ...model,
      shipId: "parked",
      y: model.y + 6000,
      vx: 0,
      vy: 0,
      omega: 0,
    });
    setShipRest(f.db, "parked", {
      flight: true,
      flightKey: "k",
      checkedTick: 1n,
    });
    rememberFlightDefinition("parked", "k", {
      contentKey: "k",
      definition,
      outline: undefined,
    });
    const { y } = f.tick({ transit: t.hooks(true) });
    expect(t.row.reason).toBe("Traffic");
    expect(y - model.y).toBeLessThan(6000);
    expect(y - model.y).toBeGreaterThan(5800);
  });

  it("drops at once on proven power loss or a lost helm", () => {
    const f = flying(),
      t = field();
    f.tick({ transit: t.hooks(false, false) });
    expect(t.row.ending).toBe("Drive offline");
    const g = flying(),
      u = field();
    g.db.station.shipId.update({
      ...g.db.station.shipId.find("ship1"),
      occupantId: undefined,
    });
    g.tick({ transit: u.hooks(true) });
    expect(u.row.ending).toBe("Helm control lost");
  });

  function burner(row?: object) {
    const rows = new Map<string, any>();
    if (row)
      rows.set("ship1", {
        shipId: "ship1",
        characterId: "actor1",
        connectionId: "c1",
        requested: true,
        mode: "",
        heat: 0,
        locked: false,
        ...row,
      });
    const write = vi.fn((r: any) => void rows.set(r.shipId, r));
    let power = true;
    return {
      write,
      get row() {
        return rows.get("ship1");
      },
      set power(v: boolean) {
        power = v;
      },
      hooks: {
        read: (id: string) => rows.get(id),
        write,
        supplied: () => power,
      },
    };
  }

  it("adds thrust and heat only for the pilot who lit the burner", () => {
    const speed = (row?: object) => {
      const f = flying(),
        b = burner(row);
      return { vy: f.tick({ afterburner: b.hooks }).vy, row: b.row };
    };
    const plain = speed(),
      lit = speed({});
    expect(lit.vy).toBeGreaterThan(plain.vy * 1.2);
    expect(lit.row).toMatchObject({ mode: "burn" });
    expect(lit.row.heat).toBeGreaterThan(plain.row.heat);
    for (const denied of [
      { connectionId: "old" },
      { characterId: "actor2" },
      { requested: false },
      { heat: 0.9, locked: true },
    ]) {
      const r = speed(denied);
      expect(r.vy).toBeCloseTo(plain.vy, 9);
      expect(r.row.mode).toBe("");
    }
  });

  it("burns only the powered retros under reverse input, including redline wear", () => {
    const run = (requested: boolean, availability = 1, vy = 30) => {
      const f = flying({ vy }),
        b = burner({ requested, heat: 1 });
      f.db.input.characterId.update({
        ...f.db.input.characterId.find("actor1"),
        throttle: -1,
      });
      const redline = vi.fn(() => true);
      const base = labDefinition();
      const actuators = base.actuators.map((a) =>
        a.id.includes("retro") ? { ...a, availability } : a,
      );
      const ship = f.tick({
        afterburner: { ...b.hooks, redline },
        definitionForShip: () => ({
          ...base,
          actuators,
          envelope: deriveEnvelope(actuators, base.mass),
        }),
      });
      return { loss: vy - ship.vy, mode: b.row.mode, redline };
    };
    const lit = run(true);
    expect(lit.loss / run(false).loss).toBeCloseTo(1.8, 2);
    expect(lit.redline).toHaveBeenCalledWith(
      expect.anything(),
      new Set(["drives-retro--1", "drives-retro-1"]),
    );
    expect(run(true, 0.5).loss).toBeCloseTo(lit.loss / 2, 3);
    expect(run(true, 0)).toMatchObject({ mode: "", loss: 0 });
    expect(run(true, 1, 90).mode).toBe("brake");
  });

  it("goes out on overheat and on brownout without relighting itself", () => {
    const f = flying(),
      hot = burner({ heat: 0.9999 });
    f.tick({ afterburner: hot.hooks });
    expect(hot.row).toMatchObject({ locked: true, mode: "burn" });
    f.tick({ afterburner: hot.hooks });
    expect(hot.row).toMatchObject({ locked: true, mode: "" });
    const g = flying(),
      dark = burner({});
    g.tick({ afterburner: dark.hooks });
    dark.power = false;
    g.tick({ afterburner: dark.hooks });
    expect(dark.row).toMatchObject({ mode: "", requested: false });
    dark.power = true;
    g.tick({ afterburner: dark.hooks });
    expect(dark.row.mode).toBe("");
  });

  it("brakes above the ordinary limit only while cruise is released and manned", () => {
    const loss = (sprint: boolean, hooks: boolean, allowed = true) => {
      const f = flying({ vx: 0, vy: LAB_FLIGHT_SPEED.forward * 3 }),
        b = burner();
      f.db.input.characterId.update({
        ...f.db.input.characterId.find("actor1"),
        throttle: sprint ? 1 : 0,
        sprint,
      });
      const start = f.db.shipWorldMotion.shipId.find("ship1").vy;
      const end = f.tick({
        canPilot: () => allowed,
        ...(hooks ? { afterburner: b.hooks } : {}),
      });
      return { lost: start - end.vy, mode: b.row?.mode ?? "" };
    };
    const ordinary = loss(false, false),
      braking = loss(false, true);
    expect(ordinary.lost).toBeGreaterThan(0);
    expect(braking.lost).toBeGreaterThan(ordinary.lost * 1.5);
    expect(braking.mode).toBe("brake");
    expect(loss(true, true).mode).toBe("");
    expect(loss(false, true, false).mode).toBe("");
  });

  it("writes nothing for resting cold engines", () => {
    const f = setup();
    rest(f);
    const b = burner();
    stepSharedWorld(f.physics(), undefined, { afterburner: b.hooks });
    expect(b.write).not.toHaveBeenCalled();
  });
});
