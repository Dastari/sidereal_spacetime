/** What a ship stands on when it has landed (owner, 2026-12-26): for each plan the places
 * of its struts, in pairs. Written with `strutPlaces` of the structure rules and looked at
 * ship by ship; a plan that is not here has none yet. */

/** Size, middle on the hull line in metres of the plan, and the way its hull line runs in degrees: the
 * ship lies to the left of it. */
export type ShipStrutPlace = readonly [
  size: "S" | "M" | "L",
  x: number,
  y: number,
  turn: number,
];
export const SHIP_STRUTS: Readonly<Record<string, readonly ShipStrutPlace[]>> =
  {
    "fed.m.wayfarer-plan": [
      ["L", 2, -8, 0],
      ["L", 2, 8, 180],
      ["M", 13.884, -6.884, -45],
      ["M", 13.939, 6.939, -135],
      ["M", 24.25, -5, 0],
      ["M", 24.25, 5, 180],
    ],
    "fed.s.shuttle-plan": [
      ["S", 1.25, 0, 0],
      ["S", 1.25, 3, 180],
      ["S", 6, 0, 0],
      ["S", 6, 3, 180],
    ],
    "fed.l.kestrel-plan": [
      ["L", 3.25, -10, 0],
      ["L", 3.25, 10, 180],
      ["L", 14.5, -6, 0],
      ["L", 16.75, 6, 180],
      ["L", 29.75, -4, 0],
      ["L", 29.75, 4, 180],
    ],
  };
