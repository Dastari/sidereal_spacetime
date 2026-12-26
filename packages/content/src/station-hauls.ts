import { perEconomy, tunedRow } from "./economy-factors";
/**
 * Sealed crates between two stations (#1438): what one has plenty of and the other lacks
 * (`station-trade.ts`) goes there in the hold of a player, for a fee. The goods come off the shelf of
 * the one and land on the shelf of the other. All numbers are proposals.
 */

const loads = Object.entries({
  "iron-ingot": [200, 70],
  glass: [40],
  "water-ice": [200, 120],
  "polymer-resin": [100, 70],
}).map(
  ([id, sizes]) =>
    [
      id,
      sizes.map((kg, i) =>
        tunedRow(
          "haul-" + id + "-" + i,
          "Haul contracts",
          { kg },
          {
            kg: [
              id.replaceAll("-", " ") + (i ? " · small crate" : " · crate"),
              "kg",
              1,
              300,
            ],
          },
          true,
        ),
      ),
    ] as const,
);
const crates = perEconomy((): Readonly<Record<string, readonly number[]>> =>
  Object.fromEntries(
    loads.map(([id, sizes]) => [id, sizes.map(({ kg }) => kg)]),
  ),
);
export const STATION_HAULS = tunedRow(
  "station-hauls",
  "Haul contracts",
  {
    /** Kilograms in one crate. The small one is for a new player, who can pay no large deposit. */
    get crates() {
      return crates();
    },
    /** Offered while the shelf it comes from is at least this full … */
    giverShare: 0.75,
    /** … and the other one, with what is on the way, stays at or below this. The rest is for traders. */
    takerShare: 0.5,
    /** The fee is this share of what a kilogram is worth more over there: less than trading earns, as
     * whoever hauls risks nothing on the price. */
    gapShare: 0.25,
    /** Crates of one player on the way at a time, if the cargo grid has room for them. */
    most: 2,
    /** Time to bring one. After that the deposit is gone and the goods belong to whoever has them. */
    hours: 24,
    /** One that ended badly stands in the log until it is put away, or this long. */
    lateHours: 24,
  },
  {
    giverShare: ["Dispatch above", "share", 0.01, 1, 3],
    takerShare: ["Accept below", "share", 0.01, 1, 3],
    gapShare: ["Fee from price gap", "share", 0.01, 0.99, 3],
    most: ["Concurrent crates", "crates", 1, 10],
    hours: ["Delivery window", "h", 1, 168],
  },
  true,
);
/** A haul in the quest log is `haul:<its id>`. */
export const HAUL_QUEST = "haul:";
