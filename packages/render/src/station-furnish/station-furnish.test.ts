import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import {
  createStationGeometry,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_ROWS,
} from "../station/geometry";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import {
  STATION_FURNISH_PAINTS,
  stationCratePaint,
  stationFurnishDress,
  stationFurnishFixtures,
  stationFurnishPaintSets,
  stationFurnishRow,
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
const dress = (room: string, lod: 0 | 1) => {
  const solid = createStationGeometry(0),
    clear = createStationGeometry(0);
  stationFurnishDress(kit, { lod })(solid, clear, {
    room,
    furnish: KEYSTONE_FURNISH,
  });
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
  it("keeps every room inside its share of the picture", () => {
    for (const room of Object.keys(KEYSTONE_FURNISH.rooms)) {
      expect(dress(room, 0), room).toBeLessThan(400_000);
      expect(dress(room, 1), room).toBeLessThan(150_000);
    }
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
    for (const { kind, group } of KEYSTONE_PLAN.fixtures)
      if (kind === "armoury-crate")
        expect(
          stationFurnishRow(stationCratePaint(group)),
          group,
        ).toBeDefined();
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
});
