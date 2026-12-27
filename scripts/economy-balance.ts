/** npx tsx scripts/economy-balance.ts [--json]
 * A repeatable comparison on fresh stations. The editor supplies live stock instead. */
import { OPENING_STOCK } from "@sidereal/content/economy-private";
import { PUBLISHED_ECONOMY } from "@sidereal/content/economy-factors";
import { QUESTS } from "@sidereal/content/stories/quests";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import { AGES, economyBalance } from "@sidereal/sim/economy-balance";
import { questTerms } from "@sidereal/sim/economy-edit";
import { economyRules, freeMoney } from "@sidereal/sim/economy-graph";
import { openingAmount, tradedShelves } from "@sidereal/sim/station-economy";

const plans = Object.keys(STATION_TRADE);
const rows = economyBalance({
  factors: PUBLISHED_ECONOMY,
  quests: questTerms(
    Object.entries(QUESTS).map(([id, rule]) => ({ id, rule })),
  ),
  stations: plans.map((planId) => ({
    id: planId,
    planId,
    name: planId,
    hours: 0,
    flow: {},
    shelves: tradedShelves(planId)
      .filter((s) => s.offer.quality === "common" && !s.shop.faction)
      .map(
        (s) =>
          [
            s.shop.id,
            s.offer.definitionId,
            openingAmount(planId, s, OPENING_STOCK),
          ] as const,
      ),
  })),
});
const loops = [undefined, ...plans].flatMap((plan) =>
  freeMoney(economyRules(plan)),
);
const comparison = AGES.map((age, i) => {
  const available = rows.filter(
    (row) =>
      row.unit === "cr/h" &&
      row.values[i] !== undefined &&
      row.id !== "net" &&
      row.id !== "trade-net",
  );
  const sorted = available.sort((a, b) => b.values[i]! - a.values[i]!);
  const show = (row: (typeof rows)[number]) => ({
    name: row.name,
    credits: row.values[i],
  });
  return {
    age,
    best: show(sorted[0]!),
    runnerUp: show(sorted[1]!),
    losses: sorted.filter((r) => r.values[i]! < 0).map(show),
  };
});
if (process.argv.includes("--json"))
  console.log(JSON.stringify({ ages: AGES, rows, comparison, loops }, null, 2));
else {
  console.log(
    "Fresh stations · one alternative at a time · gross unless marked · — unavailable",
  );
  console.log(
    ["Activity", "Unit", ...AGES.map((h) => h + " h"), "Assumption"].join("\t"),
  );
  for (const row of rows)
    console.log(
      [row.name, row.unit, ...row.values.map((n) => n ?? "—"), row.note].join(
        "\t",
      ),
    );
  for (const { age, best, runnerUp, losses } of comparison) {
    const show = (entry: typeof best) =>
      entry.name + " " + entry.credits + " cr/h";
    console.log(
      age + " h",
      "· best",
      show(best),
      "· next",
      show(runnerUp),
      "· losses",
      ...losses.map(show),
    );
  }
  console.log("Buy, make, dismantle or resell loops", loops.length, ...loops);
}
if (loops.length) process.exitCode = 1;
