import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createStationGeometry, type StationSink } from "../station/geometry";
import { createStationPieces } from "../station/pieces";
import { createStationKit, readStationKitFile } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";
import {
  floorTiles,
  hullRun,
  leafPanels,
  plainRun,
  portalFor,
  wallRun,
} from "./runs";

const folder = new URL(
  "../../../../assets/runtime/station/kit-r001/",
  import.meta.url,
);
const kit = createStationKit(
  ["structure", "ways", "services", "hull"].flatMap((group) => {
    const file = readFileSync(new URL(`${group}.glb`, folder));
    return readStationKitFile(
      file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    );
  }),
);
const pieces = createStationPieces(stationKitPieces(kit));

/** Records the points a piece draws, in the frame of the sink it was given. */
function measure(draw: (sink: StationSink) => void) {
  const points: number[][] = [];
  const at = (
    ox: number,
    oy: number,
    oz: number,
    turn: number,
  ): StationSink => ({
    box() {},
    plate() {},
    drum() {},
    mesh({ positions }) {
      for (let i = 0; i < positions.length; i += 3) {
        const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
        points.push([
          ox + x * Math.cos(turn) - y * Math.sin(turn),
          oy + x * Math.sin(turn) + y * Math.cos(turn),
          oz + z,
        ]);
      }
    },
    at: (x, y, z = 0, by = 0) =>
      at(
        ox + x * Math.cos(turn) - y * Math.sin(turn),
        oy + x * Math.sin(turn) + y * Math.cos(turn),
        oz + z,
        turn + by,
      ),
  });
  draw(at(0, 0, 0, 0));
  const range = (axis: number) => [
    Math.min(...points.map((p) => p[axis]!)),
    Math.max(...points.map((p) => p[axis]!)),
  ];
  return { x: range(0), y: range(1), z: range(2), count: points.length };
}

describe("station kit file", () => {
  it("has a far version of every piece, never heavier than the near one", () => {
    const size = (id: string, lod: number) =>
      Object.values(kit.piece(id)!.lods[lod] ?? {})
        .flat()
        .reduce((sum, part) => sum + part.indices.length, 0);
    for (const id of kit.ids()) {
      expect(size(id, 0), id).toBeGreaterThan(0);
      expect(size(id, 1), id).toBeLessThanOrEqual(size(id, 0));
    }
  });
  it("keeps every normal at unit length and every index inside its part", () => {
    for (const id of kit.ids())
      for (const lod of kit.piece(id)!.lods)
        for (const part of Object.values(lod).flat()) {
          expect(Math.max(...part.indices)).toBeLessThan(part.shades.length);
          for (let i = 0; i < part.normals.length; i += 3)
            expect(Math.hypot(...part.normals.slice(i, i + 3))).toBeCloseTo(
              1,
              1,
            );
        }
  });
});

describe("station kit runs", () => {
  it("fills any length exactly, without gaps", () => {
    for (const length of [1, 2, 3.4, 5, 7.5, 24, 61])
      for (const run of [
        plainRun("face.low", length),
        wallRun(length, 7),
        wallRun(length, 8, "works"),
      ]) {
        let at = 0;
        for (const part of run) {
          expect(part.at).toBeCloseTo(at, 6);
          expect(kit.has(part.id), part.id).toBe(true);
          at += part.length;
        }
        expect(at).toBeCloseTo(length, 6);
      }
  });
  it("gives the same wall for the same seed and another for another", () => {
    const ids = (seed: number) =>
      wallRun(40, seed)
        .map(({ id }) => id)
        .join();
    expect(ids(3)).toBe(ids(3));
    expect(ids(3)).not.toBe(ids(4));
  });
  it("covers a floor once, with pieces the kit has", () => {
    for (const style of [
      "public",
      "works",
      "medical",
      "garden",
      "bay",
    ] as const) {
      const tiles = floorTiles(13, 9, style);
      expect(tiles.reduce((sum, { size }) => sum + size * size, 0)).toBe(117);
      for (const { id } of tiles) expect(kit.has(id), id).toBe(true);
    }
  });
});

describe("station hull", () => {
  it("fills any wall with panels the kit has and does not repeat itself", () => {
    for (const length of [4, 10, 38.5, 144, 220])
      for (const glass of [false, true]) {
        const run = hullRun(length, 11, glass);
        expect(run.reduce((sum, part) => sum + part.length, 0)).toBeCloseTo(
          length,
          4,
        );
        for (const { id } of run) expect(kit.has(id), id).toBe(true);
        // A window of twelve panels never comes back in the same order.
        const names = run.map(({ id }) => id),
          windows = names
            .slice(0, -11)
            .map((_, i) => names.slice(i, i + 12).join());
        expect(new Set(windows).size).toBe(windows.length);
      }
  });
  it("starts and ends every panel in the shared frame", () => {
    for (const id of kit.ids().filter((name) => /^hull\..*\.\d$/.test(name))) {
      if (/lip|keel/.test(id)) continue;
      const width = kit.piece(id)!.cells[0],
        box = measure((sink) => {
          for (const layer of ["solid", "clear"] as const)
            kit.stamp(sink, id, 0, 0, 0, 0, { layer });
        });
      expect(box.x[0], id).toBeCloseTo(0, 2);
      expect(box.x[1], id).toBeCloseTo(width, 2);
      expect(box.z[0], id).toBeCloseTo(-0.5, 2);
      expect(box.z[1], id).toBeCloseTo(4.5, 2);
    }
  });
  it("spells any code in letters that stand clear of the plates", () => {
    for (const c of "abcdefghijklmnopqrstuvwxyz0123456789") {
      const box = measure((sink) => kit.stamp(sink, `decal.char.${c}`));
      expect(box.y[1]).toBeLessThan(-0.305);
      expect(box.z[1]! - box.z[0]!).toBeGreaterThan(2);
    }
  });
});

describe("station kit in core's frame", () => {
  it("stands a wall between its ends with the room at +Y", () => {
    const wall = measure((sink) =>
      pieces.wall(sink, { length: 11, height: 4, low: false, outer: false }),
    );
    expect(wall.x[0]).toBeCloseTo(0, 2);
    expect(wall.x[1]).toBeCloseTo(11, 2);
    expect(wall.y[0]).toBeGreaterThanOrEqual(-0.06);
    expect(wall.y[1]).toBeLessThan(0.33);
    expect(wall.z[1]).toBeLessThan(4.05);
  });
  it("cuts the near side at the agreed height", () => {
    const low = measure((sink) =>
      pieces.wall(sink, { length: 6, height: 4, low: true, outer: false }),
    );
    expect(low.z[1]).toBeCloseTo(1.1, 1);
  });
  it("centres a frame on its opening and laps over the walls beside it", () => {
    for (const width of [2, 3, 5, 7, 12, 16]) {
      const frame = measure((sink) =>
        pieces.opening(sink, {
          width,
          height: 2.6,
          wallHeight: 4,
          kind: width > 4 ? "arch" : "sliding",
          low: false,
        }),
      );
      expect(frame.x[0]! + frame.x[1]!).toBeCloseTo(0, 1);
      expect(frame.x[1]).toBeGreaterThan(width / 2 + 0.15);
      expect(frame.x[1]).toBeLessThan(width / 2 + 0.4);
    }
  });
  it("closes both halves of a door in the middle and hides them when open", () => {
    for (const [kind, width] of [
      ["sliding", 3],
      ["sliding", 8],
      ["cargo", 12],
      ["staff", 1],
      ["airlock", 4],
    ] as const) {
      const half = measure((sink) =>
        pieces.doorLeaf(sink, { width: width / 2, height: 2.6, kind }),
      );
      expect(half.x[0]).toBeCloseTo(0, 1);
      expect(half.x[1]).toBeCloseTo(width / 2, 1);
      for (const panel of leafPanels(kit, kind, width)) {
        const near = panel.from + panel.travel;
        expect(near).toBeCloseTo(width / 2, 3);
        // Behind the 0.075 m sheet of the wall, no further than 2 m past the jamb.
        expect(Math.abs(panel.y)).toBeLessThan(0.075);
        expect(near + panel.width).toBeLessThanOrEqual(width / 2 + 2.001);
      }
    }
  });
  it("has a frame for every opening of the Keystone plan", () => {
    const station = stationStructure("keystone", 1);
    expect(station).toBeDefined();
    for (const deck of station!.decks.values())
      for (const { kind, a, b } of deck.openings) {
        if (kind === "window") continue;
        const width = Math.hypot(b[0] - a[0], b[1] - a[1]),
          frame = portalFor(kit, kind, width);
        expect(frame, `${kind} ${width}`).toBeDefined();
        expect(Math.abs(Math.log(frame!.stretch))).toBeLessThan(0.35);
      }
  });
  it("counts what a room of 20 by 12 m costs", () => {
    const geometry = createStationGeometry(0);
    pieces.floor(geometry, { w: 20, d: 12, bay: false });
    for (const length of [20, 12, 20, 12])
      pieces.wall(geometry, { length, height: 4, low: false, outer: false });
    expect(geometry.triangles).toBeGreaterThan(2_000);
    expect(geometry.triangles).toBeLessThan(30_000);
  });
});
