/**
 * Ships that the yard of a station builds and sells (#1036, #434). It builds them out of the metal and
 * the ship goods on the shelves, one after the other, so there are few and none comes out of nothing.
 * The numbers are proposals; the price follows from the shops (`@sidereal/sim/station-yard`).
 *
 * Not for sale are the ships of the police and of raiders, and a shuttle with a part that no shop
 * deals in.
 */
export const YARD_SHIPS: readonly string[] = [
  "fed.s.shuttle-plan",
  "ind.s.shuttle-plan",
  "cry.s.shuttle-plan",
  "fed.xs.fighter-plan",
  "ind.xs.fighter-plan",
  "cry.xs.fighter-plan",
];
export const YARD = {
  /** What the yard works up in an hour. A shuttle weighs about four tonnes. */
  kgAnHour: 100,
  /** Finished ships of one design that wait for a buyer. */
  most: 1,
  /** It leaves this share of a shelf to the customers. */
  leaves: 0.5,
  /** Ships that one character can own and still buy another. */
  shipsOfOne: 3,
} as const;
