import { expect, it } from "vitest";
import { FACE_NORMALS } from "@sidereal/content/construction-grammar";
import {
  fixtureSize,
  PREFAB_FIXTURE_DESIGNS,
} from "@sidereal/content/ship-prefab";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import { fixtureLayout, scuCentre, scuSize } from "./scu-layout";

it("keeps rotated furniture inside its half-metre cells and preserves negative space", () => {
  for (const design of PREFAB_FIXTURE_DESIGNS) {
    for (const facing of FACE_NORMALS) {
      for (const mode of ["Single", "L", "H"] as const) {
        const { rects, fixtures, width, depth, area } = fixtureLayout(
          design,
          facing,
          mode,
          [-0.36, 2.76],
        );
        expect(rects).toHaveLength({ Single: 1, L: 3, H: 7 }[mode]);
        expect(area).toBe(width * depth * rects.length);
        expect(rects.flat().every((v) => Number.isInteger(v * 2))).toBe(true);
        const cells = new Set<string>();
        for (const [i, [a, b, x, y]] of rects.entries()) {
          const f = fixtures[i],
            [w, d] = fixtureSize(f);
          expect(
            f.at[0] >= a &&
              f.at[1] >= b &&
              f.at[0] + w <= x &&
              f.at[1] + d <= y,
          ).toBe(true);
          expect(f.at.every((v) => Number.isInteger(v * 20))).toBe(true);
          for (let u = a; u < x; u += 0.5)
            for (let v = b; v < y; v += 0.5) cells.add(u + "," + v);
        }
        expect(cells.size / 4).toBe(area);
      }
    }
  }
});

it("snaps all four corners of every 3D prop, including a single quarter cell", () => {
  expect(ROOM_PROPS.some((p) => p.size[0] === 0.5 && p.size[1] === 0.5)).toBe(
    true,
  );
  for (const item of ROOM_PROPS)
    for (const n of [0, 1, 2, 3]) {
      const size = scuSize(item.size),
        yaw = (n * Math.PI) / 2,
        centre = scuCentre([-1.12, 1.4], size, yaw);
      expect(scuCentre(centre, size, yaw)).toEqual(centre);
      for (const axis of [0, 1]) {
        const side = size[(axis + n) % 2];
        expect(Number.isInteger(2 * centre[axis] - side)).toBe(true);
        expect(Number.isInteger(2 * centre[axis] + side)).toBe(true);
      }
    }
});
