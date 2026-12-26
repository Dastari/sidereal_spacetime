/**
 * Stations nobody designed, for tests and the review page: the outside of a
 * station must come right by itself at any size and at any angle.
 */
import {
  KEYSTONE_PLAN,
  type StationBerth,
  type StationDoor,
  type StationJoint,
  type StationLink,
  type StationPlan,
  type StationPoint,
  type StationRoom,
  type StationWing,
} from "@sidereal/content/station-plan";

const DOCK = 2;
type Kind = "hall" | "crew" | "store" | "plant" | "bay";
const LOOK: Record<Kind, Partial<StationRoom>> = {
  hall: { access: "public", district: "arrivals", kind: "room" },
  crew: { access: "public", district: "arrivals", kind: "room" },
  store: { access: "staff", district: "freight", kind: "room" },
  plant: { access: "staff", district: "works", kind: "room" },
  bay: { access: "staff", district: "freight", kind: "bay" },
};

function builder(id: string, name: string) {
  const rooms: StationRoom[] = [],
    doors: StationDoor[] = [],
    links: StationLink[] = [],
    berths: StationBerth[] = [],
    joints: StationJoint[] = [],
    wings: StationWing[] = [];
  /** Rooms in a row along +X, each `kind` with its length in metres. */
  function row(
    wing: string,
    deck: number,
    depth: number,
    kinds: readonly (readonly [Kind, number])[],
  ) {
    let x = 0;
    const made = kinds.map(([kind, length], i): StationRoom => {
      const room = {
        id: `${wing}${deck}${i}`,
        wing,
        deck,
        rect: [x, 0, x + length, depth],
        name: kind,
        code: `${deck}-${wing.toUpperCase()}${i + 1}`,
        storeys: 1,
        ...LOOK[kind],
        ...(kind === "hall" && {
          outer: [
            { side: "n", skin: "glass" },
            { side: "s", skin: "glass" },
          ],
          glassMode: "open",
        }),
      } as StationRoom;
      x += length;
      return room;
    });
    rooms.push(...made);
    for (const [i, b] of made.slice(1).entries()) {
      const a = made[i]!;
      doors.push({
        id: `${a.id}--${b.id}`,
        wing,
        deck,
        a: a.id,
        b: b.id,
        axis: "y",
        at: [b.rect[0], Math.floor(depth / 2)],
        width: 2,
        kind: "sliding",
      });
    }
    return made;
  }
  function lift(wing: string, x: number, y: number) {
    links.push({
      id: `lift-${wing}`,
      name: "Lift",
      wing,
      kind: "lift",
      rect: [x, y, x + 3, y + 3],
      stops: [DOCK, DOCK + 1].map((deck) => ({
        deck,
        room: rooms.find(
          (r) =>
            r.wing === wing &&
            r.deck === deck &&
            x >= r.rect[0] &&
            x < r.rect[2],
        )!.id,
        side: "e" as const,
      })),
    });
  }
  const berth = (
    code: string,
    room: StationRoom,
    kind: StationBerth["kind"],
    at: StationPoint,
    normal: StationPoint,
  ) =>
    berths.push({
      id: code,
      wing: room.wing,
      room: room.id,
      kind,
      at,
      normal,
      maxClass: "M",
      lane: "",
    });
  return {
    rooms,
    wings,
    joints,
    row,
    lift,
    berth,
    plan: (): StationPlan => ({
      schema: "sidereal.station-plan.v1",
      id,
      revision: 1,
      name,
      status: "sample",
      districts: KEYSTONE_PLAN.districts,
      deckPitchM: KEYSTONE_PLAN.deckPitchM,
      clearHeightM: KEYSTONE_PLAN.clearHeightM,
      wings,
      joints,
      rooms,
      doors,
      links,
      berths,
      lanes: [],
      routes: [],
      fixtures: [],
    }),
  };
}

/** One small wing: a hall, a store and an airlock for people. */
export function smallPlan(): StationPlan {
  const b = builder("sample-small", "Spur");
  b.wings.push({
    id: "a",
    shape: "rect",
    origin: [0, 0],
    angleDeg: 0,
    bounds: [0, 0, 23, 11],
    decks: [DOCK],
  });
  const [hall, store] = b.row("a", DOCK, 11, [
    ["hall", 14],
    ["store", 9],
  ]);
  b.berth("N1", hall!, "collar", [7, 11], [0, 1]);
  b.berth("EVA", store!, "eva", [23, 5], [1, 0]);
  return b.plan();
}

/** A hub with four wings of different sizes, none of them square to it. */
export function fanPlan(turns = [18, 28, -12, -35]): StationPlan {
  const b = builder("sample-fan", "Halyard"),
    [w, d] = [44, 34];
  b.wings.push({
    id: "h",
    shape: "rect",
    origin: [0, 0],
    angleDeg: 0,
    bounds: [0, 0, w, d],
    decks: [DOCK, DOCK + 1],
  });
  b.row("h", DOCK, d, [
    ["hall", 26],
    ["crew", 18],
  ]);
  b.row("h", DOCK + 1, 20, [["hall", w]]);
  b.lift("h", 10, 8);
  const wings: {
    turn: number;
    depth: number;
    low: [Kind, number][];
    high?: [Kind, number][];
  }[] = [
    {
      turn: turns[0]!,
      depth: 21,
      low: [
        ["hall", 47],
        ["plant", 16],
      ],
      high: [["hall", 40]],
    },
    {
      turn: 90 + turns[1]!,
      depth: 13,
      low: [
        ["crew", 15],
        ["plant", 22],
      ],
    },
    {
      turn: 180 + turns[2]!,
      depth: 24,
      low: [
        ["store", 18],
        ["bay", 38],
      ],
    },
    {
      turn: 270 + turns[3]!,
      depth: 17,
      low: [
        ["hall", 33],
        ["store", 8],
      ],
      high: [["crew", 25]],
    },
  ];
  // The middle of each side of the hub, and the room behind it.
  const sides: [StationPoint, string][] = [
    [[w, d / 2], "h21"],
    [[13, d], "h20"],
    [[0, d / 2], "h20"],
    [[13, 0], "h20"],
  ];
  wings.forEach(({ turn, depth, low, high }, i) => {
    const id = "abcd"[i]!,
      angle = (turn * Math.PI) / 180,
      out = (i * Math.PI) / 2,
      [at, room] = sides[i]!,
      gap = 3 + (depth / 2) * Math.abs(Math.sin(angle - out)),
      middle: StationPoint = [
        at[0] + gap * Math.cos(out),
        at[1] + gap * Math.sin(out),
      ],
      length = low.reduce((sum, [, n]) => sum + n, 0);
    b.wings.push({
      id,
      shape: "rect",
      origin: [
        middle[0] + (depth / 2) * Math.sin(angle),
        middle[1] - (depth / 2) * Math.cos(angle),
      ],
      angleDeg: turn,
      bounds: [0, 0, length, depth],
      decks: high ? [DOCK, DOCK + 1] : [DOCK],
    });
    const made = b.row(id, DOCK, depth, low),
      end = made.at(-1)!;
    if (high) {
      b.row(id, DOCK + 1, depth, high);
      b.lift(id, 8, 4);
    }
    b.joints.push({
      id: `h${id}`,
      deck: DOCK,
      width: 5,
      a: { wing: "h", room, at },
      b: { wing: id, room: made[0]!.id, at: [0, depth / 2] },
    });
    if (end.kind === "bay")
      b.berth("H1", end, "cargo", [length, depth / 2], [1, 0]);
    else if (i === 0) {
      b.berth("N1", made[0]!, "collar", [24, depth], [0, 1]);
      b.berth("L1", made[0]!, "gate", [20, 0], [0, -1]);
    } else b.berth(`E${i}`, end, "eva", [length, 5], [1, 0]);
  });
  return b.plan();
}

/** Keystone with every measure larger, empty of furniture. Lifts and stairs keep
 * their size. */
export function stretchedKeystone(kx: number, ky: number): StationPlan {
  const p = ([x, y]: StationPoint): StationPoint => [
      Math.round(x * kx),
      Math.round(y * ky),
    ],
    rect = ([x0, y0, x1, y1]: StationRoom["rect"]) =>
      [...p([x0, y0]), ...p([x1, y1])] as StationRoom["rect"];
  return {
    ...KEYSTONE_PLAN,
    id: "sample-keystone",
    wings: KEYSTONE_PLAN.wings.map((wing) => ({
      ...wing,
      bounds: rect(wing.bounds),
    })),
    rooms: KEYSTONE_PLAN.rooms.map((room) => ({
      ...room,
      rect: rect(room.rect),
      ...(room.outer && {
        outer: room.outer.map((edge) => {
          const k = edge.side === "n" || edge.side === "s" ? kx : ky;
          return {
            ...edge,
            ...(edge.from !== undefined && { from: Math.round(edge.from * k) }),
            ...(edge.to !== undefined && { to: Math.round(edge.to * k) }),
          };
        }),
      }),
    })),
    doors: KEYSTONE_PLAN.doors.map((door) => ({ ...door, at: p(door.at) })),
    berths: KEYSTONE_PLAN.berths.map((berth) => ({
      ...berth,
      at: p(berth.at),
    })),
    links: KEYSTONE_PLAN.links
      .filter(
        // Its door would open into the wall that moved.
        ({ id }) => id !== "l1-lift-3",
      )
      .map((link) => {
        const [x0, y0, x1, y1] = link.rect,
          [x, y] = p([x0, y0]);
        return {
          ...link,
          rect: [x, y, x + x1 - x0, y + y1 - y0] as StationRoom["rect"],
        };
      }),
    fixtures: [],
    cargoBays: [],
    outside: [],
  };
}
