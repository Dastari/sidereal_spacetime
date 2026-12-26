import { expect, it } from "vitest";
import { starHeard } from "./stellar-sound";

const star = (appearance: string) => ({
  ...{ id: "s", appearance, x: 1000, y: 500, height: -324 },
});
it("a star is louder the nearer the ship is, and silent far away", () => {
  const near = (x: number) =>
    starHeard(star("star-yellow-r001"), { x, y: 500 })?.near;
  expect(near(1000)).toBe(1);
  expect(near(4000)).toBeCloseTo(0.75);
  expect(near(14_000)).toBeUndefined();
});
