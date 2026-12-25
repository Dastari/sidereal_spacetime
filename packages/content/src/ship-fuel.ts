/** What fuel for the tanks of a ship costs (#1439, owner decision of 2026-12-25). */
export const FUEL_CREDITS_PER_L = 0.25;
/** Every station and depot fills a tank up to this share for nothing, so that nobody without
 * money is stuck there. */
export const FREE_FUEL_SHARE = 0.1;
/** What may go into canisters: all but the free share. */
export const spareFuelL = (capacityL: number, remainingL: number) =>
  Math.max(0, remainingL - capacityL * FREE_FUEL_SHARE);
/** Whole credits for this much fuel. */
export const fuelPrice = (litres: number) =>
  Math.ceil(litres * FUEL_CREDITS_PER_L - 1e-6);

export interface FuelOffer {
  readonly litres: number;
  readonly credits: number;
  readonly kind: "part" | "full" | "affordable";
}
/** What a pump offers for a tank with this much room: a quarter of the tank, and all of it or, with
 * too little money for that, as much as the money buys. */
export function fuelOffers(
  capacityL: number,
  roomL: number,
  credits: number,
): FuelOffer[] {
  if (!(roomL > 1e-6)) return [];
  const offer = (kind: FuelOffer["kind"], litres: number): FuelOffer => ({
    kind,
    litres,
    credits: fuelPrice(litres),
  });
  const full = offer("full", roomL),
    part = offer("part", Math.floor(capacityL / 4)),
    most =
      full.credits <= credits
        ? full
        : offer("affordable", Math.floor(credits / FUEL_CREDITS_PER_L));
  return [
    ...(part.litres > 0 && part.litres < most.litres ? [part] : []),
    ...(most.litres > 0 ? [most] : []),
  ];
}
