import { describe, expect, it } from "vitest";
import index from "../../../../assets/runtime/station/kit-r001/index.json";
import {
  cellsUnder,
  roofCells,
  roofTiles,
  type KitRoofTile,
} from "./roof-tiles";

const pieces: Record<string, { cells: number[]; triangles: number[] }> =
    index.pieces,
  cells = ({ id, x, y }: KitRoofTile) => {
    const [w, d] = pieces[id]!.cells;
    return [x, y, x + w!, y + d!] as const;
  },
  large = (tiles: KitRoofTile[]) =>
    new Set(
      tiles
        .map(({ id }) => id)
        .filter((id) => /house|ridge|cooler|mark|dark\.8x8/.test(id)),
    );

describe("roofs", () => {
  it("covers every roof once, with pieces of the kit", () => {
    for (let w = 6; w < 70; w += 5)
      for (let d = 6; d < 50; d += 4)
        for (const seed of [1, 7]) {
          const tiles = roofTiles(w, d, seed),
            area = tiles
              // Vents and hatches stand on a deck plate of their own.
              .filter(({ z }) => z === 0)
              .map(cells)
              .reduce((sum, [a, b, c, e]) => sum + (c - a) * (e - b), 0),
            columns = Math.floor((w - 2) / 4),
            rows = Math.floor((d - 2) / 4);
          expect(area, `${w}x${d}`).toBe(columns * rows * 16);
          for (const [a, b, c, e] of tiles.map(cells)) {
            expect(Math.min(a, b)).toBeGreaterThanOrEqual(0);
            expect(c).toBeLessThanOrEqual(w);
            expect(e).toBeLessThanOrEqual(d);
          }
        }
  });
  it("is the same every time and differs from room to room", () => {
    expect(roofTiles(60, 40, 3)).toEqual(roofTiles(60, 40, 3));
    expect(roofTiles(60, 40, 3)).not.toEqual(roofTiles(60, 40, 4));
  });
  it("divides wide roofs by streets and gives them different large things", () => {
    for (let seed = 0; seed < 20; seed++) {
      const tiles = roofTiles(60, 40, seed);
      expect(tiles.some(({ id }) => id === "roof.street.cross")).toBe(true);
      expect(large(tiles).size, `${seed}`).toBeGreaterThanOrEqual(2);
    }
    expect(roofTiles(26, 26, 1).some(({ id }) => id.includes("street"))).toBe(
      false,
    );
  });
  // A view may show 600,000 triangles; the roofs of Keystone are 25,000 m2.
  it("costs less than 4 triangles for each square metre from afar", () => {
    for (let seed = 0; seed < 20; seed++) {
      const far = roofTiles(60, 40, seed).reduce(
        (sum, { id }) => sum + pieces[id]!.triangles[1]!,
        0,
      );
      expect(far / (60 * 40)).toBeLessThan(4);
    }
  });
  it("keeps the plates under letters free of machines", () => {
    for (let seed = 0; seed < 20; seed++) {
      const at = [22, 30, 28, 36] as const,
        tiles = roofTiles(60, 40, seed, false, [at]),
        under = tiles.filter((tile) => {
          const [a, b, c, e] = cells(tile);
          return a < at[2] && c > at[0] && b < at[3] && e > at[1];
        });
      expect(under.length).toBeGreaterThan(0);
      for (const { id } of under) expect(id).toContain("roof.armour.dark.");
      // Nor may a machine stand in front, as seen from the south.
      for (const tile of tiles) {
        const [a, , c, e] = cells(tile);
        if (a < at[2] && c > at[0] && e > at[1] - 4 && e <= at[1])
          expect(tile.id).not.toMatch(
            /house|cooler|radiator|tank|machine|landmark|skylight|ridge/,
          );
      }
    }
  });
});

it("leaves the bare deck where something else stands", () => {
  for (const bay of [false, true]) {
    const grid = roofCells(40, 24, bay),
      [x, y] = [grid.x0 + 4 * grid.cw, grid.y0 + 2 * grid.cd],
      place = [x + 0.4, y + 0.4, x + 3.4, y + 3.4] as const,
      over = (tiles: KitRoofTile[]) =>
        tiles.filter(({ id, x: tx, y: ty, stretch }) => {
          const [w, d] = pieces[id]!.cells;
          return (
            tx < place[2] &&
            tx + w! * stretch[0] > place[0] &&
            ty < place[3] &&
            ty + d! * stretch[1] > place[1]
          );
        });
    expect(cellsUnder(grid, place)).toEqual([4, 2, 1, 1]);
    expect(over(roofTiles(40, 24, 7, bay))).toHaveLength(1);
    expect(over(roofTiles(40, 24, 7, bay, [], [place]))).toEqual([]);
  }
});
