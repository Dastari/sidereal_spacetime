import { describe, expect, it, vi } from "vitest";
vi.mock("./character-sight", () => ({ syncSight: () => {} }));
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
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
import { joinSharedSystem } from "./shared-world";
import {
  stepSharedWorld,
  type SharedPhysicsContext,
} from "./shared-world-physics";
import { fixture, other } from "./shared-world-test-fixture";
import { DRIFT, type Watch } from "./world-drift";

const envelope = deriveEnvelope(LAB_FLIGHT_ACTUATORS, LAB_FLIGHT_MASS);
const FAR = 2_000_000;
const NOBODY: Watch = { ids: new Set(), points: [], everything: false };

/** Two ships and two rocks. `waits` runs it with the step clock, so that unseen motion
 * rows wait; without it every moving body is written on every step, as before #501. */
function space(waits: boolean) {
  const f = fixture();
  joinSharedSystem(f.ctx(), f.args());
  joinSharedSystem(f.ctx(2, other), f.args(2));
  const drift = new Map<
      string,
      { id: string; step: number; serverTick: bigint }
    >(),
    count = { drift: 0 };
  const rocks = [...f.db.systemBody.rows.values()]
    .filter((body: any) => body.kind === "asteroid")
    .map((body: any) => body.id as string)
    .slice(0, 2);
  const put = (id: string, motion: object) => {
    const ship = f.db.shipWorldMotion.rows.get(id);
    if (ship) f.db.shipWorldMotion.shipId.update({ ...ship, ...motion });
    else
      f.db.bodyWorldMotion.bodyId.update({
        ...f.db.bodyWorldMotion.rows.get(id),
        ...motion,
      });
  };
  const still = { vx: 0, vy: 0, omega: 0, heading: 0 };
  put("ship1", { ...still, x: 0, y: 0 });
  put("ship2", { ...still, x: FAR, y: FAR, vx: 3, vy: -9.5, omega: 0.2 });
  put(rocks[0], { ...still, x: -FAR, y: FAR, vx: 1.9, vy: -2.1, omega: -0.7 });
  put(rocks[1], { ...still, x: -FAR, y: -FAR });
  let steps = 0,
    previousTick = 0n;
  const ids = ["ship1", "ship2", ...rocks];
  const row = (id: string) => ({
    ...(f.db.shipWorldMotion.rows.get(id) ?? f.db.bodyWorldMotion.rows.get(id)),
  });
  return {
    f,
    ids,
    rocks,
    drift,
    count,
    put,
    row,
    step(
      micros: bigint,
      { maxBehind = DRIFT.asleepSteps as number, watch = NOBODY } = {},
    ) {
      const report = stepSharedWorld(
        {
          ...f.ctx(),
          timestamp: { microsSinceUnixEpoch: micros },
        } as unknown as SharedPhysicsContext,
        undefined,
        {
          recordConsumption: () => {},
          compileDirty: () => {},
          canPilot: () => true,
          definitionForShip: () => ({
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
            envelope,
            actuators: [],
          }),
          ...(waits && {
            clock: {
              previousTick,
              steps,
              maxBehind,
              drift: {
                worldDrift: {
                  iter: () => [...drift.values()],
                  insert: (r) => (count.drift++, drift.set(r.id, r)),
                  id: {
                    update: (r) => (count.drift++, drift.set(r.id, r)),
                    delete: (id) => (count.drift++, drift.delete(id)),
                  },
                },
              },
              watch: () => watch,
            },
          }),
        },
      );
      previousTick = micros / 50_000n;
      steps += Number(!!report.advanced);
      return report;
    },
  };
}
type Space = ReturnType<typeof space>;
function expectSamePlaces(actual: Space, wanted: Space) {
  for (const id of actual.ids) {
    const a = actual.row(id),
      b = wanted.row(id);
    for (const key of ["x", "y", "vx", "vy", "heading", "omega"] as const)
      expect(Math.abs(a[key] - b[key]), `${id} ${key}`).toBeLessThan(1e-5);
    expect([a.cellX, a.cellY], id).toEqual([b.cellX, b.cellY]);
  }
}
/** One more step with everything in view brings each stored row up to date. */
const seeAll: Watch = { ...NOBODY, everything: true };

describe("motion rows of bodies nobody can see (#501)", () => {
  it("match step-by-step rows after an hour of uneven steps, missed steps and restarts", () => {
    const old = space(false),
      now = space(true);
    let time = 1_000_000_000n,
      seed = 7;
    const writes = now.f.db.shipWorldMotion.writes;
    for (let i = 0; i < 6_000; i++) {
      seed = (seed * 48271) % 2147483647;
      // Two calls in one tick, late calls, and now and then a stopped server.
      time += seed % 997 === 0 ? 900_000_000n : BigInt(5_000 + (seed % 95_000));
      const a = old.step(time),
        b = now.step(time);
      expect(b.status).toBe(a.status);
      if (i % 1_500 === 1_499) {
        time += 50_000n;
        old.step(time);
        now.step(time, { watch: seeAll });
        expectSamePlaces(now, old);
        expect(now.drift.size).toBe(0);
      }
    }
    expect(now.f.db.shipWorldMotion.writes - writes).toBeLessThan(20);
    expect(now.count.drift).toBeLessThan(60);
  });

  it("are written at once when a player comes near, and only for what is near", () => {
    const old = space(false),
      now = space(true);
    let time = 1_000_000_000n;
    const both = (watch: Watch) => {
      time += 50_000n;
      old.step(time);
      now.step(time, { watch });
    };
    for (let i = 0; i < 300; i++) both(NOBODY);
    expect(now.row("ship2").x).toBe(FAR);
    const near = { ...NOBODY, points: [{ x: FAR - 4_000, y: FAR }] };
    for (let i = 0; i < 3; i++) {
      both(near);
      expect(now.row("ship2").x).toBeCloseTo(old.row("ship2").x, 5);
      expect(now.row("ship2").serverTick).toBe(time / 50_000n);
    }
    expect(now.row(now.rocks[0]).x).toBe(-FAR);
    both({ ...NOBODY, ids: new Set([now.rocks[0]]) });
    expect(now.row(now.rocks[0]).x).toBeCloseTo(old.row(now.rocks[0]).x, 5);
  });

  it("are at most a second old while players are online", () => {
    const old = space(false),
      now = space(true);
    let time = 1_000_000_000n;
    for (let i = 0; i < 100; i++) {
      time += 50_000n;
      old.step(time);
      now.step(time, { maxBehind: DRIFT.onlineSteps });
      const late = Math.abs(now.row("ship2").y - old.row("ship2").y);
      expect(late).toBeLessThanOrEqual(9.5 * 1.0001);
    }
    // One write a second instead of twenty.
    expect(now.f.db.shipWorldMotion.writes).toBeLessThan(
      old.f.db.shipWorldMotion.writes / 10,
    );
  });

  it("still collide where and when they always did", () => {
    const old = space(false),
      now = space(true);
    for (const w of [old, now]) {
      w.put(w.rocks[0], { x: FAR, y: -FAR, vx: 6, vy: 0, omega: 0 });
      w.put(w.rocks[1], { x: FAR + 60, y: -FAR, vx: 0, vy: 0, omega: 0 });
    }
    let time = 1_000_000_000n,
      hit = [0, 0];
    for (let i = 1; i <= 400; i++) {
      time += 50_000n;
      const impacts = [old.step(time).impacts, now.step(time).impacts];
      expect(impacts[1], `step ${i}`).toBe(impacts[0]);
      hit = hit.map((n, k) => n + impacts[k]!);
    }
    expect(hit[0]).toBeGreaterThan(0);
    time += 50_000n;
    old.step(time);
    now.step(time, { watch: seeAll });
    expectSamePlaces(now, old);
  });

  it("lose nothing in a step that runs out of budget", () => {
    const old = space(false),
      now = space(true);
    let time = 1_000_000_000n;
    const real = systemSpace.stepSystemSpace;
    for (let i = 0; i < 40; i++) {
      time += 50_000n;
      const spy = vi.spyOn(systemSpace, "stepSystemSpace");
      if (i === 25)
        spy.mockImplementation((...args) => ({
          ...real(...args),
          bodies: args[0],
          changedBodyIds: [],
          exhausted: true,
          completedSubsteps: 0,
        }));
      old.step(time);
      now.step(time, i === 39 ? { watch: seeAll } : {});
      spy.mockRestore();
    }
    expectSamePlaces(now, old);
  });

  it("start again from a row that something else has moved", () => {
    const now = space(true);
    let time = 1_000_000_000n;
    for (let i = 0; i < 50; i++) now.step((time += 50_000n));
    expect(now.drift.has("ship2")).toBe(true);
    now.put("ship2", { x: 500_000, vx: 1, serverTick: time / 50_000n });
    now.step((time += 50_000n), { watch: seeAll });
    expect(now.row("ship2").x).toBeCloseTo(
      500_000 + 0.05 * now.row("ship2").vx,
      3,
    );
  });

  it("write nothing for a parked ship and next to nothing for one that creeps in view", () => {
    const now = space(true);
    now.put("ship1", { vx: 1.3e-5 });
    const before = now.f.db.shipWorldMotion.writes;
    let time = 1_000_000_000n;
    const watch = { ...NOBODY, ids: new Set(["ship1"]) };
    for (let i = 0; i < 1_000; i++) now.step((time += 50_000n), { watch });
    expect(now.f.db.shipWorldMotion.writes).toBe(before);
    expect(now.f.db.worldSystem.writes).toBe(
      space(true).f.db.worldSystem.writes,
    );
    const other = space(false);
    for (let i = 0; i < 100; i++) other.step((time += 50_000n));
    expect(other.f.db.worldSystem.writes).toBeGreaterThan(90);
  });

  it("wait on when the ship is in another star system, and go when it is gone", () => {
    const f = space(true);
    f.step(1_000_000_000n);
    f.f.db.shipWorldMotion.insert({
      ...f.row("ship1"),
      shipId: "away",
      systemId: "far",
    });
    for (const id of ["away", "gone"])
      f.drift.set(id, { id, step: 0, serverTick: 1n });
    f.step(1_000_050_000n);
    expect(f.drift.has("away")).toBe(true);
    expect(f.drift.has("gone")).toBe(false);
  });

  it("keep the latest tick when the clock runs backwards", () => {
    const now = space(true);
    now.step(2_000_000_000n);
    expect(now.step(1_000_000_000n)).toMatchObject({
      status: "exhausted",
      reason: "sample-regressed",
    });
    expect(now.step(1_000_050_000n).reason).toBe("sample-regressed");
    expect(now.step(2_000_050_000n).status).toBe("stepped");
  });
});
