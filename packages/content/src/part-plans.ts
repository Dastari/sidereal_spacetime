import { studyNumber } from "./grade-settings";
/**
 * Plans for ship parts of a better technology (wiki "Design/Features/Proposed/Technology Levels"),
 * learned at the research desk like the armour sets of `research.ts`: a spare part, a little of the
 * material that is new in this technology, and time. A plan covers every size of its family, for good.
 */
import type { Bill } from "./industry-core";
import { SHIP_PART_DEFINITIONS, shipPart } from "./ship-part-items";
import {
  hasTechnology,
  OPEN_TECHNOLOGY,
  TECHNOLOGIES,
  type Technology,
  technologyOf,
} from "./technology";

const HOUR = 3_600_000_000n;
/** Beside the spare part, and at the desk of a public station. Proposals. */
const studyDefaults: Readonly<
  Record<
    Exclude<Technology, 1>,
    { readonly bill: Bill; readonly micros: bigint }
  >
> = {
  2: { bill: { "nickel-ingot": 10 }, micros: 2n * HOUR },
  3: { bill: { "phase-quartz-lattice": 4 }, micros: 4n * HOUR },
  4: {
    bill: { "titanium-sponge": 6, "phase-quartz-lattice": 4 },
    micros: 8n * HOUR,
  },
  5: {
    bill: { "titanium-sponge": 6, "charged-crystal": 4 },
    micros: 16n * HOUR,
  },
};

export const PLAN_STUDY = Object.fromEntries(
  Object.entries(studyDefaults).map(([id, { bill, micros }]) => {
    const hours = studyNumber(
      "study" + id,
      "Study T" + id,
      "hours",
      Number(micros / HOUR),
      1,
      720,
    );
    const amounts = Object.entries(bill).map(
      ([key, n]) =>
        [
          key,
          studyNumber(
            "study" + id + "-" + key,
            "Study T" + id + " " + key,
            "kg",
            n,
            1,
            1000,
          ),
        ] as const,
    );
    return [
      id,
      {
        get micros() {
          return BigInt(hours()) * HOUR;
        },
        get bill() {
          return Object.fromEntries(
            amounts.map(([key, read]) => [key, read()]),
          );
        },
      },
    ];
  }),
) as typeof studyDefaults;
export interface PartPlan {
  /** `technologyPlanId`: "reactor-3". */
  readonly id: string;
  /** The first word in the ids of its parts. */
  readonly family: string;
  /** "Fusion reactor" */
  readonly name: string;
  readonly technology: Exclude<Technology, 1>;
  /** The smallest part of the family, for a picture. */
  readonly picture: string;
}
const NAMES: Readonly<Record<string, string>> = {
  "armor-plate": "Armour plate",
};
/** Every plan that somebody can learn now, family by family. */
export const PART_PLANS: readonly PartPlan[] = [
  ...new Map(
    SHIP_PART_DEFINITIONS.flatMap(({ id }) => {
      const part = shipPart(id)!;
      return hasTechnology(part.kind) &&
        technologyOf(part.id) === 1 &&
        part.variant !== "salvaged"
        ? [[part.kind, { id, part }] as const]
        : [];
    })
      // The first of a kind stays.
      .reverse(),
  ),
]
  .reverse()
  .flatMap(([family, { id: picture, part }]) =>
    TECHNOLOGIES.flatMap((technology) =>
      technology === 1 || technology > OPEN_TECHNOLOGY
        ? []
        : {
            ...{ id: `${family}-${technology}`, family, technology, picture },
            name: NAMES[family] ?? part.name.replace(/ (SM|MD|LG|XL|XXL)$/, ""),
          },
    ),
  );
const byId = new Map(PART_PLANS.map((p) => [p.id, p]));
export const partPlan = (id: string) => byId.get(id);

/** A part of the same family and one technology lower, or of this technology: a find is a short cut. */
export function teachesPlan(plan: PartPlan, definitionId: string) {
  const part = shipPart(definitionId);
  if (part?.kind !== plan.family) return false;
  const t = technologyOf(part.id);
  return t === plan.technology || t === plan.technology - 1;
}
/** The one that the desk offers for a family: the best that a part on hand teaches, or else the lowest
 * that is not known. Undefined when all of them are. */
export function nextPlan(
  family: readonly PartPlan[],
  known: ReadonlySet<string>,
  /** What somebody of this level may study. */
  most: Technology,
  onHand: readonly string[],
): PartPlan | undefined {
  const open = family.filter((p) => !known.has(p.id));
  return (
    [...open]
      .reverse()
      .find(
        (p) => p.technology <= most && onHand.some((id) => teachesPlan(p, id)),
      ) ?? open[0]
  );
}
