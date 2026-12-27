import { expect, it } from "vitest";
import { SHIP_THEMES } from "./ship-themes";

/** Hue in degrees of a light. */
function hue([r, g, b]: readonly number[]) {
  const most = Math.max(r!, g!, b!),
    span = most - Math.min(r!, g!, b!) || 1;
  const sixth =
    most === r
      ? (g! - b!) / span
      : most === g
        ? 2 + (b! - r!) / span
        : 4 + (r! - g!) / span;
  return (sixth * 60 + 360) % 360;
}

it("never lights a ship in cyan and magenta together", () => {
  const cyan = (h: number) => h > 160 && h < 205,
    // From violet on: a lamp glows pinker than its paint.
    magenta = (h: number) => h > 255 && h < 335;
  for (const { id, slots } of Object.values(SHIP_THEMES)) {
    const lights = [slots.emit_a, slots.emit_b].map(({ colour }) =>
      hue(colour),
    );
    expect(lights.some(cyan) && lights.some(magenta), id).toBe(false);
  }
});
