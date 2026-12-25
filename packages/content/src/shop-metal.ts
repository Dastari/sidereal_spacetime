import type { SHIP_GOODS } from "./factory-goods";

/**
 * Metal for ship building in the shops (#988, #999). One number sets it all: how many Wrens could be
 * built in a day from what the metal ship brings. A small start on purpose (owner, 2026-12-24); the
 * number is a proposal.
 */
export const WRENS_A_DAY = 0.25;
/** Bare metal in one Wren before ships were built from finished goods, units of 1 kg. It now feeds
 * the production lines of players. Goods that no shop sells yet are not brought. */
const ONE_WREN: Readonly<Record<string, number>> = {
  "iron-ingot": 4_790,
  "copper-cathode": 1_960,
  "nickel-ingot": 1_501,
};
/** The goods that ships are built from (#1045): what hull, walls and floors of one Wren take. They
 * come from outside until players can put up the press, the refinery and the wire maker. */
const SHIP_GOODS_A_DAY: Readonly<Record<(typeof SHIP_GOODS)[number], number>> =
  {
    "alloy-sheet": 460,
    "metal-frame": 620,
    "pressure-seal": 60,
    wire: 50,
    "hull-paint": 30,
    // Mostly for the yard: the hood of one fighter takes over 200.
    glass: 60,
  };
/** What the metal ship brings of each in one visit, at most. */
export const METAL_A_DAY: Readonly<Record<string, number>> = {
  ...Object.fromEntries(
    Object.entries(ONE_WREN).map(([id, units]) => [
      id,
      Math.round((units * WRENS_A_DAY) / 10) * 10,
    ]),
  ),
  ...SHIP_GOODS_A_DAY,
  // Not for sale: the yard builds with it, and with the nickel (`yard-ships.ts`).
  "polymer-resin": 60,
};
/** A shelf holds two visits. */
export const METAL_SHELF: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(METAL_A_DAY).map(([id, units]) => [id, units * 2]),
);
