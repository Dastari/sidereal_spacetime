import { it, expect } from "vitest";
import {
  NELCYNDA_PLAN as plan,
  stationPlanErrors,
} from "@sidereal/content/station-plan";
import {
  NELCYNDA_SERVICES as services,
  stationServicesErrors,
} from "@sidereal/content/station-services";
import {
  compileStationPower,
  freshStationPower,
  solveStationPower,
} from "./station-power";
import { compileStation, furnishOf } from "./station-structure";
import { stationPosts } from "./station-posts";
import { roundBlocked } from "./station-round-ways";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
it("powers two separate lift and hangar assemblies and both public counters", () => {
  const station = compileStation(plan, furnishOf(plan));
  expect(stationPlanErrors(plan)).toEqual([]);
  expect(stationServicesErrors(plan, services)).toEqual([]);
  const net = compileStationPower(plan, services);
  expect(
    [...solveStationPower(net, freshStationPower(net)).sections.values()].every(
      (s) => s.level === "mains",
    ),
  ).toBe(true);
  expect(
    plan.berths.filter((b) => b.kind === "pad").map((b) => b.hangar),
  ).toEqual(["own-hangar-P1", "own-hangar-P2"]);
  for (const id of ["outpost-trader", "freight"])
    expect(
      shopLayout(station, stationShop(id, plan.id)!)!.desks.length,
    ).toBeGreaterThan(0);
  for (const { round } of stationPosts(plan))
    if (round) expect(roundBlocked(station, round)).toBeUndefined();
});
