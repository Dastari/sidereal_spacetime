import { expect, it } from "vitest";
import {
  KEYSTONE_PLAN,
  berthOpensToSpace,
  stationLinkOpening,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { sweepDeckCircle, canOccupyDeck } from "./construction-collision";
import { castPrefabBeam } from "./prefab-beam";
import {
  CLOSED_PASSAGES,
  compileStation,
  hostedStation,
  readStationDeckId,
  stationDeckId,
  stationStructure,
  wingToStation,
  type CompiledStation,
  type StationPassages,
} from "./station-structure";
import {
  doorsNearPeople,
  stationBeamModel,
  stationDeckFrame,
} from "./station-walk";
import { roomsSeenFromSpace, visibleStationRooms } from "./station-visibility";

const keystone = stationStructure("keystone", 3)!;
const open = (...doors: string[]): StationPassages => ({
  doors: new Set(doors),
});
const allDoors = open(...KEYSTONE_PLAN.doors.map(({ id }) => id));

/** Walks like the server: 50 ms steps, each on the frame around the walker. */
function walk(
  station: CompiledStation,
  deck: number,
  from: StationPoint,
  route: StationPoint[],
  passages: StationPassages,
): StationPoint {
  let at = from;
  for (const goal of route)
    for (let i = 0; i < 4000; i++) {
      const dx = goal[0] - at[0],
        dy = goal[1] - at[1],
        far = Math.hypot(dx, dy);
      if (far < 1e-3) break;
      const step = Math.min(far, 0.24) / far,
        frame = stationDeckFrame(station, "s", deck, passages, {
          x: at[0],
          y: at[1],
        })!;
      const next = sweepDeckCircle(
        frame,
        { shipId: "s", deckId: frame.deckId, position: at },
        [dx * step, dy * step],
        0.3,
      ).position;
      if (Math.hypot(next[0] - at[0], next[1] - at[1]) < 1e-6) break;
      at = next;
    }
  return at;
}

/** Two 20 x 12 m wings, the second turned by 30 degrees, 4 m apart. */
function bentPlan(gap = 4): StationPlan {
  const turn = Math.PI / 6;
  const room = (id: string, wing: string, x0: number, x1: number) => ({
    id,
    wing,
    deck: 1,
    rect: [x0, 0, x1, 12] as [number, number, number, number],
    kind: "room" as const,
    district: "a",
    name: id,
    code: id,
    access: "public" as const,
    storeys: 1,
  });
  // The second wing's west wall is centred `gap` metres east of the first.
  const middle: StationPoint = [20 + gap, 6];
  return {
    schema: "sidereal.station-plan.v1",
    id: "bent",
    revision: 1,
    name: "Bent",
    status: "test",
    districts: [],
    deckPitchM: 5,
    clearHeightM: 4,
    wings: [
      {
        id: "a",
        shape: "rect",
        origin: [0, 0],
        angleDeg: 0,
        bounds: [0, 0, 20, 12],
        decks: [1],
      },
      {
        id: "b",
        shape: "rect",
        origin: [
          middle[0] + 6 * Math.sin(turn),
          middle[1] - 6 * Math.cos(turn),
        ],
        angleDeg: 30,
        bounds: [0, 0, 20, 12],
        decks: [1],
      },
    ],
    joints: [
      {
        id: "ab",
        deck: 1,
        width: 4,
        a: { wing: "a", room: "a2", at: [20, 6] },
        b: { wing: "b", room: "b1", at: [0, 6] },
      },
    ],
    rooms: [
      room("a1", "a", 0, 10),
      room("a2", "a", 10, 20),
      room("b1", "b", 0, 10),
      room("b2", "b", 10, 20),
    ],
    doors: [
      {
        id: "a1--a2",
        wing: "a",
        deck: 1,
        a: "a1",
        b: "a2",
        axis: "y",
        at: [10, 6],
        width: 2,
        kind: "sliding",
      },
      {
        id: "b1--b2",
        wing: "b",
        deck: 1,
        a: "b1",
        b: "b2",
        axis: "y",
        at: [10, 6],
        width: 2,
        kind: "arch",
      },
    ],
    links: [],
    berths: [
      {
        id: "x",
        wing: "a",
        room: "a1",
        kind: "collar",
        at: [0, 6],
        normal: [-1, 0],
        maxClass: "S",
        lane: "",
      },
    ],
    lanes: [],
    routes: [],
    fixtures: [],
  };
}

it("builds every Keystone deck with the dock deck at height zero", () => {
  expect([...keystone.decks.keys()].sort()).toEqual([-1, 0, 1, 2, 3]);
  expect(keystone.decks.get(2)!.elevationM).toBe(0);
  expect(keystone.decks.get(3)!.elevationM).toBe(5);
  expect(keystone.decks.get(2)!.openings).toHaveLength(
    KEYSTONE_PLAN.doors.filter((d) => d.deck === 2).length +
      KEYSTONE_PLAN.berths.filter(({ kind }) => !berthOpensToSpace(kind))
        .length,
  );
});

it("finds the room under every cell the plan draws", () => {
  for (const room of KEYSTONE_PLAN.rooms.filter((r) => r.kind !== "void"))
    expect(
      keystone.roomAt(room.deck, room.rect[0] + 0.5, room.rect[1] + 0.5)?.id,
    ).toBe(room.id);
  expect(keystone.roomAt(3, 134, 80)?.id).toBe("v-atrium");
  expect(keystone.roomAt(2, -1, 50)).toBeUndefined();
  expect(keystone.roomAt(2, 300, 50)).toBeUndefined();
});

/** Metres of the rail around a void that stair tops and lift doors open. */
const openRail = (room: { deck: number; rect: number[] }) =>
  KEYSTONE_PLAN.links.reduce((sum, link) => {
    const open = link.kind !== "hoist" && stationLinkOpening(link, room.deck);
    if (!open) return sum;
    const across = open.side === "n" || open.side === "s" ? 1 : 0,
      along = 1 - across,
      [x0, y0, x1, y1] = room.rect as [number, number, number, number],
      from = [x0, y0],
      to = [x1, y1];
    return [from[across], to[across]].includes(open.a[across]) &&
      open.a[along]! >= from[along]! &&
      open.b[along]! <= to[along]!
      ? sum + open.b[along]! - open.a[along]!
      : sum;
  }, 0);
it("leaves no gap in the walls around a room", () => {
  for (const deck of keystone.decks.values())
    for (const room of deck.rooms) {
      const [x0, y0, x1, y1] = room.rect;
      const length = [...deck.walls, ...deck.openings]
        .filter(({ rooms }) => rooms.includes(room.id))
        // The rail around a hole belongs to the hole's outline.
        .filter((w) => !(w.kind === "rail" && room.kind !== "void"))
        .reduce(
          (sum, { a, b }) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]),
          room.kind === "void" ? openRail(room) : 0,
        );
      expect([room.id, length]).toEqual([
        room.id,
        2 * (x1 - x0) + 2 * (y1 - y0),
      ]);
    }
});

it("walks from the Atrium along Market Row and to the Arena", () => {
  expect(
    walk(
      keystone,
      2,
      [134, 70],
      [
        [118, 82],
        [80, 82],
      ],
      CLOSED_PASSAGES,
    ),
  ).toEqual([expect.closeTo(80, 2), expect.closeTo(82, 2)]);
  const door = (id: string) => KEYSTONE_PLAN.doors.find((d) => d.id === id)!.at;
  const route: StationPoint[] = [
    door("atrium--lobby"),
    [door("atrium--lobby")[0], 56],
    [door("lobby--ready")[0], 56],
    [door("lobby--ready")[0], 48],
    door("ready--arena"),
    [120, 48],
  ];
  expect(walk(keystone, 2, [134, 70], route, allDoors)).toEqual([
    expect.closeTo(120, 2),
    expect.closeTo(48, 2),
  ]);
  // With the doors shut nobody leaves the Atrium.
  expect(
    walk(keystone, 2, [134, 70], route, CLOSED_PASSAGES)[1],
  ).toBeGreaterThan(60);
});

it("stops a walker at walls, blockers and the edge of a hole", () => {
  const at = (deck: number, x: number, y: number) =>
    canOccupyDeck(
      stationDeckFrame(keystone, "s", deck, allDoors)!,
      {
        shipId: "s",
        deckId: stationDeckId("s", deck),
        position: [x, y],
      },
      0.3,
    );
  expect(at(2, 134, 70)).toBe(true);
  expect(at(2, 116.2, 62)).toBe(false); // in the Atrium's west wall
  expect(at(2, 144, 30)).toBe(false); // on the 3 m platform
  expect(at(3, 134, 80)).toBe(false); // over the Atrium
  expect(at(3, 134, 57)).toBe(true); // on the ring
  expect(walk(keystone, 3, [134, 57], [[134, 80]], allDoors)[1]).toBeLessThan(
    60,
  );
});

it("gives a step the same answer as the whole deck", () => {
  const whole = stationDeckFrame(keystone, "s", 2, allDoors)!;
  for (let i = 0; i < 400; i++) {
    const position: StationPoint = [
        60 + ((i * 7.31) % 150),
        5 + ((i * 3.7) % 130),
      ],
      start = { shipId: "s", deckId: whole.deckId, position };
    const part = stationDeckFrame(keystone, "s", 2, allDoors, {
      x: position[0],
      y: position[1],
    })!;
    expect(canOccupyDeck(part, start, 0.3)).toBe(
      canOccupyDeck(whole, start, 0.3),
    );
    if (!canOccupyDeck(whole, start, 0.3)) continue;
    const delta: StationPoint = [Math.cos(i) * 0.3, Math.sin(i) * 0.3];
    const a = sweepDeckCircle(part, start, delta, 0.3).position,
      b = sweepDeckCircle(whole, start, delta, 0.3).position;
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-6);
  }
});

it("stops shots at walls, shut doors and tall cover but not over low cover", () => {
  const shoot = (
    from: StationPoint,
    angle: number,
    passages = CLOSED_PASSAGES,
  ) =>
    castPrefabBeam(stationBeamModel(keystone, 2, passages)!, from, angle, 40);
  // East along the Arena at y = 26.5: 1 m cover first, the 3 m platform next.
  expect(shoot([119, 28.5], Math.PI / 2)).toMatchObject({
    targetId: "platform-45",
  });
  expect(shoot([119, 26.5], Math.PI / 2).targetId).not.toBe("cover-46");
  expect(shoot([124, 37.5], Math.PI / 2)).toMatchObject({
    targetId: "cover-47",
  });
  const at = KEYSTONE_PLAN.doors.find(({ id }) => id === "ready--arena")!.at;
  const south = Math.PI / 2;
  expect(shoot([at[0] - 3, at[1]], south).targetId).toBe("ready--arena");
  expect(shoot([at[0] - 3, at[1]], south, allDoors).distanceM).toBeGreaterThan(
    5,
  );
});

it("hides rooms behind shut doors and shows the deck below through a hole", () => {
  const shut = visibleStationRooms(keystone, 2, 134, 70, new Set());
  expect(shut.has("atrium")).toBe(true);
  expect(shut.has("promw")).toBe(true); // an arch
  expect(shut.has("lobby")).toBe(false);
  expect(
    visibleStationRooms(keystone, 2, 134, 70, new Set(["atrium--lobby"])).has(
      "lobby",
    ),
  ).toBe(true);
  const ring = visibleStationRooms(keystone, 3, 134, 57, new Set());
  expect(ring.has("ring") && ring.has("v-atrium") && ring.has("atrium")).toBe(
    true,
  );
  expect(ring.has("arena")).toBe(false);
  expect(visibleStationRooms(keystone, 2, -50, 0, new Set()).size).toBe(0);
});

it.each([4, 0])("walks through a 30 degree joint, wings %i m apart", (gap) => {
  const bent = compileStation(bentPlan(gap)),
    [, wing] = bent.plan.wings,
    turn = Math.PI / 6;
  const inB = (x: number, y: number): StationPoint => [
    wing!.origin[0] + x * Math.cos(turn) - y * Math.sin(turn),
    wing!.origin[1] + x * Math.sin(turn) + y * Math.cos(turn),
  ];
  const doors = open("a1--a2"),
    end = inB(15, 6);
  expect(walk(bent, 1, [5, 6], [[20 + gap / 2, 6], end], doors)).toEqual([
    expect.closeTo(end[0], 2),
    expect.closeTo(end[1], 2),
  ]);
  expect(bent.roomAt(1, end[0], end[1])?.id).toBe("b2");
  // Not through the wall beside the joint, and not out of its side.
  const wall = walk(bent, 1, [18, 1], [[30, 1]], doors);
  expect(bent.roomAt(1, wall[0], wall[1])?.id).toBe("a2");
  if (gap) {
    const side = walk(
      bent,
      1,
      [18, 6],
      [
        [22, 6],
        [22, -20],
      ],
      doors,
    );
    expect(bent.roomAt(1, side[0], side[1])?.id).toBe("joint:ab");
  }
  const seen = visibleStationRooms(bent, 1, 18, 6, new Set());
  expect(seen.has("b1")).toBe(true);
  expect(seen.has("a1")).toBe(false);
});

it("opens a door for a person beside it on the same deck only", () => {
  const [x, y] = KEYSTONE_PLAN.doors.find(
    ({ id }) => id === "atrium--lobby",
  )!.at;
  const doors = (deck: number, dy: number) =>
    doorsNearPeople(keystone, [{ deck, x, y: y + dy }]);
  expect(doors(2, 2).has("atrium--lobby")).toBe(true);
  expect(doors(2, 2.5).has("atrium--lobby")).toBe(false);
  expect(doors(1, 0).has("atrium--lobby")).toBe(false);
});

it("lets a lane bring its own doors, floors and hatches", () => {
  const n1 = KEYSTONE_PLAN.berths.find(({ id }) => id === "N1")!.at;
  const tube: StationPassages = {
    doors: new Set(["N1"]),
    extra: (deck) =>
      deck === 2
        ? {
            floors: [
              [
                [n1[0] - 1.5, n1[1]],
                [n1[0] + 1.5, n1[1]],
                [n1[0] + 1.5, n1[1] + 6],
                [n1[0] - 1.5, n1[1] + 6],
              ],
            ],
          }
        : {},
  };
  const out: StationPoint = [n1[0], n1[1] + 5];
  const from: StationPoint = [n1[0], n1[1] - 2];
  expect(walk(keystone, 2, from, [out], tube)[1]).toBeCloseTo(out[1], 2);
  // Shut, the hatch is hull; open without a tube there is nothing to stand on.
  for (const passages of [CLOSED_PASSAGES, open("N1")])
    expect(walk(keystone, 2, from, [out], passages)[1]).toBeLessThan(n1[1]);
  // With its own doors a lane decides alone where the gap is.
  const [x, y] = KEYSTONE_PLAN.doors.find(
    ({ id }) => id === "atrium--lobby",
  )!.at;
  const own = { doors: new Set<string>(), ownDoors: true };
  expect(walk(keystone, 2, [x, y + 2], [[x, y - 2]], own)[1]).toBeCloseTo(
    y - 2,
    2,
  );
});

it("keeps a readable deck id", () => {
  expect(readStationDeckId(stationDeckId("keystone-sol", -1))).toEqual({
    stationId: "keystone-sol",
    deck: -1,
    hangarId: "",
  });
  expect(readStationDeckId("deck-main")).toBeUndefined();
});

it("shows open rooms through glass from close by and nothing behind their doors", () => {
  const seen = (x: number, y: number) =>
    [...roomsSeenFromSpace(keystone, [x, y])].sort();
  const dome = ["atrium", "v-atrium"];
  // North of the long window wall: the arrivals hall shows through its windows.
  expect(seen(100, 150)).toEqual(["arrivals", ...dome, "wharf"].sort());
  expect(seen(100, 177.9)).toEqual(["arrivals", ...dome, "wharf"].sort());
  expect(seen(100, 178.1)).toEqual([]);
  // The control room over the hangars, from a ship on the pad below it.
  expect(seen(40, 84)).toContain("fcontrol");
  // Behind the wall instead of in front of it.
  expect(seen(70, 118)).not.toContain("wharf");
  // The south side has no glass; only the dome shows above the roofs.
  expect(seen(140, -20)).toEqual(dome);
  // A room with ordinary windows never shows: hotel, bar, traffic control.
  for (const [x, y] of [
    [225, 117],
    [225, 80],
    [134, 142],
  ] as const)
    for (const id of ["hotel", "zenith", "hall", "traffic", "armoury", "hq"])
      expect(seen(x, y)).not.toContain(id);
});

it("puts glass in part of an outer wall, also in a turned wing", () => {
  const plan = bentPlan();
  const room = plan.rooms.find(({ wing }) => wing === plan.wings[1]!.id)!;
  const [x0, , x1] = room.rect;
  room.glassMode = "open";
  room.outer = [{ side: "n", from: x0 + 1, to: x1 - 1, skin: "glass" }];
  const station = compileStation(plan),
    glass = station.decks.get(room.deck)!.walls.filter((w) => w.glass);
  expect(glass).toHaveLength(1);
  const [wall] = glass as [(typeof glass)[0]];
  expect(Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1])).toBeCloseTo(
    x1 - x0 - 2,
  );
  const wing = plan.wings[1]!,
    out = wingToStation(wing, [(x0 + x1) / 2, room.rect[3] + 10]);
  expect([...roomsSeenFromSpace(station, out)]).toEqual([room.id]);
});

it("compiles a plan once per station and revision, and survives a bad one", () => {
  const ref = { stationId: "mine", planId: "home", planRevision: 3 },
    own = { ...bentPlan(), id: "home" };
  expect(hostedStation(ref)).toBeUndefined();
  let reads = 0;
  const source = () => (reads++, { plan: own });
  const first = hostedStation(ref, source)!;
  expect(first.plan).toBe(own);
  expect(hostedStation(ref, source)).toBe(first);
  expect(reads).toBe(1);
  // Another station's own plan with the same name is another layout.
  const other = structuredClone(own);
  expect(
    hostedStation({ ...ref, stationId: "yours" }, () => ({ plan: other }))!
      .plan,
  ).toBe(other);
  const bad = { ...structuredClone(own), rooms: [] };
  expect(
    hostedStation({ ...ref, planRevision: 2 }, () => ({ plan: bad })),
  ).toBeUndefined();
  // Two stations with a pinned plan share one compiled layout.
  const pinned = { planId: "keystone", planRevision: 3 };
  expect(hostedStation({ stationId: "a", ...pinned })).toBe(
    hostedStation({ stationId: "b", ...pinned }),
  );
});
