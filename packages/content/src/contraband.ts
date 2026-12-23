import type { InventoryDefinition } from "./inventory";
import type { ItemStat } from "./item-rolls";
import { provision } from "./provisions";

/**
 * Forbidden substances and what the Common Watch does about them (#718, wiki
 * `Design/Features/Proposed/Contraband and Smuggling`). Every name and effect is
 * invented. All numbers here are the coordinator's defaults. Where the goods
 * change hands and how often a scan finds them is known to the server only and
 * must never be written here: the browser reads this file.
 */
export type SubstanceFigures = Readonly<Partial<Record<ItemStat, number>>>;
export interface Substance {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly about: string;
  readonly width: number;
  readonly height: number;
  readonly massKg: number;
  /** Credits. A fine counts from this, not from what somebody paid. */
  readonly value: number;
  /** Drawn in code until its own model is approved. */
  readonly shape: "bottle";
  readonly boostMs: number;
  /** Percent, like the stats of gear, and within the same limits. */
  readonly boost: SubstanceFigures;
  readonly comedownMs: number;
  /** Below zero: worse than without. */
  readonly comedown: SubstanceFigures;
}
export const SUBSTANCES: readonly Substance[] = [
  {
    id: "contraband-bilgefire",
    name: "Bilgefire",
    role: "Drink, forbidden",
    about:
      "Spirit run off behind the coolant pumps, in whatever bottle was at hand. A bright minute and a half, then four long ones.",
    width: 1,
    height: 2,
    massKg: 1.2,
    value: 40,
    shape: "bottle",
    boostMs: 90_000,
    boost: { stun: 50, recovery: 50 },
    comedownMs: 240_000,
    // Far enough below zero that no gear brings any health back.
    comedown: { stun: -50, recovery: -200, reload: -25 },
  },
];
/** Another one during the comedown gives this share of the boost, on top of the
 * comedown, which goes on and gets longer. */
export const SECOND_DOSE_SHARE = 0.5;
/** Nobody can take more once this much comedown is ahead of them. */
export const LONGEST_COMEDOWN_MS = 720_000;

const byId = new Map(SUBSTANCES.map((s) => [s.id, s]));
export const substance = (id: string) => byId.get(id);
/** Goods the Common Watch takes away. No shop deals in them. */
export const isContraband = (id: string) => byId.has(id);
export const CONTRABAND_DEFINITIONS: readonly InventoryDefinition[] =
  SUBSTANCES.map(({ id, name, role, width, height, massKg }) => ({
    id,
    name,
    width,
    height,
    massKg,
    assetId: "supply-crate",
    role,
  }));
/** Small goods without a model of their own: drawn in code everywhere. */
export const drawnGood = (id: string) => provision(id) ?? substance(id);

/** Who takes offence, and in which words. */
export const LAW = {
  factionId: "security",
  name: "Common Watch",
  bannedAt: "Keystone",
} as const;
/** What a find costs, by how many are on the record. The last one is for all
 * later finds. Either the fine or the wait, never both. */
export interface LawStep {
  /** Share of the value of the goods that were found. */
  readonly fine: number;
  readonly waitMs: number;
}
export const LAW_STEPS: readonly LawStep[] = [
  { fine: 0, waitMs: 0 },
  { fine: 0.25, waitMs: 120_000 },
  { fine: 0.5, waitMs: 300_000 },
];
/** One find leaves the record after each stretch of this length without one. */
export const LAW_FORGETS_MS = 3 * 86_400_000;
/** Rooms where a person can answer the Common Watch, by station plan. */
export const LAW_ROOMS: Readonly<
  Record<string, { readonly answer: readonly string[]; readonly wait: string }>
> = {
  keystone: { answer: ["security", "arrivals", "fcheck"], wait: "interview" },
};
