import { expect, test } from "vitest";
import { ownSeat } from "./station-seat";

test("who sits on a station knows it, without a visit to a ship's deck", () => {
  const seat = {
      characterId: "me",
      instanceId: "keystone",
      deckId: "keystone/deck-3",
      objectId: "keystone/seat/westgal/chair.cafe-2/1",
    },
    station = { stationId: "keystone", deck: 3 };
  expect(ownSeat([seat], "me", station, undefined)).toBe(seat);
  // The row of the ship they came from does not count here.
  expect(
    ownSeat([seat], "me", station, { instanceId: "ship", deckId: "main" }),
  ).toBe(seat);
  expect(ownSeat([seat], "other", station, undefined)).toBeUndefined();
  expect(
    ownSeat([seat], "me", { ...station, deck: 2 }, undefined),
  ).toBeUndefined();
});

test("who sits in a ship knows it only on that deck", () => {
  const seat = { characterId: "me", instanceId: "ship", deckId: "main" };
  expect(
    ownSeat([seat], "me", undefined, { instanceId: "ship", deckId: "main" }),
  ).toBe(seat);
  expect(
    ownSeat([seat], "me", undefined, { instanceId: "ship", deckId: "upper" }),
  ).toBeUndefined();
  expect(ownSeat([seat], "me", undefined, undefined)).toBeUndefined();
});
