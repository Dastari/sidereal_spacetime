import { expect, it } from "vitest";
import { deathChoices, rescueText } from "./rescue-panel";

it("says what keeps the player alive and when the tow comes", () => {
  expect(rescueText({ suit: false, tow: "offer" }, true, 0)).toEqual({
    title: "No air aboard. You wake up in a rescue suit",
    tow: undefined,
  });
  const coming = { suit: true, tow: { atMicros: 125_000_000n } };
  expect(rescueText(coming, false, 0)).toEqual({
    title: "No air aboard. Your rescue suit holds",
    tow: "A tow takes the ship to a station in 2:05",
  });
  expect(rescueText(coming, false, 126e6).tow).toContain("waits");
});

it("gives E to the beacon first, and to the tow when it is the only choice", () => {
  const beacon = { id: "b" },
    offer = { suit: false, tow: "offer" as const };
  expect(deathChoices(beacon, offer)).toEqual([
    { choice: "beacon", action: "interact" },
    { choice: "tow", action: "reload" },
  ]);
  expect(deathChoices(undefined, offer)).toEqual([
    { choice: "tow", action: "interact" },
  ]);
  // A tow on its way needs no key.
  const coming = { suit: false, tow: { atMicros: 1n } };
  expect(deathChoices(beacon, coming)).toEqual([
    { choice: "beacon", action: "interact" },
  ]);
});
