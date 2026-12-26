import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { expect, test } from "vitest";
import { stationGantries } from "./gantry";
import {
  craneAt,
  overheadFaults,
  roomOverhead,
  walkwayAt,
} from "./overhead-place";
import {
  editStation,
  readStationCommands,
  stationComparison,
} from "./station-draft";
import type { StationCommand } from "./station-draft";
import { standingInRoom } from "./station-dress";

const ROOM = "belts",
  room = KEYSTONE_PLAN.rooms.find((r) => r.id === ROOM)!,
  tool = { longM: 8, heightM: 3, turned: false, stair: "stair" } as const,
  standing = (plan: StationPlan) => standingInRoom(plan, ROOM);
/** The first place of the room where the tool fits, on whole metres. */
function first<T extends { wrong?: string }>(put: (at: StationPoint) => T) {
  const [x0, y0, x1, y1] = room.rect;
  for (let y = y0 + 1; y < y1; y++)
    for (let x = x0 + 1; x < x1; x++) {
      const spot = put([x, y]);
      if (!spot.wrong) return { ...spot, at: [x, y] as StationPoint };
    }
  throw Error("It fits nowhere");
}
const step = (plan: StationPlan, commands: readonly StationCommand[]) => {
  // As the server gets it.
  const res = editStation(
    plan,
    readStationCommands(JSON.parse(JSON.stringify(commands))),
    { baseline: KEYSTONE_PLAN },
  );
  if (!res.ok) throw Error(res.problems[0]!.text);
  return res;
};
const set = (overhead: ReturnType<typeof roomOverhead>): StationCommand[] => [
  { do: "set-overhead", room: ROOM, overhead },
];

test("a walkway gets stairs and legs, one beside it becomes a part of it, and undo takes both away", () => {
  const one = first((at) =>
      walkwayAt(KEYSTONE_PLAN, room, at, tool, standing(KEYSTONE_PLAN)),
    ),
    a = step(KEYSTONE_PLAN, set(one.overhead!)),
    [gantry] = roomOverhead(a.document, ROOM).gantries;
  expect(gantry).toMatchObject({ wing: room.wing, deck: room.deck });
  expect(gantry!.stairs).toHaveLength(1);
  expect(gantry!.legs!.length).toBeGreaterThan(3);
  expect(stationGantries(a.document).has(gantry!.id)).toBe(true);

  const two = first((at) => {
      const spot = walkwayAt(
        a.document,
        room,
        at,
        { ...tool, longM: 4, turned: true },
        standing(a.document),
      );
      return spot.overhead?.gantries.length === 1
        ? spot
        : { ...spot, wrong: "not beside it" };
    }),
    b = step(a.document, set(two.overhead!)),
    [both] = roomOverhead(b.document, ROOM).gantries;
  expect(both!.floors).toHaveLength(2);
  expect(both!.stairs).toHaveLength(1);

  const back = step(step(b.document, b.undo).document, a.undo).document;
  expect(back).toEqual(KEYSTONE_PLAN);
});

test("a bridge crane spans the room on pillars, and there is only one", () => {
  const spot = craneAt(
      KEYSTONE_PLAN,
      room,
      [0, 0],
      "bridge",
      standing(KEYSTONE_PLAN),
    ),
    { document } = step(KEYSTONE_PLAN, set(spot.overhead!));
  expect(roomOverhead(document, ROOM).cranes[0]!.pillars!.length % 2).toBe(0);
  expect(craneAt(document, room, [0, 0], "bridge", []).wrong).toMatch("has a");
});

test("what a client makes up is refused", () => {
  const { overhead } = first((at) =>
      walkwayAt(KEYSTONE_PLAN, room, at, tool, standing(KEYSTONE_PLAN)),
    ),
    [gantry] = overhead!.gantries;
  const send = (change: object) => () =>
    step(
      KEYSTONE_PLAN,
      set({ cranes: [], gantries: [{ ...gantry!, ...change }] }),
    );
  expect(send({ stairs: [] })).toThrow("stairs or a ladder");
  expect(send({ legs: [] })).toThrow("holds this walkway up");
  expect(send({ heightM: 2 as 3 })).toThrow("Invalid");
  expect(send({ floors: [[0.5, 0, 4, 2]] })).toThrow();
  // The hall of the station keeps its own.
  expect(roomOverhead(KEYSTONE_PLAN, "factory").gantries.length).toBe(2);
});

test("nothing hangs in the bay of a landing pad or in the hangar below", () => {
  const { overhead } = first((at) =>
      walkwayAt(KEYSTONE_PLAN, room, at, tool, standing(KEYSTONE_PLAN)),
    ),
    { document } = step(KEYSTONE_PLAN, set(overhead!)),
    [berth, ...others] = document.berths,
    texts = (pad: object) =>
      overheadFaults(
        {
          ...document,
          berths: [{ ...berth!, kind: "pad", ...pad }, ...others],
        },
        room,
        [],
      ).map(({ text }) => text);
  expect(texts({})).toEqual([]);
  for (const pad of [{ room: ROOM }, { hangar: ROOM }])
    expect(texts(pad).join()).toMatch("landing pad");
});

test("the list of changes says what is new, and calls only a missing thing removed", () => {
  const [ring, ...rest] = KEYSTONE_PLAN.gantries!,
    [bridge, ...cranes] = KEYSTONE_PLAN.cranes!,
    changes = (before: typeof KEYSTONE_PLAN, after: typeof KEYSTONE_PLAN) =>
      stationComparison(before, after).changes.map(
        ({ label, before, after }) => [label, before, after],
      ),
    less = { ...KEYSTONE_PLAN, gantries: rest, cranes },
    ringWords = expect.stringMatching(/^\d+ m², 3 m up$/);
  expect(bridge!.kind).toBe("bridge");
  expect(changes(less, KEYSTONE_PLAN)).toEqual([
    ["Adds a gantry in Factory floor", undefined, ringWords],
    ["Adds a crane in Factory floor", undefined, "Bridge crane"],
  ]);
  expect(changes(KEYSTONE_PLAN, less)).toEqual([
    ["Removes a gantry in Factory floor", ringWords, undefined],
    ["Removes a crane in Factory floor", "Bridge crane", undefined],
  ]);
  const longer = {
    ...KEYSTONE_PLAN,
    gantries: [{ ...ring!, floors: ring!.floors.slice(1) }, ...rest],
  };
  expect(changes(longer, KEYSTONE_PLAN)).toEqual([
    ["Changes a gantry in Factory floor", ringWords, ringWords],
  ]);
});
