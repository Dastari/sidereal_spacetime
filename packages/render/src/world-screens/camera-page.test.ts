import { expect, test } from "vitest";
import { stationScreens } from "@sidereal/content/station-screens";
import { letterM, readable } from "./camera-page";

test("words on a screen are large or not there at all", () => {
  const wall = stationScreens("keystone").find(
      ({ id }) => id === "screen-hq-wall",
    )!,
    main = wall.slots.find((slot) => slot.main)!,
    letter = letterM(main.h * wall.heightM);
  // From the room a metre is about 67 pixels at 1080 lines, on a small window 45.
  expect(readable(letter, 67)).toBe(true);
  expect(readable(letter, 45)).toBe(false);
  // The desk of a pilot has no words until somebody goes close.
  expect(readable(letterM(0.36), 67)).toBe(false);
  expect(readable(letterM(0.36), 900)).toBe(true);
  // No flicker of a word at one distance.
  expect(readable(letter, 63)).toBe(false);
  expect(readable(letter, 63, true)).toBe(true);
});
