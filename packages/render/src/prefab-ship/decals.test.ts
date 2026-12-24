import { expect, test } from "vitest";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import { decalInk } from "./decals";
import { every } from "@sidereal/content/test-every";

const light = (c: readonly number[]) =>
  0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** The WCAG ratio of two colours in linear light. */
const contrast = (a: readonly number[], b: readonly number[]) => {
  const [lo, hi] = [light(a), light(b)].sort((x, y) => x - y);
  return (hi + 0.05) / (lo + 0.05);
};
const square: Pick<DecalPlacement, "corners"> = {
  corners: [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ],
};

// The covert faction is tone on tone on purpose.
test("the number and emblem of every theme stand out from the plate they are on", () =>
  every(
    (Object.keys(SHIP_THEMES) as ShipThemeId[]).filter((id) => id !== "covert"),
    (id) => {
      const { primary, secondary } = SHIP_THEMES[id].slots;
      for (const kind of ["number", "emblem"] as const) {
        const mark = { ...square, kind };
        // The authored hull's flat plates are dark, the generated hull's light.
        expect(
          contrast(decalInk(id, mark, true), secondary.colour),
        ).toBeGreaterThan(6);
        expect(
          contrast(decalInk(id, mark, false), primary.colour),
        ).toBeGreaterThan(3);
      }
    },
  ));
