import { expect, test } from "vitest";
import { massiveChunk, massiveLook } from "./massive";

test("a carved cell opens down to a floor, and only what is left stands above the ships", () => {
  const look = massiveLook(3, 50, "iron,ice"),
    { n, inside } = look,
    cells = inside.grid.solid.slice(),
    heat = new Float32Array(n * n),
    // A cell well inside, in the part of the picture with the middle of the rock.
    k = (n / 2 + 3) * n + n / 2 + 3,
    chunk = 2 * Math.ceil(n / 10) + 2,
    /** Heights of what faces up over the middle of that cell. */
    tops = (floor: boolean) => {
      const { positions, normals } = massiveChunk(
          look,
          cells,
          heat,
          chunk,
          floor,
        ),
        x = (((k % n) + 0.5) * 100) / n - 50,
        z = 50 - ((Math.floor(k / n) + 0.5) * 100) / n,
        out: number[] = [];
      for (let i = 0; i < positions.length; i += 12)
        if (
          normals[i + 1] === 1 &&
          Math.hypot(positions[i]! - x, positions[i + 2]! - z) < 2.6
        )
          out.push(positions[i + 1]!);
      return out;
    };
  expect(cells[k]).toBe(1);
  expect(Math.min(...tops(true))).toBeGreaterThan(0);
  // Low enough that no wall hides a ship from the camera of the game.
  expect(Math.max(...look.top)).toBeLessThanOrEqual(8);
  const before = tops(true).length;
  cells[k] = 0;
  expect(tops(true)).toHaveLength(before);
  expect(tops(true).filter((y) => y < -2).length).toBeGreaterThan(0);
  // A part that came loose has no floor: its old rock kept it.
  expect(tops(false).length).toBeLessThan(before);
});
