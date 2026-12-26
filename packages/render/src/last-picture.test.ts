import { expect, test } from "vitest";
import { arrivalView } from "./last-picture";

test("the last picture goes for somebody who is at the helm before the first picture of the rooms", () => {
  expect(arrivalView({ interior: false }, true)).toBe("outside");
  expect(arrivalView({ interior: true }, true)).toBe("inside");
  // Still on the way, or the ship does not stand yet.
  expect(
    arrivalView({ interior: false, awaitingInterior: true }, true),
  ).toBeUndefined();
  expect(arrivalView({ interior: true }, false)).toBeUndefined();
});
