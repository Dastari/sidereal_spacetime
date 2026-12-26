import { tunedRow } from "./economy-factors";
/**
 * What a station buys to make its own metal (#924): ore out of the rocks, and the metal and resin that
 * no shop sells. Players bring it, and a ship a little of some (`station-workshops.ts`). The station pays out of its limited
 * purse, and its smelter turns ore into the goods on the shelves, so the metal ship brings less.
 * All numbers are proposals. The prices are those of the recipe list, no new ones.
 */

/** Units on a full shelf; the shops take up to twice as many, for less and less. */
export const WORKS_SHELF: Readonly<Record<string, number>> = {
  "iron-ore": 1_000,
  "copper-ore": 400,
  "nickel-ore": 300,
  silica: 100,
  "carbonaceous-rock": 200,
  // For the kitchen and medicine (#1440).
  "water-ice": 200,
  "raw-scrap": 300,
  // For the missiles that the station makes.
  "liquid-hydrogen": 100,
  "nickel-ingot": 760,
  "polymer-resin": 200,
};
export const WORKS_GOODS: readonly string[] = Object.keys(WORKS_SHELF);

export interface StationWork {
  readonly from: string;
  readonly to: string;
  /** Units out of ten, as in the recipes. */
  readonly gives: number;
}
/** What the smelter of a station does with the ore that players sold it. Scrap goes through its
 * recycler, rock through the refinery and the polymer plant as well. */
export const STATION_WORKS: readonly StationWork[] = [
  { from: "iron-ore", to: "iron-ingot", gives: 8 },
  { from: "copper-ore", to: "copper-cathode", gives: 8 },
  { from: "nickel-ore", to: "nickel-ingot", gives: 7 },
  { from: "raw-scrap", to: "iron-ingot", gives: 7 },
  { from: "silica", to: "glass", gives: 9 },
  { from: "carbonaceous-rock", to: "polymer-resin", gives: 7 },
].map((row) =>
  tunedRow("works-" + row.from, "Station smelter", row, {
    gives: [row.from.replaceAll("-", " ") + " · Yield from 10 kg", "kg", 1, 10],
  }),
);
/** Units of each ore that the works take in an hour. */
export const WORKS_AN_HOUR = 120;

export const WORKS = tunedRow(
  "works",
  "Station smelter",
  { rate: WORKS_AN_HOUR },
  { rate: ["Ore per hour", "kg", 1, 10000] },
);
