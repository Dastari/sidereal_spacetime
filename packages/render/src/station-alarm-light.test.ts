import { stationStructure } from "@sidereal/sim/station-structure";
import { stationAlarmReach } from "@sidereal/sim/station-alarm-rooms";
import { expect, it, vi } from "vitest";
import { ALARM_SWELL_S, createStationAlarmLight } from "./station-alarm-light";
import { createMind } from "./station-people/mind";

const station = stationStructure("keystone", 3)!,
  // In front of the gate to the atrium.
  place = { deck: 2, x: 137, y: 104 };

it("goes on where the noise reaches, not in the whole station", () => {
  const { rooms, sections } = stationAlarmReach(station, place);
  expect([...sections].sort()).toContain("arrivals");
  expect(sections).toContain("atrium");
  expect(rooms).toContain("arrivals");
  // Far away, at the other end.
  expect(rooms.has("medical")).toBe(false);
  expect(rooms.has("cargo")).toBe(false);
});

function lamp() {
  const levels: number[] = [],
    shares: number[] = [],
    alarm = vi.fn(
      (_: ReadonlySet<string>, t: { in: number; level: number }) => {
        levels.push(t.level);
        shares.push(t.in);
      },
    ),
    setAlarm = vi.fn();
  return {
    levels,
    shares,
    alarm,
    setAlarm,
    light: createStationAlarmLight(
      station,
      { alarm },
      { setAlarm, alarmGlow: vi.fn() },
    ),
  };
}
it("swells slowly and without a jump, and ends as it was", () => {
  const { light, levels, shares, setAlarm } = lamp(),
    now = { ...place, sinceMs: 1 },
    STEP = 1 / 60;
  let rooms = 0;
  for (let t = 0; t < 45; t += STEP)
    if (light.update(now, { dt: STEP, nowMs: 1 + t * 1000 })) rooms++;
  // Otherwise every step would throw the smoothed picture away.
  expect(rooms).toBe(1);
  const jump = (all: number[]) =>
    Math.max(...all.slice(1).map((v, i) => Math.abs(v - all[i]!)));
  expect(jump(levels)).toBeLessThan(0.05);
  expect(jump(shares)).toBeLessThan(0.05);
  expect(Math.min(...levels)).toBeGreaterThan(0.25);
  // Eye safety: far below three a second.
  const turns = levels.filter(
    (v, i) => i > 1 && v < levels[i - 1]! && levels[i - 1]! >= 1,
  ).length;
  expect(turns).toBeLessThanOrEqual(Math.ceil(45 / ALARM_SWELL_S) + 1);
  for (let t = 0; t < 3; t += STEP)
    light.update(undefined, { dt: STEP, nowMs: 46_000 + t * 1000 });
  expect(shares.at(-1)).toBe(0);
  expect([...setAlarm.mock.lastCall![0]]).toEqual([]);
  expect(light.update(undefined, { dt: STEP, nowMs: 50_000 })).toBe(false);
});
it("burns steadily for whoever asked for less motion", () => {
  const { light, alarm } = lamp(),
    now = { ...place, sinceMs: 1 };
  expect(light.update(now, { dt: 0.1, nowMs: 1, still: true })).toBe(true);
  for (let i = 0; i < 100; i++)
    expect(light.update(now, { dt: 0.1, nowMs: i * 100, still: true })).toBe(
      false,
    );
  expect(alarm).toHaveBeenCalledTimes(1);
});
it("makes people put down their work and look, and go on with a worried face", () => {
  const mind = createMind({
      id: "cook",
      manner: "gentle",
      trade: "food",
      counterM: 0.8,
    }),
    step = (s: number, fresh?: boolean) => {
      const jobs = new Set<string>();
      for (let t = 0; t < s; t += 0.05) {
        const alarm = fresh !== undefined && { ahead: -4, right: 3, fresh };
        mind.step(0.05, { people: [], busy: false, ...(alarm && { alarm }) });
        jobs.add(mind.act.job);
      }
      return jobs;
    };
  expect(step(60).size).toBeGreaterThan(2);
  expect([...step(9, true)]).toEqual(["rest"]);
  expect(mind.act).toMatchObject({ mood: "alarmed" });
  expect(mind.act.look).toBeDefined();
  expect(step(30, false).size).toBeGreaterThan(1);
  expect(mind.act.mood).toBe("worried");
});
