import { expect, it } from "vitest";
import { lightHue, lightsCyan, SHIP_THEMES } from "./ship-themes";

it("never lights a ship in cyan and magenta together", () => {
  // From violet on: a lamp glows pinker than its paint.
  const magenta = (h: number) => h > 255 && h < 335;
  for (const { id, slots } of Object.values(SHIP_THEMES))
    if (lightsCyan(id))
      expect(
        [slots.emit_a, slots.emit_b].some((l) => magenta(lightHue(l.colour))),
        id,
      ).toBe(false);
  expect(lightsCyan("crystalline")).toBe(true);
});
