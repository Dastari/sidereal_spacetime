import { expect, it } from "vitest";
import {
  projectorsForPickup,
  type SalvageProjector,
} from "./salvage-projector";

it("ranks reachable heads from their installed positions as the hull turns", () => {
  const pose = { x: 400, y: 100, vx: 0, vy: 0, heading: Math.PI / 2, omega: 0 };
  const heads: SalvageProjector[] = [
    { mountId: "rear", at: [-4, 0], rangeM: 200 },
    { mountId: "far", at: [4, 0], rangeM: 100 },
    { mountId: "short", at: [4, 0], rangeM: 46 },
    { mountId: "unreachable", at: [6, 0], rangeM: 39 },
  ];
  const ranked = projectorsForPickup(heads, pose, { x: 400, y: 150 });
  expect(ranked.map((p) => p.mountId)).toEqual(["short", "far", "rear"]);
  expect(ranked[0]).toMatchObject({ x: 400, y: 104, apart: 46 });
  expect(
    projectorsForPickup([...heads].reverse(), pose, { x: 400, y: 150 }),
  ).toEqual(ranked);
  expect(
    projectorsForPickup(
      heads,
      { ...pose, heading: -Math.PI / 2 },
      { x: 400, y: 150 },
    )[0]?.mountId,
  ).toBe("rear");
});
