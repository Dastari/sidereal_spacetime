import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { STATION_ARM_HEAD_M } from "@sidereal/content/station-services";
import { stationStructure } from "@sidereal/sim/station-structure";
import {
  STATION_SLOTS,
  createStationGeometry,
  type StationSink,
} from "../station/geometry";
import { stationRoofs, stationSections } from "../station/exterior";
import { createStationPieces } from "../station/pieces";
import { createStationKit, readStationKitFile } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";
import { cargoBay } from "./cargo-bay";
import {
  STATION_FIXED_PAINT_ROW,
  STATION_LAMP_GAIN,
  stationKitFaction,
  stationKitTables,
} from "./paints";
import {
  CHECKER_BAND,
  checkerBand,
  floorBorder,
  floorTiles,
  glassRun,
  hullDecals,
  hullRun,
  hullRunWith,
  hullStripe,
  leafPanels,
  lowRun,
  plainRun,
  portalFor,
  wallRun,
} from "./runs";
import { roofTiles } from "./roof-tiles";

const folder = new URL(
  "../../../../assets/runtime/station/kit-r001/",
  import.meta.url,
);
const kit = createStationKit(
  ["structure", "ways", "services", "hull", "roof", "docks"].flatMap(
    (group) => {
      const file = readFileSync(new URL(`${group}.glb`, folder));
      return readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      );
    },
  ),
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
        lowRun(length, 3),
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
  it("keeps ribs and equipment away from furniture", () => {
    for (let seed = 1; seed < 20; seed++) {
      const run = wallRun(24.4, seed, "works", [[4, 13]]);
      expect(run.reduce((sum, { length }) => sum + length, 0)).toBeCloseTo(
        24.4,
        6,
      );
      for (const { id, at, length } of run)
        if (at < 13 - 1e-6 && at + length > 4 + 1e-6)
          expect(id).toMatch(/^face\.wall\./);
    }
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

describe("station floor border", () => {
  const walls = [
    { side: 0, from: 0, to: 10 },
    { side: 0, from: 10, to: 14, door: true },
    { side: 0, from: 14, to: 24 },
    { side: 1, from: 0, to: 12 },
    { side: 3, from: 0, to: 12 },
  ] as const;
  it("stays on the floor and shares no cell with a plate", () => {
    for (const kind of ["street", "shop", "works"] as const)
      for (let seed = 1; seed < 9; seed++) {
        const { parts, taken } = floorBorder(24, 12, kind, walls, seed),
          cells = new Set<string>();
        for (const { id, at, y, turn, stretch } of parts) {
          expect(kit.has(id), id).toBe(true);
          const box = measure((sink) =>
            kit.stamp(sink, id, at, y, 0, (turn * Math.PI) / 2, {
              stretch: [stretch, 1, 1],
            }),
          );
          expect(box.x[0]).toBeGreaterThan(-0.02);
          expect(box.x[1]).toBeLessThan(24.02);
          expect(box.y[0]).toBeGreaterThan(-0.02);
          expect(box.y[1]).toBeLessThan(12.02);
          if (/mark/.test(id)) continue;
          for (let x = Math.round(box.x[0]!); x < Math.round(box.x[1]!); x++)
            for (
              let y = Math.round(box.y[0]!);
              y < Math.round(box.y[1]!);
              y++
            ) {
              expect(taken(x, y), `${id} ${x} ${y}`).toBe(true);
              expect(cells.has(`${x} ${y}`), `${id} ${x} ${y}`).toBe(false);
              cells.add(`${x} ${y}`);
            }
        }
        const tiles = floorTiles(24, 12, "public", seed, taken, 2);
        expect(
          tiles.reduce((sum, { size }) => sum + size * size, cells.size),
        ).toBe(24 * 12);
      }
  });
  it("keeps a door free of drains and marks it", () => {
    const { parts, taken } = floorBorder(24, 12, "street", walls, 3);
    for (let x = 10; x < 14; x++) expect(taken(x, 0)).toBe(false);
    expect(
      parts
        .filter(({ id }) => /hazard/.test(id))
        .reduce((sum, { length }) => sum + length, 0),
    ).toBe(4);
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
  it("covers a roof once, with pieces the kit has", () => {
    for (const [w, d] of [
      [3, 9],
      [20, 13],
      [44, 46],
      [32, 24],
    ] as const)
      for (const bay of [false, true]) {
        const tiles = roofTiles(w, d, 5, bay),
          boxes = tiles
            .filter(({ z }) => z === 0)
            .map(({ id, x, y, stretch }) => {
              expect(kit.has(id), id).toBe(true);
              const [a, b] = kit.piece(id)!.cells;
              return { id, x, y, r: x + a * stretch[0], t: y + b * stretch[1] };
            })
            .filter(({ id }) => !/trench|pipe/.test(id));
        for (const box of boxes) {
          expect(box.x).toBeGreaterThanOrEqual(-1e-6);
          expect(box.r).toBeLessThanOrEqual(w + 1e-6);
          expect(box.t).toBeLessThanOrEqual(d + 1e-6);
          for (const other of boxes)
            if (other !== box)
              expect(
                Math.min(box.r, other.r) - Math.max(box.x, other.x) > 1e-6 &&
                  Math.min(box.t, other.t) - Math.max(box.y, other.y) > 1e-6,
              ).toBe(false);
        }
      }
  });
  it("keeps the field of a roof name free of machines", () => {
    const field = [10, 8, 34, 14] as const,
      over = roofTiles(44, 32, 5, false, [field]).filter(({ id, x, y }) => {
        const [w, d] = kit.piece(id)!.cells;
        return (
          x < field[2] && x + w > field[0] && y < field[3] && y + d > field[1]
        );
      });
    expect(over.length).toBeGreaterThan(1);
    for (const { id } of over) expect(id).toContain("roof.armour.dark.");
  });
  it("draws glass in its three parts over the same length", () => {
    expect(
      glassRun(156).reduce((sum, { length }) => sum + length, 0),
    ).toBeCloseTo(156, 4);
    for (const part of ["frame", "glow", "clear"] as const) {
      const wall = measure((sink) =>
          pieces.hullGlass(sink, { length: 22, height: 4.4, part }),
        ),
        dome = measure((sink) =>
          pieces.roofGlass(sink, { w: 36, d: 40, part }),
        );
      expect(wall.x[1]).toBeLessThan(22.01);
      expect(wall.x[1]! - wall.x[0]!).toBeGreaterThan(21);
      expect(dome.x[0]).toBeGreaterThan(-0.01);
      expect(dome.x[1]).toBeLessThan(36.01);
      expect(dome.y[1]).toBeLessThan(40.01);
      expect(dome.z[1]).toBeGreaterThan(5);
    }
  });
  it("divides a wall of glass into sections of different bays", () => {
    const kinds = new Set<string>(),
      bays = (run: ReturnType<typeof glassRun>) =>
        run.filter(({ id }) => !/rib|fin/.test(id));
    for (const length of [3, 8, 13, 22.4, 58, 156])
      for (const seed of [1, 2, 3, 4, 5]) {
        const run = glassRun(length, seed);
        expect(run).toEqual(glassRun(length, seed));
        let at = 0;
        for (const part of run) {
          expect(kit.piece(part.id), part.id).toBeDefined();
          expect(part.at).toBeCloseTo(at, 4);
          at += part.length;
          kinds.add(part.id);
        }
        expect(at).toBeCloseTo(length, 4);
        // A bay that stands out would run into another wall at a corner.
        for (const { id, at: from, length: long } of run)
          if (/oriel|lean|fin/.test(id)) {
            expect(from).toBeGreaterThan(1.9);
            expect(length - from - long).toBeGreaterThan(0.9);
          }
        // At most three equal bays in a row, then a rib and another kind.
        let same = 0,
          before = "";
        for (const { id } of bays(run)) {
          same = id === before ? same + 1 : 1;
          before = id;
          expect(same).toBeLessThanOrEqual(3);
        }
      }
    for (const kind of ["glass", "brace", "blind", "band", "oriel", "lean"])
      expect(kinds, kind).toContain(`hull.${kind}.4`);
    expect(kinds).toContain("hull.fin.1");
  });
  it("shows something large every 20 to 30 m, but one number at most", () => {
    for (const glass of [false, true])
      for (const seed of [1, 2, 3, 4, 5]) {
        const far = (number: boolean) =>
          hullRun(120, seed, glass, number).filter(({ id }) =>
            /number|alcove|tanks|armour|array/.test(id),
          );
        expect(far(true).length).toBeGreaterThanOrEqual(3);
        far(true)
          .slice(1)
          .forEach(({ at }, i) => {
            expect(at - far(true)[i]!.at).toBeGreaterThanOrEqual(20);
            expect(at - far(true)[i]!.at).toBeLessThan(42);
          });
        expect(
          far(true).filter(({ id }) => id === "hull.number.8"),
        ).toHaveLength(1);
        expect(far(false).some(({ id }) => id === "hull.number.8")).toBe(false);
        const ids = far(true).map(({ id }) => id);
        ids.slice(1).forEach((id, i) => expect(id).not.toBe(ids[i]));
      }
  });
  it("paints a section code once on Keystone, and not on every section", () => {
    const codes = [
      ...stationSections(stationStructure("keystone", 1)!).values(),
    ];
    expect(codes.length).toBeGreaterThan(8);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z0-9]{1,3}$/);
  });
  it("runs the stripe along the wall, but not over windows and ribs", () => {
    const run = hullRun(90, 6),
      stripe = hullStripe(run);
    expect(stripe.reduce((sum, { length }) => sum + length, 0)).toBeGreaterThan(
      40,
    );
    for (const { id, at, length } of stripe) {
      expect(kit.has(id), id).toBe(true);
      const under = run.find(
        (p) => at >= p.at - 1e-6 && at + length <= p.at + p.length + 1e-6,
      )!;
      expect(under.id).not.toMatch(/window|rib|number|alcove/);
    }
  });
  it("prints on calm panels only, inside their edges", () => {
    const run = hullRun(220, 9),
      print = hullDecals(run, 9);
    expect(print.length).toBeGreaterThan(5);
    for (const { id, at } of print) {
      const panel = run.find((p) => at >= p.at && at < p.at + p.length)!,
        box = measure((sink) => kit.stamp(sink, id, at));
      expect(panel.id).toMatch(/plate|split/);
      // On the plate, not over the rib beside it.
      expect(box.x[1], id).toBeLessThan(panel.at + panel.length - 0.05);
      expect(box.z[1], id).toBeLessThan(4);
    }
  });
  it("leaves the place of an emitter free and closes the wall round it", () => {
    const run = hullRunWith(60, 4, [
      { id: "hull.emitter.3", at: 40, width: 3 },
      { id: "hull.emitter.3", at: 12, width: 3 },
    ]);
    let at = 0;
    for (const part of run) {
      expect(part.at).toBeCloseTo(at, 6);
      at += part.length;
    }
    expect(at).toBeCloseTo(60, 6);
    expect(
      run.filter(({ id }) => id === "hull.emitter.3").map((part) => part.at),
    ).toEqual([12, 40]);
    expect(kit.piece("hull.emitter.3")!.sockets![0]!.name).toBe(
      "mount.hull.face.lg",
    );
  });
  it("starts and ends every panel in the shared frame", () => {
    for (const id of kit.ids().filter((name) => /^hull\..*\.\d$/.test(name))) {
      if (/lip|keel|corner|joint|stripe/.test(id)) continue;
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
  it("draws the whole outside of Keystone within the budget", () => {
    const station = stationStructure("keystone", 1)!,
      far = createStationPieces(stationKitPieces(kit, { hullLod: 1 })),
      geometry = createStationGeometry(0);
    for (const deck of station.decks.values())
      for (const { kind, glass, a, b } of deck.walls) {
        if (kind !== "hull") continue;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (glass)
          far.hullGlass(geometry, { length, height: 4.4, part: "frame" });
        else far.hull(geometry, { length, height: 4.4 });
        far.roofEdge(geometry, { length });
      }
    const walls = geometry.triangles;
    for (const { room, rect } of stationRoofs(station)) {
      const size = { w: rect[2] - rect[0], d: rect[3] - rect[1] };
      if (room.roof === "glass")
        far.roofGlass(geometry, { ...size, part: "frame" });
      else
        far.roof(geometry, {
          ...size,
          room: room.id,
          bay: room.kind === "bay",
        });
    }
    console.info(
      "Keystone outside",
      walls,
      "wall triangles",
      geometry.triangles - walls,
      "roof triangles",
    );
    expect(geometry.triangles).toBeLessThan(400_000);
  });
});

describe("platforms off the hull", () => {
  it("reach the hull with their arm, whatever its length", () => {
    for (const draw of ["pylon", "gunPlatform"] as const)
      for (const armM of [6.5, 11, 22.5]) {
        const { y } = measure((sink) => pieces[draw]!(sink, { armM }));
        // A little way into the wall, and not through it.
        expect(y[1], `${draw} ${armM}`).toBeGreaterThan(armM + 0.1);
        expect(y[1], `${draw} ${armM}`).toBeLessThan(armM + 0.5);
      }
  });
  it("leave room for every gun on the deck and stay under the barrels", () => {
    const { x, z } = measure((sink) =>
      pieces.gunPlatform!(sink, { armM: 22.5 }),
    );
    expect(x[0]).toBeLessThan(-STATION_ARM_HEAD_M);
    expect(x[1]).toBeGreaterThan(STATION_ARM_HEAD_M);
    expect(z[1]).toBeLessThan(0.5);
  });
});

describe("cargo bay", () => {
  it("holds emitters on both sides, on both arms and under the header", () => {
    const { pieces, emitters, strobes, pads, approach } = cargoBay(kit, 24, 14);
    for (const { id } of pieces) expect(kit.has(id), id).toBe(true);
    expect(emitters.map(({ id }) => id)).toEqual([
      "side.l",
      "arm.l",
      "side.r",
      "arm.r",
      "top.0",
      "top.1",
      "top.2",
    ]);
    for (const { id, at, turn, tilt } of emitters) {
      // Every beam leaves the station, those at the sides towards the middle.
      const out = [Math.sin(turn), -Math.cos(turn)];
      expect(out[1], id).toBeLessThan(-0.5);
      if (/\.l$/.test(id)) expect(out[0], id).toBeGreaterThan(0.5);
      if (/\.r$/.test(id)) expect(out[0], id).toBeLessThan(-0.5);
      expect(at[2]).toBeGreaterThan(2);
      expect(tilt).toBeLessThanOrEqual(0);
    }
    // Left and right are mirror images.
    expect(emitters[0]!.at[0] + emitters[2]!.at[0]).toBeCloseTo(24, 6);
    expect(strobes.length).toBe(3);
    expect(pads.length).toBe(10);
    for (const [x, y] of pads) {
      expect(x + 4).toBeLessThanOrEqual(24);
      expect(y + 4).toBeLessThanOrEqual(14);
    }
    expect(approach.every(([, y]) => y < -10)).toBe(true);
    expect(() => cargoBay(kit, 10, 14)).toThrow();
  });
  it("has a place under the header for each beam of the Keystone plan", () => {
    const { emitters } = KEYSTONE_PLAN.cargoBays![0]!,
      // The mouth of C1 ends 3 m from the corner of its room at 64, 144.
      bay = cargoBay(kit, 40, 12, {
        arms: false,
        yokes: emitters.map(({ at }) => 61 - at[0]),
      });
    expect(bay.emitters).toHaveLength(emitters.length);
    for (const { at, upM } of emitters)
      expect(
        bay.emitters.some(
          (head) =>
            Math.hypot(61 - head.at[0] - at[0], 144 - head.at[1] - at[1]) <
              0.2 && Math.abs(head.at[2] - upM) < 0.1,
        ),
        `${at}`,
      ).toBe(true);
  });
  it("hangs its beams and lays its pads where a plan wants them", () => {
    const bay = cargoBay(kit, 40, 12, {
      bars: 0,
      arms: false,
      booth: false,
      yokes: [3, 13, 27, 37],
      landing: [7, 1, 41, 10],
    });
    expect(bay.emitters.map(({ at }) => at[0])).toEqual([2, 14, 26, 38]);
    expect(bay.approach).toEqual([]);
    expect(bay.pieces.some(({ id }) => /arm|booth|bar/.test(id))).toBe(false);
    expect(bay.pads.length).toBe(16);
    for (const [x, y] of bay.pads) {
      expect([x % 1, y % 1]).toEqual([0, 0]);
      expect(x).toBeGreaterThanOrEqual(7);
      expect(x + 4).toBeLessThanOrEqual(41);
      expect(y).toBeGreaterThanOrEqual(1);
      expect(y + 4).toBeLessThanOrEqual(10);
    }
    expect(() => cargoBay(kit, 12, 14, { yokes: [1, 2, 3, 4] })).toThrow();
  });
  it("leaves the mouth open and shows by its signal parts that it works", () => {
    for (const side of ["l", "r"] as const) {
      const box = measure((sink) =>
        kit.stamp(sink, `dock.cargo.jamb.${side}`, side === "l" ? -3 : 27),
      );
      if (side === "l") expect(box.x[1]).toBeLessThan(0.1);
      else expect(box.x[0]).toBeGreaterThan(23.9);
    }
    const header = measure((sink) => kit.stamp(sink, "dock.cargo.beam.4"));
    expect(header.z[0]).toBeGreaterThan(4.8);
    // A deck may lie over the bay: nothing reaches into it.
    expect(header.y[1]).toBeLessThan(0.05);
    for (const id of [
      "dock.tractor.head",
      "dock.strobe",
      "dock.approach.bar",
      "dock.cargo.pad.4",
    ])
      expect(kit.piece(id)!.lods[0]!.signal, id).toBeDefined();
  });
});

describe("the checker band of the Common Watch", () => {
  const watch = createStationPieces(
    stationKitPieces(kit, { faction: stationKitFaction("security") }),
  );
  /** What a wall of 12 m draws in the band's own paint. */
  const band = (set: typeof watch, low = false, factionId?: string) => {
    const points: number[][] = [];
    let triangles = 0;
    const record = (dx: number, turned: boolean): StationSink => ({
      box() {},
      plate() {},
      drum() {},
      at: (x, _y, _z, turn = 0) => record(x, Math.abs(turn) > 3),
      mesh({ palette, positions, indices }) {
        if (palette !== STATION_FIXED_PAINT_ROW.checker) return;
        triangles += indices.length / 3;
        for (let i = 0; i < positions.length; i += 3)
          points.push([
            dx + (turned ? -1 : 1) * positions[i]!,
            (turned ? -1 : 1) * positions[i + 1]!,
            positions[i + 2]!,
          ]);
      },
    });
    set.wall(record(0, false), {
      length: 12,
      height: 4,
      low,
      outer: false,
      seed: 5,
      factionId,
    });
    return { points, triangles };
  };
  it("lies on the room side of a full wall, two squares high", () => {
    const { points, triangles } = band(watch),
      along = points.map(([x]) => x!),
      up = points.map(([, , z]) => z!);
    expect(points.length).toBeGreaterThan(0);
    expect(Math.min(...along)).toBeGreaterThan(0);
    expect(Math.max(...along)).toBeLessThan(12);
    expect(Math.min(...up)).toBeCloseTo(1.62);
    expect(Math.max(...up)).toBeCloseTo(2.12);
    for (const [, y] of points) expect(y).toBeCloseTo(0.17);
    // Two triangles a square: nothing beside the wall's own.
    expect(triangles).toBeLessThanOrEqual(12 * 4 * 2 * 2);
  });
  it("is not on cut walls and not on the walls of other factions", () => {
    expect(band(watch, true).points).toEqual([]);
    for (const name of ["federation", "riftjack", "frontier", undefined])
      expect(
        band(
          createStationPieces(
            stationKitPieces(kit, { faction: stationKitFaction(name) }),
          ),
        ).points,
      ).toEqual([]);
  });
  it("follows the room when the room has a faction of its own", () => {
    const plain = createStationPieces(
      stationKitPieces(kit, { faction: "federation" }),
    );
    expect(band(plain, false, "security").points).toEqual(band(watch).points);
    expect(band(watch, false, "federation").points).toEqual([]);
  });
  it("changes colour at every square, also where the next plate starts", () => {
    let first = 0;
    const row: boolean[] = [];
    for (const { id } of wallRun(24, 3)) {
      const squares = checkerBand(id, first);
      first += squares.length / CHECKER_BAND.rows;
      for (const { row: r, dark, w } of squares) {
        expect(w).toBeGreaterThan(0.2);
        expect(w).toBeLessThan(0.27);
        if (r === 0) row.push(dark);
      }
    }
    expect(row.length).toBeGreaterThan(40);
    row.forEach((dark, i) => expect(dark).toBe(i % 2 === 1));
  });
  it("sits on flat plate: every spot of it lies in front of a pale face", () => {
    for (const id of [
      "face.wall.1",
      "face.wall.2",
      "face.wall.4",
      "face.wall.service.2",
    ]) {
      const plates = kit
        .piece(id)!
        .lods[0]!.solid!.filter(({ slot }) => slot === "primary");
      const inside = (x: number, z: number) =>
        plates.some(({ positions, indices }) => {
          for (let i = 0; i < indices.length; i += 3) {
            const t = [0, 1, 2].map((k) => {
              const n = indices[i + k]! * 3;
              return [positions[n]!, positions[n + 1]!, positions[n + 2]!];
            });
            if (t.some(([, y]) => Math.abs(y! + 0.165) > 0.002)) continue;
            const side = [0, 1, 2].map((k) => {
              const [a, b] = [t[k]!, t[(k + 1) % 3]!];
              return (
                (b[0]! - a[0]!) * (z - a[2]!) - (b[2]! - a[2]!) * (x - a[0]!)
              );
            });
            if (side.every((v) => v >= -1e-4) || side.every((v) => v <= 1e-4))
              return true;
          }
          return false;
        });
      const squares = checkerBand(id);
      expect(squares.length, id).toBeGreaterThan(0);
      for (const { x, w, row } of squares)
        for (const px of [x + 0.005, x + w - 0.005])
          for (const pz of [0.005, CHECKER_BAND.cell - 0.005])
            expect(
              inside(px, CHECKER_BAND.from + row * CHECKER_BAND.cell + pz),
              `${id} at ${px.toFixed(2)}`,
            ).toBe(true);
    }
  });
});

describe("the colour of the faction inside", () => {
  type Box = [string, readonly number[], readonly number[]];
  const stripes = (name: string, low = false, factionId?: string) => {
    const boxes: Box[] = [];
    const sink: StationSink = {
      box: (slot, from, to) => void boxes.push([slot, from, to]),
      plate() {},
      drum() {},
      mesh() {},
      at: () => ({ ...sink, box() {} }),
    };
    createStationPieces(
      stationKitPieces(kit, { faction: stationKitFaction(name) }),
    ).wall(sink, {
      length: 12,
      height: 4,
      low,
      outer: false,
      seed: 5,
      factionId,
    });
    return boxes;
  };
  it("draws the stripe under the plates of a full wall, inside its length", () => {
    const boxes = stripes("federation");
    expect(boxes.length).toBeGreaterThan(0);
    for (const [slot, from, to] of boxes) {
      expect(slot).toBe("accent");
      expect(from[0]).toBeGreaterThanOrEqual(0);
      expect(to[0]).toBeLessThanOrEqual(12.001);
      // Under the edge of the plates at 1.19 m, not in front of their face.
      expect(to[2]).toBeLessThan(1.19);
      expect(to[1]).toBeLessThanOrEqual(0.165);
    }
  });
  it("draws no stripe on cut walls or where the checker band is", () => {
    expect(stripes("federation", true)).toEqual([]);
    expect(stripes("security")).toEqual([]);
    expect(stripes("federation", false, "security")).toEqual([]);
  });
  it("paints the lower plates and nothing else, except for the Watch", () => {
    type Part = Parameters<StationSink["mesh"]>[0];
    const parts = (name: string, low: boolean) => {
      const seen: Part[] = [];
      const sink: StationSink = {
        box() {},
        plate() {},
        drum() {},
        mesh: (part) => void seen.push(part),
        at: () => sink,
      };
      createStationPieces(
        stationKitPieces(kit, { faction: stationKitFaction(name) }),
      ).wall(sink, { length: 8, height: 4, low, outer: false, seed: 5 });
      return seen;
    };
    const triangles = (seen: Part[]) =>
      seen.reduce((sum, { indices }) => sum + indices.length / 3, 0);
    const lower = (seen: Part[]) =>
      seen
        .filter(({ slot }) => slot === "secondary")
        .flatMap(({ positions }) =>
          Array.from(positions).filter((_, i) => i % 3 === 2),
        )
        .filter((z) => z < 0.9).length;
    for (const low of [false, true]) {
      const [painted, bare] = [
        parts("federation", low),
        parts("security", low).filter(({ palette }) => palette === undefined),
      ];
      // A bare wall has at most its own few edges in the frame colour there.
      expect(lower(bare)).toBeLessThan(lower(painted) / 4);
      // The same surfaces in another colour: no triangle more.
      expect(triangles(painted)).toBe(triangles(bare));
      for (const { positions, indices } of painted)
        expect(Math.max(...Array.from(indices))).toBeLessThan(
          positions.length / 3,
        );
    }
  });
  it("lights the floor beside the light line in the faction's colour", () => {
    const geometry = createStationGeometry(0),
      lamps: string[] = [];
    const watch = (sink: StationSink): StationSink => ({
      ...sink,
      at: (...move) => watch(sink.at(...move)),
      lamp: (_at, watts, slot) => {
        expect(watts).toBeGreaterThan(0);
        lamps.push(slot);
      },
    });
    pieces.floor(watch(geometry), {
      w: 20,
      d: 12,
      bay: false,
      walls: [{ side: 0, from: 0, to: 20 }],
    });
    expect(lamps).toContain("emit_a");
    // About one a metre of wall, not one for every strip of the kit.
    expect(lamps.filter((slot) => slot === "emit_a").length).toBeLessThan(40);
  });
});

describe("baked light", () => {
  it("brightens what stands near a lamp and faces it, in the lamp's colour", () => {
    const shade = (y: number, facing: number, ambient = 0.5) => {
      const geometry = createStationGeometry(0);
      geometry.mesh({
        slot: "primary",
        positions: [0, y, 0, 1, y, 0, 0, y, 1],
        normals: [0, facing, 0, 0, facing, 0, 0, facing, 0],
        indices: [0, 1, 2],
      });
      geometry.light(
        [{ at: [0, 0, 0], watts: 20, color: [1, 0.5, 0] }],
        ambient,
      );
      return geometry.shades().slice(0, 3);
    };
    const near = shade(2, -1),
      away = shade(2, 1),
      far = shade(9, -1);
    expect(near[0]).toBeGreaterThan(0.6);
    expect(near[0]!).toBeGreaterThan(near[1]!);
    expect(near[2]).toBeCloseTo(0.5, 5);
    expect(away).toEqual([0.5, 0.5, 0.5]);
    expect(far).toEqual([0.5, 0.5, 0.5]);
  });

  it("keeps pale plates inside from burning out, in the lamp's colour", () => {
    const lit = (slot: "primary" | "metal", watts: number, inside: boolean) => {
      const geometry = createStationGeometry(0);
      geometry.plate(
        slot,
        [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
        0,
      );
      geometry.light(
        [{ at: [0, 1, 0], watts, color: [1, 0.5, 0.25] }],
        0.5,
        inside,
      );
      return geometry.shades().slice(0, 3) as number[];
    };
    const [weak, strong] = [
      lit("primary", 30, true),
      lit("primary", 300, true),
    ];
    expect(strong[0]).toBeGreaterThan(weak[0]!);
    expect(strong[0]).toBeLessThanOrEqual(1.1);
    const raw = lit("primary", 300, false);
    expect(raw[0]).toBeGreaterThan(1.5);
    expect(strong[1]! / strong[0]!).toBeCloseTo(raw[1]! / raw[0]!, 5);
    // Floors and metal keep their pools of light.
    expect(lit("metal", 300, true)).toEqual(lit("metal", 300, false));
    expect(lit("primary", 0, true)).toEqual([0.5, 0.5, 0.5]);
  });
});

describe("station kit paints", () => {
  it("keeps yellow yellow and dims lamps by state", () => {
    const at = (row: number, slot: (typeof STATION_SLOTS)[number]) =>
        (row * 16 + STATION_SLOTS.indexOf(slot)) * 4,
      rows = ["federation", "riftjack", "safety"] as const,
      lit = stationKitTables(rows),
      off = stationKitTables(rows, "off"),
      emergency = stationKitTables(rows, "emergency"),
      yellow = at(2, "accent"),
      lamp = at(0, "emit_b");
    expect(lit.albedo[yellow]).toBeGreaterThan(200);
    expect(lit.albedo[yellow + 2]).toBeLessThan(80);
    expect(lit.emissive[lamp + 2]).toBeGreaterThan(150);
    // Orange stays orange: green well under red, also once the gain is on.
    const orange = at(1, "emit_b"),
      shown = (k: number) =>
        STATION_LAMP_GAIN * (lit.emissive[orange + k]! / 255) ** 2.2;
    expect(shown(0)).toBeGreaterThan(1);
    expect(shown(1)).toBeLessThan(0.7);
    expect(off.emissive[lamp]).toBe(0);
    // Emergency light is red.
    expect(emergency.emissive[lamp + 1]).toBeLessThan(
      emergency.emissive[lamp]! / 2,
    );
    // Metal still mirrors more than paint, though not so much that it is black.
    const mirror = (slot: "metal" | "primary") => lit.finish[at(0, slot) + 2]!;
    expect(mirror("metal")).toBeGreaterThan(mirror("primary") + 30);
    expect(mirror("metal")).toBeLessThan(128);
    // Works rooms burn amber whatever the faction; public rooms do not.
    const works = stationKitTables(["works:federation", "works:riftjack"]),
      lampOf = (table: typeof lit, row: number) => [
        ...table.emissive.slice(at(row, "emit_b"), at(row, "emit_b") + 3),
      ];
    expect(lampOf(works, 0)).toEqual(lampOf(works, 1));
    expect(lampOf(lit, 0)).not.toEqual(lampOf(lit, 1));
    expect(lampOf(lit, 0)).not.toEqual(lampOf(works, 0));
    // Works rooms are darker; Riftjack's public rooms are lighter than its ships.
    const plate = (row: number, table: typeof lit) =>
      table.albedo[at(row, "primary")]!;
    expect(plate(0, works)).toBeLessThan(plate(0, lit));
    expect(
      plate(1, stationKitTables(["federation", "public:riftjack"])),
    ).toBeGreaterThan(plate(1, lit) + 30);
    // Under their weak light frames and stripe are lighter paint, but not for
    // the Watch, whose colours were chosen as they are.
    const watch = stationKitTables(["public:security", "works:security"]);
    for (const slot of ["secondary", "accent"] as const) {
      expect(works.albedo[at(0, slot) + 2]!).toBeGreaterThan(
        lit.albedo[at(0, slot) + 2]!,
      );
      expect(watch.albedo[at(1, slot)]).toBe(watch.albedo[at(0, slot)]);
    }
    // The accent is the faction's own.
    expect([
      ...lit.albedo.slice(at(0, "accent"), at(0, "accent") + 3),
    ]).not.toEqual([...lit.albedo.slice(at(1, "accent"), at(1, "accent") + 3)]);
  });
});
