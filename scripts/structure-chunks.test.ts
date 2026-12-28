import { expect, it } from "vitest";
import type { StructureLayer } from "@sidereal/sim/structure/layers";
import { drawLayers } from "../packages/render/src/structure/draw";
import {
  chunkIndex,
  EDGE,
  packChunks,
} from "./prefab-render-harness/structure-chunks";
import { PLAIN_AT } from "../packages/render/src/structure/skin-map";

const plate = (x: number): StructureLayer => ({
  part: "floor.base",
  role: "floor",
  slot: "primary",
  zone: "room",
  frame: { x, y: 0, turn: 0 },
  axis: "up",
  points: [
    [0, 0],
    [EDGE, 0],
    [EDGE, 16],
    [0, 16],
  ],
  from: 0,
  to: 3,
  soft: [0.25, 0.25],
});

it("matches the original cut and scorch on both sides of a chunk seam and leaves distant plates alone", () => {
  const layers = [plate(-4), plate(0), plate(12)];
  const index = chunkIndex(layers);
  const empty = index.snapshot([]),
    hit = index.snapshot([
      [-1, 8, 2],
      [0, 8, 2],
    ]);
  expect([...hit.dirty].sort()).toEqual(["-1,0", "0,0"]);
  const blocks = index.all.flatMap((id) =>
    hit.dirty.has(id) ? hit.build(id) : empty.build(id),
  );
  const buffers = packChunks(blocks);
  expect(buffers.map((b) => b.group)).toEqual(["floor"]);
  const packed = buffers.flatMap(({ vertices, indices }) =>
    Array.from(indices, (i) => Array.from(vertices.slice(i * 9, i * 9 + 9))),
  );
  const expected: number[][] = [];
  drawLayers(
    layers,
    () => ({
      mesh({ positions: p, normals: n, uvs, indices, shades }) {
        for (const i of Array.from(indices))
          expected.push(
            [
              p[i * 3],
              p[i * 3 + 1],
              p[i * 3 + 2],
              n[i * 3],
              n[i * 3 + 1],
              n[i * 3 + 2],
              uvs?.[2 * i] ?? PLAIN_AT[0],
              uvs?.[2 * i + 1] ?? PLAIN_AT[1],
              shades?.[i] ?? 1,
            ].map(Math.fround),
          );
      },
    }),
    [hit.hole],
  );
  const triangles = (rows: number[][]) =>
    rows
      .flatMap((_, i) => (i % 3 ? [] : [JSON.stringify(rows.slice(i, i + 3))]))
      .sort();
  expect(triangles(packed)).toEqual(triangles(expected));
});

it("restores an overlapping long plate and its cell range on repair", () => {
  // The centroid owns the unbroken plate. Damage by its left edge also
  // changes a different range of exposed cells.
  const index = chunkIndex([plate(-1)]);
  const intact = index.snapshot([]);
  const wound = index.snapshot([[-8, 8, 2]]);
  expect([...wound.dirty].sort()).toEqual(["-1,0", "0,0"]);
  const repaired = index.snapshot([], wound.footprint);
  expect(repaired.dirty).toEqual(wound.dirty);
  expect(repaired.footprint.size).toBe(0);
  expect([...repaired.dirty].flatMap(repaired.build)).toEqual(
    index.all.flatMap(intact.build),
  );
});
