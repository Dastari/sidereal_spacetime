import { describe, expect, it } from "vitest";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import * as designs from "@sidereal/content/prefabs";
import { wallSockets } from "./ship-wall-sockets";
import { buildStructure } from "./structure/build";
import { structureOfShip } from "./structure/from-ship";
import { toPlan } from "./structure/layers";
import { roomJoints } from "./structure/walls";
import {
  evenParts,
  wallJoints,
  type JointOutline,
  type JointPoint,
  type JointWall,
} from "./wall-joints";

const RULES = { proud: 0.02, reach: 0.6 },
  HALF = 0.125;
const wall = (
  id: string,
  a: JointPoint,
  b: JointPoint,
  more: Partial<JointWall> = {},
): JointWall => ({ id, a, b, look: "wall", half: HALF, top: 1, ...more });
const solve = (walls: JointWall[], solids: JointOutline[] = []) =>
  wallJoints(walls, solids, RULES);
/** Area two outlines that turn left have in common. */
function shared(a: JointOutline, b: JointOutline) {
  let left = [...a];
  b.forEach((p, i) => {
    const q = b[(i + 1) % b.length]!,
      side = (v: JointPoint) =>
        (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    left = left.flatMap((v, k) => {
      const w = left[(k + 1) % left.length]!,
        [s, t] = [side(v), side(w)],
        f = s / (s - t);
      return [
        ...(s >= 0 ? [v] : []),
        ...(s * t < 0
          ? [[v[0] + (w[0] - v[0]) * f, v[1] + (w[1] - v[1]) * f] as const]
          : []),
      ];
    });
  });
  return Math.abs(
    left.reduce((sum, [x, y], i) => {
      const [u, v] = left[(i + 1) % left.length]!;
      return sum + (x * v - u * y) / 2;
    }, 0),
  );
}
/** Everything that is drawn, seen from above. */
const shapes = ({ posts, runs }: ReturnType<typeof solve>): JointOutline[] => [
  ...[...posts.values()].map((p) => p.outline),
  ...runs.flatMap(({ a, b, half, start, end, wedges }) => {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]),
      [x, y] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long],
      at = (s: number, v: number): JointPoint => [
        a[0] + x * s - y * v,
        a[1] + y * s + x * v,
      ];
    return [
      ...(long - start - end > 0
        ? [
            [
              at(start, -half),
              at(long - end, -half),
              at(long - end, half),
              at(start, half),
            ],
          ]
        : []),
      ...wedges.flatMap((wedge) => (wedge ? [wedge] : [])),
    ];
  }),
];
const most = (all: JointOutline[]) =>
  Math.max(
    0,
    ...all.flatMap((a, i) => all.slice(0, i).map((b) => shared(a, b))),
  );
const most2 = (a: JointOutline[], b: JointOutline[]) =>
  Math.max(0, ...a.flatMap((p) => b.map((q) => shared(p, q))));
const box = (x: number, y: number, w: number, d: number): JointOutline => [
  [x - w / 2, y - d / 2],
  [x + w / 2, y - d / 2],
  [x + w / 2, y + d / 2],
  [x - w / 2, y + d / 2],
];

describe("where walls meet", () => {
  it("puts one post in a corner, a T and a crossing, and no wall in it", () => {
    const joints = solve([
      wall("w", [0, 0], [4, 0]),
      wall("corner", [0, 0], [0, 3]),
      wall("tee", [2, 0], [2, 3]),
      wall("cross", [1, 1.5], [3, 1.5]),
    ]);
    expect(
      Object.fromEntries([...joints.posts].map(([key, p]) => [key, p.kind])),
    ).toEqual({
      "0,0": "corner",
      "2,0": "tee",
      "2,1.5": "cross",
      "4,0": "end",
      "0,3": "end",
      "2,3": "end",
      "1,1.5": "end",
      "3,1.5": "end",
    });
    // Each wall stops at the face of its post: nothing lies in anything, and no gap is left.
    expect(most(shapes(joints))).toBeLessThan(1e-9);
    for (const run of joints.runs)
      expect(run).toMatchObject({
        start: expect.closeTo(HALF + 0.02),
        end: expect.closeTo(HALF + 0.02),
        closed: [true, true],
      });
  });
  it("lets a wall go on where nothing changes, and marks where something does", () => {
    const joints = solve([
      wall("a", [0, 0], [1, 0]),
      wall("b", [2, 0], [1, 0]),
      wall("high", [2, 0], [3, 0], { top: 2 }),
      wall("door", [3, 0], [5, 0], { look: "door", door: true, top: 2 }),
    ]);
    expect(joints.runs.map((r) => r.walls)).toEqual([
      ["a", "b"],
      ["high"],
      ["door"],
    ]);
    expect(joints.posts.get("2,0")).toMatchObject({ kind: "change", top: 2 });
    // The frame of a door ends a wall that comes straight at it.
    expect(joints.posts.has("3,0")).toBe(false);
  });
  it("stops at the hull, and closes the rest before a slant", () => {
    const hull: JointOutline = [
        [-0.25, -2],
        [0.25, -2],
        [0.25, 0.75],
        [-0.25, 0.75],
      ],
      straight = solve([wall("w", [0, 0], [2, 0])], [hull]).runs[0]!;
    expect([straight.start, straight.wedges[0]]).toEqual([0.25, undefined]);
    // The face runs through the end of the wall at 45 degrees.
    const slant: JointOutline = [
        [-2, -3],
        [2, 1],
        [1, 2],
        [-3, -2],
      ],
      joints = solve([wall("w", [0, 0], [3, 0])], [slant]);
    expect(joints.posts.has("0,0")).toBe(false);
    expect(joints.runs[0]!.wedges[0]).toHaveLength(3);
    expect(most([...shapes(joints), slant])).toBeLessThan(1e-7);
    // A short wall between two things does not take one for the other.
    const far: JointOutline = [
      [0.9, -1],
      [1.2, -1],
      [1.2, 1],
      [0.9, 1],
    ];
    expect(
      solve([wall("w", [0, 0], [1, 0])], [hull, far]).runs[0],
    ).toMatchObject({ start: 0.25, end: expect.closeTo(0.1) });
  });
  it("draws walls that lie on each other once, and names them", () => {
    const joints = solve([
      wall("low", [0, 0], [2, 0]),
      wall("high", [1, 0], [2, 0], { top: 2 }),
    ]);
    expect(joints.doubles).toEqual([{ id: "low", on: "high" }]);
    expect(most(shapes(joints))).toBeLessThan(1e-9);
  });
  it("shares a length out without a sliver", () => {
    expect(evenParts(3.3, 1)).toHaveLength(3);
    expect(Math.min(...evenParts(3.3, 1))).toBeCloseTo(1.1);
    expect(evenParts(0.2, 1)).toEqual([0.2]);
  });
});

describe("the walls of every ship", () => {
  const catalog = defaultPrefabComponentCatalog(),
    plans = [
      ...designs.SHIP_PLANS,
      ...designs.STATION_PLANS,
      designs.STATION_CORE_PLAN,
    ];
  it.each(plans.map((plan) => [plan.id, plan] as const))(
    "%s: no wall lies on or in another one",
    (_, plan) => {
      const input = structureOfShip(plan, catalog, 0, 32);
      if (!input.volumes.some((v) => v.rooms)) return;
      const joints = roomJoints(input);
      expect(joints.doubles).toEqual([]);
      const drawn = shapes(joints);
      // The hull is one shell, whose own sides meet in mitres.
      for (const shape of drawn)
        expect(
          most2(
            [shape],
            [...drawn.filter((s) => s !== shape), ...joints.solids],
          ),
        ).toBeLessThan(2e-5);
    },
  );
  it.each(plans.map((plan) => [plan.id, plan] as const))(
    "%s: nothing on a wall reaches into another one",
    (_, plan) => {
      const input = structureOfShip(plan, catalog, 0, 32);
      if (!input.volumes.some((v) => v.rooms)) return;
      const joints = roomJoints(input),
        others = [...shapes(joints), ...joints.solids],
        hung: { on: string; outline: JointOutline }[] = [],
        found = buildStructure(input).layers.flatMap((layer) => {
          const { part, axis, points, from, to, frame, zone } = layer;
          if (
            axis === "along" ||
            !/^wall\.(lamp|shelf|equipment|leaf)/.test(part)
          )
            return [];
          const us = points.map(([u]) => u),
            vs = axis === "up" ? points.map(([, v]) => v) : [from, to],
            // In front of its own wall, whose face is two texels from its line.
            [u0, u1] = [Math.min(...us), Math.max(...us)],
            [v0, v1] = [Math.max(2.1, Math.min(...vs)), Math.max(...vs)];
          if (v1 <= v0) return [];
          const outline = [
              [u0, v0],
              [u1, v0],
              [u1, v1],
              [u0, v1],
            ].map(([u, v]) => toPlan(frame, u!, v!)),
            on = `${frame.x},${frame.y},${frame.turn}`,
            most = most2(
              [outline],
              [
                ...others,
                // Nor may it touch what hangs on the next wall.
                ...hung.filter((h) => h.on !== on).map((h) => h.outline),
              ],
            );
          hung.push({ on, outline });
          return most > 2e-5
            ? [
                `${part} in ${zone}: ${(most * 1e4).toFixed(1)} cm2 at ${outline[0]}`,
              ]
            : [];
        });
      expect(found).toEqual([]);
    },
  );
  it("keeps the walls of the native kit apart", () => {
    for (const design of [...designs.PREFAB_SHIPS, ...designs.RETIRED_SHIPS]) {
      const { partitions, ...deck } = deriveInterior(design, 0, catalog),
        { spans, posts, doubles } = wallSockets({ partitions, ...deck });
      expect([design.id, doubles]).toEqual([design.id, []]);
      const boxes = [
        ...[...posts.values()].map(({ x, y, w, d }) => box(x, y, w, d)),
        ...partitions.map((w) => {
          const { start, end } = spans.get(w)!,
            long = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) - start - end,
            [dx, dy] = [Math.sign(w.b[0] - w.a[0]), Math.sign(w.b[1] - w.a[1])],
            wide = 0.25 * (w.variant === "reinforced" ? 1.5 : 1);
          return box(
            w.a[0] + dx * (start + long / 2),
            w.a[1] + dy * (start + long / 2),
            dx ? long : wide,
            dy ? long : wide,
          );
        }),
      ];
      expect([design.id, most(boxes)]).toEqual([design.id, expect.closeTo(0)]);
    }
  });
});
