import { factorOf, tunedRow } from "./economy-factors";

/** What fuel for the tanks of a ship costs (#1439, owner decision of 2026-12-25). */
const FUEL_CREDITS_PER_L = 0.25;
/** Fuel for the tanks of a ship on a shelf: one unit is one litre. Not an item that anybody carries. */
export const SHIP_FUEL_ID = "ship-fuel-litre";
export const fuelCreditsPerL = () =>
  Math.round(FUEL_CREDITS_PER_L * factorOf(SHIP_FUEL_ID, "price") * 1e4) / 1e4;
/** The supply ship has this much in tanks of its own at every visit, and pumps out what finds room.
 * Four visits a day are 2,000 litres an hour: more than one ship needs that flies all day, as even a
 * loaded hauler burns 3,800 an hour only while its engines push. */
export const SHIP_FUEL_A_VISIT = 12_000;
/** Every station and depot fills a tank up to this share for nothing, so that nobody without
 * money is stuck there. */
export const FREE_FUEL_SHARE = 0.1;
export const FUEL_RULES = tunedRow(
  "fuel",
  "Fuel",
  { free: FREE_FUEL_SHARE, use: 1, part: 0.25, refill: 0.01 },
  {
    refill: ["Free refill per second", "share", 0.001, 1, 4],
    free: ["Free part of a tank", "share", 0, 0.5, 3],
    use: ["Engine fuel use", "×", 0.1, 10, 3],
    part: ["Small fill", "share", 0.01, 1, 3],
  },
  true,
);
export const QUANTUM_DEFAULTS = { ignition: 0.25, distance: 0.45 };
export const QUANTUM = tunedRow(
  "quantum",
  "Fuel",
  QUANTUM_DEFAULTS,
  {
    ignition: ["Jump start", "L/t", 0.01, 10, 4],
    distance: ["Jump distance", "L/t per million km", 0.01, 10, 4],
  },
  true,
);
export const FUEL_DELIVERY = tunedRow(
  "fuel",
  "Deliveries",
  { litres: SHIP_FUEL_A_VISIT },
  { litres: ["Fuel per supply ship", "L", 0, 1000000] },
);
/** What may go into canisters: all but the free share. */
export const spareFuelL = (capacityL: number, remainingL: number) =>
  Math.max(0, remainingL - capacityL * FUEL_RULES.free);
/** Whole credits for this much fuel. */
export const fuelPrice = (litres: number) =>
  Math.ceil(litres * fuelCreditsPerL() - 1e-6);

export interface FuelOffer {
  readonly litres: number;
  readonly credits: number;
  readonly kind: "part" | "full" | "affordable" | "left";
}
/** What a pump offers for a tank with this much room: a quarter of the tank, and all of it or, with
 * too little money or fuel for that, as much as there is. */
export function fuelOffers(
  capacityL: number,
  roomL: number,
  credits: number,
  /** What the place still has. */
  stockL = Infinity,
): FuelOffer[] {
  if (!(roomL > 1e-6)) return [];
  const offer = (kind: FuelOffer["kind"], litres: number): FuelOffer => ({
    kind,
    litres,
    credits: fuelPrice(litres),
  });
  const full =
      stockL < roomL ? offer("left", Math.floor(stockL)) : offer("full", roomL),
    part = offer("part", Math.floor(capacityL * FUEL_RULES.part)),
    most =
      full.credits <= credits
        ? full
        : offer("affordable", Math.floor(credits / fuelCreditsPerL()));
  return [
    ...(part.litres > 0 && part.litres < most.litres ? [part] : []),
    ...(most.litres > 0 ? [most] : []),
  ];
}
