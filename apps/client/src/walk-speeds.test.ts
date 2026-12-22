import { expect, test } from "vitest";
import {
  FLOAT_DECK_SPEED_MPS,
  MAGLOCK_DECK_SPEED_MPS,
  SPRINT_SPEED_MPS,
  WALK_SPEED_MPS,
} from "@sidereal/sim";
import { deckWalkSpeeds } from "./walk-speeds";

test("follows the server's gravity and boot rules, and never guesses", () => {
  expect(deckWalkSpeeds(undefined, true)).toBeUndefined();
  expect(deckWalkSpeeds(true)).toEqual({
    walk: WALK_SPEED_MPS,
    sprint: SPRINT_SPEED_MPS,
  });
  // The server ignores sprint without gravity.
  expect(deckWalkSpeeds(false, true)).toEqual({
    walk: MAGLOCK_DECK_SPEED_MPS,
    sprint: MAGLOCK_DECK_SPEED_MPS,
  });
  expect(deckWalkSpeeds(false)).toEqual({
    walk: FLOAT_DECK_SPEED_MPS,
    sprint: FLOAT_DECK_SPEED_MPS,
  });
});
