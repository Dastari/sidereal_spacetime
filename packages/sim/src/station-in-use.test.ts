import { expect, test } from "vitest";
import {
  KEYSTONE_CLOSED_PLAN,
  KEYSTONE_PAD_PLAN,
  KEYSTONE_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import {
  TUMBE_BOTH_PLAN,
  TUMBE_OLD_PLAN,
} from "@sidereal/content/station-tumbe-old";
import { stationPeople } from "@sidereal/content/station-posts";
import type { StationCommand } from "./station-draft";
import { editStation } from "./station-draft";
import { roomRows } from "./station-dress";
import { doorsInto, roomAt } from "./station-place";
import {
  inWayOfNewPeople,
  onlyPeopleDiffer,
  whyNotInUse,
  type StationUse,
} from "./station-in-use";
import { allStationSeats, stationSeat } from "./station-seats";
import { compileStation, furnishOf } from "./station-structure";

const compiled = (posts = stationPeople(KEYSTONE_PLAN).posts) =>
  compileStation(
    {
      ...KEYSTONE_PLAN,
      revision: 1_000_001,
      baseRevision: KEYSTONE_PLAN.revision,
      people: { ...stationPeople(KEYSTONE_PLAN), posts },
    },
    furnishOf(KEYSTONE_PLAN),
  );

test("a new person takes no seat that somebody sits on, nor the cushion beside it", () => {
  const before = compileStation(KEYSTONE_PLAN, furnishOf(KEYSTONE_PLAN)),
    taken = [...allStationSeats(before)].find(
      (seat) => !seat.resident && seat.shares.length,
    )!,
    beside = stationSeat(before, taken.shares[0]!)!,
    { posts } = stationPeople(KEYSTONE_PLAN),
    after = compiled([
      ...posts,
      { ...posts[0]!, id: "new", role: "Clerk", place: { seat: taken.id } },
    ]);
  expect(onlyPeopleDiffer(before, after)).toBe(true);
  expect(inWayOfNewPeople(before, after, taken)).toBe("Clerk");
  expect(inWayOfNewPeople(before, after, beside)).toBe("Clerk");
  // Who does not sit there is in nobody's way.
  expect(
    inWayOfNewPeople(before, after, { ...taken, x: taken.x + 3 }),
  ).toBeUndefined();
  // The same people again are no change at all.
  expect(onlyPeopleDiffer(before, compiled())).toBe(false);
});

test("rooms and furniture change round people and ships, but not under them", () => {
  const before = compileStation(KEYSTONE_PLAN, furnishOf(KEYSTONE_PLAN)),
    after = (...commands: StationCommand[]) => {
      const done = editStation(KEYSTONE_PLAN, commands, {
        baseline: KEYSTONE_PLAN,
      });
      if (!done.ok) throw Error(done.problems[0]!.text);
      return compileStation(done.document, furnishOf(done.document));
    },
    nobody: StationUse = {
      ...{ people: [], outside: [], ships: [], lines: [], things: [] },
    },
    somebody = (x: number, y: number, deck: number): StationUse => ({
      ...nobody,
      people: [{ name: "Ana", deck, x, y }],
    });

  // A new room somewhere along the hull, with its door.
  const wing = KEYSTONE_PLAN.wings[0]!,
    deck = wing.decks[0]!,
    [x0, y0, x1, y1] = wing.bounds,
    built = (() => {
      for (let x = x0 + 3; x < x1; x += 3)
        for (let y = y0 + 3; y < y1; y += 3) {
          const put = roomAt(KEYSTONE_PLAN, wing.id, deck, [x, y], [6, 6]);
          if (put.wrong) continue;
          for (const door of doorsInto(KEYSTONE_PLAN, put))
            try {
              const station = after(
                { do: "add-room", room: put.room },
                { do: "add-door", door },
              );
              return { station, room: station.rooms.get(put.room.id)! };
            } catch {
              // Another wall, or another place.
            }
        }
      throw Error("No place for a room");
    })(),
    [cx, cy] = [0, 1].map(
      (i) => built.room.polygon.reduce((sum, p) => sum + p[i]!, 0) / 4,
    ) as [number, number],
    berth = KEYSTONE_PLAN.berths[0]!,
    docked = { ...nobody, ships: [{ name: "Moth", berth: berth.id }] };
  expect(whyNotInUse(before, built.station, docked)).toBeUndefined();
  expect(
    whyNotInUse(before, built.station, {
      ...nobody,
      outside: [{ name: "Ben", x: cx, y: cy }],
    }),
  ).toMatch("Ben floats where");

  // Somebody sits; their seat goes, or everything else in the room does.
  const seat = [...allStationSeats(before)].find(
      ({ resident, room }) =>
        !resident && roomRows(KEYSTONE_PLAN, room).length > 4,
    )!,
    rows = roomRows(KEYSTONE_PLAN, seat.room),
    [piece, n] = seat.piece.split("/")[1]!.split(/-(?=\d+$)/) as [
      string,
      string,
    ],
    index = rows.findIndex(
      (row, i) =>
        row[0] === piece &&
        rows.slice(0, i + 1).filter((r) => r[0] === piece).length === +n,
    ),
    without = (gone: (i: number) => boolean) =>
      after({
        ...{ do: "set-furniture", room: seat.room },
        rows: rows.filter((_, i) => !gone(i)),
      }),
    sitting = somebody(seat.x, seat.y, seat.deck);
  expect(
    whyNotInUse(
      before,
      without((i) => i === index),
      sitting,
    ),
  ).toMatch("Ana sits on something");
  const other = rows.findIndex((_, i) => {
    try {
      return i !== index && !!without((n) => n === i);
    } catch {
      return false;
    }
  });
  expect(
    whyNotInUse(
      before,
      without((i) => i === other),
      sitting,
    ),
  ).toBeUndefined();

  // What stands where somebody stood a moment ago keeps the piece from coming back.
  const empty = without((i) => i === index);
  expect(whyNotInUse(empty, before, sitting)).toMatch("Ana is where a wall");
  // A line keeps its room as it is, a berth stays, and an empty station takes everything.
  expect(
    whyNotInUse(before, empty, {
      ...nobody,
      lines: [
        { name: "Smelter", deck: seat.deck, corners: [[seat.x, seat.y]] },
      ],
    }),
  ).toMatch("The production line Smelter stands in");
  const rerouted = compileStation(
    {
      ...KEYSTONE_PLAN,
      lanes: KEYSTONE_PLAN.lanes.map((l) => ({ ...l, width: l.width + 1 })),
    },
    furnishOf(KEYSTONE_PLAN),
  );
  expect(whyNotInUse(before, rerouted, docked)).toMatch(
    "Its ways for ships change, and Moth would have to leave first",
  );
  expect(whyNotInUse(before, rerouted, nobody)).toBeUndefined();
});

test("the landing pads come onto Keystone round ships and people, and go when nobody uses them", () => {
  const [live, pads] = [KEYSTONE_PLAN, KEYSTONE_PAD_PLAN].map((plan) =>
      compileStation(plan, furnishOf(plan)),
    ) as [ReturnType<typeof compileStation>, ReturnType<typeof compileStation>],
    room = (id: string) => {
      const { polygon, deck } = pads.rooms.get(id)!,
        mid = (i: 0 | 1) => polygon.reduce((sum, p) => sum + p[i], 0) / 4;
      return { deck, x: mid(0), y: mid(1) };
    },
    use = (more: Partial<StationUse>): StationUse => ({
      ...{ people: [], outside: [], lines: [], things: [] },
      ships: live.plan.berths.map(({ id }) => ({
        name: "Ship " + id,
        berth: id,
      })),
      ...more,
    }),
    below = room("own-hangar-P1"),
    bay = room(pads.plan.berths.find(({ id }) => id === "P1")!.room);
  expect(whyNotInUse(live, pads, use({}))).toBeUndefined();
  // A ship beside the hull, as wide as it is.
  expect(
    whyNotInUse(
      live,
      pads,
      use({ outside: [{ name: "Moth", ...bay, reachM: 12 }] }),
    ),
  ).toMatch("Moth floats where");
  // And back: every ship that was there before can stay.
  expect(whyNotInUse(pads, live, use({}))).toBeUndefined();
  for (const [more, why] of [
    [{ ships: [{ name: "Moth", berth: "P1" }] }, "Moth is docked at"],
    [{ people: [{ name: "Ana", ...below }] }, "Ana is in"],
    [{ things: [below] }, "Something still lies in"],
  ] as const)
    expect(whyNotInUse(pads, live, use(more))).toMatch(why);
  // The old halls: nobody docks there any more, and nothing is left behind the staff doors.
  const closed = compileStation(
      KEYSTONE_CLOSED_PLAN,
      furnishOf(KEYSTONE_CLOSED_PLAN),
    ),
    left = use({
      ships: [
        { name: "Tern", berth: "N1" },
        { name: "Moth", berth: "P1" },
      ],
    });
  expect(whyNotInUse(pads, closed, left)).toBeUndefined();
  expect(whyNotInUse(closed, pads, left)).toBeUndefined();
  expect(whyNotInUse(pads, closed, { ...left, things: [room("h2")] })).toMatch(
    "Something still lies in Hangar 2",
  );
});

test("the old bay leaves Tumbe with its whole wing, when nobody and nothing is in it", () => {
  const [old, both, pads] = [TUMBE_OLD_PLAN, TUMBE_BOTH_PLAN, TUMBE_PLAN].map(
      (plan) => compileStation(plan, furnishOf(plan)),
    ) as ReturnType<typeof compileStation>[],
    { polygon, deck } = both!.rooms.get("bay")!,
    // Beside a ship: along the back wall.
    [x, y] = [0, 1].map(
      (i) => polygon.reduce((sum, p) => sum + p[i]!, 0) / 4,
    ) as [number, number],
    ships = [
      { name: "Tern", berth: "T1" },
      { name: "Moth", berth: "R1" },
    ],
    use = { people: [], outside: [], lines: [], things: [], ships };
  // The pad comes while a ship is in the bay, and goes again.
  expect(whyNotInUse(old!, both!, use)).toBeUndefined();
  expect(whyNotInUse(both!, old!, use)).toBeUndefined();
  expect(whyNotInUse(both!, pads!, use)).toMatch("Moth is docked at");
  const below = { ...use, ships: [ships[0]!, { name: "Moth", berth: "P1" }] };
  expect(whyNotInUse(both!, pads!, below)).toBeUndefined();
  expect(whyNotInUse(pads!, both!, below)).toBeUndefined();
  expect(
    whyNotInUse(both!, pads!, {
      ...below,
      people: [{ name: "Ana", deck, x, y }],
    }),
  ).toMatch("Ana is in Repair bay, which goes");
  expect(
    whyNotInUse(both!, pads!, { ...below, things: [{ deck, x, y }] }),
  ).toMatch("Something still lies in Repair bay");
});

test("who is up on a walkway keeps only that walkway from changing", () => {
  const compile = (plan: typeof KEYSTONE_PLAN) =>
      compileStation(plan, furnishOf(plan)),
    before = compile(KEYSTONE_PLAN),
    up: StationUse = {
      people: [{ name: "Ana", deck: 1, x: 122, y: 44, link: "factory-ring" }],
      ...{ outside: [], ships: [], lines: [], things: [] },
    },
    [ring, ...rest] = KEYSTONE_PLAN.gantries!;
  expect(whyNotInUse(before, compile(KEYSTONE_CLOSED_PLAN), up)).toBe(
    undefined,
  );
  // The other walkway may go, the one below their feet may not.
  expect(
    whyNotInUse(before, compile({ ...KEYSTONE_PLAN, gantries: [ring!] }), up),
  ).toBe(undefined);
  expect(
    whyNotInUse(before, compile({ ...KEYSTONE_PLAN, gantries: rest }), up),
  ).toBe("Ana is on a walkway that changes. They have to come down first");
});
