import { describe, expect, test } from "vitest";
import { WATCH_BEATS } from "@sidereal/content/station-watch";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { DRONES, newDrone, type DroneState } from "./drones";
import { clearWalk } from "./station-arena";
import { stationStructure } from "./station-structure";
import {
  compileBeat,
  NO_CASE,
  stepPatrol,
  watchCalms,
  watchHarm,
  watchSignal,
  watchWarns,
} from "./station-watch";

const beat = WATCH_BEATS.keystone![0]!;
const model = compileBeat(
  stationStructure("keystone", KEYSTONE_PLAN.revision)!,
  beat,
);
const patrol = () =>
  model.pads.map(([x, y], i) => {
    const d = newDrone(
      `d${i}`,
      "trooper",
      beat.level,
      { x, y },
      { behaviour: "strafe", fire: "off", armour: 0 },
      0,
      7 + i,
    );
    return { ...d, intent: "calm" } as DroneState;
  });
const nobody = { warned: [], answered: [] };
const run = (
  ms: number,
  people: Parameters<typeof stepPatrol>[3],
  drones = patrol(),
  each: (d: DroneState[], shots: number) => void = () => {},
  from = 0,
) => {
  for (let now = from + 100; now <= from + ms; now += 100) {
    const step = stepPatrol(model, beat, drones, people, now, 100);
    drones = step.drones;
    each(drones, step.shots.length);
  }
  return drones;
};

describe("what counts as an attack", () => {
  test("a first attack warns, a burst is one attack, a second one is answered", () => {
    let c = watchHarm(NO_CASE, "drone", 1_000);
    expect(c.stage).toBe("warned");
    c = watchHarm(c, "drone", 1_600);
    c = watchHarm(c, "drone", 4_900);
    expect(c.stage).toBe("warned");
    expect(watchHarm(c, "drone", 5_000).stage).toBe("answered");
  });
  test("somebody who keeps shooting at a person is answered after one second", () => {
    const c = watchHarm(NO_CASE, "person", 1_000);
    expect(watchHarm(c, "person", 1_900).stage).toBe("warned");
    expect(watchHarm(c, "person", 2_000).stage).toBe("answered");
  });
  test("ten quiet seconds stop the fire, ten more end the warning", () => {
    const c = watchHarm(watchHarm(NO_CASE, "person", 1_000), "person", 2_000);
    expect(watchCalms(c, 11_999)).toBe(c);
    const warned = watchCalms(c, 12_000);
    expect(warned.stage).toBe("warned");
    expect(watchCalms(warned, 21_999)).toBe(warned);
    expect(watchCalms(warned, 22_000)).toEqual(NO_CASE);
    expect(watchCalms(NO_CASE, 1e9)).toBe(NO_CASE);
  });
  test("a warning for a drawn weapon brings fire no nearer and hides no attack", () => {
    const told = watchWarns(NO_CASE, 1_000);
    expect(told).toMatchObject({ stage: "warned", harmMs: 0 });
    // Long after it: still the first attack, which only warns.
    const first = watchHarm(told, "person", 9_000);
    expect(first).toEqual(watchHarm(NO_CASE, "person", 9_000));
    expect(watchWarns(first, 9_500)).toBe(first);
    expect(watchCalms(told, 11_000)).toEqual(NO_CASE);
  });
});

describe("the patrol of Arrivals", () => {
  test("its round is free of walls and furniture", () => {
    const { radiusM } = DRONES.trooper;
    beat.round.forEach(([x, y], i) => {
      const [nx, ny] = beat.round[(i + 1) % beat.round.length]!;
      expect(clearWalk(model, x, y, nx, ny, radiusM)).toBe(true);
    });
  });
  test("a drone can go through the arch into the checkpoint and not beyond", () => {
    expect(clearWalk(model, 134, 110, 134, 103, 0.42)).toBe(true);
    expect(clearWalk(model, 117, 110, 119, 103, 0.42)).toBe(false);
  });
  test("both go round slowly, to every corner, and never shoot", () => {
    const corners = new Set<number>();
    let last = patrol(),
      shots = 0;
    run(80_000, nobody, last, (drones, fired) => {
      shots += fired;
      drones.forEach((d, i) => {
        expect(d.intent).toBe("calm");
        expect(Math.hypot(d.x - last[i]!.x, d.y - last[i]!.y)).toBeLessThan(
          0.16,
        );
        beat.round.forEach(([x, y], n) => {
          if (Math.hypot(d.x - x, d.y - y) < 0.6) corners.add(n * 2 + i);
        });
      });
      last = drones;
    });
    expect(shots).toBe(0);
    expect(corners.size).toBe(2 * beat.round.length);
  });
  test("one drone comes to warn, both look, nobody fires", () => {
    const warned = [{ id: "p", x: 134, y: 112 }];
    let shots = 0;
    const drones = run(12_000, { warned, answered: [] }, patrol(), (_, n) => {
      shots += n;
    });
    expect(shots).toBe(0);
    const far = drones
      .map((d) => Math.hypot(d.x - 134, d.y - 112))
      .sort((a, b) => a - b);
    expect(far[0]).toBeLessThan(5);
    expect(far[1]).toBeGreaterThan(8);
    for (const d of drones) {
      const off = Math.atan2(134 - d.x, 112 - d.y) - d.yaw;
      expect(Math.cos(off)).toBeGreaterThan(0.99);
    }
  });
  test("an answered attacker is aimed at first and then hit; it stops at once when over", () => {
    const answered = [{ id: "p", x: 134, y: 112 }];
    const seen: string[] = [];
    const hits: string[] = [];
    let drones = patrol(),
      now = 0;
    for (; now < 8_000; now += 100) {
      const step = stepPatrol(
        model,
        beat,
        drones,
        { warned: [{ id: "q", x: 133, y: 112 }], answered },
        now,
        100,
      );
      drones = step.drones;
      for (const d of drones) if (seen.at(-1) !== d.intent) seen.push(d.intent);
      hits.push(...step.shots.flatMap((s) => s.targetId || []));
    }
    expect(seen.indexOf("aim")).toBeGreaterThan(-1);
    expect(seen.indexOf("aim")).toBeLessThan(seen.indexOf("fire"));
    expect(hits.length).toBeGreaterThan(0);
    expect(new Set(hits)).toEqual(new Set(["p"]));
    const calm = stepPatrol(model, beat, drones, nobody, now, 100);
    expect(calm.shots).toHaveLength(0);
    expect(calm.drones.every((d) => d.intent === "calm")).toBe(true);
    // And they find back to their round.
    drones = run(30_000, nobody, calm.drones, undefined, now);
    for (const d of drones)
      expect(
        Math.min(
          ...beat.round.map(([x, y], i) => {
            const [nx, ny] = beat.round[(i + 1) % beat.round.length]!;
            return (
              Math.hypot(x - d.x, y - d.y) +
              Math.hypot(nx - d.x, ny - d.y) -
              Math.hypot(nx - x, ny - y)
            );
          }),
        ),
      ).toBeLessThan(0.1);
  });
});

test("the lamps are never in alarm while a drone aims or fires", () => {
  for (const intent of ["aim", "lock", "fire"])
    expect(watchSignal(intent, true)).toBe("aim");
  expect(watchSignal("calm", true)).toBe("alarm");
  expect(watchSignal("calm", false)).toBe("patrol");
  expect(watchSignal("dead", true)).toBe("off");
});
test("each red room has a clear patrol route", () => {
  const station = stationStructure("keystone", KEYSTONE_PLAN.revision)!;
  for (const room of station.plan.rooms.filter(
    (r) => r.area === "restricted",
  )) {
    const beat = WATCH_BEATS.keystone!.find((b) => b.rooms.includes(room.id))!;
    const model = compileBeat(station, beat);
    const [a, b] = beat.round;
    expect
      .soft(clearWalk(model, ...a!, ...b!, DRONES.trooper.radiusM), room.id)
      .toBe(true);
  }
});
