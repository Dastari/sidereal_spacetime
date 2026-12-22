import { stationFloor } from "@sidereal/sim/station-floor-signs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  stationFixtureSize,
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import {
  createStationGeometry,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_ROWS,
} from "../station/geometry";
import {
  stationFurnitureIsNear,
  stationFurnitureSquares,
  type StationFurnitureItem,
} from "../station/furniture";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import {
  STATION_FURNISH_PAINTS,
  stationCratePaint,
  stationFurnishDress,
  stationFurnishFixtures,
  stationFurnishPaintSets,
  stationFurnishRow,
  stationFurnishSmall,
} from "./furnish";

const folder = new URL(
  "../../../../assets/runtime/station/furnish-r001/",
  import.meta.url,
);
const kit = createStationKit(
  readdirSync(folder)
    .filter((name) => name.endsWith(".glb"))
    .flatMap((name) => {
      const file = readFileSync(new URL(name, folder));
      return readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      );
    }),
  stationFurnishRow,
);
const draw = stationFurnishDress(kit);
const dress = (room: string, lod: 0 | 1) => {
  const solid = createStationGeometry(0),
    clear = createStationGeometry(0);
  for (const row of KEYSTONE_FURNISH.rooms[room]!)
    draw(solid, clear, { row, far: lod === 1 });
  return solid.triangles + clear.triangles;
};

describe("station furniture", () => {
  it("belongs to the plan that ships with the game", () => {
    expect(existsSync(folder)).toBe(true);
    expect(KEYSTONE_FURNISH.plan).toBe(KEYSTONE_PLAN.id);
    expect(KEYSTONE_FURNISH.revision).toBe(KEYSTONE_PLAN.revision);
    const rooms = new Set(KEYSTONE_PLAN.rooms.map(({ id }) => id));
    for (const id of Object.keys(KEYSTONE_FURNISH.rooms))
      expect(rooms.has(id), id).toBe(true);
  });
  it("uses only pieces and paints that exist", () => {
    for (const [room, rows] of Object.entries(KEYSTONE_FURNISH.rooms))
      for (const [piece, , , , , paint] of rows) {
        expect(kit.has(piece), `${room}: ${piece}`).toBe(true);
        if (paint)
          expect(STATION_FURNISH_PAINTS.includes(paint), paint).toBe(true);
      }
    expect(
      STATION_PAINT_SET_ROW + stationFurnishPaintSets().length,
    ).toBeLessThanOrEqual(STATION_PALETTE_ROWS);
  });
  it("puts out the lamps of a display with nothing on it", () => {
    const row = ["stand.armour", 0, 0, 0, 0] as const;
    const [used, free] = [false, true].map((free) => {
      const solid = createStationGeometry(0);
      draw(solid, createStationGeometry(0), { row: [...row], free });
      return solid;
    });
    expect(free!.triangles).toBe(used!.triangles);
    expect(used!.lamps.length).toBeGreaterThan(0);
    expect(free!.lamps).toHaveLength(0);
  });
  it("has a lighter far version of every piece", () => {
    const size = (id: string, lod: number) =>
      Object.values(kit.piece(id)!.lods[lod] ?? {})
        .flat()
        .reduce((sum, part) => sum + part.indices.length / 3, 0);
    for (const id of kit.ids()) {
      expect(size(id, 0), id).toBeGreaterThan(0);
      expect(size(id, 1), id).toBeLessThanOrEqual(size(id, 0));
    }
  });
  it.each(Object.keys(KEYSTONE_FURNISH.rooms))(
    "keeps %s inside its share of the picture",
    (room) => {
      expect(dress(room, 0)).toBeLessThan(400_000);
      // The warehouse is the largest: 432 crates in its racks.
      expect(dress(room, 1)).toBeLessThan(165_000);
    },
  );
  it("leaves room for the walls in every view, all doors open", () => {
    const station = stationStructure("keystone", 1)!,
      { plan } = station,
      fixtures = stationFurnishFixtures(kit),
      wing = (id: string) => plan.wings.find((own) => own.id === id)!,
      cost = (draw: StationFurnitureItem["draw"], far: boolean) => {
        const geometry = createStationGeometry(0);
        draw(geometry, geometry, far);
        return geometry.triangles;
      },
      known = new Map<string, number[]>(),
      squares = new Map<string, { box: number[]; cost: number[] }[]>();
    for (const [id, room] of station.rooms) {
      const items: (StationFurnitureItem & { cost: number[] })[] = [],
        add = (
          key: string,
          at: StationFurnitureItem["at"],
          draw: StationFurnitureItem["draw"],
        ) => {
          if (!known.has(key))
            known.set(key, [cost(draw, false), cost(draw, true)]);
          items.push({ at, draw, cost: known.get(key)! });
        };
      for (const fixture of plan.fixtures)
        if (fixture.room === id && fixtures[fixture.kind])
          add(
            fixture.id,
            wingToStation(wing(fixture.wing), fixture.at),
            (solid, _clear, far) =>
              fixtures[fixture.kind]!(solid, {
                ...fixture,
                size: stationFixtureSize(fixture) ?? [1, 1, 1],
                far,
              }),
          );
      for (const row of KEYSTONE_FURNISH.rooms[id] ?? [])
        add(
          row[0],
          wingToStation(wing(room.wing), [row[1], row[2]]),
          (solid, clear, far) => draw(solid, clear, { row, far }),
        );
      squares.set(
        id,
        stationFurnitureSquares(items).map((square) => ({
          box: square.box,
          cost: [0, 1].map((far) =>
            (square.items as typeof items).reduce(
              (sum, item) => sum + item.cost[far]!,
              0,
            ),
          ),
        })),
      );
    }
    // What the camera of the game takes in around the player, metres.
    const REACH_M = 30;
    let most = 0,
      where = "";
    for (const deck of station.decks.values()) {
      const doors = new Set(deck.openings.map(({ id }) => id)),
        points = deck.rooms.flatMap(({ polygon }) => [...polygon]),
        [xs, ys] = [0, 1].map((k) => points.map((p) => p[k]!)) as [
          number[],
          number[],
        ];
      for (let x = Math.min(...xs) + 1; x < Math.max(...xs); x += 4)
        for (let y = Math.min(...ys) + 1; y < Math.max(...ys); y += 4) {
          const own = station.roomAt(deck.deck, x, y)?.id;
          if (!own) continue;
          let triangles = 0;
          for (const id of visibleStationRooms(station, deck.deck, x, y, doors))
            for (const { box, cost } of squares.get(id) ?? []) {
              const [x0, y0, x1, y1] = box as [number, number, number, number],
                distance = Math.hypot(
                  Math.max(x0 - x, 0, x - x1),
                  Math.max(y0 - y, 0, y - y1),
                );
              if (distance < REACH_M)
                triangles +=
                  cost[stationFurnitureIsNear(distance, id === own) ? 0 : 1]!;
            }
          if (triangles > most) {
            most = triangles;
            where = `${own} ${x},${y}`;
          }
        }
    }
    expect(most, where).toBeGreaterThan(100_000);
    expect(most, where).toBeLessThan(280_000);
  });
  it("leaves cups and papers out of the far view, and nothing else", () => {
    const small = stationFurnishSmall(kit);
    for (const id of ["top.mug", "good.can", "top.tablet"])
      expect(small.has(id), id).toBe(true);
    for (const id of small) expect(id).toMatch(/^(top|good)\./);
  });
  it("draws every fixture of the plan, and a lid that something else opens apart", () => {
    const own = stationFurnishFixtures(kit),
      open = stationFurnishFixtures(kit, { closed: false });
    const count = (pieces: typeof own, kind: string, more: object) => {
      const geometry = createStationGeometry(0);
      pieces[kind]!(geometry, { id: "x", kind, size: [1, 1, 1], ...more });
      return geometry.triangles;
    };
    for (const fixture of KEYSTONE_PLAN.fixtures)
      if (own[fixture.kind])
        expect(count(own, fixture.kind, fixture), fixture.id).toBeGreaterThan(
          0,
        );
    expect(count(open, "armoury-crate", { group: "ammo" })).toBeLessThan(
      count(own, "armoury-crate", { group: "ammo" }),
    );
    for (const group of [
      "weapon",
      "weapon-legendary",
      "armour",
      "suit",
      "tool",
      "ammo",
    ])
      expect(stationFurnishRow(stationCratePaint(group)), group).toBeDefined();
  });
  it("leaves doors, routes and fixtures of the plan free", () => {
    const station = stationStructure("keystone", 1)!;
    const inside = (
      [x, y]: readonly [number, number],
      polygon: readonly (readonly [number, number])[],
    ) =>
      polygon.every(([ax, ay], i) => {
        const [bx, by] = polygon[(i + 1) % polygon.length]!;
        return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
      });
    for (const deck of station.decks.values()) {
      const furniture = deck.blockers.filter(({ kind }) => kind === "furnish"),
        hit = (point: [number, number]) =>
          furniture.find(({ polygon }) => inside(point, polygon))?.id;
      for (const { id, a, b, kind } of deck.openings)
        if (kind !== "window" && kind !== "counter")
          expect(hit([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), id).toBe(
            undefined,
          );
      for (const { id, room, kind, polygon } of deck.blockers)
        if (kind !== "furnish" && kind !== "void" && room)
          for (const corner of polygon) expect(hit(corner), id).toBe(undefined);
      for (const route of station.plan.routes)
        if (route.deck === deck.deck)
          route.points.slice(1).forEach((to, i) => {
            const from = route.points[i]!,
              steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]));
            for (let k = 0; k <= steps; k++) {
              const at: [number, number] = [
                from[0] + ((to[0] - from[0]) * k) / steps,
                from[1] + ((to[1] - from[1]) * k) / steps,
              ];
              // The coloured lines of the floor all end at the big tree.
              if (!hit(at)?.startsWith("atrium:"))
                expect(hit(at), `${route.id} ${at}`).toBe(undefined);
            }
          });
    }
  });
  it("stands beside the painted lines and words of the floor", () => {
    const { plan, furnish } = stationStructure("keystone", 1)!,
      floor = stationFloor(plan, furnish, 0),
      bare = new Set(stationFloor(plan, undefined, 0).missing),
      covered: string[] = [];
    const over = (room: string, [x, y]: readonly [number, number], m: number) =>
      (furnish!.blockers[room] ?? []).some(([bx, by, w, d, , turnDeg = 0]) => {
        const turn = (turnDeg * Math.PI) / 180,
          c = Math.cos(turn),
          s = Math.sin(turn),
          dx = x - bx,
          dy = y - by;
        return (
          Math.abs(dx * c + dy * s) < w / 2 + m &&
          Math.abs(dy * c - dx * s) < d / 2 + m
        );
      });
    for (const { line, room, points } of floor.runs)
      points.slice(1).forEach((to, i) => {
        const from = points[i]!,
          steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.2);
        for (let k = 0; k <= steps; k++) {
          const t = steps ? k / steps : 0;
          if (
            over(
              room,
              [
                from[0] + (to[0] - from[0]) * t,
                from[1] + (to[1] - from[1]) * t,
              ],
              0.1,
            )
          )
            covered.push(`${line} in ${room}`);
        }
      });
    for (const { id, room, at } of floor.prints)
      if (over(room, at, 0)) covered.push(id);
    expect([...new Set(covered)]).toEqual([]);
    // Every name that has a place in empty rooms still has one. Arrows move along
    // their line; the walks in station-floor-signs.test.ts look after those.
    expect(
      floor.missing.filter((id) => !bare.has(id) && !id.startsWith("way/")),
    ).toEqual([]);
  });
});
