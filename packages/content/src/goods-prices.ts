import type { SHIP_GOODS } from "./factory-goods";
import { plainPartId, technologyOf, technologyPrice } from "./technology";

/** Shop prices that a good's material decides (#750). Working rule: nothing is sold below 1.25 times
 * the material and energy in its recipe, or players would buy it only to recycle it. The other prices
 * are in `station-shops.ts`, ship ammunition in `ship-ammunition.ts`; the test
 * `goods-economy.test.ts` in `packages/sim` checks all of them. */
export const MATERIAL_MARKUP = 1.25;

/** Ship parts whose catalogue price is below that. Ships pin the component catalogue by its content,
 * so the shop price is corrected here and the catalogue stays as it is. */
const SHIP_PART_PRICE: Readonly<Record<string, number>> = {
  "armor-plate.light.sm": 400,
  "armor-plate.medium.sm": 1110,
  "armor-plate.heavy.sm": 2250,
  "armor-plate.reactive.sm": 1460,
  "ion-drive.salvaged.sm": 4020,
  "ion-drive.salvaged.md": 8400,
  "magazine.ballistic.sm": 1690,
  "magazine.ballistic.md": 3930,
  "magazine.missile.md": 3510,
  "heat-sink.sm": 870,
  "heat-sink.md": 2290,
  "crew-bunk.sm": 1030,
  // Below the metal that taking them apart gives back (`ship-materials.ts`).
  "ion-drive.salvaged.lg": 9800,
  "ion-drive.salvaged.xl": 20600,
  "magazine.ballistic.lg": 6270,
  "oxygen-tank.sm": 560,
  "oxygen-tank.md": 1620,
};
export const shipPartPrice = (part: {
  id: string;
  economy: { costCredits: number };
}): number => {
  const plain = SHIP_PART_PRICE[plainPartId(part.id)];
  return plain
    ? plain * technologyPrice(technologyOf(part.id))
    : part.economy.costCredits;
};

/** The goods that ships are built from (#1045), credits for one unit of 1 kg. */
export const SHIP_GOODS_PRICE: Readonly<
  Record<(typeof SHIP_GOODS)[number], number>
> = {
  "alloy-sheet": 5,
  "metal-frame": 5,
  "pressure-seal": 7,
  wire: 7,
  "hull-paint": 6,
  glass: 8,
};

/** Repair parts that do not cost the usual 20 credits. Micro drives and weld heads can be made from
 * goods that shops sell, so 20 would let anybody earn by pressing and selling (#1045). */
export const REPAIR_PART_PRICE: Readonly<Record<string, number>> = {
  "flight-controller": 27,
  "weld-head": 8,
  microdrive: 8,
};
