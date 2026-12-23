import { COVER_HEIGHT_M } from "./cover";
import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { castPrefabBeam } from "./prefab-beam";
import {
  arenaSight,
  bearing,
  compileArena,
  distanceField,
  settleBody,
  UNREACHABLE,
} from "./station-arena";
import {
  castDrones,
  damageDrone,
  DRONE_BEHAVIOURS,
  DRONE_STEP_MS,
  DRONE_TYPES,
  DRONE_WORK,
  DRONES,
  MAX_DRONES,
  newDrone,
  spawnPlaces,
  stepDrones,
  type DroneShot,
  type DroneState,
  type DroneTarget,
} from "./drones";

const arena = compileArena(KEYSTONE_PLAN, "arena");
const solo = (
  over: Partial<DroneState> = {},
  type: DroneState["type"] = "trooper",
): DroneState => ({
  ...newDrone(
    "d",
    type,
    1,
    { x: 120.5, y: 12.5 },
    { behaviour: "still", fire: "full", armour: 0 },
    0,
    7,
  ),
  intent: "calm",
  nextThink: 0,
  ...over,
});
function run(
  drones: DroneState[],
  targets: (now: number) => DroneTarget[],
  ms: number,
  each: (step: ReturnType<typeof stepDrones>, now: number) => void = () => {},
) {
  let now = 0;
  const shots: DroneShot[] = [];
  for (; now < ms; now += DRONE_STEP_MS) {
    const step = stepDrones(arena, drones, targets(now), now);
    drones = step.drones;
    shots.push(...step.shots);
    each(step, now);
  }
  return { drones, shots };
}

describe("arena", () => {
  it("comes from the plan's fixtures", () => {
    const fixtures = KEYSTONE_PLAN.fixtures.filter((f) => f.room === "arena");
    expect(arena.obstacles).toHaveLength(
      fixtures.filter((f) => f.kind === "cover" || f.kind === "platform")
        .length,
    );
    expect(arena.pads).toHaveLength(
      fixtures.filter((f) => f.kind === "drone-pad").length,
    );
    expect(arena.covers.some((c) => c.low)).toBe(true);
    expect(arena.covers.some((c) => !c.low)).toBe(true);
  });
  it("lets a narrow and a wide drone reach every pad", () => {
    for (const wide of [false, true])
      for (const [x, y] of arena.pads) {
        const field = distanceField(arena, x, y, wide);
        for (const [px, py] of arena.pads)
          expect(
            field[
              Math.floor(py - arena.rect[1]) * arena.cols +
                Math.floor(px - arena.rect[0])
            ],
          ).toBeLessThan(UNREACHABLE);
      }
  });
  it("sees over low cover when standing, and not when ducked", () => {
    const low = arena.obstacles.find((o) => o.heightM === COVER_HEIGHT_M)!,
      x = (low.rect[0] + low.rect[2]) / 2,
      a = low.rect[1] - 1,
      b = low.rect[3] + 0.6;
    expect(arenaSight(arena, x, a, 1.3, x, b, 1.2)).toBe(true);
    expect(arenaSight(arena, x, a, 1.3, x, b, 0.5)).toBe(false);
  });
});

describe("drones", () => {
  it("finds room for 20 of every type at the pads", () => {
    for (const type of DRONE_TYPES) {
      const wide = DRONES[type].radiusM > 0.5;
      const places = spawnPlaces(arena, MAX_DRONES, [], [], wide);
      expect(places).toHaveLength(MAX_DRONES);
      for (const p of places) {
        const [x, y] = settleBody(arena, p.x, p.y, DRONES[type].radiusM);
        expect(Math.hypot(x - p.x, y - p.y)).toBeLessThan(1e-6);
      }
    }
  });
  it.each(DRONE_BEHAVIOURS)(
    "%s: 20 mixed drones stay in the arena, out of the walls and inside the work limit",
    (behaviour) => {
      const places = spawnPlaces(arena, MAX_DRONES, [], [], true);
      const drones = places.map((p, i) =>
        newDrone(
          `d${i}`,
          DRONE_TYPES[i % 5]!,
          1,
          p,
          { behaviour, fire: "full", armour: 0 },
          0,
          i + 1,
        ),
      );
      const targets = (now: number) =>
        [0, 1, 2, 3, 4].map((i) => ({
          id: `p${i}`,
          x: 118.5 + (((now / 1000) * (1 + i * 0.4)) % 12),
          y: 10.5 + i * 8,
        }));
      let shots = 0;
      run(drones, targets, 30_000, (step) => {
        shots += step.shots.length;
        // Shots of one step may come on top of the sight lines.
        expect(step.work.rays).toBeLessThanOrEqual(
          DRONE_WORK.rays + MAX_DRONES * 2,
        );
        expect(step.work.floods).toBeLessThanOrEqual(DRONE_WORK.floods);
        expect(step.work.thinks).toBeLessThanOrEqual(DRONE_WORK.thinks);
        for (const d of step.drones) {
          const [x, y] = settleBody(arena, d.x, d.y, DRONES[d.type].radiusM);
          expect(Math.hypot(x - d.x, y - d.y)).toBeLessThan(0.02);
        }
      });
      expect(shots).toBeGreaterThan(20);
    },
  );
  it("never hits a player behind cover", () => {
    const places = spawnPlaces(arena, 12, [], [], false);
    const drones = places.map((p, i) =>
      newDrone(
        `d${i}`,
        (["trooper", "sniper", "scout"] as const)[i % 3]!,
        1,
        p,
        { behaviour: "cover", fire: "full", armour: 0 },
        0,
        i + 3,
      ),
    );
    const target = { id: "p", x: 124.5, y: 36.5 };
    let hits = 0;
    let last = drones;
    run(
      drones,
      () => [target],
      40_000,
      (step) => {
        for (const s of step.shots) {
          if (!s.targetId) continue;
          hits++;
          const d = last.find((o) => o.id === s.droneId)!;
          // The drone moves after it fired, so its place is that of the step before.
          const wall = castPrefabBeam(arena.beam, [d.x, d.y], s.angle, 90);
          expect(wall.distanceM).toBeGreaterThanOrEqual(s.distanceM - 1e-6);
        }
        last = step.drones;
      },
    );
    expect(hits).toBeGreaterThan(5);
  });
  it("shows a sniper's aim long before the shot", () => {
    let aimed = 0,
      fired = 0;
    run(
      [solo({ yaw: bearing(0, 1) }, "sniper")],
      () => [{ id: "p", x: 120.5, y: 40.5 }],
      4000,
      (step, now) => {
        if (step.drones[0]!.intent === "aim" && !aimed) aimed = now;
        if (step.shots.length && !fired) fired = now;
      },
    );
    expect(fired - aimed).toBeGreaterThanOrEqual(DRONES.sniper.aimMs - 100);
  });
  it("does not fire when told not to", () => {
    const { shots } = run(
      [solo({ fire: "off", behaviour: "hunt" })],
      () => [{ id: "p", x: 120.5, y: 20.5 }],
      8000,
    );
    expect(shots).toEqual([]);
  });
  it("stands still, strafes and hunts as asked", () => {
    const target = { id: "p", x: 122.5, y: 40.5 };
    const still = run([solo()], () => [target], 6000).drones[0]!;
    expect([still.x, still.y]).toEqual([120.5, 12.5]);
    const hunt = run([solo({ behaviour: "hunt" })], () => [target], 12_000)
      .drones[0]!;
    expect(Math.hypot(hunt.x - target.x, hunt.y - target.y)).toBeLessThan(
      DRONES.trooper.farM,
    );
    let across = 0;
    let x = 0;
    run(
      [solo({ behaviour: "strafe" })],
      () => [target],
      12_000,
      (s) => {
        across += Math.abs(s.drones[0]!.x - (x || s.drones[0]!.x));
        x = s.drones[0]!.x;
      },
    );
    expect(across).toBeGreaterThan(3);
  });
  it("hides, comes out to shoot and hides again", () => {
    const target = { id: "p", x: 144.5, y: 12.5 };
    const seen: string[] = [];
    let hidden = 0,
      shotFromHiding = 0;
    run(
      [solo({ behaviour: "cover", x: 140.5, y: 42.5 })],
      () => [target],
      40_000,
      (step) => {
        const d = step.drones[0]!;
        if (d.stance && seen.at(-1) !== d.stance) seen.push(d.stance);
        if (d.stance === "hide") {
          if (step.shots.length) shotFromHiding++;
          if (
            !arenaSight(
              arena,
              target.x,
              target.y,
              1.3,
              d.x,
              d.y,
              DRONES.trooper.hoverM * (d.ducked ? 0.45 : 1),
            )
          )
            hidden++;
        }
      },
    );
    expect(seen.filter((s) => s === "peek").length).toBeGreaterThan(2);
    expect(hidden).toBeGreaterThan(20);
    expect(shotFromHiding).toBe(0);
  });
  it("blocks from the front until the plates break, and never from behind", () => {
    const d = solo({ yaw: 0 }, "shield");
    expect(damageDrone(d, 20, 0.3, 0, 0)).toEqual({
      applied: 0,
      blocked: 20,
      killed: false,
    });
    expect(damageDrone(d, 20, Math.PI, 0, 0).applied).toBe(20);
    d.guard = 5;
    damageDrone(d, 20, 0, 0, 0);
    expect(d.guard).toBe(0);
    expect(damageDrone(d, 20, 0, 0, 0).applied).toBe(20);
  });
  it("takes less through armour and dies once", () => {
    const d = solo({ armour: 0.6 });
    expect(damageDrone(d, 50, 0, 0, 0).applied).toBeCloseTo(20);
    expect(damageDrone(d, 500, 0, 0, 0).killed).toBe(true);
    expect(damageDrone(d, 500, 0, 0, 0)).toEqual({
      applied: 0,
      blocked: 0,
      killed: false,
    });
  });
  it("is hit by the same ray as a player, but not above its head", () => {
    const d = solo();
    const hit = castDrones([120.5, 8.5], 0, 60, [d]);
    expect(hit?.droneId).toBe("d");
    expect(hit?.distanceM).toBeCloseTo(4 - DRONES.trooper.radiusM);
    expect(castDrones([120.5, 8.5], 0, 60, [{ ...d, ducked: true }])).toBe(
      undefined,
    );
    expect(castDrones([120.5, 8.5], 0, 60, [d], 0.4)).toBe(undefined);
  });
});

describe("somebody crouched", () => {
  const low = arena.obstacles.find((o) => o.heightM === COVER_HEIGHT_M)!,
    x = (low.rect[0] + low.rect[2]) / 2,
    fire = (at: { x: number; y: number }, crouched: boolean) =>
      run(
        [solo({ x, y: low.rect[1] - 5, yaw: 0, aim: 0 })],
        () => [{ id: "p", ...at, crouched }],
        12_000,
      ).shots.filter((s) => s.targetId === "p").length;
  it("is safe behind low cover, and not when standing up there", () => {
    const behind = { x, y: low.rect[3] + 0.45 };
    expect(fire(behind, false)).toBeGreaterThan(0);
    expect(fire(behind, true)).toBe(0);
  });
  it("is still hit in the open", () => {
    expect(fire({ x, y: low.rect[1] - 1 }, true)).toBeGreaterThan(0);
  });
});
