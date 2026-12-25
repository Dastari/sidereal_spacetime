import { expect, it } from "vitest";
import { floorBorder, floorTiles } from "./runs";

it("paints nothing round a floor and lays tread only at the doors of a works (#775)", () => {
  const walls = [
    { side: 0, from: 0, to: 8 },
    { side: 0, from: 8, to: 12, door: true },
    { side: 0, from: 12, to: 20 },
    { side: 1, from: 0, to: 20 },
  ] as const;
  for (const kind of ["street", "shop", "works"] as const)
    expect(
      floorBorder(20, 20, kind, walls, 1).parts.filter(({ id }) =>
        id.startsWith("floor.mark"),
      ),
    ).toEqual([]);
  const { taken, tread } = floorBorder(20, 20, "works", walls, 1),
    tiles = floorTiles(20, 20, "works", 1, taken, 0, tread),
    treads = tiles.filter(({ id }) => id.startsWith("floor.works"));
  expect(treads.map(({ x, y, size }) => [x, y, size])).toEqual([
    [8, 0, 2],
    [10, 0, 2],
  ]);
  // Every metre has one plate.
  let metres = 0;
  for (let y = 0; y < 20; y++)
    for (let x = 0; x < 20; x++) if (!taken(x, y)) metres++;
  expect(tiles.reduce((sum, { size }) => sum + size * size, 0)).toBe(metres);
});
