import { expect, test } from "vitest";
import { rockInside } from "./rock-carving";
import {
  oreInCuts,
  oreOnSkin,
  toldOre,
  unpackOre,
  unpackSkin,
} from "./rock-sight";

test("ore that nobody has cut free is not told, and what is told is true", () => {
  const { grid, vein } = rockInside(2, 50, ["iron", "ice", "crystal"]),
    { n, solid } = grid,
    left = solid.slice(),
    middle = (n / 2) * n + n / 2;
  expect(oreInCuts(vein, solid, left, n).every((v) => v === -2)).toBe(true);
  for (let i = 0; i < 6; i++) left[middle + i] = 0;
  const seen = oreInCuts(vein, solid, left, n);
  let told = 0;
  seen.forEach((v, k) => {
    if (v === -2) return;
    told++;
    expect(v).toBe(vein[k]);
  });
  // The six cells and the ring around them.
  expect(told).toBe(24);
  // It goes through a row of a view and comes out as it was.
  const row = toldOre(vein, grid, left);
  expect(unpackOre(row.ore, n)).toEqual(seen);
  expect(unpackSkin(row.skin)).toEqual(oreOnSkin(vein, n));
  // Without the first ore there is nothing on the skin, whatever else lies in the rock.
  const other = vein.map((v) => (v === 0 ? -1 : v));
  expect(oreOnSkin(vein, n).some(Boolean)).toBe(true);
  expect(oreOnSkin(other, n).some(Boolean)).toBe(false);
});
