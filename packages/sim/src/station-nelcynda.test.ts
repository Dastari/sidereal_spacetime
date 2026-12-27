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
import { compileStation, furnishOf, wingToStation } from "./station-structure";
import { stationPosts } from "./station-posts";
import { DRAFT_WALK_STEP_S, walkStationDraft } from "./draft-walk";
import { roundBlocked, searchRoundWays } from "./station-round-ways";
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

it("is a short walk from both lifts to the counters, through doors that open by themselves", () => {
  const station = compileStation(plan, furnishOf(plan)),
    counter = (id: string) => {
      const { wing, desks } = shopLayout(station, stationShop(id, plan.id)!)!;
      return wingToStation(
        plan.wings.find((w) => w.id === wing)!,
        desks[0]!.at,
      );
    };
  for (const lobby of ["hangar-lobby", "hangar-lobby-east"])
    for (const shop of ["outpost-trader", "freight", "port-clinic"]) {
      const walk = walkStationDraft(station, lobby)!,
        found = searchRoundWays(
          station,
          2,
          [{ at: counter(shop), faceDeg: 0, minutes: 1 }],
          [walk.at.x, walk.at.y],
        );
      if (!("ways" in found)) throw Error(`no way from ${lobby} to ${shop}`);
      let steps = 0;
      for (const [x, y] of found.ways[0]!)
        for (let far = Infinity; far > 0.3 && steps < 2000; steps++) {
          const dx = x - walk.at.x,
            dy = y - walk.at.y;
          far = Math.hypot(dx, dy);
          walk.step([dx / far, dy / far]);
        }
      expect(steps * DRAFT_WALK_STEP_S, `${lobby} ${shop}`).toBeLessThan(30);
    }
});
