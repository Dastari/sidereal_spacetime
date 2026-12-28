import { expect, it } from "vitest";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { rockDepths } from "@sidereal/sim/station-rock";
import { compileStation } from "@sidereal/sim/station-structure";
import { heartOfRock } from "./rock-view";

it("a rock cut open round a landing ship shows dark stone, and none of it lies in a hangar", () => {
  const rock = NELCYNDA_PLAN.rock!,
    { positions, indices } = heartOfRock(rock),
    corner = (i: number) => [positions[i * 3]!, -positions[i * 3 + 2]!],
    floors = [...compileStation(NELCYNDA_PLAN).decks.values()].map(
      ({ elevationM }) => elevationM,
    );
  expect(Math.max(...positions.filter((_, i) => i % 3 === 1))).toBeLessThan(
    Math.min(...floors) - 1,
  );
  const covered = ([x, y]: readonly [number, number]) => {
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => corner(indices[t + k]!)) as [
          number[],
          number[],
          number[],
        ],
        side = (p: number[], q: number[]) =>
          (q[0]! - p[0]!) * (y - p[1]!) - (q[1]! - p[1]!) * (x - p[0]!);
      if (side(a, b) >= 0 && side(b, c) >= 0 && side(c, a) >= 0) return true;
    }
    return false;
  };
  for (let x = -90; x <= 150; x += 5)
    for (let y = -90; y <= 60; y += 5)
      expect(covered([x, y]), `${x} ${y}`).toBe(
        rockDepths(rock, [x, y]).some((deep) => deep >= 0),
      );
});
