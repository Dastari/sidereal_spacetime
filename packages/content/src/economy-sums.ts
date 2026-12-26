/**
 * Sums of money that hang on no good: what a job pays, what a gate asks, what a new character has.
 * Developer mode changes them like the price of a good (#876): their factor is the field `price`.
 */
import { chitWorth, startingCredits } from "./currencies";
import { gateFareNow, WATCH_FARES } from "./jump-gates";
import { jobWages, STATION_JOBS } from "./station-jobs";

export interface EconomySum {
  readonly id: string;
  readonly name: string;
  /** What it does, for whoever changes it. */
  readonly note: string;
  readonly unit: string;
  readonly now: () => number;
  /** Players get it. With much more of it than was written, somebody has to agree. */
  readonly paid?: true;
}
/** What it is comes first: a list cuts off the end of a long name. */
const lower = (name: string) => name[0]!.toLowerCase() + name.slice(1);
export const ECONOMY_SUMS: readonly EconomySum[] = [
  ...STATION_JOBS.flatMap((job): EconomySum[] => [
    {
      id: `sum:${job.id}:credits`,
      name: `Pay, ${lower(job.name)}`,
      get note() {
        return `Everybody can do it again after ${job.waitMs / 60_000} minutes.`;
      },
      ...{ unit: "credits", now: () => jobWages(job).credits, paid: true },
    },
    {
      id: `sum:${job.id}:chits`,
      name: `Chits, ${lower(job.name)}`,
      note: "The quartermaster sells only for Chits.",
      ...{ unit: "Chits", now: () => jobWages(job).chits, paid: true },
    },
  ]),
  {
    id: "sum:chit",
    name: "Worth of one Chit",
    note: "In goods. The more a Chit is worth, the fewer the quartermaster asks for.",
    ...{ unit: "credits", now: chitWorth },
  },
  {
    id: "sum:gate-fare",
    name: "Fare of a jump gate, size M",
    note: "Sizes L and XL pay three times as much. S and XS fly for nothing.",
    ...{ unit: "credits", now: () => gateFareNow(WATCH_FARES, "M") },
  },
  {
    id: "sum:new-character",
    name: "Money of a new character",
    note: "Only for those who come from now on.",
    ...{ unit: "credits", now: startingCredits, paid: true },
  },
];
const byId = new Map(ECONOMY_SUMS.map((sum) => [sum.id, sum]));
export const economySum = (id: string) => byId.get(id);
