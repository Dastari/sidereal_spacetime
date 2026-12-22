import { describe, expect, test } from "vitest";
import type { Heading } from "@sidereal/content/conveyor";
import {
  FloorIndex,
  planRun,
  applyRun,
  removePieces,
  type ConveyorPiece,
  type FactoryLayout,
} from "./conveyor-layout";
import {
  compileNetwork,
  FROM_BUFFER,
  FROM_PORT,
  loadsOn,
  pieceState,
  type PieceFault,
} from "./conveyor-network";
import {
  census,
  createFloor,
  editFloor,
  loadFloor,
  saveFloor,
  stepFloor,
  type Bin,
  type Floor,
} from "./factory-floor";
import type { Product } from "@sidereal/content/industry-core";

const goods = ["iron-ore", "copper-ore", "silica", "bauxite"];
const catalog = new Map<string, Product>(
  goods.map((id) => [
    id,
    {
      id,
      name: id,
      massKg: 1,
      costCredits: 1,
      tier: 0,
      model: "",
      source: "x",
    },
  ]),
);
const base = (extra: Partial<FactoryLayout> = {}): FactoryLayout => ({
  bounds: { x0: 0, y0: 0, x1: 20, y1: 20 },
  ceilingM: 6,
  pieces: [],
  machines: [],
  stores: [],
  walls: [],
  walkways: [],
  ...extra,
});
const p = (
  id: string,
  kind: ConveyorPiece["kind"],
  x: number,
  y: number,
  turns: Heading = 0,
  extra: Partial<ConveyorPiece> = {},
): ConveyorPiece => ({ id, kind, x, y, level: 0, turns, ...extra });
const line = (
  id: string,
  x: number,
  y: number,
  n: number,
  turns: Heading = 0,
) =>
  Array.from({ length: n }, (_, i) =>
    p(
      id + i,
      "straight",
      x + [1, 0, -1, 0][turns] * i,
      y + [0, 1, 0, -1][turns] * i,
      turns,
    ),
  );
const bin = (stock: Bin["stock"], lanes?: string[][]): Bin => ({
  stock,
  capacity: 1e6,
  ...(lanes && { lanes }),
});
const beats = (floor: Floor, n: number) => {
  for (let i = 0; i < n * 8; i++) stepFloor(floor);
};
const sum = (bill: Record<string, number>) =>
  Object.values(bill).reduce((a, b) => a + b, 0);

/** Check that every load on the belts is one of a kind and came from next door. */
function audit(floor: Floor) {
  const { net, state } = floor;
  const all = loadsOn(net, state.belts);
  expect(new Set(all.map((l) => l.id)).size).toBe(all.length);
  state.belts.loads.forEach((load, s) => {
    if (!load) return;
    const from = state.belts.from[s];
    if (
      from !== s &&
      !net.slots[s].before.includes(from) &&
      !(from === FROM_PORT && net.slots[s].source !== undefined) &&
      from !== FROM_BUFFER
    )
      throw Error("Load " + load.id + " jumped");
  });
}

describe("belts", () => {
  test("carry 2.5 units a second, or 4 on a fast belt", () => {
    for (const [speed, rate] of [
      ["standard", 2.5],
      ["fast", 4],
    ] as const) {
      const floor = createFloor(
        catalog,
        base({
          pieces: line("a", 4, 5, 6),
          stores: [
            { id: "from", x: 3, y: 6, turns: 0 },
            { id: "to", x: 11, y: 6, turns: 0 },
          ],
        }),
        {},
        { from: bin({ silica: 1000 }, [["silica"]]), to: bin({}) },
        speed,
      );
      for (let i = 0; i < 20 * 10; i++) stepFloor(floor);
      const before = floor.state.bins.to.stock.silica;
      for (let i = 0; i < 20 * 20; i++) stepFloor(floor);
      expect(floor.state.bins.to.stock.silica - before).toBe(rate * 20);
    }
  });
  test("back up behind a closed bin and restart together", () => {
    const floor = createFloor(
      catalog,
      base({
        pieces: line("a", 4, 5, 6),
        stores: [
          { id: "from", x: 3, y: 6, turns: 0 },
          { id: "to", x: 11, y: 6, turns: 0 },
        ],
      }),
      {},
      {
        from: bin({ silica: 100 }, [["silica"]]),
        to: { ...bin({}), closed: true },
      },
    );
    beats(floor, 40);
    expect(floor.state.belts.loads.every(Boolean)).toBe(true);
    expect(pieceState(floor.net, floor.state.belts, 0)).toBe("blocked");
    floor.state.bins.to.closed = false;
    beats(floor, 1);
    // The whole queue closed up by one place in one beat.
    expect(floor.state.belts.from.every((f, s) => f !== s)).toBe(true);
    expect(pieceState(floor.net, floor.state.belts, 0)).toBe("running");
    beats(floor, 120);
    expect(floor.state.bins.to.stock).toEqual({ silica: 100 });
    beats(floor, 8);
    expect(pieceState(floor.net, floor.state.belts, 0)).toBe("idle");
  });
  test("a power cut, damage or an obstruction holds loads in place", () => {
    for (const fault of ["power", "damaged", "obstructed"] as const) {
      const floor = createFloor(
        catalog,
        base({
          pieces: line("a", 4, 5, 6),
          stores: [
            { id: "from", x: 3, y: 6, turns: 0 },
            { id: "to", x: 11, y: 6, turns: 0 },
          ],
        }),
        {},
        { from: bin({ silica: 100 }, [["silica"]]), to: bin({}) },
      );
      beats(floor, 20);
      if (fault === "power") floor.state.powered = false;
      else floor.state.faults.a3 = fault;
      beats(floor, 1);
      const held = JSON.stringify(floor.state.belts.loads.slice(6, 8));
      beats(floor, 30);
      expect(JSON.stringify(floor.state.belts.loads.slice(6, 8))).toBe(held);
      expect(sum(census(floor))).toBe(100);
      floor.state.powered = true;
      floor.state.faults = {};
      beats(floor, 130);
      expect(floor.state.bins.to.stock).toEqual({ silica: 100 });
    }
  });
});

const junction = (kind: "splitter" | "sorter", filter?: string[]) =>
  base({
    pieces: [
      ...line("in", 4, 9, 3),
      p("j", kind, 7, 9, 0, { ...(filter && { filter }) }),
      ...line("f", 8, 9, 6),
      ...line("l", 7, 10, 3, 1),
      p("lc", "corner-right", 7, 13, 1),
      ...line("l2", 8, 13, 6),
      ...line("r", 7, 8, 3, 3),
      p("rc", "corner-left", 7, 5, 3),
      ...line("r2", 8, 5, 6),
    ],
    stores: [
      { id: "from", x: 3, y: 10, turns: 0 },
      { id: "front", x: 15, y: 10, turns: 0 },
      { id: "left", x: 15, y: 14, turns: 0 },
      { id: "right", x: 15, y: 6, turns: 0 },
    ],
  });
const three = () => ({ front: bin({}), left: bin({}), right: bin({}) });

describe("junctions", () => {
  test("a splitter shares evenly and gives a blocked share to the others", () => {
    const floor = createFloor(
      catalog,
      junction("splitter"),
      {},
      {
        from: bin({ silica: 301 }, [["silica"]]),
        ...three(),
      },
    );
    beats(floor, 400);
    const got = ["front", "left", "right"].map(
      (id) => floor.state.bins[id].stock.silica,
    );
    expect(sum(got as never)).toBe(301);
    expect(Math.max(...got) - Math.min(...got)).toBeLessThanOrEqual(1);
    const held = createFloor(
      catalog,
      junction("splitter"),
      {},
      {
        from: bin({ silica: 300 }, [["silica"]]),
        ...three(),
        left: { ...bin({}), closed: true },
      },
    );
    beats(held, 400);
    const { front, left, right } = held.state.bins;
    expect(left.stock).toEqual({});
    expect(Math.abs(front.stock.silica - right.stock.silica)).toBeLessThan(3);
    expect(sum(census(held))).toBe(300);
  });
  test("a sorter sends its materials aside and nothing else", () => {
    const floor = createFloor(
      catalog,
      junction("sorter", ["silica"]),
      {},
      {
        from: bin({ silica: 100, "iron-ore": 60 }, [["silica", "iron-ore"]]),
        ...three(),
      },
    );
    beats(floor, 300);
    const { front, left, right } = floor.state.bins;
    expect(front.stock).toEqual({ "iron-ore": 60 });
    expect(left.stock.silica).toBe(50);
    expect(right.stock.silica).toBe(50);
  });
  test("a merger takes from each full side in turn", () => {
    const layout = base({
      pieces: [
        ...line("b", 4, 9, 3),
        ...line("l", 7, 12, 3, 3),
        ...line("r", 7, 6, 3, 1),
        p("m", "merger", 7, 9),
        ...line("o", 8, 9, 5),
      ],
      stores: [
        { id: "a", x: 3, y: 10, turns: 0 },
        { id: "b", x: 8, y: 14, turns: 3 },
        { id: "c", x: 7, y: 5, turns: 1 },
        { id: "to", x: 14, y: 10, turns: 0 },
      ],
    });
    const index = new FloorIndex(layout);
    for (const s of layout.pieces.filter((q) => /^(b0|l0|r0)$/.test(q.id)))
      expect(index.look(s), s.id).toBe("feed-out");
    const floor = createFloor(
      catalog,
      layout,
      {},
      {
        a: bin({ silica: 900 }, [["silica"], ["silica"]]),
        b: bin({ bauxite: 900 }, [["bauxite"], ["bauxite"]]),
        c: bin({ "iron-ore": 900 }, [["iron-ore"], ["iron-ore"]]),
        to: bin({}),
      },
    );
    beats(floor, 330);
    const got = Object.values(floor.state.bins.to.stock);
    expect(got).toHaveLength(3);
    expect(Math.max(...got) - Math.min(...got)).toBeLessThanOrEqual(2);
    expect(sum(floor.state.bins.to.stock)).toBeGreaterThan(300);
  });
  test("a buffer keeps order and fills before it blocks", () => {
    const floor = createFloor(
      catalog,
      base({
        pieces: [
          ...line("a", 4, 5, 2),
          p("buf", "buffer", 6, 5),
          ...line("c", 7, 5, 3),
        ],
        stores: [
          { id: "from", x: 3, y: 6, turns: 0 },
          { id: "to", x: 11, y: 6, turns: 0 },
        ],
      }),
      {},
      {
        from: bin({ silica: 100 }, [["silica"]]),
        to: { ...bin({}), closed: true },
      },
    );
    beats(floor, 60);
    expect(loadsOn(floor.net, floor.state.belts)).toHaveLength(12 + 24);
    const order = [
      ...floor.state.belts.loads.slice(5).reverse(),
      ...floor.state.belts.buffers.buf,
      ...floor.state.belts.loads.slice(0, 5).reverse(),
    ].map((l) => l!.id);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

/** A square ring with a merger to join and a sorter or splitter to leave. */
function ring(exit?: "sorter" | "splitter", n = 5) {
  const pieces = [
    ...line("a", 5, 4, n),
    p("k1", "corner-left", 5 + n, 4),
    ...line("b", 5 + n, 5, n, 1),
    p("k2", "corner-left", 5 + n, 5 + n, 1),
    ...line("c", 4 + n, 5 + n, n, 2),
    p("k3", "corner-left", 4, 5 + n, 2),
    ...line("d", 4, 4 + n, n, 3),
    p("join", "merger", 4, 4, 0),
    p("e0", "straight", 3, 4),
  ];
  // The ring returns from above into the left side of the merger.
  const layout = base({
    pieces,
    stores: [{ id: "from", x: 2, y: 5, turns: 0 }],
  });
  if (!exit) return layout;
  const at = layout.pieces.findIndex((q) => q.id === "b2");
  layout.pieces[at] = {
    ...layout.pieces[at],
    kind: exit,
    ...(exit === "sorter" && { filter: ["silica"] }),
  };
  layout.pieces.push(p("x0", "straight", 6 + n, 7));
  layout.stores.push({ id: "to", x: 8 + n, y: 8, turns: 0 });
  return layout;
}
describe("loops", () => {
  test("a completely full loop keeps turning and loses nothing", () => {
    const floor = createFloor(
      catalog,
      ring(),
      {},
      {
        from: bin({ silica: 500 }, [["silica"]]),
      },
    );
    beats(floor, 300);
    // Only the unused right inlet of the merger stays empty.
    expect(floor.state.belts.loads.filter((l) => !l)).toHaveLength(1);
    const loop = floor.net.pieces.findIndex((q) => q.id === "k2");
    for (let i = 0; i < 100; i++) {
      beats(floor, 1);
      audit(floor);
      expect(floor.state.belts.still[loop]).toBe(0);
    }
    expect(sum(census(floor))).toBe(500);
  });
  test("a full loop still lets a sorter and a splitter empty it", () => {
    for (const exit of ["sorter", "splitter"] as const) {
      const floor = createFloor(
        catalog,
        ring(exit),
        {},
        {
          from: bin({ silica: 60, "iron-ore": 30 }, [["iron-ore", "silica"]]),
          to: { ...bin({}), closed: true },
        },
      );
      beats(floor, 300);
      floor.state.bins.to.closed = false;
      beats(floor, 1200);
      expect(floor.state.bins.to.stock.silica, exit).toBe(60);
      expect(sum(census(floor))).toBe(90);
    }
  });
});

/** Small seeded generator, so a failure can be repeated. */
function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    let t = Math.imul(s ^ (s >>> 12), 0x297a2d39);
    t ^= t >>> 15;
    return (t >>> 0) % n;
  };
}
const layouts = new Map<number, FactoryLayout>();
function randomLayout(seed: number) {
  const layout = layouts.get(seed) ?? buildLayout(random(seed));
  layouts.set(seed, layout);
  return { layout, pick: random(seed + 1000) };
}
function buildLayout(pick: (n: number) => number) {
  let layout = base({
    stores: [
      { id: "s0", x: 2, y: 4, turns: 0 },
      { id: "s1", x: 2, y: 12, turns: 0 },
      { id: "s2", x: 18, y: 6, turns: 0 },
      { id: "s3", x: 18, y: 14, turns: 0 },
    ],
  });
  let n = 0;
  const id = () => "p" + n++;
  // Lay runs between random places, belts included. That makes splitters,
  // mergers, bridges, lifts and loops.
  for (let i = 0; i < 16; i++) {
    const end = () => {
      const q = layout.pieces[pick(layout.pieces.length || 1)];
      return q && pick(3)
        ? { x: q.x, y: q.y, level: q.level }
        : { x: 1 + pick(18), y: 1 + pick(18), level: pick(4) ? 0 : 1 };
    };
    const a = i < 2 ? { x: 2, y: i * 8 + 4, level: 0 } : end();
    const b = i < 2 ? { x: 18, y: i * 8 + 6, level: 0 } : end();
    const plan = planRun(layout, a, b, id);
    if (!plan.problems.length) layout = applyRun(layout, plan.pieces);
  }
  layout.pieces = layout.pieces.map((q) =>
    q.kind === "splitter" && pick(2)
      ? { ...q, kind: "sorter" as const, filter: [goods[pick(4)]] }
      : q.kind === "straight" && !q.level && !pick(12)
        ? { ...q, kind: "buffer" as const }
        : q,
  );
  return layout;
}
describe("random networks", () => {
  test.each([1, 11, 21])(
    "never create, lose, copy or skip a load through faults, edits and saves (from seed %i)",
    (first) => {
      const seen = {
        splitter: 0,
        sorter: 0,
        merger: 0,
        buffer: 0,
        lift: 0,
        ramp: 0,
      };
      let carried = 0;
      for (let seed = first; seed < first + 10; seed++) {
        const { layout, pick } = randomLayout(seed);
        for (const q of layout.pieces)
          for (const k of Object.keys(seen) as (keyof typeof seen)[])
            if (q.kind.startsWith(k)) seen[k]++;
        const stock = Object.fromEntries(goods.map((g) => [g, 200]));
        let floor = createFloor(
          catalog,
          layout,
          {},
          {
            s0: bin({ ...stock }, [goods, goods]),
            s1: bin({ ...stock }, [goods.slice(0, 2), goods]),
            s2: bin({}),
            s3: bin({}),
          },
        );
        const want = sum(census(floor));
        let removed = 0;
        for (let beat = 0; beat < 500; beat++) {
          beats(floor, 1);
          audit(floor);
          expect(sum(census(floor)) + removed, "seed " + seed).toBe(want);
          const at = layout.pieces[pick(layout.pieces.length)].id;
          const faults: PieceFault[] = ["damaged", "obstructed", "unpowered"];
          if (!pick(40) && floor.net.byId.has(at))
            floor.state.faults[at] = faults[pick(3)];
          if (!pick(30)) floor.state.faults = {};
          if (!pick(90)) floor.state.powered = !floor.state.powered;
          if (!pick(60))
            floor.state.bins.s2.closed = !floor.state.bins.s2.closed;
          if (!pick(120))
            removed += editFloor(
              floor,
              removePieces(floor.state.layout, [at]),
            ).length;
          if (!pick(100)) floor = loadFloor(catalog, saveFloor(floor));
        }
        carried += floor.state.nextLoad;
      }
      // The generator must really cover the pieces it claims to.
      for (const [kind, n] of Object.entries(seen))
        expect(n, kind).toBeGreaterThan(0);
      expect(carried).toBeGreaterThan(2000);
    },
    60000,
  );
  test("saving at any moment does not change what happens next", () => {
    const { layout } = randomLayout(7);
    const make = () =>
      createFloor(
        catalog,
        layout,
        {},
        {
          s0: bin({ silica: 300, bauxite: 300 }, [
            ["silica", "bauxite"],
            ["silica"],
          ]),
          s1: bin({ "iron-ore": 300 }, [["iron-ore"], ["iron-ore"]]),
          s2: bin({}),
          s3: bin({}),
        },
      );
    const whole = make();
    let parts = make();
    for (let i = 0; i < 2000; i++) {
      stepFloor(whole);
      stepFloor(parts);
      if (i % 37 === 0) parts = loadFloor(catalog, saveFloor(parts));
    }
    expect(saveFloor(parts)).toBe(saveFloor(whole));
  });
  test("a loop never locks while a load could still move", () => {
    let loops = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const { layout } = randomLayout(seed);
      const net = compileNetwork(layout);
      const floor = createFloor(
        catalog,
        layout,
        {},
        {
          s0: bin({ silica: 900 }, [["silica"], ["silica"]]),
          s1: bin({ silica: 900 }, [["silica"], ["silica"]]),
          s2: { ...bin({}), closed: true },
          s3: { ...bin({}), closed: true },
        },
      );
      beats(floor, 400);
      // With every exit shut only loops may move, and each full loop must.
      const reach = (from: number) => {
        const seen = new Set<number>(),
          work = [...net.slots[from].next];
        while (work.length) {
          const s = work.pop()!;
          if (seen.has(s)) continue;
          seen.add(s);
          const { piece, local, next } = net.slots[s];
          work.push(
            ...(net.pieces[piece].kind === "buffer" && !local ? [s + 1] : next),
          );
        }
        return seen;
      };
      const onLoop = net.slots.map((_, s) => reach(s).has(s));
      if (!onLoop.some((l, s) => l && floor.state.belts.loads[s])) continue;
      loops++;
      const before = floor.state.belts.loads.map((l) => l?.id);
      beats(floor, 1);
      expect(
        floor.state.belts.loads.some(
          (l, s) => onLoop[s] && l?.id !== before[s],
        ),
        "seed " + seed,
      ).toBe(true);
    }
    expect(loops).toBeGreaterThan(3);
  }, 60000);
});
