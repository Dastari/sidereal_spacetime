import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FED_SENTINEL,
  PREFAB_SHIPS,
  prefabById,
  RETIRED_SHIPS,
  SHIP_PLANS,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { deriveInterior, PILOT_CHAIR } from "@sidereal/content/ship-prefab";
import {
  buildStructure,
  hullBlocks,
  structureLeaves,
  wallLengths,
  type BuiltStructure,
  type StructureInput,
} from "./build";
import { armourBays } from "./armour";
import { underGlass } from "./skylight";
import { stairsPieces, strutPieces } from "./landing";
import { withCockpit } from "./cockpit";
import { editVessel, PLAYER_PROFILE, type VesselCommand } from "../vessel-edit";
import { structureOfShip } from "./from-ship";
import {
  arcTile,
  polygonTiles,
  prefab,
  rectTiles,
  room,
  volume,
} from "@sidereal/content/prefabs/builders";
import { areaOf, holds, insetOutline, partsIn } from "./outline";
import {
  cellKey,
  endAt,
  layerBounds,
  layerErrors,
  layerHolds,
  sampleLayers,
  toPlan,
  type Pt2,
} from "./layers";

// The player's ships, and those that only others fly.
const ALL = [
  ...PREFAB_SHIPS.map(({ id }) => id),
  "fed.s.sentinel",
  "cw.s.patrol",
  "cw.m.cutter",
];
const catalog = defaultPrefabComponentCatalog(),
  CUT = 32,
  ship = (id: string, cut?: number) => {
    const doc = prefabById(id)!,
      input = structureOfShip(doc, catalog, 0, cut);
    return { doc, input, built: buildStructure(input) };
  };

/** Half metres inside an outline that no base of a floor or roof covers. */
function openPlaces(
  { volumes }: StructureInput,
  { layers }: BuiltStructure,
  part: string,
  z: number,
  { outline } = volumes.find(({ rooms }) => rooms)!,
) {
  const bases = layers
      .filter((layer) => layer.part === part)
      .map((layer) => ({ layer, ...layerBounds(layer) })),
    [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])],
    open: string[] = [];
  for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.5)
    for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
      const [u, v] = [x * 16, y * 16];
      if (
        holds(outline, x, y) &&
        !bases.some(
          ({ layer, low, high }) =>
            u > low[0]! &&
            u < high[0]! &&
            v > low[1]! &&
            v < high[1]! &&
            layerHolds(layer, u, v, z),
        )
      )
        open.push(`${x},${y}`);
    }
  return open;
}

describe("ship structure layers", () => {
  it("every ship lies on the lattice, inside and outside", () => {
    for (const id of ALL)
      for (const cut of [CUT, undefined])
        expect(layerErrors(ship(id, cut).built.layers), id).toEqual([]);
  });
  it("keeps the scenery behind sloping glass clear of the side airlock", () => {
    for (const id of [
      "fed.s.wren-plan",
      "fed.m.crest-plan",
      "cry.m.shard-plan",
      "cw.s.patrol-plan",
      "cw.m.cutter-plan",
    ]) {
      const { input, built } = ship(id);
      const hatch = input.mounts.find((m) => m.door)!;
      const jamb = (hatch.at[0] + hatch.cells[0] / 2) * 16;
      const cabin = built.layers.filter((l) =>
        ["nose.back", "nose.deck", "nose.line"].includes(l.part),
      );
      expect(cabin.length, id).toBeGreaterThan(2);
      for (const layer of cabin)
        expect(layerBounds(layer).low[0], id).toBeGreaterThanOrEqual(jamb);
    }
  });
  it("stands every tool locker of a roof on its plate", () => {
    let stand = 0;
    for (const id of new Set([...ALL, ...SHIP_PLANS.map((plan) => plan.id)])) {
      const { layers } = ship(id).built,
        plates = layers.filter(({ part }) => part === "roof.plate");
      for (const locker of layers.filter(({ part }) => part === "roof.bar")) {
        const { low, high } = layerBounds(locker);
        if (high[0]! - low[0]! !== 14 || high[1]! - low[1]! !== 7) continue;
        stand++;
        for (const x of [low[0]! + 0.1, high[0]! - 0.1])
          for (const y of [low[1]! + 0.1, high[1]! - 0.1])
            expect(
              plates.some((plate) => layerHolds(plate, x, y, low[2]! - 0.5)),
              `${id} at ${x / 16}, ${y / 16}`,
            ).toBe(true);
      }
    }
    expect(stand).toBeGreaterThan(20);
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
      // A post between rooms stands on a corner, not along a line.
      if (layer.run.startsWith("post:")) continue;
      const { a, b } = built.runs.get(layer.run)!,
        { low, high } = layerBounds(layer),
        k = a[0] === b[0] ? 0 : 1,
        line = a[k]! * 16;
      // Shelves and lamps hang over the floor, a hand further out.
      const most = /^wall\.(shelf|leaf|lamp)/.test(layer.part) ? 5 : 3;
      expect(low[k]!, layer.part).toBeGreaterThan(line - most);
      expect(high[k]!, layer.part).toBeLessThan(line + most);
      expect(high[2]!, layer.part).toBeLessThanOrEqual(input.wall);
      expect(layer.proud ?? [0], layer.part).toSatisfy((by: number[]) =>
        by.every((v) => Math.abs(v) < 0.5),
      );
    }
    // Its armour stands out by less than a metre.
    for (const layer of built.layers.filter(
      (l) => l.zone === "outside" && l.role === "plate",
    )) {
      if (/^hull\.(flank|keel|throat)$/.test(layer.part)) {
        // The lower hull reaches inwards only under the floor.
        for (const [across, up] of layer.points)
          if (up > 2) expect(across, layer.part).toBeLessThanOrEqual(0.05);
        continue;
      }
      const { low, high } = layerBounds(layer);
      expect(low[0]!, layer.part).toBeGreaterThan(-16);
      expect(high[0]!, layer.part).toBeLessThan(12 * 16 + 16);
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
  it("every ship has a roof over every place", () => {
    for (const id of ALL) {
      const { built, input } = ship(id);
      expect(layerErrors(built.layers), id).toEqual([]);
      for (const volume of withCockpit(input).volumes)
        expect(
          openPlaces(input, built, "deck.base", volume.z[1] - 0.5, {
            ...volume,
            // Slanted glass closes what lies before the edge of the roof.
            outline: volume.nose?.roof ?? volume.outline,
          }).filter(
            // A skylight: glass, with a room of its own below.
            (place) =>
              !underGlass(
                input.mounts,
                place.split(",").map(Number) as [number, number],
              ),
          ),
          id,
        ).toEqual([]);
    }
  });
  it("every ship has a floor in every place", () => {
    for (const id of ALL) {
      const { built, input } = ship(id, CUT);
      expect(openPlaces(input, built, "floor.base", 1.5), id).toEqual([]);
    }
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
    // Without its glass, which has an edge of its own.
    const { cockpit: _, ...input } = ship("au.s.lumen").input,
      built = buildStructure(input),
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

describe("a small station", () => {
  // No engines, no bow, nothing but an outline, three rooms and what is mounted.
  const station = (
    [x, y]: [number, number],
    [w, h]: [number, number],
    corner: number,
    wall: number,
    deck: number,
    cut?: number,
  ): StructureInput => {
    const [mx, my, x1, y1] = [x + w / 2, y + h / 2, x + w, y + h],
      outline: [number, number][] = corner
        ? [
            [x + corner, y],
            [x1 - corner, y],
            [x1, y + corner],
            [x1, y1 - corner],
            [x1 - corner, y1],
            [x + corner, y1],
            [x, y1 - corner],
            [x, y + corner],
          ]
        : [
            [x, y],
            [x1, y],
            [x1, y1],
            [x, y1],
          ],
      rooms: StructureInput["rooms"] = [
        { id: "a", works: false, rect: [x, y, mx, my] },
        { id: "b", works: true, rect: [mx, y, x1, my] },
        { id: "c", works: true, rect: [x, my, x1, y1] },
      ];
    return {
      id: "station.small",
      deck,
      floor: 3,
      wall: cut ?? wall,
      ...(cut !== undefined && { cut }),
      volumes: [
        { id: "main", outline, z: [0, wall + 4], rooms: true, glass: [] },
      ],
      rooms,
      floors: rooms.flatMap(({ id, rect: [a, b, c, d] }) =>
        Array.from({ length: (c - a) * (d - b) }, (_, i) => ({
          cell: [a + (i % (c - a)), b + Math.floor(i / (c - a))] as [
            number,
            number,
          ],
          room: id,
        })).filter(({ cell: [u, v] }) => holds(outline, u + 0.5, v + 0.5)),
      ),
      edges: [
        { a: [mx, y], b: [mx, my - 3], kind: "full", rooms: ["a", "b"] },
        { a: [mx, my - 1], b: [mx, my], kind: "full", rooms: ["a", "b"] },
        { a: [x, my], b: [mx - 3, my], kind: "full", rooms: ["c", "a"] },
        { a: [mx - 2, my], b: [mx, my], kind: "full", rooms: ["c", "a"] },
        { a: [mx, my], b: [x1, my], kind: "glazed", rooms: ["c", "b"] },
      ],
      doors: [
        { id: "wide", a: [mx, my - 3], b: [mx, my - 1], rooms: ["a", "b"] },
        { id: "one", a: [mx - 3, my], b: [mx - 2, my], rooms: ["c", "a"] },
      ],
      mounts: [
        { id: "dish", on: "roof", at: [mx - 1, my - 1], cells: [2, 2] },
        { id: "dock", on: "side", at: [mx, y], cells: [2, 1], door: true },
        { id: "arm", on: "side", at: [x1, my], cells: [2, 1], z: [20, 32] },
      ],
    };
  };
  const PLANS = [
    // As high as a room of a ship, and as high as a hall of a station.
    [[0, 0], [12, 12], 2, 37, 0],
    [[-30, 17], [12, 12], 0, 64, 1],
    [[5, -40], [8, 20], 2, 64, 2],
    [[0, 0], [24, 24], 4, 64, 0],
    [[0, 0], [14, 8], 1, 50, 0],
  ] as [[number, number], [number, number], number, number, number][];
  it("every station plan is closed and on the lattice", () => {
    for (const plan of PLANS) {
      for (const cut of [undefined, CUT]) {
        const input = station(...plan, cut),
          built = buildStructure(input);
        expect(layerErrors(built.layers)).toEqual([]);
        expect(
          cut
            ? openPlaces(input, built, "floor.base", 1.5)
            : openPlaces(input, built, "deck.base", plan[3] + 3.5),
        ).toEqual([]);
        // Armour and lockers stand up to 0.8 m over the roof.
        const highest = Math.max(
          ...built.layers.map((layer) => layerBounds(layer).high[2]!),
        );
        expect(highest).toBeLessThanOrEqual(cut ?? plan[3] + 17);
        expect(
          new Set(structureLeaves(input).layers.map(({ run }) => run)).size,
        ).toBeGreaterThanOrEqual(cut ? 3 : 1);
      }
    }
  });
  it("has a roof that is the same from every side", () => {
    const plates = buildStructure(
        station([0, 0], [12, 12], 2, 64, 0),
      ).layers.filter(
        ({ part, role }) => part.startsWith("roof.") && role === "plate",
      ),
      ends = (k: 0 | 1, far: boolean) =>
        plates
          .filter((layer) => {
            const { low, high } = layerBounds(layer),
              at = (low[k]! + high[k]!) / 32;
            return far ? at > 10 : at < 2;
          })
          .map(({ slot }) => slot);
    expect(plates.filter(({ slot }) => slot === "accent")).toHaveLength(2);
    for (const k of [0, 1] as const)
      for (const far of [false, true]) {
        expect(ends(k, far)).toContain("secondary");
        expect(ends(k, far)).not.toContain("primary");
      }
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

describe("coloured floors", () => {
  const fields = (id: string) => {
    const { built, input } = ship(id, CUT);
    return new Map(
      input.rooms.map((room) => [
        room,
        built.layers
          .filter((l) => l.part === "floor.field" && l.zone === room.id)
          .map(layerBounds),
      ]),
    );
  };
  it("every ship wears its colour in large rooms and long halls", () => {
    for (const id of ALL) {
      for (const [{ rect, finish }, plates] of fields(id)) {
        // Carpets and small tiles are a colour of their own.
        if (finish?.floor === "carpet" || finish?.floor === "tile") {
          expect(plates, id).toHaveLength(0);
          continue;
        }
        const [w, d] = [rect[2] - rect[0], rect[3] - rect[1]],
          large = Math.min(w, d) >= 4 && w * d >= 24;
        expect(plates.length > 0, id).toBe(large || Math.max(w, d) >= 10);
        // A light border along the walls.
        if (large)
          for (const { low, high } of plates) {
            expect(low[0]!).toBeGreaterThanOrEqual(rect[0] * 16 + 15.9);
            expect(low[1]!).toBeGreaterThanOrEqual(rect[1] * 16 + 15.9);
            expect(high[0]!).toBeLessThanOrEqual(rect[2] * 16 - 15.9);
            expect(high[1]!).toBeLessThanOrEqual(rect[3] * 16 - 15.9);
          }
      }
    }
  });
  it("leaves light ways across a very large hold", () => {
    const [{ rect }, plates] = [...fields("fed.l.albatross-fleet")].find(
        ([{ rect: r }]) => r[2] - r[0] === 20,
      )!,
      free = Array.from({ length: 18 }, (_, i) => rect[0] + 1 + i).filter(
        (x) =>
          !plates.some(
            ({ low, high }) => low[0]! < x * 16 + 8 && high[0]! > x * 16 + 8,
          ),
      );
    expect(free).toHaveLength(2);
  });
});

it("marks the doors that must be kept clear, and lays no mark under what stands there", () => {
  for (const { id } of SHIP_PLANS) {
    const input = structureOfShip(prefabById(id)!, catalog, 0, 32),
      marks = buildStructure(input).layers.filter(({ part }) =>
        /^floor\.(mark|band)$/.test(part),
      ),
      use = (room: string | null) =>
        input.rooms.find((r) => r.id === room)?.use;
    // Every lock with a door to space warns on its floor.
    for (const { rooms } of input.doors) {
      const lock =
        rooms.includes(null) && rooms.find((r) => use(r) === "airlock");
      if (lock)
        expect(
          marks.some((m) => m.part === "floor.band" && m.zone === lock),
          `${id} ${lock}`,
        ).toBe(true);
    }
    // Goods hide what lies below them.
    for (const room of input.rooms) {
      const bars = marks.filter(
        ({ zone, part, points }) =>
          zone === room.id &&
          part === "floor.mark" &&
          points.length === 4 &&
          Math.min(
            Math.abs(points[0]![0] - points[2]![0]),
            Math.abs(points[0]![1] - points[2]![1]),
          ) < 1.7,
      );
      for (const [x0, y0, x1, y1] of input.grids ?? [])
        for (const { points } of bars)
          for (const [x, y] of points)
            expect(
              x > x0 * 16 && x < x1 * 16 && y > y0 * 16 && y < y1 * 16,
              `${id} ${room.id}`,
            ).toBe(false);
    }
  }
});

describe("wall equipment", () => {
  it("dresses the walls of every room without blocking clearance", () => {
    for (const id of ["fed.s.wren", "fed.l.bastion"]) {
      const { built, input } = ship(id, CUT),
        rooms = built.walls
          .filter(({ key }) => built.equipment.has(key))
          .map(({ room }) => room);
      expect([...new Set(rooms)].sort(), id).toEqual(
        input.rooms.map((r) => r.id).sort(),
      );
      // Boards and lamps stand out by a hand, desks under a window by two.
      for (const { part, axis, to, points } of built.layers)
        if (/^wall\.(shelf|leaf|lamp)/.test(part))
          expect(
            axis === "across" ? to : Math.max(...points.map((p) => p[1])),
            part,
          ).toBeLessThanOrEqual(7);
      for (const { part, axis, to, points } of built.layers)
        if (part === "wall.equipment")
          expect(
            axis === "up" ? Math.max(...points.map((p) => p[1])) : to,
          ).toBeLessThan(3);
    }
  });
});

describe("walls and hull blocks", () => {
  it("fills every length without slivers", () => {
    for (let n = 14; n < 700; n++) {
      const walls = wallLengths(n);
      expect(walls.reduce((a, b) => a + b, 0)).toBe(n);
      expect(Math.min(...walls)).toBeGreaterThanOrEqual(10);
      // Where people work the lamps stand between the plates.
      const works = wallLengths(n, true);
      expect(works.reduce((a, b) => a + b, 0)).toBe(n);
      if (n % 16) expect(Math.min(...works)).toBeGreaterThanOrEqual(10);
      if (n > 25 && n % 16) expect(works.length).toBeGreaterThan(1);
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
  it("every theme has a full set of colours and names only existing parts", () => {
    const layers = [CUT, undefined]
        .flatMap((cut) =>
          ["fed.m.crest", "fed.s.wren", "fed.m.wayfarer-plan"].flatMap(
            (id) => ship(id, cut).built.layers,
          ),
        )
        .concat(
          [...strutPieces("M"), ...stairsPieces(false)].flatMap(
            (piece) => piece.layers,
          ),
        ),
      names = new Set(layers.map(({ part }) => part)),
      slots = new Set(layers.map(({ slot }) => slot));
    for (const theme of Object.keys(SHIP_THEMES) as ShipThemeId[]) {
      const { hull, rooms, parts } = shipStructurePaint(theme);
      for (const slot of slots)
        for (const colours of [hull, rooms]) {
          expect(colours[slot], `${theme}:${slot}`).toHaveLength(3);
          for (const v of colours[slot]) {
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
          }
        }
      for (const name of Object.keys(parts))
        expect(names, `${theme}:${name}`).toContain(name);
    }
  });
});

describe("boards on the sides", () => {
  const ids = ["fed.m.wayfarer-plan", "au.s.lumen-plan", "rj.m.marauder-plan"];
  it("every representative ship has boards large enough to read", () => {
    for (const id of ids) {
      const { names } = buildStructure(
          structureOfShip(prefabById(id)!, defaultPrefabComponentCatalog(), 0),
        ),
        count = (what: string) => names.filter((n) => n.what === what).length;
      expect(count("name"), id).toBeGreaterThan(0);
      expect(count("slogan"), id).toBeLessThanOrEqual(2);
      for (const { w, h } of names) expect(Math.min(w, h)).toBeGreaterThan(0.2);
    }
  });
  it("every ship carries emblem and number on both sides, between all its lamps, doors and nozzles (#1876)", () => {
    const catalog = defaultPrefabComponentCatalog(),
      missing: string[] = [];
    for (const doc of [prefabById("fed.s.wren-plan")!, ...SHIP_PLANS]) {
      const input = structureOfShip(doc, catalog, 0),
        { names } = buildStructure(input);
      for (const [side, y] of [
        ["port", 1],
        ["starboard", -1],
      ] as const) {
        const has = (what: string) =>
          names.some(
            (n) => n.what === what && !n.flat && -Math.cos(n.turn) * y > 0.5,
          );
        // Shuttles and fighters have room for the number only.
        if (!has("number") || (!input.small && !has("emblem")))
          missing.push(`${doc.id} ${side}`);
      }
    }
    // Between the nozzles and the door of this shuttle no plate has room.
    expect(missing).toEqual(["rj.s.shuttle-plan starboard"]);
  });
  it("bolts yellow plates on the raiders only, never under a name", () => {
    const layers = (id: string) =>
        buildStructure(
          structureOfShip(prefabById(id)!, defaultPrefabComponentCatalog(), 0),
        ).layers,
      patches = (id: string) =>
        layers(id).filter(
          ({ part, slot }) =>
            /^hull\.(plate|flank)$/.test(part) && slot === "trim",
        );
    expect(patches("rj.m.marauder-plan").length).toBeGreaterThan(
      patches("fed.m.wayfarer-plan").length,
    );
    expect(
      patches("rj.m.marauder-plan").every(({ skin }) => skin !== "plain"),
    ).toBe(true);
  });
});
it("keeps the lit desks behind the front glass of a ship with a pilot chair", () => {
  // From outside nothing else stands there: the real chair and desks are drawn with the deck open.
  for (const id of ["fed.s.wren-plan", "cry.m.shard-plan", "au.s.lumen-plan"]) {
    const doc = prefabById(id)!;
    expect(doc.fixtures!.map(({ design }) => design)).toContain(PILOT_CHAIR);
    const parts = buildStructure(structureOfShip(doc, catalog, 0)).layers.map(
      ({ part }) => part,
    );
    expect(parts, id).toContain("nose.desk");
    expect(parts, id).toContain("nose.line");
  }
});
describe("a ship in a hangar", () => {
  const { pieces } = JSON.parse(
      readFileSync(
        new URL(
          "../../../../scripts/art_library/station_kit/pieces.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { pieces: { id: string; bounds: [number[], number[]] }[] },
    mouth = pieces.find(({ id }) => id === "dock.mouth.beam.4")!.bounds[0][2]!,
    /** Lowest and highest point of the hull, metres from the dock's deck: a ship
     * in its berth stands with its own deck at that height. */
    spans = new Map<string, readonly [number, number]>(),
    span = (id: string) => {
      const known = spans.get(id);
      if (known) return known;
      const z = ship(id).built.layers.flatMap((layer) => {
        const { low, high } = layerBounds(layer);
        return [low[2]!, high[2]!];
      });
      const found = [Math.min(...z) / 16, Math.max(...z) / 16] as const;
      spans.set(id, found);
      return found;
    };
  it("every ship passes under the beam of the mouth with its roof", () => {
    for (const id of ALL) expect(span(id)[1], id).toBeLessThan(mouth);
  });
});

it("fills the places between the rooms and the hull, and nowhere else", () => {
  for (const id of [
    "fed.m.wayfarer-plan",
    "fed.m.heron-plan",
    "fed.l.albatross-plan",
  ]) {
    const { input, built } = ship(id, CUT),
      rooms = new Set(input.floors.map(({ cell }) => cell.join())),
      inside = built.layers.filter(({ part }) => part.startsWith("hollow."));
    for (const part of ["hollow.pipe", "hollow.frame", "hollow.machine"])
      expect(
        inside.some((l) => l.part === part),
        `${id} ${part}`,
      ).toBe(true);
    for (const layer of inside) {
      const { low, high } = layerBounds(layer);
      // Under the edge of the walls, so that nothing stands up out of the open ship.
      expect(high[2]!, id).toBeLessThan(input.wall - 2);
      const middle = [0, 1].map((k) => Math.floor((low[k]! + high[k]!) / 32));
      expect(rooms.has(middle.join()), `${id} ${layer.part} ${middle}`).toBe(
        false,
      );
    }
  }
});

it("leaves the floor of a hull that somebody has just begun free for rooms", () => {
  const doc = prefabById("fed.m.wayfarer-plan")!,
    begun = structureOfShip(
      { ...doc, rooms: [], mounts: [], fixtures: [] },
      catalog,
      0,
      CUT,
    ),
    parts = buildStructure(begun).layers.map(({ part }) => part);
  expect(parts).toContain("hollow.pipe");
  expect(parts).not.toContain("hollow.machine");
});

it("fills the hull of each faction in its own way", () => {
  // No ready-made ship but the Federation's has such places; one that players build can.
  const doc = prefabById("fed.m.wayfarer-plan")!,
    parts = (theme: ShipThemeId) => {
      const { layers } = buildStructure(
        structureOfShip({ ...doc, theme }, catalog, 0, CUT),
      );
      expect(layerErrors(layers), theme).toEqual([]);
      return new Set(
        layers.map(({ part }) => part).filter((p) => p.startsWith("hollow.")),
      );
    };
  expect(parts("riftjack")).toContain("hollow.patch");
  expect(parts("industrial")).toContain("hollow.ring");
  const clean = parts("aurelian");
  expect(clean).toContain("hollow.cover");
  expect(clean).not.toContain("hollow.pipe");
  expect(parts("federation")).toEqual(
    new Set(["hollow.pipe", "hollow.frame", "hollow.machine"]),
  );
});

it("hangs no light in the air before the teeth when the deck is open", () => {
  const count = (part: string, cut?: number) =>
    ship("rj.l.maw-plan", cut).built.layers.filter((l) => l.part === part)
      .length;
  expect(count("horn.tooth", CUT)).toBe(count("horn.tooth"));
  expect(count("horn.line", CUT)).toBeLessThan(count("horn.line"));
});

it("joins small bays on a long side to great slabs, and never leaves a gap", () => {
  for (const length of [101, 173, 239, 429])
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const of = (great: boolean) =>
          armourBays(length, seed, { cargo: length > 160, sign: false, great }),
        [small, large] = [of(false), of(true)],
        sum = (bays: typeof small) => bays.reduce((s, { w }) => s + w, 0),
        slabs = large.filter(({ kind }) => kind === "slab");
      expect(sum(large)).toBe(sum(small));
      expect(slabs.length, `${length} ${seed}`).toBeGreaterThan(0);
      for (const { w } of slabs) expect(w).toBeGreaterThan(80);
      large.forEach(({ kind }, i) => {
        if (kind === "slab") expect(large[i + 1]?.kind).not.toBe("slab");
      });
    }
});

it("puts a single small engine between blocks of armour, and leaves its way out free", () => {
  for (const id of [
    "ind.s.shuttle-plan",
    "cry.s.shuttle-plan",
    "au.s.shuttle-plan",
  ]) {
    const { input, built } = ship(id),
      { at, z } = input.mounts.find(({ engine }) => engine)!,
      [y, middle] = [at[1] * 16, (z![0] + z![1]) / 2],
      /** How far something stands out behind the stern there, texels. */
      out = (y: number, z: number) => {
        let far = 0;
        for (let d = 1; d < 30; d++)
          if (built.layers.some((l) => layerHolds(l, at[0] * 16 - d, y, z)))
            far = d;
        return far;
      };
    for (const side of [-15, 15])
      expect(out(y + side, middle), `${id} beside`).toBeGreaterThan(12);
    expect(out(y, middle), `${id} behind`).toBeLessThan(6);
  }
});

// Changed on purpose since release 40: fed.s.petrel-fleet (slits in its curved bow), and on every ship the
// blocks of the roof edge at corners, which end equally high now (#1021).
// Changed on purpose after release 44 (#509): armour on engine pods (the Kestrel, the first Marauder and Maw),
// a house round a single small engine (three shuttles), dark steel feet with stripes on miners.
// Again (#509): great slabs on sides of 18 m and more (Albatross, Maw, Crest), white corners and squares on
// the larger Watch ships, a golden line at the foot of Aurelian armour.
// Doors of the struts and of the stairs in the lower hull of the ships in `ship-landing.ts`.
// Armour round the drone bays on the roofs of Mule, Albatross and Bastion (#1241).
// Every plan: frames of the front lights and the spot light (#1717).
// Crest, Bastion and Cutter: glass and a lit room in its skylight (#2528).
// The plates under the large number on the left fin of the Watch ships lie flat (#1652).
// Cockpit scenery stops short of the side hatch on Wren, Crest, Shard, Patrol and Cutter (#3196).
// Shield emitters on the roofs of Crest, Long Watch, Mule, Marauder and Albatross (#1881).
it("keeps the layers of the approved ship plans as they are", () => {
  const expected: Record<string, string> = {
    "fed.s.wren-plan": "4b2f7dca45c04ecd",
    "fed.m.crest": "0e533b8c5cd73234",
    "fed.l.bastion": "9bb4d1c9f4f90614",
    "rj.s.jackal": "3c3b943148c0aff5",
    "rj.m.marauder": "b71a7675c453efd1",
    "rj.l.maw": "e166a641b8e25eae",
    "au.s.lumen": "7d1ca8bb81934040",
    "au.m.crescent": "a67416430c505341",
    "au.l.cathedral": "ca5635e026bc7d7e",
    "ind.m.mule": "18f6a29102856b40",
    "cry.m.shard": "778168e0e3f163cc",
    "fed.m.wayfarer": "1d645f95fb1a3958",
    "fed.s.petrel-fleet": "2b985544505cce8a",
    "fed.m.heron-fleet": "d8c2294de9479772",
    "fed.l.kestrel-fleet": "098cff3e33f99225",
    "fed.l.albatross-fleet": "26b9a02ae5de9148",
    "fed.m.wayfarer-plan": "f1cbd5a16c291448",
    "fed.s.petrel-plan": "7f64c2ac3a10a17c",
    "fed.m.crest-plan": "9c4e1ab670929047",
    "fed.l.kestrel-plan": "6a3508c068d51a2f",
    "fed.l.bastion-plan": "89809b52cc5947f5",
    "au.s.lumen-plan": "74b766edef289283",
    "au.m.crescent-plan": "6cdd73f128f50016",
    "au.l.cathedral-plan": "f028628eb6ef1e71",
    "ind.m.mule-plan": "bb5383d441efa5f1",
    "cry.m.shard-plan": "b5bffe120c9b4502",
    "rj.m.marauder-plan": "622bf14654b6b122",
    "fed.m.heron-plan": "555d0d0a5892b06b",
    "fed.l.albatross-plan": "7542b76b0f28d889",
    "rj.l.maw-plan": "fe47d3f5d555217f",
    "rj.s.jackal-plan": "dc3ed3eb106bc60b",
    "cw.s.patrol-plan": "192ca00d580cc394",
    "cw.m.cutter-plan": "97cb7d9735033586",
    "fed.s.shuttle-plan": "e7f6983d1ead569b",
    "au.s.shuttle-plan": "d5f9a6030ab15998",
    "rj.s.shuttle-plan": "10a3c55f50aa2f7b",
    "cw.s.shuttle-plan": "4e30d700d507c861",
    "ind.s.shuttle-plan": "f532f18a32194d22",
    "cry.s.shuttle-plan": "480292f67cb225e1",
    "cw.s.patrol": "c19e17e5271981b2",
    "cw.m.cutter": "a12ca9ecbfb713d4",
    "fed.s.sentinel": "4734c6bf997d657e",
    "fed.s.wren": "1cbfcd51c46d70c4",
    "fed.xs.fighter-plan": "1dad30009fd4bd72",
    "rj.xs.fighter-plan": "eda7299123d00913",
    "au.xs.fighter-plan": "ac41470448bc3627",
    "cw.xs.fighter-plan": "e43dcdc314fda272",
    "ind.xs.fighter-plan": "40e3c57cbd47769b",
    "cry.xs.fighter-plan": "413548083494becf",
  };
  const seen = new Set<string>();
  const all = [
    ...PREFAB_SHIPS,
    ...SHIP_PLANS,
    ...WATCH_SHIPS,
    FED_SENTINEL,
    ...RETIRED_SHIPS,
  ].filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
  expect(all.map((p) => p.id).sort()).toEqual(Object.keys(expected).sort());
  for (const p of all) {
    const built = buildStructure(structureOfShip(p, catalog, 0, undefined));
    const hash = createHash("sha256")
      .update(JSON.stringify(built.layers))
      .digest("hex")
      .slice(0, 16);
    expect(hash, p.id).toBe(expected[p.id]);
  }
});

it("builds all 8 slope and convex arc hull tiles cleanly with zero layer errors (#940)", () => {
  const cases: { id: string; cmds: VesselCommand[] }[] = [
    {
      id: "fed.s.wren-plan",
      cmds: [
        { do: "remove", id: "front-light-p" },
        { do: "remove", id: "front-light-s" },
        {
          do: "hull-add",
          cell: [5, 4],
          shape: "arc2",
          rot: 1,
          reflected: false,
        },
        {
          do: "hull-add",
          cell: [7, 4],
          shape: "slope2",
          rot: 0,
          reflected: false,
        },
        {
          do: "hull-add",
          cell: [5, -6],
          shape: "arc2",
          rot: 2,
          reflected: false,
        },
      ],
    },
    {
      id: "ind.m.mule-plan",
      cmds: [
        {
          do: "hull-add",
          cell: [13, 5],
          shape: "arc3",
          rot: 0,
          reflected: false,
        },
        {
          do: "hull-add",
          cell: [17, 5],
          shape: "slope3",
          rot: 0,
          reflected: false,
        },
        {
          do: "hull-add",
          cell: [2, -8],
          shape: "arc3",
          rot: 2,
          reflected: false,
        },
        {
          do: "hull-add",
          cell: [17, -6],
          shape: "slope2",
          rot: 2,
          reflected: true,
        },
      ],
    },
    ...(
      [
        "slope1",
        "slope2",
        "slope3",
        "slope4",
        "arc1",
        "arc2",
        "arc3",
        "arc4",
      ] as const
    ).map((shape) => ({
      id: "fed.l.albatross-plan",
      cmds: [
        {
          do: "hull-add",
          cell: [30, 8],
          shape,
          rot: 0,
          reflected: false,
        } satisfies VesselCommand,
      ],
    })),
  ];
  for (const { id, cmds } of cases) {
    let doc = prefabById(id)!;
    for (const cmd of cmds) {
      const res = editVessel(doc, [cmd], { catalog, profile: PLAYER_PROFILE });
      expect(res.ok, `${id} ${JSON.stringify(cmd)}`).toBe(true);
      if (!res.ok) throw new Error(`${id} failed`);
      doc = res.document;
    }
    for (const cut of [undefined, CUT] as const) {
      const built = buildStructure(structureOfShip(doc, catalog, 0, cut));
      expect(layerErrors(built.layers), `${id} cut=${cut}`).toEqual([]);
    }
  }
});

/** Outlines that players can draw (#1021): corners, notches, slopes, curves. */
const OUTLINES: Record<string, [number, number][]> = {
  box: [
    [0, 0],
    [10, 0],
    [10, 6],
    [0, 6],
  ],
  smallest: [
    [0, 0],
    [3, 0],
    [3, 3],
    [0, 3],
  ],
  strip: [
    [0, 0],
    [12, 0],
    [12, 2],
    [0, 2],
  ],
  angle: [
    [0, 0],
    [12, 0],
    [12, 5],
    [5, 5],
    [5, 10],
    [0, 10],
  ],
  notch: [
    [0, 0],
    [12, 0],
    [12, 6],
    [7, 6],
    [7, 5],
    [6, 5],
    [6, 6],
    [0, 6],
  ],
  slot: [
    [0, 0],
    [12, 0],
    [12, 8],
    [7, 8],
    [7, 5],
    [6, 5],
    [6, 8],
    [0, 8],
  ],
  bay: [
    [0, 0],
    [12, 0],
    [12, 8],
    [8, 8],
    [8, 5],
    [5, 5],
    [5, 8],
    [0, 8],
  ],
  fork: [
    [0, 0],
    [12, 0],
    [12, 3],
    [4, 3],
    [4, 7],
    [12, 7],
    [12, 10],
    [0, 10],
  ],
  cross: [
    [4, 0],
    [8, 0],
    [8, 4],
    [12, 4],
    [12, 8],
    [8, 8],
    [8, 12],
    [4, 12],
    [4, 8],
    [0, 8],
    [0, 4],
    [4, 4],
  ],
  stairs: [
    [0, 0],
    [12, 0],
    [12, 4],
    [11, 4],
    [11, 5],
    [10, 5],
    [10, 6],
    [9, 6],
    [9, 7],
    [8, 7],
    [8, 8],
    [0, 8],
  ],
  slopes: [
    [0, 0],
    [8, 0],
    [12, 4],
    [12, 8],
    [8, 12],
    [0, 12],
  ],
  needle: [
    [0, 0],
    [6, 0],
    [12, 3],
    [6, 6],
    [0, 6],
  ],
  "cut corners": [
    [0, 1],
    [1, 0],
    [9, 0],
    [10, 1],
    [10, 5],
    [9, 6],
    [1, 6],
    [0, 5],
  ],
  "round bow": [],
  "hollow bow": [],
  tail: [
    [0, 0],
    [10, 0],
    [10, 3],
    [14, 3],
    [14, 4],
    [10, 4],
    [10, 7],
    [0, 7],
  ],
};
describe("hulls that players draw", () => {
  const bow = (hollow: boolean) => [
      ...rectTiles(0, 0, 8, 8),
      arcTile(8, 0, 4, hollow ? "ne" : "se", hollow),
      arcTile(8, 4, 4, hollow ? "se" : "ne", hollow),
    ],
    drawn = Object.entries(OUTLINES).map(([name, corners]) => {
      const input = structureOfShip(
        prefab({
          id: `test.${name.replace(" ", "-")}`,
          name: "Outline",
          description: "",
          faction: "Federation",
          theme: "federation",
          sizeClass: "S",
          role: "Test",
          volumes: [
            volume(
              "hull",
              "hull",
              "deck",
              corners.length ? polygonTiles(corners) : bow(name[0] === "h"),
            ),
          ],
          rooms: [room("a", "Room", "bridge", [0, 0, 12, 12])],
          mounts: [],
          armed: [],
          markings: { name: "ODD", number: "OC-1", emblem: "planet" },
        } as unknown as Parameters<typeof prefab>[0]),
        catalog,
      );
      return { name, input, ...buildStructure(input) };
    });
  it("keeps the roof behind a cockpit on every outline, also where the glass ends at a step of 1 m", () => {
    for (const { name, input } of drawn)
      expect(
        buildStructure({ ...input, cockpit: "canopy" }).layers.filter(
          ({ part }) => /^roof\.(plate|slab|field)$/.test(part),
        ).length,
        name,
      ).toBeGreaterThan(1);
  });
  it("keeps the lower hull under the ship, also in the thin tip beside a hollow curve", () => {
    const away = ([x, y]: Pt2, outline: readonly Pt2[]) =>
      holds(outline, x, y)
        ? 0
        : Math.min(
            ...outline.map(([ax, ay], i) => {
              const [bx, by] = outline[(i + 1) % outline.length]!,
                [dx, dy] = [bx - ax, by - ay],
                t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy),
                k = Math.max(0, Math.min(1, t));
              return Math.hypot(x - ax - k * dx, y - ay - k * dy);
            }),
          );
    for (const { name, input, layers } of drawn)
      for (const layer of layers) {
        if (!/^hull\.(keel|throat)$/.test(layer.part)) continue;
        for (const p of layer.points)
          for (const end of [0, 1] as const)
            expect(
              away(
                toPlan(layer.frame, endAt(layer, end, p), p[0]),
                input.volumes[0]!.outline,
              ),
              `${name} ${layer.part}`,
            ).toBeLessThan(0.3);
      }
  });
  it("ends the roof edge equally high on both sides of a corner", () => {
    for (const { name, input, layers } of drawn) {
      const ends = layers
        .filter(({ part, axis }) => part === "roof.rim" && axis === "along")
        .flatMap((layer) => {
          const high = Math.max(...layer.points.map((p) => p[1]));
          return [layer.from, layer.to].map((along, end) => ({
            at: toPlan(layer.frame, along, 0),
            high,
            meets: Boolean(layer.mitre?.[end]),
          }));
        });
      for (const [x, y] of input.volumes[0]!.outline) {
        const tops = ends
          .filter(
            ({ at, meets }) => meets && Math.hypot(at[0] - x, at[1] - y) < 0.04,
          )
          .map(({ high }) => high);
        if (tops.length > 1)
          expect(
            Math.max(...tops) - Math.min(...tops),
            `${name} ${x},${y}`,
          ).toBeLessThan(1.2);
      }
    }
  });
});

it("adding a hull tile keeps existing red accent panels, roof paint, and ship name untouched", () => {
  const plan = prefabById("fed.s.wren-plan")!,
    // Without the lamp on the wall that the tile covers.
    wren = {
      ...plan,
      mounts: plan.mounts.filter((m) => m.id !== "front-light-p"),
    };
  const before = buildStructure(structureOfShip(wren, catalog, 0));
  const edited = editVessel(wren, [{ do: "hull-add", cell: [6, 4] }], {
    catalog,
    profile: PLAYER_PROFILE,
  });
  expect(edited.ok).toBe(true);
  if (!edited.ok) return;
  const after = buildStructure(structureOfShip(edited.document, catalog, 0));

  const accentTileSet = (b: BuiltStructure) => {
    const cells = new Set<string>();
    for (const l of b.layers) {
      if (l.part !== "roof.plate" || l.slot !== "accent") continue;
      const { low, high } = layerBounds(l);
      for (let x = Math.floor(low[0]! / 16); x < Math.ceil(high[0]! / 16); x++)
        for (
          let y = Math.floor(low[1]! / 16);
          y < Math.ceil(high[1]! / 16);
          y++
        )
          cells.add(`${x},${y}`);
    }
    return [...cells].sort();
  };
  const roofNames = (b: BuiltStructure) =>
    b.names.filter((n) => n.what === "name");
  const roofEmblems = (b: BuiltStructure) =>
    b.names.filter((n) => n.what === "emblem" && n.flat);

  expect(accentTileSet(before).length).toBeGreaterThan(0);
  expect(accentTileSet(after)).toEqual(accentTileSet(before));
  expect(roofNames(before).length).toBeGreaterThan(0);
  expect(roofNames(after)).toEqual(roofNames(before));
  expect(roofEmblems(before).length).toBeGreaterThan(0);
  expect(roofEmblems(after)).toEqual(roofEmblems(before));
});

it("a hull that got wider on one side keeps every layer of all its other sides", () => {
  for (const [id, x, y] of [
    ["fed.m.crest-plan", 12, 5],
    ["rj.s.jackal-plan", 7, 4],
    ["fed.m.wayfarer-plan", 6, 6],
  ] as const) {
    const plan = prefabById(id)!,
      edited = editVessel(
        plan,
        [0, 1].flatMap((k) =>
          [0, 1].map((j) => ({
            do: "hull-add" as const,
            cell: [x + j, y + k] as [number, number],
          })),
        ),
        { catalog, profile: PLAYER_PROFILE },
      );
    if (!edited.ok) throw new Error(id);
    const [before, after] = [plan, edited.document].map((doc) =>
        buildStructure(structureOfShip(doc, catalog)).layers.flatMap((l) => {
          // Sides that look to port are the ones built on.
          const looks = Math.cos(l.frame.turn),
            round = (v: number) => Math.round(v * 1e4) / 1e4;
          return looks > -0.5 &&
            Math.hypot(l.frame.x, l.frame.y) > 0 &&
            /^(hull|roof)\./.test(l.part)
            ? [
                JSON.stringify(
                  [l.part, l.slot, l.frame, l.from, l.to, l.points],
                  (_, v) => (typeof v === "number" ? round(v) : v),
                ),
              ]
            : [];
        }),
      ),
      kept = new Set(after);
    expect(before!.length, id).toBeGreaterThan(80);
    expect(
      before!.filter((l) => !kept.has(l)),
      id,
    ).toEqual([]);
  }
});

it("gives a gun platform a buttress on each slanted side, and no ship one", () => {
  const built = (id: string) =>
      buildStructure(structureOfShip(prefabById(id)!, catalog)),
    forts = (id: string) =>
      built(id).layers.filter(({ part }) => part.startsWith("fort."));
  const platform = forts("fed.s.sentinel"),
    ways = (part: string) =>
      platform
        .filter((l) => l.part === part)
        .map(
          ({ frame }) => Math.round((frame.turn * 180) / Math.PI + 360) % 360,
        )
        .sort((a, b) => a - b);
  expect(ways("fort.shield")).toEqual([45, 135, 225, 315]);
  // Its thrusters are on the other two sides.
  expect(new Set(ways("fort.hoist"))).toEqual(new Set([90, 270]));
  expect(forts("fed.s.wren-plan")).toEqual([]);
  // The name stands whole between the cheeks of each, and on no side behind them.
  const written = built("fed.s.sentinel").names.filter(
    ({ what, flat }) => what === "name" && !flat,
  );
  expect(
    written
      .map(({ turn }) => Math.round((turn * 180) / Math.PI + 360) % 360)
      .sort((a, b) => a - b),
  ).toEqual([45, 135, 225, 315]);
  for (const { w } of written) expect(w).toBeLessThan(2);
});

it("shows a lit room under a skylight and no roof over it, and changes no ship without one (#2528)", () => {
  const catalog = defaultPrefabComponentCatalog(),
    plain = prefabById("fed.m.wayfarer-plan")!,
    ship = {
      ...plain,
      skylights: [
        {
          id: "sky",
          at: [16, 2] as [number, number],
          size: [3, 2] as [number, number],
        },
      ],
    },
    seen = buildStructure(structureOfShip(ship, catalog)).layers,
    under = (l: (typeof seen)[number]) =>
      l.axis === "up" &&
      l.frame.turn === 0 &&
      holds(l.points, 17.5 * 16, 3 * 16);
  expect(seen.filter((l) => l.part === "sky.pane")).toHaveLength(1);
  expect(seen.some((l) => l.part === "sky.line" && l.role === "light")).toBe(
    true,
  );
  // Nothing solid between the glass and the floor of the room.
  const pane = seen.find((l) => l.part === "sky.pane")!;
  expect(
    seen.filter((l) => under(l) && l.slot === "dark" && l.to <= pane.from),
  ).toEqual([]);
  expect(
    buildStructure(structureOfShip(plain, catalog)).layers.some((l) =>
      l.part.startsWith("sky."),
    ),
  ).toBe(false);
  // Walls that are cut low are for walking: there the real room is drawn.
  expect(
    buildStructure(structureOfShip(ship, catalog, 0, 32)).layers.some((l) =>
      l.part.startsWith("sky."),
    ),
  ).toBe(false);
});
