import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import { buildStructure, hullBlocks, wallLengths } from "./build";
import { structureOfShip } from "./from-ship";
import { areaOf, holds, insetOutline, partsIn } from "./outline";
import {
  cellKey,
  layerBounds,
  layerErrors,
  layerHolds,
  sampleLayers,
} from "./layers";

const ALL = PREFAB_SHIPS.map(({ id }) => id);
const catalog = defaultPrefabComponentCatalog(),
  CUT = 32,
  ship = (id: string, cut?: number) => {
    const doc = prefabById(id)!,
      input = structureOfShip(doc, catalog, 0, cut);
    return { doc, input, built: buildStructure(input) };
  };

describe("ship structure layers", () => {
  it.each(ALL)("%s lies on the lattice, inside and outside", (id) => {
    for (const cut of [CUT, undefined])
      expect(layerErrors(ship(id, cut).built.layers)).toEqual([]);
  });
  it("is the same ship every time", () => {
    expect(ship("fed.s.wren", CUT).built.layers).toEqual(
      ship("fed.s.wren", CUT).built.layers,
    );
  });
  it("keeps the depth of walls, so that nobody walks into one", () => {
    const { built, input } = ship("fed.s.wren", CUT);
    // Two texels to each side of a room wall; lamps and paint stand out less
    // than one more.
    for (const layer of built.layers) {
      if (!layer.run || layer.zone === "outside") continue;
      if (layer.part === "door.sill") continue;
      const { a, b } = built.runs.get(layer.run)!,
        { low, high } = layerBounds(layer),
        k = a[0] === b[0] ? 0 : 1,
        line = a[k]! * 16;
      expect(low[k]!, layer.part).toBeGreaterThan(line - 3);
      expect(high[k]!, layer.part).toBeLessThan(line + 3);
      expect(high[2]!, layer.part).toBeLessThanOrEqual(input.wall);
      expect(layer.proud ?? [0], layer.part).toSatisfy((by: number[]) =>
        by.every((v) => Math.abs(v) < 0.5),
      );
    }
    // The hull stands out by three texels at most, and in by four.
    for (const layer of built.layers.filter(
      (l) => l.zone === "outside" && l.role === "plate",
    )) {
      const { low, high } = layerBounds(layer);
      expect(low[0]!, layer.part).toBeGreaterThanOrEqual(-4);
      expect(high[0]!, layer.part).toBeLessThanOrEqual(12 * 16 + 4);
    }
  });
  it("leaves the way through every door free", () => {
    const { built, doc } = ship("fed.s.wren", CUT);
    for (const door of deriveInterior(doc, 0).doors) {
      const mx = ((door.a[0] + door.b[0]) / 2) * 16,
        my = ((door.a[1] + door.b[1]) / 2) * 16,
        cells = sampleLayers(built.layers, [
          mx - 10,
          my - 10,
          4,
          mx + 10,
          my + 10,
          30,
        ]);
      // 1.25 m between the frames, over the whole height.
      const along = door.a[0] === door.b[0] ? 1 : 0;
      for (const key of cells.keys()) {
        const p = key.split(",").map(Number),
          off = Math.abs(p[along]! + 0.5 - [mx, my][along]!);
        expect(off, `${door.id} ${key}`).toBeGreaterThanOrEqual(10 - 1e-6);
      }
    }
  });
  it("closes every wall and floor with cells behind the picture", () => {
    const { built, input } = ship("fed.s.wren", CUT);
    for (const { a, b, kind } of input.edges) {
      if (kind !== "full") continue;
      const x = Math.floor(((a[0] + b[0]) / 2) * 16),
        y = Math.floor(((a[1] + b[1]) / 2) * 16);
      const cells = sampleLayers(built.layers, [x, y, 0, x + 1, y + 1, CUT]);
      for (let z = input.floor; z < CUT; z++)
        expect(cells.has(cellKey(x, y, z)), `${x},${y},${z}`).toBe(true);
    }
    for (const {
      cell: [x, y],
    } of input.floors) {
      const c = [x * 16 + 8, y * 16 + 8, 0] as const;
      // Middle of a tile that a sloped side cuts may be outside.
      if (x >= 10) continue;
      expect(
        sampleLayers(built.layers, [...c, c[0] + 1, c[1] + 1, 3]).size,
        `${x},${y}`,
      ).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("no way to look inside", () => {
  // Inner corners, curved bows, hollow curves, wings.
  it.each(ALL)("%s has a roof over every place", (id) => {
    const { built, input } = ship(id);
    expect(layerErrors(built.layers)).toEqual([]);
    for (const { outline, z } of input.volumes) {
      const roofs = built.layers
          .filter(({ part }) => part === "roof.base")
          .map((layer) => ({ layer, ...layerBounds(layer) })),
        [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])],
        open: string[] = [];
      for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.5)
        for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
          const [u, v] = [x * 16, y * 16];
          if (
            holds(outline, x, y) &&
            !roofs.some(
              ({ layer, low, high }) =>
                u > low[0]! &&
                u < high[0]! &&
                v > low[1]! &&
                v < high[1]! &&
                layerHolds(layer, u, v, z[1] - 0.5),
            )
          )
            open.push(`${x},${y}`);
        }
      expect(open).toEqual([]);
    }
  });
  it.each(ALL)("%s has a floor in every place", (id) => {
    const { built, input } = ship(id, CUT),
      { outline } = input.volumes.find(({ rooms }) => rooms)!,
      floors = built.layers
        .filter(({ part }) => part === "floor.base")
        .map((layer) => ({ layer, ...layerBounds(layer) })),
      [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])],
      open: string[] = [];
    for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.5)
      for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
        const [u, v] = [x * 16, y * 16];
        if (
          holds(outline, x, y) &&
          !floors.some(
            ({ layer, low, high }) =>
              u > low[0]! &&
              u < high[0]! &&
              v > low[1]! &&
              v < high[1]! &&
              layerHolds(layer, u, v, 1.5),
          )
        )
          open.push(`${x},${y}`);
      }
    expect(open).toEqual([]);
  });
  it("has a piece over every outer door", () => {
    for (const id of ["fed.s.wren", "fed.l.bastion", "au.s.lumen"]) {
      const { built, input } = ship(id),
        doors = input.mounts.filter((m) => m.door).length;
      expect(doors).toBeGreaterThan(0);
      expect(
        built.layers.filter(({ part }) => part === "door.header"),
      ).toHaveLength(doors);
    }
  });
  it("runs a curve in strips that meet, a millimetre apart at most", () => {
    const { built, input } = ship("au.s.lumen"),
      edges = built.layers.filter(({ part }) => part === "roof.edge"),
      ends = edges.map((l) =>
        ([0, 1] as const).map((end) => {
          const t = (end ? l.to : l.from) + (l.mitre?.[end] ?? 0) * -2,
            c = Math.cos(l.frame.turn),
            s = Math.sin(l.frame.turn);
          return [
            l.frame.x * 16 + t * c + 2 * s,
            l.frame.y * 16 + t * s - 2 * c,
          ] as const;
        }),
      );
    // Every side of the hull has an edge; each starts where one ends.
    const hull = ends.slice(0, input.volumes[0]!.outline.length);
    expect(hull.length).toBeGreaterThan(20);
    hull.forEach(([, [x, y]], i) => {
      const [[u, v]] = hull[(i + 1) % hull.length]!;
      expect(Math.hypot(x - u, y - v)).toBeLessThan(0.016);
    });
  });
});

describe("hollow curves", () => {
  // A quarter circle cut out of a square of eight metres.
  const hollow = [
    [0, 0],
    [8, 0],
    ...Array.from({ length: 9 }, (_, i) => {
      const at = (i / 8) * (Math.PI / 2);
      return [8 - 6 * Math.sin(at), 8 - 6 * Math.cos(at)] as [number, number];
    }),
    [0, 8],
  ] as [number, number][];
  it("divides a hollow shape into rectangles that miss nothing", () => {
    const loops = insetOutline(hollow, 0),
      whole = loops.reduce((sum, loop) => sum + areaOf(loop), 0);
    let sum = 0;
    for (let x = 0; x < 8; x += 2)
      for (let y = 0; y < 8; y += 2)
        for (const part of partsIn(
          [
            [x * 16, y * 16],
            [x * 16 + 32, y * 16],
            [x * 16 + 32, y * 16 + 32],
            [x * 16, y * 16 + 32],
          ],
          loops,
        ))
          sum += areaOf(part);
    expect(sum / whole).toBeCloseTo(1, 2);
  });
  it("keeps the same distance to every side", () => {
    const [loop] = insetOutline(hollow, 7);
    for (const [x, y] of loop!) {
      const near = Math.min(
        ...hollow.map(([ax, ay], i) => {
          const [bx, by] = hollow[(i + 1) % hollow.length]!,
            [ux, uy] = [bx - ax, by - ay],
            t = Math.min(
              1,
              Math.max(
                0,
                ((x / 16 - ax) * ux + (y / 16 - ay) * uy) / (ux * ux + uy * uy),
              ),
            );
          return Math.hypot(x / 16 - ax - ux * t, y / 16 - ay - uy * t) * 16;
        }),
      );
      expect(near).toBeGreaterThan(6.9);
      expect(near).toBeLessThan(10);
    }
  });
});

describe("wall equipment", () => {
  it.each(["fed.s.wren", "fed.l.bastion"])(
    "gives every room of %s one piece, inside the depth of the wall",
    (id) => {
      const { built, input } = ship(id, CUT),
        rooms = built.walls
          .filter(({ key }) => built.equipment.has(key))
          .map(({ room }) => room);
      expect(new Set(rooms).size).toBe(rooms.length);
      expect([...rooms].sort()).toEqual(input.rooms.map((r) => r.id).sort());
      for (const { part, axis, to, points } of built.layers)
        if (part === "wall.equipment")
          expect(
            axis === "up" ? Math.max(...points.map((p) => p[1])) : to,
          ).toBeLessThan(3);
    },
  );
});

describe("walls and hull blocks", () => {
  it("fills every length without slivers", () => {
    for (let n = 14; n < 700; n++) {
      const walls = wallLengths(n);
      expect(walls.reduce((a, b) => a + b, 0)).toBe(n);
      expect(Math.min(...walls)).toBeGreaterThanOrEqual(10);
      const blocks = hullBlocks(n, `side:${n}`);
      expect(blocks.reduce((sum, { w }) => sum + w, 0)).toBe(n);
      if (n >= 24)
        expect(Math.min(...blocks.map(({ w }) => w))).toBeGreaterThanOrEqual(
          14,
        );
    }
  });
  it("never shows the same block twice in a row on a long hull", () => {
    for (let n = 160; n < 700; n += 16) {
      const blocks = hullBlocks(n, `long:${n}`);
      blocks.forEach(({ kind }, i) =>
        expect(kind).not.toBe(blocks[i - 1]?.kind),
      );
      expect(
        blocks.filter(({ kind }) => kind === "plate").length,
      ).toBeLessThanOrEqual(4);
    }
  });
});

describe("paint", () => {
  it.each(Object.keys(SHIP_THEMES) as ShipThemeId[])(
    "%s has a full set of colours, and names only parts that exist",
    (theme) => {
      const { hull, rooms, parts } = shipStructurePaint(theme),
        layers = [CUT, undefined].flatMap((cut) =>
          ["fed.m.crest", "fed.s.wren"].flatMap(
            (id) => ship(id, cut).built.layers,
          ),
        ),
        names = new Set(layers.map(({ part }) => part));
      for (const { slot } of layers)
        for (const colours of [hull, rooms]) {
          expect(colours[slot], slot).toHaveLength(3);
          for (const v of colours[slot]) {
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
          }
        }
      for (const name of Object.keys(parts))
        expect(names, name).toContain(name);
    },
  );
});
