import { describe, expect, it } from "vitest";
import {
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  doorSignReader,
  middle,
  stationDoorSigns,
  stationSigns,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import {
  stationExits,
  stationRoutes,
  type StationBlocks,
} from "./station-escape";
import { compileStationWays } from "./station-ways";

/** Every place where a panel hangs, and the middle of every room. */
function panels(plan: StationPlan): WayPlace[] {
  const deckOf = new Map(plan.rooms.map((r) => [r.id, r]));
  const at = (room: string, at: StationPoint) => {
    const { wing, deck } = deckOf.get(room)!;
    return { wing, deck, room, at };
  };
  return [
    ...stationSigns(plan).map((s) => at(s.room, s.at)),
    ...stationDoorSigns(plan).map((s) => at(s.from, doorSignReader(s))),
    ...plan.fixtures
      .filter(({ kind }) => /board|route-map/.test(kind))
      .map((f) => at(f.room, f.at)),
    ...plan.rooms
      .filter(({ kind }) => kind !== "void")
      .map((r) => at(r.id, middle(r.rect))),
  ];
}
/** The doors as the server works them (`compileStationWays`), not as the ways see them. */
const doorRules = (plan: StationPlan) => {
  const { doorways } = compileStationWays(plan);
  return (door: string, from: string, { doors }: StationBlocks) => {
    const way = doorways.get(door);
    return (
      !way ||
      from === way.inner ||
      !(way.staffOnly || way.pad || doors?.has(door))
    );
  };
};
const exitsOf = (plan: StationPlan) => [
  ...stationExits(plan),
  ...stationExits(plan, "last"),
];
/** Rooms from which somebody can get out, by nothing but doors, stairs and lifts. */
function roomsWithAWayOut(
  plan: StationPlan,
  blocks: StationBlocks,
  mayPass: ReturnType<typeof doorRules>,
) {
  const doorsOf = (room: string) =>
    plan.doors.filter(
      ({ a, b, kind }) => kind !== "window" && [a, b].includes(room),
    ).length;
  const shut = (room: string) => !!blocks.rooms?.has(room),
    out = new Set(
      exitsOf(plan)
        .filter(({ id }) => !blocks.berths?.has(id))
        .flatMap(({ room, hangar }) => (hangar ? [room, hangar] : [room]))
        .filter((room) => !shut(room)),
    );
  for (let size = -1; size !== out.size;) {
    size = out.size;
    for (const { id, a, b, kind } of plan.doors)
      // Over a counter nobody walks, except where it is the only way in.
      if (
        kind !== "window" &&
        (kind !== "counter" || doorsOf(a) === 1 || doorsOf(b) === 1)
      )
        for (const [from, to] of [
          [a, b],
          [b, a],
        ] as const)
          if (out.has(to) && !shut(from) && mayPass(id, from, blocks))
            out.add(from);
    for (const { id, kind, stops } of plan.links)
      // A hoist carries goods, never people.
      if (
        kind !== "hoist" &&
        !blocks.links?.has(id) &&
        stops.some(({ room }) => out.has(room))
      )
        for (const { room } of stops) if (!shut(room)) out.add(room);
    for (const { a, b } of plan.joints ?? [])
      for (const [from, to] of [
        [a.room, b.room],
        [b.room, a.room],
      ] as const)
        if (out.has(to) && !shut(from)) out.add(from);
  }
  return out;
}

/** Somebody who reads each panel they come to, and does what it says. */
function follow(
  plan: StationPlan,
  blocks: StationBlocks,
  start: WayPlace,
  mayPass: ReturnType<typeof doorRules>,
  routes: ReturnType<typeof stationRoutes>,
): string {
  let place = start,
    left = Infinity;
  for (let i = 0; i < 60; i++) {
    const step = routes.out(place);
    if (!step) return i ? `lost in ${place.room}` : "none";
    if (step.distance > left + 1e-6) return `further away in ${place.room}`;
    left = step.distance;
    const { node } = step;
    if (!node) {
      const berth = exitsOf(plan).find(({ id }) => id === step.goal);
      return berth && [berth.room, berth.hangar].includes(place.room)
        ? "out"
        : `no berth in ${place.room}`;
    }
    if (node.link || node.kind === "joint") {
      if (blocks.links?.has(node.link?.id ?? "")) return `shut ${node.id}`;
      // They get off where the panel of the next deck goes on: the nearest to the way out.
      const ends = node.across
        .map(({ node: id, cost }) => {
          const other = routes.ways.nodes.get(id)!,
            room = other.rooms[0]!,
            { wing, deck } = other,
            next = { wing, deck, room, at: other.at };
          return { next, cost, on: routes.out(next)?.distance ?? Infinity };
        })
        .sort((a, b) => a.cost + a.on - b.cost - b.on);
      // Nobody gets off into the danger. The panel has yet to name the deck (#1965).
      const on = ends.find(({ next }) => !blocks.rooms?.has(next.room));
      place = (on ?? ends[0]!).next;
    } else {
      if (!mayPass(node.id, place.room, blocks)) return `shut ${node.id}`;
      const { door } = { door: plan.doors.find(({ id }) => id === node.id) };
      const room = node.rooms.find((id) => id !== place.room);
      if (!room || !door) return `no door ${node.id}`;
      place = { ...place, room, at: node.at };
    }
    if (blocks.rooms?.has(place.room)) return `into ${place.room}`;
  }
  return "in circles";
}

describe.each([
  ["Keystone", KEYSTONE_PLAN],
  ["Tumbe", TUMBE_PLAN],
])("the way out of %s", (_name, plan) => {
  const places = panels(plan),
    mayPass = doorRules(plan);
  const wrong = (blocks: StationBlocks) => {
    const routes = stationRoutes(plan, blocks),
      out = roomsWithAWayOut(plan, blocks, mayPass);
    return places.flatMap((place) => {
      const inside = blocks.rooms?.has(place.room),
        end = follow(plan, blocks, place, mayPass, routes);
      // Who stands in the dangerous room itself is led to the nearest door that is not.
      const right = inside
        ? end === "out" || end === "none"
        : end === (out.has(place.room) ? "out" : "none");
      return right ? [] : [`${place.room} ${place.at}: ${end}`];
    });
  };
  it("leads from every panel to a berth", () => {
    expect(wrong({})).toEqual([]);
    const routes = stationRoutes(plan),
      ships = new Set(stationExits(plan).map(({ id }) => id));
    // Nobody is sent into space while a ship can be reached.
    expect(places.filter((p) => !ships.has(routes.out(p)?.goal ?? ""))).toEqual(
      [],
    );
  });
  it("leads to an airlock when no berth is left", () => {
    const berths = new Set(stationExits(plan).map(({ id }) => id)),
      locks = stationExits(plan, "last").map(({ id }) => id),
      routes = stationRoutes(plan, { berths });
    expect(wrong({ berths })).toEqual([]);
    for (const place of places) {
      const step = routes.out(place);
      if (!step) continue;
      expect(locks).toContain(step.goal);
      expect(step.distance).toBeLessThan(1000);
    }
    if (locks.length) expect(places.some((p) => routes.out(p))).toBe(true);
  });
  it("goes round every room, or says that there is no way", () => {
    for (const { id, kind } of plan.rooms)
      if (kind !== "void")
        expect([id, wrong({ rooms: new Set([id]) })]).toEqual([id, []]);
  });
  it("goes round every lock, stair and lift", () => {
    for (const { id, kind } of plan.doors)
      if (kind !== "arch" && kind !== "counter")
        expect([id, wrong({ doors: new Set([id]) })]).toEqual([id, []]);
    for (const { id } of plan.links)
      expect([id, wrong({ links: new Set([id]) })]).toEqual([id, []]);
  });
});

it("leads out of the room where it happened", () => {
  const plan = KEYSTONE_PLAN,
    { wing, rect } = plan.rooms.find(({ id }) => id === "promw")!;
  const step = stationRoutes(plan, { rooms: new Set(["promw"]) }).out({
    wing,
    deck: 2,
    room: "promw",
    at: middle(rect),
  });
  expect(step?.node?.rooms).toContain("promw");
  expect(step!.distance).toBeGreaterThan(20);
});

it("runs every line on the floor towards the way out", () => {
  const lines = stationRoutes(KEYSTONE_PLAN).lines();
  const rooms = new Set(lines.flatMap(({ legs }) => legs.map((l) => l.room)));
  for (const { id, kind } of KEYSTONE_PLAN.rooms)
    if (kind !== "void") expect([id, rooms.has(id)]).toEqual([id, true]);
  for (const { fromM, distance } of lines) expect(fromM).toBe(-distance);
});
