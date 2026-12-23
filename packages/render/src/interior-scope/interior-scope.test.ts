import { describe, expect, it } from "vitest";
import type { VisibilityRoom } from "@sidereal/sim/interior-visibility";
import { createRoomMap } from "./room-map";
import {
  createRoomScope,
  ROOM_COVER_S,
  ROOM_HOLD_S,
  ROOM_REVEAL_S,
} from "./room-scope";
import {
  ALWAYS,
  drawnGroups,
  packIndices,
  sortTriangles,
  type PartRange,
} from "./triangle-rooms";

const room = (
  roomId: string,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): VisibilityRoom => ({
  roomId,
  minX,
  minY,
  maxX,
  maxY,
  polygons: [
    [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ],
  ],
});
/** Two cabins either side of x = 4, and a third fore of the first. */
const map = createRoomMap([
  room("a", 0, 0, 4, 4),
  room("b", 4, 0, 8, 4),
  room("c", 0, 4, 4, 8),
]);
const scope = () => {
  const rooms = createRoomScope(map);
  const step = (
    visible: string[] | undefined,
    x = 2,
    y = 2,
    dt = 0.05,
    reducedMotion = false,
  ) => rooms.step({ visible, x, y, dt, reducedMotion });
  const run = (seconds: number, ...input: Parameters<typeof step>) => {
    for (let t = 0; t < seconds - 1e-9; t += 0.05) step(...input);
  };
  return { rooms, step, run };
};

describe("rooms by position", () => {
  it("finds the room, and the closest one from a sill", () => {
    expect(map.roomAt(1, 1)).toBe("a");
    expect(map.roomAt(5, 1)).toBe("b");
    expect(map.roomAt(5, 5)).toBeUndefined();
    expect(map.nearest(-0.2, 1, 0.75)).toBe("a");
    expect(map.nearest(-2, 1, 0.75)).toBeUndefined();
  });
});

describe("drawn rooms for a visitor", () => {
  it("starts on the server's answer without a fade", () => {
    const { rooms, step } = scope();
    step(["a", "b"]);
    expect([...rooms.drawn]).toEqual(["a", "b"]);
    expect(rooms.fading.size).toBe(0);
  });

  it("shows the own room while the server's answer is on the way", () => {
    const { rooms, step } = scope();
    step(undefined);
    expect([...rooms.drawn]).toEqual(["a"]);
  });

  it("draws a revealed room at once under a cover that fades", () => {
    const { rooms, step, run } = scope();
    step(["a"]);
    step(["a", "b"]);
    expect(rooms.drawn.has("b")).toBe(true);
    const first = rooms.fading.get("b")!;
    expect(first).toBeGreaterThan(0.5);
    step(["a", "b"]);
    expect(rooms.fading.get("b")!).toBeLessThan(first);
    run(ROOM_REVEAL_S, ["a", "b"]);
    expect(rooms.fading.size).toBe(0);
  });

  it("holds a room for a moment, fades it, then stops drawing it", () => {
    const { rooms, step, run } = scope();
    step(["a", "b"]);
    run(ROOM_HOLD_S - 0.1, ["a"]);
    expect(rooms.drawn.has("b")).toBe(true);
    expect(rooms.fading.size).toBe(0);
    run(0.25, ["a"]);
    expect(rooms.fading.get("b")).toBeGreaterThan(0);
    run(ROOM_COVER_S + 0.1, ["a"]);
    expect([...rooms.drawn]).toEqual(["a"]);
    expect(rooms.fading.size).toBe(0);
  });

  it("does not flicker when a half open door keeps changing its answer", () => {
    const { rooms, step } = scope();
    step(["a", "b"]);
    const revision = rooms.revision;
    for (let i = 0; i < 60; i++) {
      step(i % 6 < 3 ? ["a"] : ["a", "b"]);
      expect(rooms.drawn.has("b")).toBe(true);
      expect(rooms.fading.size).toBe(0);
    }
    expect(rooms.revision).toBe(revision);
  });

  it("turns round smoothly when the door opens again during the fade", () => {
    const { rooms, step, run } = scope();
    step(["a", "b"]);
    run(ROOM_HOLD_S + 0.2, ["a"]);
    const cover = rooms.fading.get("b")!;
    step(["a", "b"]);
    expect(rooms.drawn.has("b")).toBe(true);
    expect(rooms.fading.get("b") ?? 0).toBeLessThan(cover);
  });

  it("opens the next room the moment the own body is drawn in it", () => {
    const { rooms, step } = scope();
    step(["a"], 3.9);
    // The server still answers for the old room while the walk runs ahead.
    step(["a"], 4.1);
    expect([...rooms.drawn].sort()).toEqual(["a", "b"]);
    expect(rooms.fading.size).toBe(0);
  });

  it("keeps the last answer through a missing or empty one", () => {
    const { rooms, step, run } = scope();
    step(["a", "b"]);
    run(2, undefined);
    run(2, []);
    expect([...rooms.drawn]).toEqual(["a", "b"]);
  });

  it("never leaves a person between two rooms without one", () => {
    const { rooms, step, run } = scope();
    step(["a"]);
    run(3, [], -0.4);
    expect([...rooms.drawn]).toEqual(["a"]);
    run(3, [], -3);
    expect([...rooms.drawn]).toEqual(["a"]);
  });

  it("changes without any fade when motion is reduced", () => {
    const { rooms, step, run } = scope();
    step(["a"], 2, 2, 0.05, true);
    step(["a", "b"], 2, 2, 0.05, true);
    expect(rooms.drawn.has("b")).toBe(true);
    expect(rooms.fading.size).toBe(0);
    run(ROOM_HOLD_S + 0.15, ["a"], 2, 2, 0.05, true);
    expect(rooms.drawn.has("b")).toBe(false);
    expect(rooms.fading.size).toBe(0);
  });
});

/** One quad (two triangles) from four corners in ship axes: x starboard, y fore, h up. */
function parts(
  list: {
    corners: [number, number, number][];
    normal: [number, number, number];
    role?: string;
    placed?: boolean;
  }[],
  rooms = map,
) {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    ranges: PartRange[] = [];
  for (const { corners, normal, role, placed } of list) {
    const base = positions.length / 3;
    for (const [x, y, h] of corners) {
      positions.push(x, h, -y);
      normals.push(normal[0], normal[2], -normal[1]);
    }
    ranges.push({ first: indices.length / 3, count: 2, role, placed });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const sorted = sortTriangles(rooms, indices, positions, ranges, { normals });
  const seenFrom = (part: number) => {
    const run = sorted.runs.find(
      (r) => r.first <= part * 2 && part * 2 < r.first + r.count,
    )!;
    return run.group === ALWAYS
      ? "always"
      : sorted.groups[run.group].map((i) => rooms.ids[i]);
  };
  return { sorted, seenFrom, indices };
}
const floor = (x0: number, y0: number, x1: number, y1: number, h = 0.19) =>
  [
    [x0, y0, h],
    [x1, y0, h],
    [x1, y1, h],
    [x0, y1, h],
  ] as [number, number, number][];
const upright = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  h0: number,
  h1: number,
) =>
  [
    [x0, y0, h0],
    [x1, y1, h0],
    [x1, y1, h1],
    [x0, y0, h1],
  ] as [number, number, number][];

describe("ship triangles by room", () => {
  it("sorts floors, fittings, partitions and hull", () => {
    const up: [number, number, number] = [0, 0, 1];
    const { seenFrom } = parts([
      { corners: floor(1, 1, 2, 2), normal: up, role: "floor" },
      // A bunk whose edge leans over the wall line belongs to the room it stands in.
      {
        corners: floor(4.05, 1, 5, 2, 0.8),
        normal: up,
        role: "equipment",
        placed: true,
      },
      // Both faces of the partition at x = 4, and its top.
      {
        corners: upright(3.9, 1, 3.9, 2, 0.2, 1.6),
        normal: [-1, 0, 0],
        role: "wall",
      },
      {
        corners: upright(4.1, 1, 4.1, 2, 0.2, 1.6),
        normal: [1, 0, 0],
        role: "wall",
      },
      { corners: floor(3.9, 1, 4.1, 2, 1.75), normal: up, role: "wall" },
      // Exterior wall at x = 8: skin, cabin face, and the strip above the covers.
      {
        corners: upright(8.1, 1, 8.1, 2, 0, 2),
        normal: [1, 0, 0],
        role: "hull",
      },
      {
        corners: upright(7.85, 1, 7.85, 2, 0.2, 1.6),
        normal: [-1, 0, 0],
        role: "wall",
      },
      {
        corners: upright(7.85, 1, 7.85, 2, 1.6, 2),
        normal: [-1, 0, 0],
        role: "wall",
      },
      // An engine outside the hull.
      {
        corners: floor(9, 1, 10, 2),
        normal: up,
        role: "equipment",
        placed: true,
      },
    ]);
    expect(seenFrom(0)).toEqual(["a"]);
    expect(seenFrom(1)).toEqual(["b"]);
    expect(seenFrom(2)).toEqual(["a"]);
    expect(seenFrom(3)).toEqual(["b"]);
    expect(seenFrom(4)).toEqual(["a", "b"]);
    expect(seenFrom(5)).toBe("always");
    expect(seenFrom(6)).toEqual(["b"]);
    expect(seenFrom(7)).toBe("always");
    expect(seenFrom(8)).toBe("always");
  });

  it("leaves no stub of a wall between two hidden rooms at the corner of a shown one", () => {
    const up: [number, number, number] = [0, 0, 1];
    // The wall between "left" and "right" meets the long wall of "hall" at (4, 4).
    const corner = createRoomMap([
      room("hall", 0, 0, 8, 4),
      room("left", 0, 4, 4, 8),
      room("right", 4, 4, 8, 8),
    ]);
    const { seenFrom } = parts(
      [
        { corners: floor(3.9, 4.1, 4.1, 5, 1.75), normal: up, role: "wall" },
        { corners: floor(3.9, 3.9, 4.1, 4.1, 1.75), normal: up, role: "wall" },
        { corners: floor(2, 3.9, 3.9, 4.1, 1.75), normal: up, role: "wall" },
      ],
      corner,
    );
    expect(seenFrom(0)).toEqual(["left", "right"]);
    expect(seenFrom(1)).toContain("hall");
    expect(seenFrom(2)).toEqual(["hall", "left"]);
  });

  it("hides the end of a wall between two hidden rooms where it meets the hull", () => {
    const up: [number, number, number] = [0, 0, 1];
    // The wall at x = 4 meets the hull at y = 0; the hull top is cut higher.
    const { seenFrom } = parts([
      { corners: floor(3.9, 0.05, 4.1, 0.25, 1.75), normal: up, role: "wall" },
      // A slanted hull leaves a room on one side only.
      { corners: floor(3.9, 7.7, 4.1, 7.9, 1.75), normal: up, role: "wall" },
      { corners: floor(3.9, -0.1, 4.1, 0.1, 2), normal: up, role: "hull" },
      { corners: floor(1, -0.1, 3, 0.1, 2), normal: up, role: "hull" },
      // The upright face of that end, and the hull skin cut at the same height.
      {
        corners: upright(8.02, 1, 8.02, 2, 0.2, 1.75),
        normal: [1, 0, 0],
        role: "wall",
      },
      {
        corners: upright(8.02, 1, 8.02, 2, 0.2, 1.75),
        normal: [1, 0, 0],
        role: "hull",
      },
    ]);
    expect(seenFrom(0)).toEqual(["a", "b"]);
    expect(seenFrom(1)).toEqual(["c"]);
    expect(seenFrom(2)).toBe("always");
    expect(seenFrom(3)).toBe("always");
    expect(seenFrom(4)).toEqual(["b"]);
    expect(seenFrom(5)).toBe("always");
  });

  it("packs exactly the drawn triangles and keeps the source untouched", () => {
    const up: [number, number, number] = [0, 0, 1];
    const { sorted, indices } = parts([
      { corners: floor(1, 1, 2, 2), normal: up, role: "floor" },
      { corners: floor(5, 1, 6, 2), normal: up, role: "floor" },
      { corners: floor(9, 9, 10, 10), normal: up, role: "floor" },
    ]);
    const before = [...indices];
    const out = new Uint16Array(indices.length);
    const only = (id: string) => drawnGroups(sorted, (i) => map.ids[i] === id);
    expect(packIndices(indices, sorted.runs, only("b"), out)).toBe(12);
    expect([...out]).toEqual([...before.slice(6), 0, 0, 0, 0, 0, 0]);
    expect(packIndices(indices, sorted.runs, only("none"), out)).toBe(6);
    expect(packIndices(indices, sorted.runs, [true, true, true], out)).toBe(18);
    expect([...out]).toEqual(before);
    expect(indices).toEqual(before);
  });
});
