import type { Pt } from "@sidereal/content/construction-grammar";
import { expect, it } from "vitest";
import { EDITABLE_PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type {
  DerivedInterior,
  DerivedEdge,
} from "@sidereal/content/ship-prefab";
import {
  compileAuthoredTemplatePlan,
  type AuthoredTemplateInstance,
} from "./authored-template-plan";
import { wallSockets } from "./ship-wall-sockets";

const options = { catalog: defaultPrefabComponentCatalog() };
const crest = compileAuthoredTemplatePlan(prefabById("fed.m.crest")!, options);

function edge(a: Pt, b: Pt, extra: Partial<DerivedEdge> = {}): DerivedEdge {
  return {
    a,
    b,
    variant: "panel",
    rooms: ["a", "b"],
    exterior: false,
    type: "wall.full",
    ...extra,
  };
}
function layout(
  partitions: DerivedEdge[],
  exteriorWalls: DerivedEdge[] = [],
  doors: DerivedInterior["doors"] = [],
) {
  return wallSockets({
    ...crest.interiors[0],
    partitions,
    exteriorWalls,
    doors,
  });
}

// Measure the transformed source envelopes, independent of the socket solver.
function footprint(row: AuthoredTemplateInstance) {
  const post = row.piece === "post.normal";
  return row.matrix.slice(0, 2).map((r) => {
    const c = r[3] + (post ? 0 : r[0] * 0.5);
    const h = Math.abs(r[0]) * (post ? 0.125 : 0.5) + Math.abs(r[1]) * 0.125;
    return [c - h, c + h];
  });
}
it("seats both sides of the Crest bunk room against the lining instead of the hull centreline", () => {
  for (const x of [4, 8]) {
    const i = crest.interiors[0].partitions.findIndex(
      (w) => w.a[0] === x && w.a[1] === 9 && w.b[1] === 10,
    );
    const wall = crest.instances.find((r) => r.object === "deck0:wall" + i)!;
    const end = crest.instances.find(
      (r) => r.object === "deck0:joint:" + x + ",10",
    )!;
    expect(footprint(wall)).toEqual([
      [x - 0.125, x + 0.125],
      [9, 9.625],
    ]);
    expect(footprint(end)).toEqual([
      [x - 0.125, x + 0.125],
      [9.625, 9.75],
    ]);
    expect(end.matrix[2]).toEqual(wall.matrix[2]);
  }
});
it("uses the same joint in every direction for L, T, X, reinforced and low runs", () => {
  const offsets: Pt[] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (let turn = 0; turn < 4; turn++)
    for (const count of [2, 3, 4]) {
      const walls = Array.from({ length: count }, (_, i) =>
        edge([0, 0], offsets[(turn + i) % 4], {
          variant: i === 1 ? "reinforced" : "panel",
          type: i ? "wall.glazed" : "wall.half",
        }),
      );
      const { posts, spans } = layout(walls);
      expect([...posts.values()]).toEqual([
        { x: 0, y: 0, w: 0.375, d: 0.375, height: 1.5625 },
      ]);
      expect([...spans.values()]).toEqual(
        walls.map(() => ({ start: 0.1875, end: 0 })),
      );
      const reversed = layout(
        walls.map((w) => ({ ...w, a: w.b, b: w.a })).reverse(),
      );
      expect(reversed.posts).toEqual(posts);
      expect([...reversed.spans.values()]).toEqual(
        walls.map(() => ({ start: 0, end: 0.1875 })),
      );
      const low = layout(walls.map((w) => ({ ...w, type: "wall.half" })));
      expect(low.posts.get("0,0")?.height).toBe(1.1);
    }
});
it("keeps collinear tiles full length and respects the moving door jamb", () => {
  const a = edge([-1, 0], [0, 0]),
    b = edge([0, 0], [1, 0]);
  expect(layout([a, b]).posts.size).toBe(0);
  expect(layout([a, b]).spans.get(a)).toEqual({ start: 0, end: 0 });
  const { posts, spans } = layout(
    [a],
    [],
    [
      {
        ...edge([0, 0], [0, 2]),
        type: "door.standard",
        id: "door",
        clearWidthM: 1.2,
      },
    ],
  );
  expect(posts.size).toBe(0);
  expect(spans.get(a)).toEqual({ start: 0, end: 0.1875 });
});
it("cuts leaf recesses into the Petrel's end connectors as well as its walls", () => {
  const plan = compileAuthoredTemplatePlan(
    prefabById("fed.s.petrel-fleet")!,
    options,
  );
  const joint = plan.instances.filter((r) =>
    r.object.startsWith("deck0:joint:12,0"),
  );
  expect(joint.length).toBeGreaterThan(0);
  for (const r of joint) {
    expect(r.object).toContain("leaf-recess");
    expect(r.clipPlanes?.length).toBeGreaterThan(0);
    expect(footprint(r)[1]).toEqual([0.25, 0.375]);
  }
});
it("has no intersecting socket volumes across the editable fleet", () => {
  const overlaps: string[] = [];
  for (const doc of EDITABLE_PREFAB_SHIPS) {
    const p = compileAuthoredTemplatePlan(doc, options);
    // An access cut can create several disjoint fragments of one source tile.
    const parts = new Map<string, number[][]>();
    for (const r of p.instances) {
      const id = r.object.match(/^deck\d+:(wall\d+|joint:[^:]+)/)?.[0];
      if (!id || parts.has(id)) continue;
      const box = footprint(r);
      if (box.some(([lo, hi]) => hi <= lo))
        overlaps.push(doc.id + " empty " + id);
      for (const [other, b] of parts) {
        if (id.split(":")[0] !== other.split(":")[0]) continue;
        if (box.every(([l, h], k) => l < b[k][1] - 1e-6 && h > b[k][0] + 1e-6))
          overlaps.push([doc.id, id, other].join(" "));
      }
      parts.set(id, box);
    }
  }
  expect(overlaps).toEqual([]);
});

it("keeps both straight and diagonal wing returns outside the Crest cabins", () => {
  // The plate corners reach beyond y=0 and y=10 before trimming. A miter
  // alone used to leave dark fins in both the bunk room and workshop.
  for (const [region, y, sign] of [
    ["plate-p", 10, 1],
    ["plate-s", 0, -1],
  ] as const) {
    const ends = crest.instances.filter(
      (row) =>
        row.region === region &&
        row.piece.startsWith("hull.straight.") &&
        Math.min(
          sign * (row.matrix[1][3] - y),
          sign * (row.matrix[1][3] + row.matrix[1][0] - y),
        ) < 0,
    );
    expect(ends).toHaveLength(2);
    for (const end of ends)
      expect(
        end.clipPlanes?.some(
          ([nx, ny, nz, d]) =>
            nx === 0 && ny === sign && nz === 0 && d === -sign * y,
        ),
      ).toBe(true);
  }
});
