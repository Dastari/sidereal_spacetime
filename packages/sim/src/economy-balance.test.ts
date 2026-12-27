import { expect, it } from "vitest";
import {
  economyFactors,
  economySettings,
} from "@sidereal/content/economy-factors";
import { PART_PLANS } from "@sidereal/content/part-plans";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { HULL_PLAN_REQUIREMENTS } from "@sidereal/content/hull-plans";
import { CHIT_LIMIT } from "@sidereal/content/currencies";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import { tradedShelves } from "./station-economy";
import { jobPay } from "./station-jobs";
import { economyBalance } from "./economy-balance";

const stations = Object.keys(STATION_TRADE).map((planId) => ({
  id: planId,
  planId,
  name: "",
  hours: 1,
  flow: {},
  shelves: tradedShelves(planId)
    .filter((s) => s.offer.quality === "common")
    .map(
      (s) =>
        [
          s.shop.id,
          s.offer.definitionId,
          s.offer.price ? s.offer.full : 0,
        ] as const,
    ),
}));
const report = (factors = {}, places = stations) => {
  const rows = economyBalance({ factors, stations: places });
  return new Map(rows.map((r) => [r.id, r]));
};
it("counts surplus Chits, distinguishes missing tools and tracks each family at its actual gate", () => {
  const before = economyFactors();
  const now = report();
  const job = STATION_JOBS[0]!;
  expect(now.get("patrol")!.values[3]).toBe(
    3 * Number(jobPay(job, BigInt(CHIT_LIMIT)).credits),
  );
  expect(now.get("cut")!.values[0]).toBe(0);
  expect(now.get("drone-kg")!.values[2]).toBeGreaterThan(0);
  for (const r of Object.values(HULL_PLAN_REQUIREMENTS))
    expect(now.get("hull:" + r.plan)!.values[0]).toBeGreaterThanOrEqual(
      r.targetHoursFromStart,
    );
  expect(now.get("hull:XL")!.values[0]).toBeLessThan(75);
  expect(now.get("resale")!.values[0]).toBeLessThan(0);
  expect(now.get("repeat")!.values[0]).toBe(0);
  for (const plan of PART_PLANS)
    expect(now.get("study:" + plan.id)?.note).toContain("Closed");
  const setting = economySettings.get("setting:workshop:technology")!;
  const opened = report({ [setting.id]: { price: setting.factor(2) } });
  expect(opened.get("study:reactor-2")!.note).not.toContain("Closed");
  expect(opened.get("study:reactor-3")!.note).toContain("Closed");
  expect(economyFactors()).toBe(before);
});
it("requires actual supply, capital and a funded buyer for a profitable run", () => {
  const here = report();
  expect(here.get("trade")!.values[0]).toBeGreaterThan(0);
  expect(here.get("forge")!.values[0]).toBeLessThan(0);
  expect(
    report(
      {},
      stations.map((s) => ({ ...s, purse: 0 })),
    ).get("trade")!.values,
  ).toEqual([0, 0, 0, 0]);
  expect(report({}, []).get("haul")!.values).toEqual([0, 0, 0, 0]);
  const open = economyBalance({
    factors: {},
    stations,
    hauls: [
      { definitionId: "iron-ingot", quantity: 70, credits: 22, deposit: 501 },
      { definitionId: "iron-ingot", quantity: 70, credits: 17, deposit: 500 },
    ],
  });
  expect(open.find((r) => r.id === "haul")!.values.slice(0, 2)).toEqual([
    17, 22,
  ]);
  const capped = report({ "setting:progression:hourlyLimit": { price: 0 } });
  expect(capped.get("hull:M")!.values[0]).toBeUndefined();
});
