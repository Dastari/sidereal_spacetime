import { insidePolygon } from "@sidereal/content/construction-grammar";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  SEATING_STANDARD,
  STATION_SEATS,
  seatHasPackRoom,
  seatPlaceProblems,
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
    // Some pieces have no marks of their own in the kit; what they declare is enough.
    if (!sit.length && !lie.length) continue;
    if (lie.length) {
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
  expect(off).toEqual(["bunk.pod.2: the mattress is 1.63 m high"]);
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

test("the ring round the tree of the atrium has eight places at its edge", () => {
  const ring = [...allStationSeats(keystone)].filter((s) => s.fixture);
  expect(ring.map(({ id }) => id)).toEqual(
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `tree-127/${n}`),
  );
  const { at, size } = keystone.plan.fixtures.find(
    ({ id }) => id === "tree-127",
  )!;
  for (const { x, y, facing } of ring) {
    const out = [x - at[0], y - at[1]] as const,
      away = Math.hypot(...out);
    // As far behind the edge as on any other seat, looking away from the tree.
    expect(size![0] / 2 - away).toBeGreaterThan(0.3);
    expect(size![0] / 2 - away).toBeLessThan(0.7);
    expect(
      (-Math.sin(facing) * out[0] + Math.cos(facing) * out[1]) / away,
    ).toBeGreaterThan(0.95);
  }
});

test("a bed is sat on by two or lain in by one, and so is a couch", () => {
  const seats = [...allStationSeats(keystone)];
  for (const kind of ["bed.medical", "bench.2", "booth.seat"]) {
    // Not one that is kept free for a visitor.
    const [first] = seats.filter(
        ({ id, piece }) =>
          id.includes(`/${kind}-`) &&
          !seats.some((s) => s.piece === piece && s.resident),
      ),
      all = seats.filter(({ piece }) => piece === first!.piece),
      lying = all.filter(({ spec }) => spec.pose === "lie"),
      sitting = all.filter(({ spec }) => spec.pose === "sit");
    expect([lying.length, sitting.length], kind).toEqual([1, 2]);
    expect([...lying[0]!.shares].sort()).toEqual(
      sitting.map(({ id }) => id).sort(),
    );
    for (const seat of sitting) expect(seat.shares).toEqual([lying[0]!.id]);
    // Whoever was in it before the change is still on the same place.
    expect(all[0]!.main && all[0]!.id.endsWith("/1")).toBe(true);
    const from = {
        deck: first!.deck,
        ...stationSeatExits(keystone, first!)[0]!,
      },
      free = (on?: string) =>
        stationSeatsInReach(keystone, from, ({ id }) => id === on)
          .filter(({ piece }) => piece === first!.piece)
          .map(({ spec }) => spec.pose);
    expect(new Set(free())).toEqual(new Set(["sit", "lie"]));
    expect(free(lying[0]!.id)).toEqual([]);
    expect(free(sitting[0]!.id)).not.toContain("lie");
  }
});

test("every piece one can sit or lie on declares all of its places", () => {
  expect(
    Object.entries(STATION_SEATS).flatMap(([id, seat]) =>
      seatPlaceProblems(seat).map((problem) => `${id}: ${problem}`),
    ),
  ).toEqual([]);
  // Of the kit: what is made to sit or lie on, by its name.
  const missed = pieces
    .filter(
      ({ id }) =>
        /^(seat|booth|bench|chair|stool|sofa|couch|bed|bunk)\./.test(id) &&
        !STATION_SEATS[id],
    )
    .map(({ id }) => id);
  expect(missed).toEqual([
    "booth.guard", // A guard's glass cabin.
    "seat.row.end", // The arm at the end of a row.
    "bench.work.3", // A workbench.
  ]);
});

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
