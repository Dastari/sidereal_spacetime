import { expect, test } from "vitest";
import { stationStructure } from "../packages/sim/src/station-structure";
import { atriumLanes, trafficPlan } from "./crowd-traffic";

test.each([20, 40, 50, 60, 100, 200])(
  "keeps the same jobs and local fights across both layouts for %i people",
  (count) => {
    for (const scene of ["port", "routes"]) {
      const plan = trafficPlan(scene, count)!;
      expect(plan.sites.length === 1).toBe(scene === "port");
      expect(plan.walkers + plan.pilots).toBe(count);
      expect(plan.fighters * 10).toBe(count);
      expect(plan.pilots * 5).toBe(count);
      let next = 0,
        fighters = 0;
      for (const site of plan.sites) {
        expect(site.start).toBe(next);
        expect(site.shooting).not.toBe(1);
        expect(site.shooting).toBeLessThan(site.end - site.start);
        fighters += site.shooting;
        next = site.end;
        expect(
          plan.positions.some(
            ([x, y]) => Math.abs(x! - site.x) < 200 && y! > site.y,
          ),
        ).toBe(true);
      }
      expect(next).toBe(plan.walkers);
      expect(fighters).toBe(plan.fighters);
      expect(new Set(plan.positions.map((p) => p.join(","))).size).toBe(
        plan.pilots,
      );
    }
  },
);
test("leaves legacy scenes alone and rejects undersized fights", () => {
  expect(trafficPlan("mixed", 50)).toBeUndefined();
  expect(() => trafficPlan("routes", 12)).toThrow("20 players");
});

test("the 200-player port has distinct clear walks inside the atrium", () => {
  const station = stationStructure("keystone", 3)!;
  const lanes = atriumLanes();
  expect(lanes.length).toBeGreaterThanOrEqual(
    trafficPlan("port", 200)!.walkers,
  );
  expect(new Set(lanes.map((p) => p.join(","))).size).toBe(lanes.length);
  expect(
    lanes.every(([x, y]) =>
      [-1.65, 0, 1.65].every(
        (d) => station.roomAt(2, x!, y! + d)?.id === "atrium",
      ),
    ),
  ).toBe(true);
});
