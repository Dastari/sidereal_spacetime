import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import {
  sampleLayers,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import { findCoplanarOverlaps } from "../prefab-ship/coplanar";
import { createStationGeometry, type StationSink } from "../station/geometry";
import { craterCells, drawLayers } from "./draw";

const parts = (
  layers: readonly StructureLayer[],
  hits: Parameters<typeof drawLayers>[2] = [],
) => {
  const triangles: number[][][] = [],
    normals: number[][] = [];
  const sink = {
    mesh({
      positions,
      normals: n,
      indices,
    }: Parameters<StationSink["mesh"]>[0]) {
      for (let i = 0; i < indices.length; i += 3) {
        triangles.push(
          [0, 1, 2].map((k) =>
            [0, 1, 2].map((c) => positions[indices[i + k]! * 3 + c]! * 16),
          ),
        );
        normals.push([0, 1, 2].map((c) => n[indices[i]! * 3 + c]!));
      }
    },
    at: () => sink,
  } as unknown as StationSink;
  drawLayers(layers, () => sink, hits);
  return { triangles, normals };
};
const box = (over: Partial<StructureLayer> = {}): StructureLayer => ({
  part: "test",
  role: "plate",
  slot: "primary",
  zone: "a",
  frame: { x: 1, y: 2, turn: Math.PI / 2 },
  axis: "across",
  points: [
    [0, 4],
    [40, 4],
    [40, 20],
    [0, 20],
  ],
  from: 0,
  to: 4,
  ...over,
});
/** Volume inside a closed surface: every face looks outwards. */
const volume = (triangles: number[][][]) =>
  triangles.reduce((sum, [a, b, c]) => {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = [a!, b!, c!] as [
      number[],
      number[],
      number[],
    ];
    return (
      sum +
      (ax! * (by! * cz! - bz! * cy!) -
        ay! * (bx! * cz! - bz! * cx!) +
        az! * (bx! * cy! - by! * cx!)) /
        6
    );
  }, 0);

describe("structure drawing", () => {
  it.each(["up", "across", "along"] as const)(
    "draws a closed box with its faces outwards, %s",
    (axis) => {
      expect(volume(parts([box({ axis })]).triangles)).toBeCloseTo(
        40 * 16 * 4,
        3,
      );
      const soft = volume(parts([box({ axis, soft: [0.6, 0.8] })]).triangles);
      expect(soft).toBeLessThan(40 * 16 * 4);
      expect(soft).toBeGreaterThan(40 * 16 * 4 * 0.85);
    },
  );
  it.each(["up", "across", "along"] as const)(
    "draws a hollow shape closed, whole and with a hole in it, %s",
    (axis) => {
      const points = [
          [0, 0],
          [40, 0],
          [40, 8],
          [16, 8],
          [16, 24],
          [0, 24],
        ] as const,
        size = (40 * 8 + 16 * 16) * 4,
        layer = box({ axis, points, frame: { x: 0, y: 0, turn: 0 } });
      expect(volume(parts([layer]).triangles)).toBeCloseTo(size, 3);
      const middle = { up: [16, 8, 2], across: [16, 2, 8], along: [2, 16, 8] }[
          axis
        ] as [number, number, number],
        hit = craterCells(middle, 4),
        lost = [
          ...sampleLayers([layer], [-1, -1, -1, 42, 42, 42]).keys(),
        ].filter((key) => hit.gone.has(key)).length;
      expect(lost).toBeGreaterThan(50);
      expect(volume(parts([layer], [hit]).triangles)).toBeCloseTo(
        size - lost,
        2,
      );
    },
  );
  it("draws a proud face beyond its cells", () => {
    expect(volume(parts([box({ proud: [0, 0.25] })]).triangles)).toBeCloseTo(
      40 * 16 * 4.25,
      3,
    );
  });
  it.each(PREFAB_SHIPS.map(({ id }) => id))(
    "%s has no two parts that show in one plane",
    (id) => {
      for (const cut of [32, undefined]) {
        const { layers } = buildStructure(
            structureOfShip(
              prefabById(id)!,
              defaultPrefabComponentCatalog(),
              0,
              cut,
            ),
          ),
          sources = layers.flatMap((layer, i) => {
            if (layer.role === "glass") return [];
            const positions: number[] = [],
              indices: number[] = [];
            drawLayers([layer], () => ({
              ...createStationGeometry(0),
              mesh(part) {
                const n = positions.length / 3;
                positions.push(...Array.from(part.positions));
                indices.push(...Array.from(part.indices, (k) => k + n));
              },
            }));
            return [
              {
                source: `${layer.part}#${i}`,
                positions,
                indices,
                material: `${layer.slot}:${layer.shade ?? 1}:${layer.zone}`,
              },
            ];
          }),
          // Slivers where two rounded corners touch are smaller than a coin.
          seen = findCoplanarOverlaps(sources, { exposedOnly: true }).filter(
            ({ area }) => area > 0.01,
          );
        expect(
          seen.map(({ a, b, area }) => [a, b, area]),
          `cut at ${cut}`,
        ).toEqual([]);
      }
    },
  );
  it("cuts a hole that keeps the surface closed", () => {
    const hit = craterCells([14, 45, 12], 5),
      { triangles } = parts([box()], [hit]),
      // The box stands at x 12..16, y 32..72, z 4..20.
      lost = [...hit.gone].filter((key) => {
        const [x, y, z] = key.split(",").map(Number) as [
          number,
          number,
          number,
        ];
        return x >= 12 && x < 16 && y >= 32 && y < 72 && z >= 4 && z < 20;
      }).length;
    expect(lost).toBeGreaterThan(50);
    expect(volume(triangles)).toBeCloseTo(40 * 16 * 4 - lost, 2);
  });
  it.each(
    PREFAB_SHIPS.flatMap(
      ({ id }) =>
        [
          [id, 32, 250],
          [id, undefined, 125],
        ] as const,
    ),
  )(
    "%s cut at %s costs under %i triangles for each floor tile",
    (id, cut, most) => {
      const input = structureOfShip(
          prefabById(id)!,
          defaultPrefabComponentCatalog(),
          0,
          cut,
        ),
        near = createStationGeometry(0),
        far = createStationGeometry(0),
        { layers } = buildStructure(input);
      drawLayers(layers, () => near);
      drawLayers(layers, () => far, [], true);
      expect(near.triangles / input.floors.length).toBeLessThan(most);
      expect(far.triangles / near.triangles).toBeLessThan(0.65);
    },
  );
});
