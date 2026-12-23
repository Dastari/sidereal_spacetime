import { stationFloor } from "@sidereal/sim/station-floor-signs";
import { stationWallPrints } from "@sidereal/sim/station-wall-signs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  KEYSTONE_FURNISH,
  stationGoodsPlaces,
} from "@sidereal/content/station-furnish";
import {
  KEYSTONE_PLAN,
  stationLinkOpening,
} from "@sidereal/content/station-plan";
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
import { createStationPieces } from "../station/pieces";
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
  "../../../../assets/runtime/station/furnish-r004/",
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
  it("keeps the far version of every piece where the near one is", () => {
    const reach = (id: string, lod: number) => {
      const ends = [-1, 1].flatMap((sign) =>
        [0, 1, 2].map((axis) => {
          let most = -Infinity;
          for (const part of Object.values(kit.piece(id)!.lods[lod]!).flat())
            for (let i = axis; i < part.positions.length; i += 3)
              most = Math.max(most, sign * part.positions[i]!);
          return most;
        }),
      );
      return ends;
    };
    for (const id of kit.ids())
      if (kit.piece(id)!.lods[1])
        reach(id, 1).forEach((far, i) =>
          expect(far, `${id} ${i}`).toBeLessThan(reach(id, 0)[i]! + 0.2),
        );
  });
  it.each(Object.keys(KEYSTONE_FURNISH.rooms))(
    "keeps %s inside its share of the picture",
    (room) => {
      expect(dress(room, 0)).toBeLessThan(230_000);
      // The warehouse is the largest: 432 crates in its racks.
      expect(dress(room, 1)).toBeLessThan(80_000);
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
      for (const row of KEYSTONE_FURNISH.rooms[id] ?? []) {
        // As in the game: a hundred stands in one room are the simple one.
        const simple = id === "armoury" && row[0] === "stand.armour";
        add(
          simple ? "armoury stand" : row[0],
          wingToStation(wing(room.wing), [row[1], row[2]]),
          (solid, clear, far) =>
            draw(solid, clear, { row, far: far || simple }),
        );
      }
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
    expect(most, where).toBeGreaterThan(60_000);
    expect(most, where).toBeLessThan(190_000);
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
      if (own[fixture.kind] && fixture.kind !== "drone-console")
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
  it("draws one thing where the plan and the room both name one", () => {
    const { fixture } = createStationPieces({
        fixture: stationFurnishFixtures(kit),
      }),
      twice: string[] = [];
    let consoles = 0;
    for (const { room, at, rotationDeg, ...spec } of KEYSTONE_PLAN.fixtures) {
      const own = (KEYSTONE_FURNISH.rooms[room] ?? []).filter(
        ([, x, y]) => Math.hypot(x - at[0]!, y - at[1]!) < 0.1,
      );
      // The big tree grows out of its ring of seats.
      if (!own.length || spec.kind === "tree") continue;
      if (spec.kind === "drone-console") consoles++;
      const drawn = createStationGeometry(0);
      // A kind without a piece of its own is a plain block of one metre.
      if (fixture[spec.kind])
        fixture[spec.kind]!(drawn, {
          ...spec,
          size: stationFixtureSize({ room, at, rotationDeg, ...spec }) ?? [
            1, 1, 1,
          ],
        });
      if (!fixture[spec.kind] || drawn.triangles)
        twice.push(`${spec.id} and ${own[0]![0]}`);
    }
    expect(twice).toEqual([]);
    expect(consoles).toBe(2);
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
  it("leaves 2.5 m of free floor inside every door, stair and lift", () => {
    const { plan } = stationStructure("keystone", 1)!,
      inside: string[] = [];
    /** The opening from a to b, walked straight into the room. */
    const enter = (
      id: string,
      room: string,
      a: readonly [number, number],
      b: readonly [number, number],
    ) => {
      const [x0, y0, x1, y1] = plan.rooms.find((r) => r.id === room)!.rect,
        length = Math.hypot(b[0] - a[0], b[1] - a[1]),
        [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length],
        // Into the room: the side of the line where it goes on.
        [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        room3 = (sign: number) => {
          const [x, y] = [cx - uy * sign * 3, cy + ux * sign * 3];
          return x > x0 && x < x1 && y > y0 && y < y1;
        },
        link = plan.links.find((l) => l.id === id)?.rect,
        inLink = (sign: number) => {
          const [x, y] = [cx - uy * sign * 0.5, cy + ux * sign * 0.5];
          return (
            !!link && x > link[0] && x < link[2] && y > link[1] && y < link[3]
          );
        },
        sign = room3(1) && !inLink(1) ? 1 : -1;
      for (let t = 0.4; t <= length - 0.4; t += 0.2)
        for (let deep = 0.4; deep <= 2.5; deep += 0.2) {
          const x = a[0] + ux * t - uy * sign * deep,
            y = a[1] + uy * t + ux * sign * deep;
          for (const [bx, by, w, d, , turnDeg = 0] of KEYSTONE_FURNISH.blockers[
            room
          ] ?? []) {
            const turn = (turnDeg * Math.PI) / 180,
              [dx, dy] = [x - bx, y - by];
            if (
              Math.abs(dx * Math.cos(turn) + dy * Math.sin(turn)) < w / 2 &&
              Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn)) < d / 2
            )
              inside.push(`${id} in ${room} at ${bx}, ${by}`);
          }
        }
    };
    // Between the scanner gates, belts and posts are the way.
    const checks = new Set(["security", "fcheck"]);
    for (const { id, a, b, axis, at, width, kind } of plan.doors)
      if (kind !== "window" && kind !== "counter")
        for (const room of [a, b])
          if (!checks.has(room))
            enter(
              id,
              room,
              axis === "x"
                ? [at[0] - width / 2, at[1]]
                : [at[0], at[1] - width / 2],
              axis === "x"
                ? [at[0] + width / 2, at[1]]
                : [at[0], at[1] + width / 2],
            );
    for (const link of plan.links)
      for (const { deck, room } of link.stops) {
        const open = link.kind !== "hoist" && stationLinkOpening(link, deck);
        if (open && room) enter(link.id, room, open.a, open.b);
      }
    expect([...new Set(inside)]).toEqual([]);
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
  it("leaves the code of every room in sight on a wall the camera sees", () => {
    const bare = new Set(
        stationWallPrints(KEYSTONE_PLAN)
          .filter(({ kind }) => kind === "room")
          .map(({ room }) => room),
      ),
      // North and west walls stay whole for the camera of the game.
      seen = new Set(
        stationWallPrints(KEYSTONE_PLAN, KEYSTONE_FURNISH)
          .filter(({ kind, facing }) => kind === "room" && facing % 3 === 0)
          .map(({ room }) => room),
      );
    expect(
      Object.keys(KEYSTONE_FURNISH.rooms).filter(
        (room) => bare.has(room) && !seen.has(room),
      ),
    ).toEqual([]);
  });
  it("has free places for goods on shelves and counters, each with its own id", () => {
    const all = Object.keys(KEYSTONE_FURNISH.rooms).flatMap((room) =>
      stationGoodsPlaces(KEYSTONE_FURNISH, room),
    );
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    const kinds = (room: string) =>
      new Set(
        stationGoodsPlaces(KEYSTONE_FURNISH, room).map(({ furniture }) =>
          furniture.replace(/\..*/, ""),
        ),
      );
    expect(kinds("guns").has("case")).toBe(true);
    expect(kinds("general").has("shelf")).toBe(true);
    expect(kinds("general").has("till")).toBe(true);
    expect(kinds("food").has("bar")).toBe(true);
    // A long gun in a wall case stands on its foot, the way the case looks.
    const [gun] = stationGoodsPlaces(KEYSTONE_FURNISH, "guns").filter(
        ({ furniture }) => furniture === "case.wall",
      ),
      row = KEYSTONE_FURNISH.rooms.guns!.find(
        ([piece]) => piece === "case.wall",
      )!;
    expect(gun).toMatchObject({
      id: "guns/case.wall-1/1",
      hold: "upright",
      rotationDeg: row[4],
      box: [0.86, 1.45, 0.35],
    });
    expect(Math.hypot(gun!.at[0] - row[1], gun!.at[1] - row[2])).toBeCloseTo(
      0.05,
    );
  });
});
