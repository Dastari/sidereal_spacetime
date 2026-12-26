import { expect, test } from "vitest";
import { CELESTIAL_ASSETS } from "./celestial-assets";
import { scenicBody } from "./shared-system";
import { ACUBENS } from "./star-systems";
import { FIRST_STAR, STAR_KINDS, starKind, starLook } from "./stars";

const rgb = (k: number) => starLook("star-yellow-r001", { temperatureK: k })!;

test("the warmer a star, the bluer it is and the bluer its light", () => {
  const rows = [2600, 4000, 5700, 9000, 30000].map(rgb);
  const blue = (c: readonly number[]) => c[2]! / c[0]!;
  for (const part of ["body", "light"] as const)
    for (let i = 1; i < rows.length; i++)
      expect(blue(rows[i]![part])).toBeGreaterThan(blue(rows[i - 1]![part]));
});
test("a colour of its own goes before the temperature, and age takes the fire", () => {
  const green = starLook("star-yellow-r001", { colour: "#00ff00" })!;
  expect(green.body).toEqual([0, 1, 0]);
  expect(green.light[1]).toBeGreaterThan(green.light[0]);
  const [young, old] = [0.1, 10].map(
    (ageGyr) => starLook("star-yellow-r001", { ageGyr })!.wild,
  );
  expect(young).toBeGreaterThan(old! * 3);
});
test("the stars that are in the world already get the kind that fits, and keep size and place", () => {
  expect(starKind(FIRST_STAR)!.id).toBe("star-yellow-r001");
  const star = ACUBENS.bodies.find((b) => b.kind === "star")!;
  expect(star.appearance).toBe(FIRST_STAR);
  const seen = scenicBody(star);
  expect(starKind(seen.appearance)!.label).toBe("White star");
  // Whoever gives it another look on the map sees that one.
  expect(
    scenicBody({ ...star, appearance: "star-red-giant-r001" }).appearance,
  ).toBe("star-red-giant-r001");
  expect(CELESTIAL_ASSETS.map((a) => a.id)).toEqual(
    expect.arrayContaining(STAR_KINDS.map((k) => k.id)),
  );
});
