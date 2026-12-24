import { describe, expect, test, vi } from "vitest";
import {
  BELT_UNDER_M,
  BELT_Z_M,
  LEVEL_M,
  LOAD_CLEAR_M,
  PIECE_KINDS,
  WALK_CLEAR_M,
  lanePose,
  pieceShape,
  type Heading,
} from "@sidereal/content/conveyor";
import { machineLayout, type MachinePort } from "@sidereal/content/factory";
import { DEFAULT_DECK_CLEAR_HEIGHT_M } from "./cargo-containers";
import {
  applyRun,
  checkFixture,
  connectionNotices,
  FloorIndex,
  machinePorts,
  piecePorts,
  planRun,
  snapPiece,
  storePorts,
  type ConveyorPiece,
  type FactoryLayout,
  type FloorPort,
} from "./conveyor-layout";
import { canSnapProduct } from "./factory-connections";

const floor = (extra: Partial<FactoryLayout> = {}): FactoryLayout => ({
  bounds: { x0: 0, y0: 0, x1: 24, y1: 24 },
  ceilingM: 6,
  pieces: [],
  machines: [],
  stores: [],
  walls: [],
  walkways: [],
  ...extra,
});
let serial = 0;
const piece = (
  kind: ConveyorPiece["kind"],
  x: number,
  y: number,
  turns: Heading = 0,
  level = 0,
  extra: Partial<ConveyorPiece> = {},
): ConveyorPiece => ({
  id: "t" + serial++,
  kind,
  x,
  y,
  level,
  turns,
  ...extra,
});
const run = (
  layout: FactoryLayout,
  a: [number, number, number?],
  b: [number, number, number?],
) => {
  const plan = planRun(
    layout,
    { x: a[0], y: a[1], level: a[2] ?? 0 },
    { x: b[0], y: b[1], level: b[2] ?? 0 },
    () => "r" + serial++,
  );
  return { ...plan, layout: applyRun(layout, plan.pieces) };
};
const kinds = (pieces: ConveyorPiece[]) => pieces.map((p) => p.kind);

describe("dimensions", () => {
  test("belts meet machine ports and leave true clearance", () => {
    expect(
      machineLayout("smelter", "md").ports.find((p) => p.name === "solid_in")!
        .position[2],
    ).toBe(BELT_Z_M);
    // A load on one level passes under the frame of the next.
    expect(LEVEL_M - BELT_UNDER_M).toBeGreaterThan(LOAD_CLEAR_M);
    // A person walks under level 2, and its load fits a standard ship deck.
    expect(BELT_Z_M + 2 * LEVEL_M - BELT_UNDER_M).toBeGreaterThan(WALK_CLEAR_M);
    expect(BELT_Z_M + 2 * LEVEL_M + LOAD_CLEAR_M).toBeLessThan(
      DEFAULT_DECK_CLEAR_HEIGHT_M,
    );
  });
  test("every lane runs from its inlet to its outlet without a jump", () => {
    for (const kind of PIECE_KINDS)
      for (const rise of kind.startsWith("lift") ? [1, 2, 3] : [1]) {
        const shape = pieceShape(kind, rise);
        shape.lanes.forEach((lane, i) => {
          for (const [name, u] of [
            [lane.from, 0],
            [lane.to, 1],
          ] as const) {
            const port = shape.ports.find((p) => p.name === name)!;
            const a = (port.heading * Math.PI) / 2;
            const pose = lanePose(kind, i, u, rise);
            expect(pose.x, kind + name).toBeCloseTo(
              port.cell + Math.cos(a) / 2,
              9,
            );
            expect(pose.y, kind + name).toBeCloseTo(Math.sin(a) / 2, 9);
            expect(pose.z, kind + name).toBeCloseTo(port.level * LEVEL_M, 9);
          }
          let last = lanePose(kind, i, 0, rise);
          for (let n = 1; n <= 200; n++) {
            const next = lanePose(kind, i, n / 200, rise);
            const step = Math.hypot(
              next.x - last.x,
              next.y - last.y,
              next.z - last.z,
            );
            expect(step, kind + i).toBeLessThan(0.025);
            last = next;
          }
        });
      }
  });
});

describe("joining", () => {
  test("agrees with the machine port rule in every direction and level", () => {
    const asPort = (p: FloorPort): MachinePort => ({
      name: p.name,
      kind: "solid",
      direction: p.direction,
      position: [p.fx / 2, p.fy / 2, BELT_Z_M + p.level * LEVEL_M],
      normal: [
        [1, 0, 0],
        [0, 1, 0],
        [-1, 0, 0],
        [0, -1, 0],
      ][p.heading] as [number, number, number],
    });
    const a = piece("splitter", 5, 5);
    for (const kind of PIECE_KINDS)
      for (let x = 4; x <= 6; x++)
        for (let y = 4; y <= 6; y++)
          for (let level = 0; level < 2; level++)
            for (const turns of [0, 1, 2, 3] as const) {
              if (x === 5 && y === 5) continue;
              const b = piece(kind, x, y, turns, level);
              const index = new FloorIndex(floor({ pieces: [a, b] }));
              for (const p of piecePorts(a))
                expect(index.mate(p)?.owner === b.id).toBe(
                  piecePorts(b).some((q) =>
                    canSnapProduct(asPort(p), asPort(q)),
                  ),
                );
            }
  });
  test("a belt passing above never joins, and says so", () => {
    const low = piece("straight", 4, 4);
    const high = piece("straight", 5, 4, 0, 1);
    const layout = floor({ pieces: [low, high] });
    const index = new FloorIndex(layout);
    expect(index.mate(piecePorts(low)[1])).toBeUndefined();
    const notice = connectionNotices(layout && index).find(
      (n) => n.owner === low.id,
    )!;
    expect(notice.code).toBe("passes-over");
    expect(notice.message).toContain("above");
  });
  test("tells why ends do not join", () => {
    const layout = floor({
      pieces: [
        piece("straight", 1, 1),
        piece("straight", 2, 1, 2),
        piece("straight", 1, 3),
        piece("straight", 2, 3, 1),
        piece("straight", 1, 5),
        piece("straight", 2, 5),
        piece("straight", 1, 8),
      ],
      walls: [{ x: 1, y: 5, side: 0 }],
      machines: [
        {
          id: "small",
          facility: "smelter",
          size: "sm",
          x: 3.5,
          y: 8,
          turns: 0,
        },
      ],
    });
    const codes = connectionNotices(new FloorIndex(layout)).map((n) => n.code);
    for (const code of ["head-on", "side-on", "wall", "open"])
      expect(codes).toContain(code);
  });
  test("machine and bin ports land on the grid in every quarter turn", () => {
    for (const turns of [0, 1, 2, 3] as const) {
      const flat = turns % 2 === 0;
      const ports = machinePorts({
        id: "m",
        facility: "smelter",
        size: "md",
        x: flat ? 10.5 : 10.5,
        y: flat ? 10.5 : 10.5,
        turns,
      })!;
      expect(ports).toHaveLength(4);
      expect(storePorts({ id: "s", x: 10, y: 10, turns })).toHaveLength(4);
    }
    const layout = floor();
    expect(
      checkFixture(layout, {
        machine: {
          id: "m",
          facility: "smelter",
          size: "md",
          x: 10,
          y: 10.5,
          turns: 0,
        },
      }).map((p) => p.code),
    ).toContain("grid");
  });
});

describe("placing", () => {
  test("a single piece takes the shape its neighbours need", () => {
    const west = piece("straight", 4, 5);
    const north = piece("straight", 5, 6, 1);
    const south = piece("straight", 5, 4, 1);
    const east = piece("straight", 6, 5);
    const snap = (...pieces: ConveyorPiece[]) =>
      snapPiece(
        new FloorIndex(floor({ pieces })),
        "belt",
        { x: 5, y: 5, level: 0 },
        "new",
      );
    expect(snap(west, east).piece.kind).toBe("straight");
    expect(snap(west, north).piece.kind).toBe("corner-left");
    expect(snap(south, east).piece).toMatchObject({
      kind: "corner-right",
      turns: 1,
    });
    expect(snap(west, south, east).piece.kind).toBe("merger");
    expect(snap(west, south, east).joins).toHaveLength(3);
    expect(snap(west, north, east).piece.kind).toBe("splitter");
    expect(snap(west, south, east, north).problems[0].code).toBe("too-many");
  });
  test("respects ceilings, walls, walkways, machines and other belts", () => {
    const codes = (p: ConveyorPiece, extra: Partial<FactoryLayout>) =>
      new FloorIndex(floor(extra)).check(p).map((q) => q.code);
    expect(codes(piece("straight", 5, 5, 0, 2), { ceilingM: 2.8125 })).toEqual(
      [],
    );
    expect(codes(piece("straight", 5, 5, 0, 3), { ceilingM: 2.8125 })).toEqual([
      "ceiling",
    ]);
    expect(
      codes(piece("ramp-up", 5, 5), { walls: [{ x: 5, y: 5, side: 0 }] }),
    ).toEqual(["wall"]);
    const walkways = [{ x: 5, y: 5 }];
    expect(codes(piece("straight", 5, 5, 0, 1), { walkways })).toEqual([
      "walkway",
    ]);
    expect(codes(piece("straight", 5, 5, 0, 2), { walkways })).toEqual([]);
    expect(codes(piece("corner-left", 5, 5, 0, 2), { walkways })).toEqual([
      "support",
    ]);
    const machines = [
      {
        id: "m",
        facility: "recycler",
        size: "md",
        x: 6.5,
        y: 5.5,
        turns: 0,
      } as const,
    ];
    expect(codes(piece("straight", 5, 5, 0, 1), { machines })).toEqual([
      "machine",
    ]);
    expect(codes(piece("straight", 5, 5, 0, 2), { machines })).toEqual([]);
    expect(
      codes(piece("straight", 5, 5), { pieces: [piece("straight", 5, 5, 1)] }),
    ).toEqual(["occupied"]);
    // Two people-width crossings are fine, a sixth hung metre is not.
    const lane = (n: number) =>
      Array.from({ length: n }, (_, i) => piece("straight", 5 + i, 5, 1));
    const over = (n: number) =>
      Array.from({ length: n }, (_, i) => piece("straight", 5 + i, 5, 0, 1));
    expect(codes(over(4)[3], { pieces: [...lane(4), ...over(3)] })).toEqual([]);
    expect(codes(over(5)[4], { pieces: [...lane(5), ...over(4)] })).toContain(
      "span",
    );
    // Parallel belts stack without a limit: posts straddle the lower one.
    const stack = Array.from({ length: 9 }, (_, i) =>
      piece("straight", 5 + i, 5),
    );
    expect(
      codes(piece("straight", 9, 5, 0, 1), {
        pieces: [
          ...stack,
          ...Array.from({ length: 9 }, (_, i) =>
            piece("straight", 5 + i, 5, 0, 1),
          ).filter((p) => p.x !== 9),
        ],
      }),
    ).toEqual([]);
  });
});

describe("dragging", () => {
  test("adds the corners of an L", () => {
    const { pieces, problems } = run(floor(), [2, 2], [8, 6]);
    expect(problems).toEqual([]);
    expect(pieces).toHaveLength(11);
    expect(kinds(pieces).filter((k) => k.startsWith("corner"))).toHaveLength(1);
  });
  test("soon sees that a closed-in goal has no way to it", () => {
    // Belts on every level around the goal, in a big room.
    const wall = [0, 1, 2, 3].flatMap((level) =>
      [18, 19, 20, 21, 22].flatMap((n) => [
        piece("straight", n, 18, 0, level),
        piece("straight", n, 22, 0, level),
        ...(n > 18 && n < 22
          ? [
              piece("straight", 18, n, 1, level),
              piece("straight", 22, n, 1, level),
            ]
          : []),
      ]),
    );
    const looked = vi.spyOn(FloorIndex.prototype, "check");
    const closed = run(floor({ pieces: wall }), [2, 2], [20, 20]);
    expect(closed.problems[0]?.code).toBe("route");
    // Walking the whole floor looks at more than 40,000 places.
    expect(looked.mock.calls.length).toBeLessThan(10_000);
    looked.mockRestore();
    // A long way round, past the point where it looks back, is still found.
    const gap = wall.filter((p) => p.x !== 22 || p.y !== 20);
    const found = run(floor({ pieces: gap }), [2, 2], [20, 20]);
    expect(found.problems).toEqual([]);
    expect(found.pieces.some((p) => p.x === 22 && p.y === 20)).toBe(true);
  });
  test("bridges over a belt in the way and comes down again", () => {
    const wall = Array.from({ length: 24 }, (_, y) =>
      piece("straight", 8, y, 1),
    );
    const { pieces, problems, layout } = run(
      floor({ pieces: wall }),
      [2, 5],
      [14, 5],
    );
    expect(problems).toEqual([]);
    expect(kinds(pieces)).toContain("ramp-up");
    expect(kinds(pieces)).toContain("ramp-down");
    const index = new FloorIndex(layout);
    const over = index.piece(8, 5, 1)!;
    expect(index.look(over)).toBe("bridge");
    expect(index.piece(8, 5, 0)!.id).toBe(wall[5].id);
    // The two flows stay apart.
    const ids = new Set(pieces.map((p) => p.id));
    for (const p of pieces)
      for (const s of piecePorts(p)) {
        const mate = index.mate(s);
        if (mate) expect(ids.has(mate.owner)).toBe(true);
      }
  });
  test("uses lifts where a ramp does not fit", () => {
    // Three metres between walls, one metre deep, with a belt crossing.
    const { pieces, problems } = run(
      floor({
        bounds: { x0: 7, y0: 5, x1: 10, y1: 6 },
        pieces: [piece("straight", 8, 5, 1)],
      }),
      [7, 5],
      [9, 5],
    );
    expect(problems).toEqual([]);
    expect(kinds(pieces)).toEqual(["lift-up", "straight", "lift-down"]);
  });
  test("turns the side of a belt into a splitter or a merger", () => {
    const line = Array.from({ length: 8 }, (_, i) =>
      piece("straight", 4 + i, 5),
    );
    const start = run(floor({ pieces: line }), [7, 5], [7, 10]);
    expect(start.problems).toEqual([]);
    expect(start.pieces[0]).toMatchObject({ id: line[3].id, kind: "splitter" });
    const end = run(start.layout, [14, 10], [10, 5]);
    expect(end.problems).toEqual([]);
    expect(end.pieces.at(-1)).toMatchObject({ id: line[6].id, kind: "merger" });
    const index = new FloorIndex(end.layout);
    expect(index.mate(piecePorts(end.pieces.at(-2)!)[1])?.owner).toBe(
      line[6].id,
    );
    expect(end.layout.pieces).toHaveLength(
      line.length + start.pieces.length - 1 + end.pieces.length - 1,
    );
  });
  test("continues an open end round a corner", () => {
    const line = [piece("straight", 4, 5), piece("straight", 5, 5)];
    const { pieces, problems } = run(floor({ pieces: line }), [5, 5], [5, 9]);
    expect(problems).toEqual([]);
    expect(pieces[0]).toMatchObject({ id: line[1].id, kind: "corner-left" });
    expect(pieces).toHaveLength(5);
  });
  test("runs from port to port and explains what it cannot do", () => {
    const layout = floor({
      machines: [
        { id: "a", facility: "smelter", size: "md", x: 4.5, y: 8.5, turns: 0 },
        {
          id: "b",
          facility: "fabricator_sm",
          size: "md",
          x: 16,
          y: 8.5,
          turns: 0,
        },
        { id: "c", facility: "smelter", size: "sm", x: 4.5, y: 19.5, turns: 0 },
      ],
    });
    for (const m of layout.machines)
      expect(
        checkFixture(layout, { machine: m }).filter((p) => p.code !== "grid"),
      ).toEqual([]);
    const joined = run(layout, [5, 9], [15, 7]);
    expect(joined.problems).toEqual([]);
    const index = new FloorIndex(joined.layout);
    expect(index.look(joined.pieces[0])).toBe("feed-out");
    expect(index.mate(piecePorts(joined.pieces.at(-1)!)[1])).toMatchObject({
      owner: "b",
      name: "solid_in",
    });
    // A small machine has one belt each way, beside its hand slots.
    const small = run(layout, [5, 9], [4, 19]);
    expect(small.problems).toEqual([]);
    expect(
      new FloorIndex(small.layout).mate(piecePorts(small.pieces.at(-1)!)[1]),
    ).toMatchObject({ owner: "c", name: "solid_in" });
    expect(
      run(small.layout, [12, 16], [4, 19]).problems.map((p) => p.code),
    ).toEqual(["no-inlet"]);
    const boxed = floor({
      walls: ([0, 1, 2, 3] as const).map((side) => ({ x: 5, y: 5, side })),
      ceilingM: 1.2,
    });
    expect(run(boxed, [2, 5], [5, 5]).problems[0].code).toBe("route");
  });
  test("a preview is quick on a crowded floor", () => {
    let layout = floor();
    for (let i = 0; i < 6; i++)
      layout = run(layout, [1, 2 + i * 3], [20, 3 + i * 3]).layout;
    const start = performance.now();
    const { problems } = run(layout, [22, 1], [12, 22]);
    expect(problems).toEqual([]);
    expect(performance.now() - start).toBeLessThan(400);
  });
});
