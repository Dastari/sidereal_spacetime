import { insidePolygon } from "@sidereal/content/construction-grammar";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  SEATING_STANDARD,
  STATION_SEATS,
  seatHasPackRoom,
  seatProblems,
} from "@sidereal/content/seating";
import { canOccupyDeck } from "./construction-collision";
import { stationStructure, CLOSED_PASSAGES } from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import {
  allStationSeats,
  canTakeStationSeat,
  stationSeatAt,
  stationSeatExits,
  stationSeatsInReach,
} from "./station-seats";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";

const keystone = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const pieces = JSON.parse(
  readFileSync(
    new URL(
      "../../../scripts/art_library/station_furnish/pieces.json",
      import.meta.url,
    ),
    "utf8",
  ),
).pieces as {
  id: string;
  use?: { kind: string; at: [number, number]; faceDeg: number }[];
}[];

test("every seat of the furniture kit is a seat of the game, at the same places", () => {
  for (const piece of pieces) {
    // Tables name the places for loose chairs, which are seats of their own.
    if (/^(table|desk|console)\./.test(piece.id)) continue;
    const sit = piece.use?.filter(({ kind }) => kind === "sit") ?? [],
      lie = piece.use?.filter(({ kind }) => /lie|sleep/.test(kind)) ?? [];
    const seat = STATION_SEATS[piece.id];
    if (!sit.length && !lie.length) expect(seat, piece.id).toBeUndefined();
    else if (lie.length) {
      expect(seat?.pose, piece.id).toBe("lie");
      expect(seat!.places, piece.id).toHaveLength(lie.length);
    } else
      expect(
        seat?.places.map(([x, y, faceDeg]) => [x, y, faceDeg]),
        piece.id,
      ).toEqual(sit.map(({ at, faceDeg }) => [at[0] + 0, at[1] + 0, faceDeg]));
  }
});

test("the common pose fits all but the pieces known to be off", () => {
  const off = Object.entries(STATION_SEATS).flatMap(([id, seat]) =>
    seatProblems(seat).map((problem) => `${id}: ${problem}`),
  );
  expect(off).toEqual([
    "planter.ring: the seat is 0.2 m high",
    "planter.round: the seat is 0.2 m high",
    "bunk.pod.2: the mattress is 1.63 m high",
  ]);
  expect(SEATING_STANDARD.sit.height).toBe(0.3);
  expect(seatHasPackRoom(STATION_SEATS["seat.row.3"]!)).toBe(true);
  expect(seatHasPackRoom(STATION_SEATS["chair.cafe"]!)).toBe(false);
  expect(seatHasPackRoom(STATION_SEATS["bench.2"]!)).toBe(true);
});

test("everyone can sit down on Keystone's seats and get up again", () => {
  const seats = [...allStationSeats(keystone)];
  expect(seats.length).toBeGreaterThan(900);
  const stuck = seats.filter((s) => !stationSeatExits(keystone, s).length);
  expect(stuck.map(({ id }) => id)).toEqual([]);
  const places = new Set<string>();
  for (const seat of seats) {
    const [out] = stationSeatExits(keystone, seat);
    expect(keystone.roomAt(seat.deck, out!.x, out!.y)?.id, seat.id).toBe(
      seat.room,
    );
    expect(stationSeatAt(keystone, seat.deck, seat.x, seat.y)).toBe(seat);
    places.add(`${seat.deck}:${seat.x.toFixed(3)},${seat.y.toFixed(3)}`);
    // From where one stands up one can also sit down.
    const near = stationSeatExits(keystone, seat).some((at) =>
      canTakeStationSeat(keystone, seat, { deck: seat.deck, ...at }),
    );
    expect(near, seat.id).toBe(true);
  }
  expect(places.size).toBe(seats.length);
}, 60_000);

test("no seat is taken through a wall, from another deck or from afar", () => {
  let tried = 0;
  for (const seat of allStationSeats(keystone)) {
    if (tried > 400) break;
    for (let k = 0; k < 8; k++) {
      const x = seat.x + 1.2 * Math.cos((k * Math.PI) / 4),
        y = seat.y + 1.2 * Math.sin((k * Math.PI) / 4),
        room = keystone.roomAt(seat.deck, x, y)?.id;
      const from = { deck: seat.deck, x, y };
      if (room === seat.room) continue;
      const frame = stationDeckFrame(
        keystone,
        "s",
        seat.deck,
        CLOSED_PASSAGES,
        from,
      );
      if (
        !frame ||
        !canOccupyDeck(
          frame,
          { shipId: "s", deckId: frame.deckId, position: [x, y] },
          0.3,
        )
      )
        continue;
      tried++;
      expect(canTakeStationSeat(keystone, seat, from), seat.id).toBe(false);
    }
  }
  const [seat] = allStationSeats(keystone);
  const [out] = stationSeatExits(keystone, seat!);
  expect(
    canTakeStationSeat(keystone, seat!, { deck: seat!.deck + 1, ...out! }),
  ).toBe(false);
  expect(
    stationSeatsInReach(keystone, { deck: seat!.deck, ...out! }).map(
      ({ id }) => id,
    ),
  ).toContain(seat!.id);
  expect(
    stationSeatsInReach(
      keystone,
      { deck: seat!.deck, ...out! },
      ({ id }) => id === seat!.id,
    ).map(({ id }) => id),
  ).not.toContain(seat!.id);
});

test("turns a bar stool towards its bar", () => {
  const stools = [...allStationSeats(keystone)].filter(
    ({ spec }) => spec.turns,
  );
  expect(stools.length).toBeGreaterThan(20);
  for (const { id, deck, x, y, facing } of stools) {
    const ahead = [0.5, 0.6, 0.7, 0.8, 0.9].some((d) =>
      keystone.decks
        .get(deck)!
        .blockers.some(({ polygon }) =>
          insidePolygon(
            polygon,
            x - Math.sin(facing) * d,
            y + Math.cos(facing) * d,
          ),
        ),
    );
    expect(ahead, id).toBe(true);
  }
});
