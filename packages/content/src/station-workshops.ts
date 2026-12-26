import { tunedRow } from "./economy-factors";
/**
 * What a station makes itself (#1440): meals, rounds, tools and medicine, by the recipes of players, out
 * of the metal, ice and rock on its shelves. So its supply ship brings material for them and fewer
 * finished goods. All numbers are proposals; no price is set here.
 */
import type { ShopGoods } from "./station-shops";

/** Each room has one small machine of every kind that it needs. */
export const STATION_WORKSHOPS: readonly {
  readonly id: "kitchen" | "press" | "workshop";
  readonly goods: readonly ShopGoods[];
}[] = [
  { id: "kitchen", goods: ["food", "drink"] },
  { id: "press", goods: ["ammo", "ship-ammo"] },
  {
    id: "workshop",
    goods: ["tool", "utility", "canister", "repair", "medical"],
  },
];
export const WORKSHOP = tunedRow(
  "station-workshops",
  "Station workshops",
  {
    /** A room works this long in an hour, by the times of the recipes. What takes longer, such as a
     * torpedo, still comes by ship. */
    secondsAnHour: 600,
    /** It fills a shelf up to the first share, and adds at most the second to one shelf in an hour. */
    fill: 0.75,
    batch: 0.25,
    /** It leaves this share of a full shelf of metal to players and the yard. */
    keepMetal: 0.25,
    /** The smelter leaves the rooms this share of a full shelf of rock. */
    keepRock: 0.25,
    /** The ship brings one of these goods only below this share: the room lacks material or time. */
    shipFill: 0.25,
  },
  {
    secondsAnHour: ["Work per hour", "s", 1, 3600],
    fill: ["Shelf target", "share", 0.01, 1, 3],
    batch: ["Most per hour", "share", 0.01, 1, 3],
    keepMetal: ["Metal reserve", "share", 0, 1, 3],
    keepRock: ["Ore reserve", "share", 0, 1, 3],
    shipFill: ["Request supply below", "share", 0, 1, 3],
  },
  false,
);
/** Material that each supply ship brings for these rooms, units of 1 kg: about what they use from one
 * visit to the next. Rock and ice only up to `keepRock`, so that there is room for what players sell. */
const supply = {
  "water-ice": 50,
  "carbonaceous-rock": 50,
  silica: 15,
  "liquid-hydrogen": 25,
  "iron-ingot": 40,
  "copper-cathode": 40,
  "nickel-ingot": 20,
  "alloy-sheet": 20,
  "metal-frame": 15,
  "pressure-seal": 20,
  wire: 10,
  glass: 10,
  "polymer-resin": 20,
};

export const WORKSHOP_MATERIAL: Readonly<Record<string, number>> = tunedRow(
  "workshop",
  "Workshop deliveries",
  supply,
  Object.fromEntries(
    Object.keys(supply).map((id) => [
      id,
      [id.replaceAll("-", " "), "kg", 0, 10000],
    ]),
  ),
);
