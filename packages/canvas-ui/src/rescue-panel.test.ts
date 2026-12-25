import { expect, it } from "vitest";
import { rescueText } from "./rescue-panel";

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
