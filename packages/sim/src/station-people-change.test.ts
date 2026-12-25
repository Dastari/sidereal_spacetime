import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import { inWayOfNewPeople, onlyPeopleDiffer } from "./station-people-change";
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
