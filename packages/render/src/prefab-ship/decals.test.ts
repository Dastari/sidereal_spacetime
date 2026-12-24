import { expect, test } from "vitest";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import { drawTextMask } from "./decal-art";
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

test("a long name is drawn smaller on its board, never cut", () => {
  const drawn: { text: string; size: number }[] = [],
    ctx = {
      font: "",
      clearRect() {},
      size: () => Number(/(\d+)px/.exec(ctx.font)![1]),
      // Capitals are wider than small letters.
      measureText: (text: string) => ({
        width:
          ctx.size() *
          [...text].reduce(
            (w, c) => w + (c === c.toUpperCase() ? 0.9 : 0.6),
            0,
          ),
      }),
      fillText: (text: string) => drawn.push({ text, size: ctx.size() }),
    };
  for (const name of [
    "Teal",
    "The Longest Name That A Player Can Give To A Ship",
  ]) {
    drawTextMask(ctx as never, 512, 96, name);
    const { text, size } = drawn.at(-1)!;
    expect(text).toBe(name.toUpperCase());
    expect(ctx.measureText(text).width).toBeLessThanOrEqual(512);
    expect(size).toBeGreaterThan(5);
  }
});
