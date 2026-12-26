import { expect, it } from "vitest";
import { starHeard } from "./stellar-sound";

const star = (appearance: string) => ({
  ...{ id: "s", appearance, x: 1000, y: 500, height: -324 },
});
it("a star is louder the nearer the ship is, and silent far away", () => {
  const near = (x: number) =>
    starHeard(star("star-yellow-r001"), { x, y: 500 }, 0)?.near;
  expect(near(1000)).toBe(1);
  expect(near(4000)).toBeCloseTo(0.75);
  expect(near(14_000)).toBeUndefined();
});
it("the beam of a pulsar passes slowly: once in nine seconds over it, twice far beside it, never at once", () => {
  const passes = (x: number) => {
    const sweep = Array.from(
      { length: 180 },
      (_, i) => starHeard(star("pulsar-r001"), { x, y: 500 }, i / 20)!.sweep,
    );
    let count = 0;
    sweep.forEach((now, i) => {
      const before = sweep.at(i - 1)!,
        after = sweep[(i + 1) % sweep.length]!;
      expect(Math.abs(now - before)).toBeLessThan(0.06);
      if (now > before && now >= after && now > 0.05) count++;
    });
    return count;
  };
  expect(passes(1000)).toBe(1);
  expect(passes(9000)).toBe(2);
});
