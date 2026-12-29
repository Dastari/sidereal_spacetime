import { expect, it } from "vitest";
import {
  floorBorder,
  floorTiles,
  hallFloor,
  lowRun,
  wallRun,
  withLamps,
} from "./runs";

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

it("divides a large hall with channels that never cross, and leaves no metre bare", () => {
  // Offices and lobbies between a passage and a hall keep a plain floor.
  expect(hallFloor(36, 14)).toBeNull();
  expect(hallFloor(20, 16)).toBeNull();
  for (const [w, d] of [
    [8, 70],
    [40, 11],
    [20, 20],
    [40, 24],
    [50, 48],
    [68, 56],
  ] as const) {
    const { channels, channel, field } = hallFloor(w, d)!,
      metres = new Array<number>(w * d).fill(0);
    for (const { x, y, length, turn } of channels)
      for (let i = 0; i < length; i++)
        metres[(turn ? y + i : y) * w + (turn ? x - 1 : x + i)]!++;
    for (let i = 0; i < w * d; i++)
      expect(metres[i]).toBe(channel(i % w, Math.floor(i / w)) ? 1 : 0);
    for (const { id, x, y, size } of floorTiles(
      w,
      d,
      "works",
      1,
      channel,
      0,
      undefined,
      field,
    ))
      for (let i = 0; i < size * size; i++) {
        const [mx, my] = [x + (i % size), y + Math.floor(i / size)];
        metres[my * w + mx]!++;
        expect(id.startsWith("floor.hangar")).toBe(field(mx, my));
      }
    expect(metres.every((n) => n === 1)).toBe(true);
  }
});

it("puts no pilaster, no grille and nothing for hands behind furniture", () => {
  const cupboard = [6.2, 13.9] as const;
  let seen = 0;
  for (const style of ["public", "medical", "works", "bay"] as const)
    for (let seed = 1; seed < 200; seed++) {
      const covered = wallRun(24, seed, style, [], [cupboard]);
      expect(covered.reduce((sum, run) => sum + run.length, 0)).toBeCloseTo(24);
      for (const { id, at, length } of covered) {
        if (!/^face\.rib|^bay\.(fire|power|screen|battery|vent)/.test(id))
          continue;
        seen++;
        expect(at >= cupboard[1] || at + length <= cupboard[0]).toBe(true);
      }
    }
  expect(seen).toBeGreaterThan(100);
});

it("gives a wall that a post makes shorter its lamps back, on free plates (#3014)", () => {
  const screen = [2.75, 7.08] as const,
    lit = (run: { id: string }[]) =>
      run.filter(({ id }) => /^face\.(rib|low\.lamp)\./.test(id)).length;
  for (let seed = 1; seed < 60; seed++)
    for (const low of [false, true]) {
      const run = low
          ? lowRun(15.4, seed, 16)
          : wallRun(15.4, seed, "public", [screen]),
        more = withLamps(run, 1, low ? [] : [screen]);
      expect(more.reduce((sum, { length }) => sum + length, 0)).toBeCloseTo(
        15.4,
      );
      // A wall that is full of other things stays as it is.
      expect(lit(more) - lit(run)).toBe(more === run ? 0 : 1);
      if (!low && more !== run) {
        expect(more.at(-1)!.id).toMatch(/^face\.wall\./);
        for (const { id, at, length } of more)
          if (id === "face.rib.1")
            expect(at >= screen[1] || at + length <= screen[0]).toBe(true);
      }
    }
  // The only plate of a short wall takes it, if nothing else is left.
  expect(lit(withLamps(lowRun(3, 1, 3), 1))).toBe(1);
});
