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
  chainState,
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

/** Check that every load on the belts is one of a kind and came from next door,
 * and that every chain moves or rests as one belt with all that is on it. */
function audit(floor: Floor) {
  const { net, state } = floor;
  net.chains.forEach(({ slots }, c) => {
    const still = new Set(slots.map((s) => state.belts.still[s]));
    if (still.size > 1) throw Error("Chain " + c + " moves in parts");
    for (const s of slots) {
      const slid = state.belts.from[s] !== s;
      if (state.belts.loads[s] && slid !== still.has(0))
        throw Error("Load slides on chain " + c);
    }
  });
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

/** Loads of a chain from its leading place back, "." where it is free. */
const picture = (floor: Floor, piece: string) => {
  const { net, state } = floor;
  const { chain } = net.slots[net.pieces[net.byId.get(piece)!].first];
  return net.chains[chain].slots
    .map((s) => state.belts.loads[s]?.id ?? 0)
    .reverse()
    .map((id) => (id ? String.fromCharCode(96 + id) : "."))
    .join("");
};
const stateAt = (floor: Floor, piece: string, last = false) => {
  const { net, state } = floor;
  const { first, count } = net.pieces[net.byId.get(piece)!];
  const slot = last ? first + count - 1 : first;
  return chainState(net, state.belts, net.slots[slot].chain);
};
/** Put loads on a chain by hand, a letter for each place from its front. */
const put = (floor: Floor, piece: string, loads: string) => {
  const { net, state } = floor;
  const { chain } = net.slots[net.pieces[net.byId.get(piece)!].first];
  const { slots } = net.chains[chain];
  [...loads].forEach((c, i) => {
    if (c === ".") return;
    const id = c.charCodeAt(0) - 96;
    state.belts.loads[slots[slots.length - 1 - i]] = { id, product: "silica" };
    state.nextLoad = Math.max(state.nextLoad, id + 1);
  });
};
describe("a chain is one belt", () => {
  // Four metres, a corner, a ramp, a level two bend and a lift down again.
  const long = () =>
    createFloor(
      catalog,
      base({
        pieces: [
          ...line("a", 4, 5, 4),
          p("c1", "corner-left", 8, 5),
          p("up", "ramp-up", 8, 6, 1),
          p("c2", "corner-right", 8, 8, 1, { level: 1 }),
          p("t", "straight", 9, 8, 0, { level: 1 }),
          p("down", "lift-down", 10, 8, 0, { rise: 1 }),
          p("end", "straight", 11, 8),
        ],
        stores: [
          { id: "from", x: 3, y: 6, turns: 0 },
          { id: "to", x: 13, y: 9, turns: 0 },
        ],
      }),
      {},
      { from: bin({ silica: 0 }, [["silica"]]), to: bin({}) },
    );
  test("one far load keeps the empty stretch moving, round corners and levels", () => {
    const floor = long();
    expect(floor.net.chains).toHaveLength(1);
    expect(stateAt(floor, "a0")).toBe("empty");
    put(floor, "a0", ".".repeat(floor.net.slots.length - 1) + "a");
    for (let i = 1; i < floor.net.slots.length; i++) {
      beats(floor, 1);
      audit(floor);
      expect(floor.state.belts.still.every((n) => n === 0)).toBe(true);
      floor.net.pieces.forEach((_, k) =>
        expect(pieceState(floor.net, floor.state.belts, k)).toBe("running"),
      );
    }
    beats(floor, 1);
    expect(stateAt(floor, "a0")).toBe("moving");
    expect(floor.state.bins.to.stock.silica).toBe(1);
    // Nothing on it and nothing coming: the belt may rest.
    beats(floor, 1);
    expect(stateAt(floor, "a0")).toBe("empty");
  });
  test("a full store stops the whole chain at once and spacing survives it", () => {
    const floor = long();
    put(floor, "a0", "..a.bc...d");
    floor.state.bins.to.closed = true;
    beats(floor, 2);
    expect(stateAt(floor, "a0")).toBe("moving");
    const held = picture(floor, "a0");
    expect(held.startsWith("a.bc...d")).toBe(true);
    for (let i = 0; i < 9; i++) {
      beats(floor, 1);
      audit(floor);
      expect(picture(floor, "a0")).toBe(held);
      expect(stateAt(floor, "a0")).toBe("waiting");
    }
    expect(pieceState(floor.net, floor.state.belts, 0)).toBe("blocked");
    floor.state.bins.to.closed = false;
    beats(floor, 1);
    expect(picture(floor, "a0").startsWith(".bc...d")).toBe(true);
    expect(stateAt(floor, "a0")).toBe("moving");
    beats(floor, 1);
    expect(picture(floor, "a0").startsWith("bc...d")).toBe(true);
  });
  test("damage to one piece holds its whole chain, and power holds all", () => {
    for (const fault of ["damaged", "power"] as const) {
      const floor = long();
      put(floor, "a0", "...a..b");
      beats(floor, 1);
      const held = picture(floor, "a0");
      if (fault === "power") floor.state.powered = false;
      else floor.state.faults.t = fault;
      beats(floor, 5);
      expect(picture(floor, "a0")).toBe(held);
      expect(new Set(floor.state.belts.still)).toEqual(new Set([5]));
      floor.state.powered = true;
      floor.state.faults = {};
      beats(floor, 1);
      expect(picture(floor, "a0")).toBe(held.slice(1) + ".");
    }
  });

  /** A main belt passing a merger, with a full side belt joining it. */
  const joined = () => {
    const floor = createFloor(
      catalog,
      base({
        pieces: [
          ...line("main", 4, 9, 4),
          p("m", "merger", 8, 9),
          ...line("out", 9, 9, 4),
          ...line("side", 8, 13, 4, 3),
        ],
        stores: [
          { id: "from", x: 3, y: 10, turns: 0 },
          { id: "to", x: 14, y: 10, turns: 0 },
        ],
      }),
      {},
      { from: bin({ silica: 0 }, [["silica"]]), to: bin({}) },
    );
    return floor;
  };
  test("a chain at a full merger stops, and one free place moves it one load", () => {
    const floor = joined();
    // The line behind the merger is full, with one gap three places from its end.
    floor.state.bins.to.closed = true;
    put(floor, "out0", "abcdefghi");
    put(floor, "side0", "jkl.mn");
    beats(floor, 4);
    audit(floor);
    expect(picture(floor, "side0")).toBe("jkl.mn...");
    expect(stateAt(floor, "side0")).toBe("waiting");
    expect(stateAt(floor, "out0")).toBe("waiting");
    // One load leaves the far end: one place opens, not the whole line.
    const step = (open: boolean) => {
      floor.state.bins.to.closed = !open;
      beats(floor, 1);
      audit(floor);
    };
    step(true);
    expect(picture(floor, "out0")).toBe("bcdefghij");
    expect(picture(floor, "side0")).toBe("kl.mn....");
    expect(stateAt(floor, "side0")).toBe("moving");
    step(false);
    step(false);
    expect(picture(floor, "side0")).toBe("kl.mn....");
    expect(stateAt(floor, "side0")).toBe("waiting");
    step(true);
    expect(picture(floor, "side0")).toBe("l.mn.....");
    // The empty place comes to the front with the belt and needs no room.
    step(true);
    step(false);
    expect(picture(floor, "side0")).toBe("mn.......");
  });
  test("against a busy merger a queue moves up steadily and the rest runs on", () => {
    const floor = joined();
    const letters = (n: number) => "a".repeat(n);
    put(floor, "side0", letters(9));
    put(floor, "main0", letters(9));
    let id = 0;
    for (const load of floor.state.belts.loads) if (load) load.id = ++id;
    floor.state.nextLoad = ++id;
    const moves = { side0: 0, main0: 0 };
    let last = "";
    for (let i = 0; i < 16; i++) {
      beats(floor, 1);
      audit(floor);
      // The line behind the merger never waits for either side.
      expect(stateAt(floor, "out0")).toBe("moving");
      const now = (["side0", "main0"] as const).filter(
        (k) => stateAt(floor, k) === "moving",
      );
      // One side at a time, in turn, so neither rests longer than one beat.
      expect(now).toHaveLength(1);
      expect(now[0]).not.toBe(last);
      last = now[0];
      moves[now[0]]++;
      // Each side has had a turn after two beats, and its light stays green.
      for (const k of i ? ["side0", "main0"] : [])
        expect(
          pieceState(floor.net, floor.state.belts, floor.net.byId.get(k)!),
        ).toBe("running");
    }
    expect(moves).toEqual({ side0: 8, main0: 8 });
  });
  test("a waiting chain always starts in the beat a place comes free", () => {
    // Every beat and every waiting side: its place really went to another load,
    // or the line behind the merger did not move.
    const floor = joined();
    floor.state.bins.from.stock.silica = 60;
    put(floor, "side0", "jkl.mn..o");
    const { net } = floor;
    const m = net.pieces[net.byId.get("m")!].first;
    for (let i = 0; i < 80; i++) {
      floor.state.bins.to.closed = i % 7 < 3;
      beats(floor, 1);
      audit(floor);
      for (const side of [m, m + 1]) {
        if (!floor.state.belts.loads[side] || !floor.state.belts.still[side])
          continue;
        const taken =
          floor.state.belts.loads[m + 3] && !floor.state.belts.still[m + 3];
        expect(taken || floor.state.belts.still[m + 3] > 0).toBe(true);
      }
    }
  });
  test("a splitter keeps its feed moving until no exit is left", () => {
    const floor = createFloor(
      catalog,
      junction("splitter"),
      {},
      {
        from: bin({ silica: 500 }, [["silica"]]),
        ...three(),
      },
    );
    for (const id of ["left", "right"]) floor.state.bins[id].closed = true;
    beats(floor, 80);
    for (let i = 0; i < 20; i++) {
      beats(floor, 1);
      audit(floor);
      expect(stateAt(floor, "in0")).toBe("moving");
      expect(stateAt(floor, "f0")).toBe("moving");
      expect(stateAt(floor, "l0")).toBe("waiting");
      expect(stateAt(floor, "r0")).toBe("waiting");
    }
    floor.state.bins.front.closed = true;
    beats(floor, 40);
    for (const id of ["in0", "f0", "l0", "r0"])
      expect(stateAt(floor, id)).toBe("waiting");
    floor.state.bins.left.closed = false;
    beats(floor, 1);
    expect(stateAt(floor, "in0")).toBe("moving");
    expect(stateAt(floor, "l0")).toBe("moving");
    expect(stateAt(floor, "r0")).toBe("waiting");
  });
  test("edits split and join chains without moving a load off its place", () => {
    const floor = long();
    put(floor, "a0", "..a..b....c...d...e.f");
    beats(floor, 1);
    // Part of a beat has passed when the belt is cut.
    for (let i = 0; i < 3; i++) stepFloor(floor);
    const { layout } = floor.state;
    const before = floor.state.belts.loads.filter(Boolean).length;
    const cut = editFloor(floor, removePieces(layout, ["c1"]));
    expect(floor.net.chains).toHaveLength(2);
    expect(floor.state.belts.loads.filter(Boolean).length + cut.length).toBe(
      before,
    );
    // The rest of the beat is shown as it began: loads and belt together.
    floor.state.belts.loads.forEach((load, s) => {
      if (load) expect(floor.state.belts.still[s]).toBe(0);
    });
    for (let i = 0; i < 5; i++) stepFloor(floor);
    audit(floor);
    beats(floor, 12);
    audit(floor);
    // The first part now ends at the gap and holds its loads there.
    expect(stateAt(floor, "a0")).toBe("waiting");
    const held = picture(floor, "a0");
    for (let i = 0; i < 3; i++) stepFloor(floor);
    editFloor(floor, layout);
    expect(floor.net.chains).toHaveLength(1);
    expect(picture(floor, "a0").endsWith(held)).toBe(true);
    for (let i = 0; i < 5; i++) stepFloor(floor);
    audit(floor);
    expect(stateAt(floor, "end")).toBe("moving");
    expect(picture(floor, "a0").endsWith(held + ".")).toBe(true);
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
      expect(floor.state.belts.still[floor.net.pieces[loop].first]).toBe(0);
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
