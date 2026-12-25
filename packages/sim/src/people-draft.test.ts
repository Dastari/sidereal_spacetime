import { expect, test } from "vitest";
import {
  KEYSTONE_PLAN,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { STATION_POSTS } from "@sidereal/content/station-posts";
import { searchRoundWays } from "./station-round-ways";
import { stationStructure } from "./station-structure";
import {
  editPeopleDocument,
  peopleCommands,
  peopleDifference,
  peopleProblems,
  plainPeopleDocument,
  readPeopleCommands,
  type StationPeopleDocument,
} from "./people-draft";

const keystone = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const initial: StationPeopleDocument = plainPeopleDocument({
  version: 1,
  planId: KEYSTONE_PLAN.id,
  name: KEYSTONE_PLAN.name,
  posts: STATION_POSTS.filter((p) => p.planId === KEYSTONE_PLAN.id),
});

test("every station post step can be taken back cleanly", () => {
  const guard = initial.posts.find((p) => p.id === "arrivals-gate")!;
  const moved = {
    ...guard,
    role: "Senior gate guard",
    place:
      "at" in guard.place
        ? {
            ...guard.place,
            at: [guard.place.at[0] + 0.5, guard.place.at[1]] as [
              number,
              number,
            ],
          }
        : guard.place,
  };
  const added = {
    ...guard,
    id: "new-deck-steward",
    trade: "dock" as const,
    role: "Deck steward",
    mate: undefined,
  };
  delete added.mate;
  const { document, undo } = editPeopleDocument(
    initial,
    readPeopleCommands(
      [
        { do: "put", post: moved },
        { do: "put", post: added },
      ],
      initial.planId,
    ),
    keystone,
  );
  expect(peopleDifference(initial, document)).toEqual([
    "Gate guard works as Senior gate guard, moves",
    "New dock: Deck steward",
  ]);
  const back = editPeopleDocument(document, undo, keystone);
  expect(back.document).toEqual(initial);
  expect(peopleCommands(initial, back.document)).toEqual([]);
});

test("rejects standing outside rooms, unknown seats, shared seats, and broken mates", () => {
  const guard = initial.posts[0]!;
  expect(() =>
    editPeopleDocument(
      initial,
      [
        {
          do: "put",
          post: { ...guard, place: { deck: 2, at: [9999, 9999], faceDeg: 0 } },
        },
      ],
      keystone,
    ),
  ).toThrow(/outside every room/);
  expect(() =>
    editPeopleDocument(
      initial,
      [
        {
          do: "put",
          post: { ...guard, place: { seat: "no-such-room/chair-1/1" } },
        },
      ],
      keystone,
    ),
  ).toThrow(/not on this station/);
  const seated = initial.posts.find((p) => "seat" in p.place)!;
  expect(() =>
    editPeopleDocument(
      initial,
      [{ do: "put", post: { ...guard, place: seated.place } }],
      keystone,
    ),
  ).toThrow(/share seat/);
  expect(() =>
    editPeopleDocument(
      initial,
      [{ do: "put", post: { ...guard, mate: "nobody-here" } }],
      keystone,
    ),
  ).toThrow(/mate/);
});

test("a person gets a round and eyes, which undo takes away; who is needed for a story has to stay", () => {
  const guard = initial.posts.find((p) => p.id === "arrivals-gate")!,
    stops = [
      { at: [136.2, 104] as StationPoint, faceDeg: 0, minutes: 1 },
      { at: [134, 114] as StationPoint, faceDeg: 90, minutes: 1 },
    ],
    found = searchRoundWays(keystone, 2, stops);
  if (!("ways" in found)) throw Error("not found");
  const post = {
    ...guard,
    round: {
      ...{ party: guard.id, behindS: 0, deck: 2, everyMinutes: 30 },
      ...{ stops, ways: found.ways },
    },
    watches: { seesM: 14, angleDeg: 120, hearsM: 12 },
  };
  const { document, undo } = editPeopleDocument(
    initial,
    readPeopleCommands([{ do: "put", post }], initial.planId),
    keystone,
  );
  const now = document.posts.find((p) => p.id === guard.id)!;
  expect(now.place).toEqual({ deck: 2, at: [136.2, 104], faceDeg: 0 });
  // They came through no door, so they never leave.
  expect(now.round!.everyMinutes).toBe(0);
  expect(peopleDifference(initial, document)).toEqual([
    "Gate guard goes round 2 stops, watches for the security",
  ]);
  expect(peopleProblems(document, keystone)).toEqual([]);
  expect(
    peopleProblems(document, keystone, [
      { id: "keystone.arrivals-gate", story: "The quest X" },
    ]).map(({ code }) => code),
  ).toEqual(["story-person-walks"]);
  expect(editPeopleDocument(document, undo, keystone).document).toEqual(
    initial,
  );
  const [first, ...rest] = found.ways;
  expect(
    peopleProblems(
      {
        ...document,
        posts: document.posts.map((p) =>
          p.id === guard.id
            ? {
                ...p,
                round: {
                  ...post.round,
                  ways: [first!, [first![0]!, [94, 52]], ...rest.slice(1)],
                },
              }
            : p,
        ),
      },
      keystone,
    ).map(({ code }) => code),
  ).toEqual(["round-blocked"]);
});

test("removing a post clears mate links cleanly and undo restores both", () => {
  const { document, undo } = editPeopleDocument(
    initial,
    [{ do: "take", id: "arrivals-baggage" }],
    keystone,
  );
  expect(
    document.posts.find((p) => p.id === "arrivals-gate")?.mate,
  ).toBeUndefined();
  const back = editPeopleDocument(document, undo, keystone);
  expect(back.document).toEqual(initial);
});

test("a shopkeeper gets a listed name and a look, and undo gives back the old one", () => {
  const command = (keeper: object) =>
    readPeopleCommands([{ do: "keep", keeper }], initial.planId);
  const { document, undo } = editPeopleDocument(
    initial,
    command({
      shopId: "general",
      name: "Emma Nyman",
      reaction: "silent",
      hair: ["hair.bun", "#1F1B1E"],
    }),
    keystone,
  );
  expect(peopleDifference(initial, document)).toHaveLength(1);
  expect(peopleDifference(initial, document)[0]).toMatch(
    /is Emma Nyman, is silent to players, changes look$/,
  );
  expect(editPeopleDocument(document, undo, keystone).document).toEqual(
    initial,
  );
  expect(() => command({ shopId: "general", name: "Zed Starlord" })).toThrow(
    /lists of names/,
  );
  expect(() => command({ shopId: "general", reaction: "hostile" })).toThrow(
    /reaction/,
  );
  expect(() => command({ shopId: "no-shop" })).toThrow(/no such shop/);
});

test("somebody a story needs cannot be published away", () => {
  const needed = [{ id: "keystone.arrivals-gate", story: "The quest Test" }];
  expect(peopleProblems(initial, keystone, needed)).toEqual([]);
  const { document } = editPeopleDocument(
    initial,
    [{ do: "take", id: "arrivals-gate" }],
    keystone,
  );
  expect(peopleProblems(document, keystone, needed)).toMatchObject([
    { code: "story-person-missing", severity: "error" },
  ]);
});
