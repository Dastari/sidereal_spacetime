import {
  KEYSTONE_PLAN,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { VISITOR_ROUNDS } from "@sidereal/content/station-rounds";
import { expect, it } from "vitest";
import { roundBlocked, searchRoundWays } from "./station-round-ways";
import { stationStructure } from "./station-structure";
import { roundMinutes } from "./station-visitors";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;

it("finds a way round the furniture to every stop, no longer than the ones that ship", () => {
  const shipped = VISITOR_ROUNDS.find(
      ({ postId }) => postId === "visitor-lounge-1",
    )!,
    { deck, stops, ways } = shipped;
  expect(roundBlocked(station, shipped)).toBeUndefined();
  const found = searchRoundWays(station, deck, stops, ways[0]![0]);
  if (!("ways" in found)) throw Error("not found");
  const mine = { ...shipped, ways: found.ways };
  expect(roundBlocked(station, mine)).toBeUndefined();
  expect(roundMinutes(mine)).toBeLessThan(roundMinutes(shipped) * 1.1);
  // Through the wall instead.
  expect(
    roundBlocked(station, {
      ...mine,
      ways: mine.ways.map((way) => [way[0]!, way.at(-1)!]),
    }),
  ).toBe("something stands in the way to stop 1");
});

it("goes round without a door, and says which stop cannot be reached", () => {
  const stops = [
    { at: [136.2, 104] as StationPoint, faceDeg: 0, minutes: 1 },
    { at: [134, 114] as StationPoint, faceDeg: 90, minutes: 1 },
  ];
  const found = searchRoundWays(station, 2, stops);
  if (!("ways" in found)) throw Error("not found");
  expect(found.ways).toHaveLength(3);
  expect(found.ways[0]).toEqual([stops[0]!.at]);
  expect(found.ways.at(-1)!.at(-1)).toEqual(stops[0]!.at);
  expect(
    searchRoundWays(station, 2, [
      ...stops,
      { at: [9999, 9999], faceDeg: 0, minutes: 1 },
    ]),
  ).toEqual({ unreached: 2 });
});
