import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, describe, expect, it } from "vitest";
import { measured } from "@sidereal/content/test-measured";
import {
  KEYSTONE_FURNISH,
  TUMBE_FURNISH,
} from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import { stationFixtureSize } from "@sidereal/sim/station-structure";
import {
  flatOverlaps,
  meshFaces,
  meshInputs,
  type FlatFaces,
} from "../station/flat-overlaps";
import {
  createStationGeometry,
  type StationGeometry,
} from "../station/geometry";
import { createStationPieces } from "../station/pieces";
import { stationFurnishTestKit } from "./furnish-test-kit";
import { stationFurnishDress, stationFurnishFixtures } from "./furnish";

/** Two surfaces in one place show now one, now the other: they flicker (#768). */
const kit = stationFurnishTestKit();
const dress = stationFurnishDress(kit);
const { fixture, box } = createStationPieces({
  fixture: stationFurnishFixtures(kit),
});
const scene = new Scene(new NullEngine());
afterAll(() => scene.getEngine().dispose());

type Box = [number, number, number, number, number, number];
interface Solid {
  faces: FlatFaces;
  box: Box;
}
/** What was drawn, when a measurement asks whether it is the same as last time. */
let drawn: ReturnType<typeof createHash> | undefined;
function solid(name: string, draw: (sink: StationGeometry) => void): Solid[] {
  const sink = createStationGeometry(0);
  draw(sink);
  const mesh = sink.build(name, scene);
  if (!mesh) return [];
  if (drawn) {
    for (const input of meshInputs(mesh)) drawn.update(input);
    mesh.dispose();
    return [];
  }
  const [faces] = meshFaces(mesh);
  mesh.dispose();
  const around: Box = [
    Infinity,
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
    -Infinity,
  ];
  for (let i = 0; i < faces!.positions.length; i++) {
    const v = faces!.positions[i]!,
      k = i % 3;
    around[k] = Math.min(around[k]!, v);
    around[k + 3] = Math.max(around[k + 3]!, v);
  }
  return [{ faces: faces!, box: around }];
}
/** Everything that stands in a room, as the game draws it. */
const STATIONS = [
  { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
  { plan: TUMBE_PLAN, furnish: TUMBE_FURNISH },
];
const solidsOf = (
  { plan, furnish }: (typeof STATIONS)[number],
  room: string,
  far: boolean,
) => [
  ...plan.fixtures
    .filter((f) => f.room === room)
    .flatMap((f) =>
      solid(f.id, (sink) =>
        (fixture[f.kind] ?? box)(
          sink.at(
            f.at[0]!,
            f.at[1]!,
            f.raisedM ?? 0,
            (f.rotationDeg * Math.PI) / 180,
          ),
          { ...f, size: stationFixtureSize(f) ?? [1, 1, 1], far },
        ),
      ),
    ),
  ...(furnish.rooms[room] ?? []).flatMap((row) =>
    solid(`${row[0]} at ${row[1]}, ${row[2]}, ${row[3]}`, (sink) =>
      dress(sink, createStationGeometry(0), { row, far }),
    ),
  ),
];
/** Towards the camera on foot, which can be turned all the way round. */
const CAMERA = Array.from({ length: 8 }, (_, i) => {
  const [turn, down] = [(i * Math.PI) / 4, 0.95];
  return [
    Math.sin(turn) * Math.sin(down),
    Math.cos(down),
    Math.cos(turn) * Math.sin(down),
  ] as const;
});
const CODE = ["../station/flat-overlaps.ts", "./shared-planes.test.ts"].map(
  (file) => readFileSync(new URL(file, import.meta.url)),
);
/** Draws everything, and measures it unless the very same was measured already. */
const once = (name: string, measure: () => string[]) => {
  drawn = createHash("sha256");
  measure();
  const digest = drawn.digest("hex");
  drawn = undefined;
  return measured(name, [...CODE, digest], () => expect(measure()).toEqual([]));
};
const GAP_M = 0.0004;
const AROUND_M = 0.3;
function overlaps(solids: readonly Solid[]) {
  const found: string[] = [];
  solids.forEach((a, i) => {
    for (const b of solids.slice(i + 1)) {
      const least = [0, 1, 2].map((k) => Math.max(a.box[k]!, b.box[k]!)),
        most = [3, 4, 5].map((k) => Math.min(a.box[k]!, b.box[k]!));
      if (least.some((v, k) => v > most[k]! + 0.001)) continue;
      for (const { a: one, b: two, areaM2, at } of flatOverlaps(
        // The lamps of a room light each piece by itself, so one paint is no excuse.
        [a.faces, { ...b.faces, paint: (c) => `${b.faces.paint?.(c)} too` }],
        {
          gapM: GAP_M,
          towards: CAMERA,
          leastM2: 0.001,
          within: [
            ...least.map((v) => v - AROUND_M),
            ...most.map((v) => v + AROUND_M),
          ] as unknown as Box,
        },
      ))
        if (one !== two)
          found.push(
            `${a.faces.name} and ${b.faces.name}: ${(areaM2 * 1e4).toFixed(0)} cm2 at ${at.map((v) => v.toFixed(2))}`,
          );
    }
  });
  return found;
}

describe("furniture and fixtures", () => {
  it("are noticed when two of them stand in one place", () => {
    const at = (name: string, x: number, paint: "metal" | "accent") =>
      solid(name, (sink) =>
        sink.at(x, 0).box(paint, [-0.5, -0.5, 0], [0.5, 0.5, 1]),
      );
    const found = (x: number, paint: "metal" | "accent") =>
      overlaps([...at("a", 0, "metal"), ...at("b", x, paint)]);
    expect(found(0.3, "accent").length).toBeGreaterThan(0);
    expect(found(0.3, "metal").length).toBeGreaterThan(0);
    expect(found(1.1, "accent")).toEqual([]);
  });
  it.each([false, true])(
    "never share a surface in any room (far: %s)",
    (far) =>
      once(`furniture in rooms, far: ${far}`, () =>
        STATIONS.flatMap((station) =>
          station.plan.rooms.flatMap(({ id }) =>
            overlaps(solidsOf(station, id, far)).map(
              (text) => `${station.plan.id} ${id}: ${text}`,
            ),
          ),
        ),
      ),
    120_000,
  );
  it.each([false, true])(
    "have no two surfaces in one place in themselves (far: %s)",
    (far) =>
      once(`each piece of furniture, far: ${far}`, () =>
        [...kit.ids()].flatMap((id) =>
          solid(id, (sink) =>
            dress(sink, createStationGeometry(0), {
              row: [id, 0, 0, 0, 0],
              far,
            }),
          ).flatMap(({ faces }) =>
            flatOverlaps([faces], {
              gapM: GAP_M,
              towards: CAMERA,
              leastM2: 0.0005,
            }).map(
              ({ areaM2, at, normal, gapM, paints }) =>
                `${id}: ${(areaM2 * 1e4).toFixed(0)} cm2 at ${at.map((v) => v.toFixed(2))} n ${normal.map((v) => v.toFixed(1))} gap ${(gapM * 1000).toFixed(1)} ${paints.join(" and ")}`,
            ),
          ),
        ),
      ),
    120_000,
  );
});
