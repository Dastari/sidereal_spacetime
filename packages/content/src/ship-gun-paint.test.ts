import { expect, it } from "vitest";
import { gunPaint } from "./ship-gun-paint";
import { hullPaint } from "./ship-hull-paint";
import { SHIP_THEMES } from "./ship-themes";

const SURFACES = ["gun_plate", "gun_mark", "gun_guard", "gun_head"];

it("paints every surface of a gun on the ships of every faction", () => {
  for (const theme of Object.values(SHIP_THEMES))
    for (const surface of SURFACES) {
      const colour = gunPaint(theme, surface)!;
      expect(colour, `${theme.id} ${surface}`).toHaveLength(3);
      for (const v of colour) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      // Also in factions that keep the models' own colours elsewhere, and for moving parts.
      expect(hullPaint(theme, `${surface}~yaw`)).toEqual(colour);
    }
  expect(gunPaint(SHIP_THEMES.federation, "primary")).toBeUndefined();
});

it("keeps marks apart from plates", () => {
  for (const theme of Object.values(SHIP_THEMES)) {
    const plate = gunPaint(theme, "gun_plate")!,
      mark = gunPaint(theme, "gun_mark")!;
    expect(
      Math.max(...plate.map((v, i) => Math.abs(v - mark[i]!))),
      theme.id,
    ).toBeGreaterThan(0.05);
  }
});
