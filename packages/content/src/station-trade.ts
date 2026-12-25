/**
 * What two stations have and lack (#1441): one gets its goods easily and sells them cheaply, the other
 * pays well for them. Nothing here comes out of nothing: ships bring what a place has, and what it lacks is
 * used up by its people, so a trader earns only as much in a day as they need. This is the one exception
 * from the rule that a station never pays more than three quarters of the material in a thing; it pays
 * only over the counter of the place that lacks it. All numbers are proposals.
 */
export interface Lack {
  /** Credits for the first kilogram on an empty shelf. It falls as every pay does (`SHOP_PRICES`). */
  readonly pays: number;
  /** The people there use this much, evenly over the day, in kilograms. A multiple of 24. */
  readonly usesADay: number;
  /** Units on a full shelf where the shop only buys it. */
  readonly full?: number;
}
export interface StationTrade {
  /** What the ships bring of it in a day, kilograms. */
  readonly has: Readonly<Record<string, number>>;
  readonly lacks: Readonly<Record<string, Lack>>;
}
export const STATION_TRADE: Readonly<Record<string, StationTrade>> = {
  // Everything passes here, but there is no ice nearby and the yard is always short of resin.
  keystone: {
    has: {},
    lacks: {
      "water-ice": { pays: 3.6, usesADay: 480, full: 1_000 },
      "polymer-resin": { pays: 6.2, usesADay: 192, full: 600 },
    },
  },
  // The outpost beside an ice field, far from the smelters.
  tumbe: {
    has: { "water-ice": 600, "polymer-resin": 240 },
    lacks: {
      "iron-ingot": { pays: 6.2, usesADay: 720 },
      glass: { pays: 12, usesADay: 48 },
    },
  },
};
/** The ships of a place fill the shelf of what it lacks up to this share, and its people leave that much:
 * enough for repairs, and the rest is for traders. */
export const LACK_SHARE = 0.25;
export const lackAt = (planId: string, definitionId: string) =>
  STATION_TRADE[planId]?.lacks[definitionId];
