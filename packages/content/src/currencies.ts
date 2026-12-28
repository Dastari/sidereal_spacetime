import { sumNow } from "./economy-factors";

/**
 * The kinds of money (#716). Credits are ordinary money, Chits are the thanks of one faction, and
 * Lodestars are a rare prize. One kind cannot be changed into another, and players cannot give
 * Chits or Lodestars to each other. Limits and rates are proposals of the station team, one
 * constant each. A faction that hands out Chits is one line in `CHIT_FACTIONS`.
 */
export const CREDITS = "credits";
export const LODESTARS = "lodestars";
/** The most of one kind a character can hold. Credits have no limit. */
export const CHIT_LIMIT = 2_000;
export const LODESTAR_LIMIT = 200;
/** What every new character has in the wallet (owner, 2026-12-25). An account has a fixed number of
 * characters and none can be removed, so this is no way to earn. Before characters can be removed,
 * pay it once for each place of the account. */
export const STARTING_CREDITS = 500;
export const startingCredits = () =>
  sumNow("sum:new-character", STARTING_CREDITS);
/** What one Chit is worth in goods. A job pays this for each Chit over the limit. */
export const CREDITS_PER_CHIT = 25;
export const chitWorth = () => sumNow("sum:chit", CREDITS_PER_CHIT);
/** Prices in Chits are whole steps of this. */
const CHIT_STEP = 5;

/** Factions with a quartermaster, by the id that standing and war use. */
export const CHIT_FACTIONS = {
  federation: { name: "Orion Crest" },
} as const;
export type ChitFaction = keyof typeof CHIT_FACTIONS;
export type Currency =
  typeof CREDITS | typeof LODESTARS | `chits:${ChitFaction}`;
export const chitsOf = (faction: ChitFaction): Currency => `chits:${faction}`;

export interface CurrencyInfo {
  id: Currency;
  name: string;
  /** After a number: "85 Chits". */
  unit: string;
  limit?: number;
  faction?: ChitFaction;
}
const LIST: readonly CurrencyInfo[] = [
  { id: CREDITS, name: "Credits", unit: "cr" },
  ...(Object.keys(CHIT_FACTIONS) as ChitFaction[]).map((faction) => ({
    id: chitsOf(faction),
    name: `${CHIT_FACTIONS[faction].name} Chits`,
    unit: "Chits",
    limit: CHIT_LIMIT,
    faction,
  })),
  {
    id: LODESTARS,
    name: "Lodestars",
    unit: "Lodestars",
    limit: LODESTAR_LIMIT,
  },
];
const byId = new Map<string, CurrencyInfo>(LIST.map((c) => [c.id, c]));
export const CURRENCIES = LIST;
export const currencyInfo = (id: string) => byId.get(id);
/** What such money is, for somebody who meets it for the first time (#2528). Credits need no word. */
export function moneyNote(id: string) {
  const { faction, unit } = byId.get(id) ?? {};
  return faction
    ? `${unit} are the thanks of ${CHIT_FACTIONS[faction].name} for its jobs. Only its quartermaster takes them, for better gear.`
    : undefined;
}
/** "1,080 cr", "85 Chits", "1 Chit". */
export function moneyText(id: string, amount: number) {
  const unit = byId.get(id)?.unit ?? "cr";
  return `${amount.toLocaleString("en-AU")} ${amount === 1 && id !== CREDITS ? unit.replace(/s$/, "") : unit}`;
}
/** What goods of this worth in credits cost in Chits. */
export const chitPrice = (credits: number) =>
  Math.max(
    CHIT_STEP,
    Math.round(credits / chitWorth() / CHIT_STEP) * CHIT_STEP,
  );
