import { expect, test } from "vitest";
import {
  CABIN_FURNITURE,
  CABIN_RESTS,
} from "@sidereal/content/cabin-furniture";
import { seatProblems } from "@sidereal/content/seating";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  prefabById,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { PREFAB_STORAGE_DESIGNS } from "./prefab-cargo-sockets";
import { prefabWalkFrame } from "./prefab-construction";
import { prefabSeats, qualifyPrefabBed, shipSeatPose } from "./prefab-seats";

const catalog = defaultPrefabComponentCatalog();

test("every place on the ship furniture fits the common pose", () => {
  for (const piece of CABIN_FURNITURE) {
    const rest = CABIN_RESTS[piece.id],
      places = piece.sit ?? piece.lie;
    expect(!!rest, piece.id).toBe(!!places);
    if (!rest || !places) continue;
    expect(
      seatProblems({
        name: piece.name,
        pose: piece.lie ? "lie" : "sit",
        ...rest,
        places: [],
      }),
      piece.id,
    ).toEqual([]);
    // What the server and the tooltip say about the place.
    expect(
      shipSeatPose({ placementId: "p", assetId: piece.id }),
      piece.id,
    ).toBe(piece.lie ? "lie" : "sit");
  }
});

test("lockers for suits and guns hold things", () => {
  expect(
    PREFAB_STORAGE_DESIGNS.filter((id) => id.startsWith("cabin.")),
  ).toEqual(["cabin.locker.suit", "cabin.locker.gun"]);
});

const furnished = [...PREFAB_SHIPS, ...SHIP_PLANS].filter((ship) =>
  ship.fixtures?.some(({ design }) => CABIN_RESTS[design]),
);
test.each(furnished.map((ship) => [ship.id, ship] as const))(
  "aboard %s everyone can sit down on the furniture and get up again",
  (_, ship) => {
    const frame = prefabWalkFrame(ship, catalog),
      seats = prefabSeats(ship, catalog).filter(({ assetId }) =>
        assetId.startsWith("cabin."),
      );
    expect(seats.length).toBeGreaterThan(1);
    expect(
      seats
        .filter((seat) => !qualifyPrefabBed(frame, seat))
        .map(({ placementId }) => placementId),
    ).toEqual([]);
    const ids = new Set(seats.map(({ placementId }) => placementId));
    expect(ids.size).toBe(seats.length);
    for (const seat of seats)
      for (const other of seat.shares ?? [])
        expect(
          seats.find(({ placementId }) => placementId === other)?.shares,
        ).toContain(seat.placementId);
  },
);

test("chairs look at their table, and a mess table seats three on each side", () => {
  const seats = (id: string) => prefabSeats(prefabById(id)!, catalog);
  const [a, b] = seats("fed.s.wren-plan").filter(
    ({ assetId }) => assetId === "cabin.chair",
  );
  // The one behind the table looks fore, the other aft.
  expect(a!.y).toBeLessThan(b!.y);
  expect(Math.cos(a!.facing)).toBeCloseTo(1);
  expect(Math.cos(b!.facing)).toBeCloseTo(-1);
  const mess = seats("fed.m.wayfarer-plan").filter(
    ({ assetId }) => assetId === "cabin.mess.3",
  );
  expect(mess).toHaveLength(6);
  const middle = mess.reduce((sum, { x }) => sum + x, 0) / 6;
  // 0 looks fore (+Y of the ship), a quarter turn on looks to port (-X).
  for (const { x, facing } of mess)
    expect(Math.sign(-Math.sin(facing))).toBe(Math.sign(middle - x));
});
