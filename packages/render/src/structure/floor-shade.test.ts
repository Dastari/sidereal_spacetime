import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { floorShade } from "./floor-shade";

const shadeOf = (id: string) => {
  const input = structureOfShip(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    ),
    shade = floorShade(input);
  /** The darkest shade that lies over a point. */
  const dark = (x: number, y: number) => {
    const { points, alphas, indices } = shade;
    let most = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => indices[i + k]!) as [
          number,
          number,
          number,
        ],
        [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap((v) => [
          points[v * 2]!,
          points[v * 2 + 1]!,
        ]) as [number, number, number, number, number, number],
        area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) continue;
      const v = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area,
        w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (v < 0 || w < 0 || v + w > 1) continue;
      most = Math.max(
        most,
        alphas[a]! * (1 - v - w) + alphas[b]! * v + alphas[c]! * w,
      );
    }
    return most;
  };
  return { input, shade, dark };
};

it("darkens the floor along every wall of a ship, and not the middle of a hall", () => {
  const { dark } = shadeOf("fed.m.heron-plan");
  // Ward: beside its inner wall and beside the hull.
  expect(dark(14, 1.25)).toBeGreaterThan(0.3);
  expect(dark(14, 8.75)).toBeGreaterThan(0.3);
  expect(dark(15.5, 5)).toBe(0);
  // In the corner of the reception, where two walls meet.
  expect(dark(11.25, -4.75)).toBeGreaterThan(0.3);
  // Less in a doorway than beside it.
  expect(dark(16, 1.25)).toBeLessThan(dark(14, 1.25) * 0.6);
});

it.each(["fed.m.heron-plan", "ind.m.mule-plan", "au.s.lumen-plan"])(
  "%s: no shade lies outside the hull",
  (id) => {
    const { input, shade } = shadeOf(id),
      hull = input.volumes.find((v) => v.rooms)!.outline;
    for (let i = 0; i < shade.points.length; i += 2) {
      const [x, y] = [shade.points[i]!, shade.points[i + 1]!];
      const beyond = hull.some(([ax, ay], k) => {
        const [bx, by] = hull[(k + 1) % hull.length]!,
          l = Math.hypot(bx - ax, by - ay),
          t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l,
          off = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / l;
        return t > 0 && t < l && off < -0.05 && off > -0.9;
      });
      if (beyond) {
        // A point past one side of a hull with notches may lie inside of it still.
        let inside = false;
        hull.forEach(([ax, ay], k) => {
          const [bx, by] = hull[(k + 1) % hull.length]!;
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
            inside = !inside;
        });
        expect(inside, `${x.toFixed(2)}, ${y.toFixed(2)}`).toBe(true);
      }
    }
  },
);
