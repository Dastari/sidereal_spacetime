/**
 * Ways through a station as it is NOW: never through a shut door, a lift that stands still or the
 * part where something happened. The panels, the red lines on the floor and the people who work
 * there ask here for the way out, and the guides at the crossings for a detour.
 *
 * `stationWays` (content) knows the plan alone. This adds what is closed, and which side of a door
 * people may always leave by.
 */
import {
  stationHangars,
  type StationBerth,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  aimAt,
  middle,
  roundObstacles,
  squareWay,
  stationGuide,
  stationWays,
  walkLength,
  type StationGuide,
  type StationGuideLeg,
  type StationWays,
  type WayNode,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { GANTRY_CABIN_M } from "@sidereal/content/gantry";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import { openFloor, type FloorThing } from "./station-open-floor";
import { stationFixtureSize } from "./station-structure";

export interface StationBlocks {
  /** Doors that are locked. Whoever is behind one may still come out. */
  doors?: ReadonlySet<string>;
  /** Stairs and lifts that take nobody. */
  links?: ReadonlySet<string>;
  /** Rooms that no way leads through. Whoever is in one is led out of it. */
  rooms?: ReadonlySet<string>;
  /** Berths that take nobody. */
  berths?: ReadonlySet<string>;
}
export interface StationStep {
  /** The next door, lift or joint. None: the goal is in this room. */
  node?: WayNode;
  /** Stop selected by the route, including lifts which skip a dangerous deck. */
  toDeck?: number;
  /** What an arrow points at. */
  aim: StationPoint;
  /** Metres left. */
  distance: number;
  /** The berth or room it ends at. */
  goal: string;
}
interface Goal {
  id: string;
  room: string;
  /** Undefined: anywhere in the room will do. */
  at?: StationPoint;
  /** Only when nothing else can be reached. */
  last?: boolean;
}
interface Reach {
  cost: number;
  goal: string;
  /** The room one is in after this node, and the node after it. */
  room: string;
  onward?: string;
}

/** Where people leave the station: a ship at its collar, gate or landing pad. At a cargo berth
 * no ship is fast. A suit lock leads into space: only for whoever reaches nothing else. */
const LEAVES: Record<StationBerth["kind"], "first" | "last" | undefined> = {
  collar: "first",
  gate: "first",
  pad: "first",
  eva: "last",
  cargo: undefined,
};
/** Longer than any way, so that every ship comes before every suit lock. */
const LAST_M = 100_000;
const metresOf = (cost: number) => (cost >= LAST_M ? cost - LAST_M : cost);
/** So far in front of the hatch the way ends. */
const BEFORE_HATCH_M = 1.5;

export const stationExits = (
  plan: StationPlan,
  which: "first" | "last" = "first",
) => plan.berths.filter(({ kind }) => LEAVES[kind] === which);

const staffWays = new WeakMap<StationPlan, StationWays>();
function waysOf(plan: StationPlan) {
  let ways = staffWays.get(plan);
  if (!ways) staffWays.set(plan, (ways = stationWays(plan, "staff")));
  return ways;
}

/** Panels in the rooms beside the place itself go on with it. */
export function stationAlertRooms(
  plan: StationPlan,
  danger: ReadonlySet<string>,
) {
  const ways = waysOf(plan);
  const near = new Set(danger);
  for (const { rooms, across } of ways.nodes.values())
    if (rooms.some((room) => danger.has(room)))
      for (const room of [
        ...rooms,
        ...across.flatMap(({ node }) => ways.nodes.get(node)!.rooms),
      ])
        near.add(room);
  return near;
}

export function stationRoutes(plan: StationPlan, blocks: StationBlocks = {}) {
  const ways = waysOf(plan),
    doors = new Map(plan.doors.map((door) => [door.id, door])),
    rooms = new Map(plan.rooms.map((room) => [room.id, room])),
    hangars = stationHangars(plan),
    danger = blocks.rooms ?? new Set<string>();
  const circles = new Map<string, ReturnType<typeof roundObstacles>>();
  const leg = (room: string, a: StationPoint, b: StationPoint) => {
    let round = circles.get(room);
    if (!round) circles.set(room, (round = roundObstacles(plan, room)));
    return walkLength(a, b, round);
  };
  /** May somebody in this room go on through that? The rule of the doors themselves
   * (`compileStationWays`): what is for staff or locked still lets people out. */
  const passes = (node: WayNode, from: string) => {
    if (node.link) return !blocks.links?.has(node.link.id);
    const door = node.kind === "door" ? doors.get(node.id) : undefined;
    if (!door) return true;
    // Nobody climbs over a serving counter, from either side.
    if (node.serves) return false;
    if (door.kind === "arch" || door.kind === "counter") return true;
    const staff = (id: string) => rooms.get(id)?.access === "staff",
      inner = staff(door.a) && !staff(door.b) ? door.a : door.b;
    return (
      from === inner ||
      !(
        door.kind === "staff" ||
        staff(inner) ||
        // A ship's own hangar opens for nobody else.
        hangars.has(inner) ||
        blocks.doors?.has(door.id)
      )
    );
  };

  function toward(goals: readonly Goal[]) {
    const best = new Map<string, Reach>(),
      open = new Set<string>();
    const put = (id: string, reach: Reach) => {
      const old = best.get(id);
      if (old && old.cost <= reach.cost + 1e-9) return;
      best.set(id, reach);
      open.add(id);
    };
    for (const { id, room, at, last } of goals)
      if (!danger.has(room))
        for (const node of ways.nodesOf.get(room) ?? [])
          put(node.id, {
            cost: (at ? leg(room, node.at, at) : 0) + (last ? LAST_M : 0),
            goal: id,
            room,
          });
    while (open.size) {
      let id = "",
        cost = Infinity;
      for (const key of open) {
        const c = best.get(key)!.cost;
        if (c < cost || (c === cost && key < id)) [id, cost] = [key, c];
      }
      open.delete(id);
      const node = ways.nodes.get(id)!,
        { goal, room: after } = best.get(id)!;
      for (const room of node.rooms)
        // Who is on the way comes from the other side of it.
        if (
          !danger.has(room) &&
          (room !== after || node.rooms.length === 1) &&
          passes(node, room)
        )
          for (const other of ways.nodesOf.get(room)!)
            if (other !== node)
              put(other.id, {
                cost: cost + leg(room, other.at, node.at),
                goal,
                room,
                onward: id,
              });
      if (passes(node, node.rooms[0]!))
        for (const { node: other, cost: step } of node.across)
          put(other, { cost: cost + step, goal, room: after, onward: id });
    }
    return best;
  }

  function step(
    goals: readonly Goal[],
    reach: ReadonlyMap<string, Reach>,
    place: WayPlace,
  ): StationStep | undefined {
    const from = ways.start(place),
      here = from.room;
    let found: StationStep | undefined;
    const take = (next: StationStep) => {
      if (!found || next.distance < found.distance - 1e-9) found = next;
    };
    for (const { id, room, at, last } of goals)
      if (room === here && !danger.has(room))
        take({
          aim: at ?? from.at,
          distance: (at ? leg(here, from.at, at) : 0) + (last ? LAST_M : 0),
          goal: id,
        });
    for (const node of ways.nodesOf.get(here) ?? []) {
      const on = reach.get(node.id);
      // Not to a door only to turn round in it.
      if (!on || !passes(node, here)) continue;
      if (node.kind === "door" && on.room === here) continue;
      if (node.kind !== "door" && !jumps(node, on)) continue;
      take({
        node,
        toDeck:
          node.link && on.onward ? ways.nodes.get(on.onward)?.deck : undefined,
        aim: aimAt(from.at, node, rooms.get(here)),
        distance: leg(here, from.at, node.at) + on.cost,
        goal: on.goal,
      });
    }
    return found && { ...found, distance: metresOf(found.distance) };
  }
  /** Goes on at the other end of the stair, lift or joint. */
  const jumps = (node: WayNode, { onward }: Reach) =>
    node.across.some(({ node: other }) => other === onward);

  /** What stands on the floor of a room. */
  const standing = (room: string, furnish?: StationFurnish): FloorThing[] => [
    ...plan.links.flatMap(({ rect: [x0, y0, x1, y1], stops }) =>
      stops.some((stop) => stop.room === room)
        ? [[(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, 0] as const]
        : [],
    ),
    ...plan.fixtures.flatMap((fixture) => {
      const size = fixture.room === room && stationFixtureSize(fixture);
      return size && fixture.kind !== "scanner-gate"
        ? [[...fixture.at, size[0], size[1], fixture.rotationDeg] as const]
        : [];
    }),
    // A raised walkway hides the floor below it and, seen from the south, some behind it.
    ...(plan.gantries ?? []).flatMap((gantry) =>
      gantry.room === room
        ? [
            ...gantry.floors,
            ...gantry.stairs.map(({ rect }) => rect),
            ...(gantry.cabins ?? []).map(
              ({ at: [x, y] }) =>
                [x, y, x + GANTRY_CABIN_M, y + GANTRY_CABIN_M] as const,
            ),
          ].map(([x0, y0, x1, y1]) => {
            const back = y1 + gantry.heightM * Math.SQRT2;
            return [
              (x0 + x1) / 2,
              (y0 + back) / 2,
              x1 - x0,
              back - y0,
              0,
            ] as const;
          })
        : [],
    ),
    ...(furnish?.blockers[room] ?? []).map(
      ([x, y, w, d, , turn = 0]) => [x, y, w, d, turn] as const,
    ),
  ];
  const exits: Goal[] = [...stationExits(plan), ...stationExits(plan, "last")]
    .filter(({ id }) => !blocks.berths?.has(id))
    .flatMap(({ id, room, at, normal, hangar, kind }): Goal[] => {
      const below = hangar ? rooms.get(hangar) : undefined;
      return [
        {
          id,
          room,
          at: [
            at[0] - normal[0] * BEFORE_HATCH_M,
            at[1] - normal[1] * BEFORE_HATCH_M,
          ],
          last: LEAVES[kind] === "last",
        },
        // Whoever is in the hangar under a landing pad has their ship there.
        ...(below ? [{ id, room: below.id, at: middle(below.rect) }] : []),
      ];
    });
  let out: Map<string, Reach> | undefined;
  const outward = () => (out ??= toward(exits));
  const known = new Map<string, Map<string, Reach>>();
  return {
    ways,
    /** The nearest way out from here. Undefined: there is none now. */
    out: (place: WayPlace) => step(exits, outward(), place),
    /** The way to a room around everything that is closed. */
    to(place: WayPlace, room: string) {
      const goals = [{ id: room, room }];
      let reach = known.get(room);
      if (!reach) known.set(room, (reach = toward(goals)));
      return step(goals, reach, place);
    },
    /** Every door that somebody passes on a way out. */
    doors: () =>
      new Set(
        [...outward().keys()].filter(
          (id) => ways.nodes.get(id)!.kind === "door",
        ),
      ),
    /** Every door, stair and lift on the way out, in order. */
    pathOut(place: WayPlace): WayNode[] | undefined {
      const first = step(exits, outward(), place);
      if (!first) return undefined;
      const path: WayNode[] = [];
      for (let id = first.node?.id; id; id = outward().get(id)!.onward)
        path.push(ways.nodes.get(id)!);
      return path;
    },
    /**
     * The lit lines on the floor to the ways out: every stretch once, however many people walk it.
     * A room that nobody comes through gets one from its middle. They keep to the open floor: off
     * the walls, and round what stands there.
     */
    lines(furnish?: StationFurnish): StationGuide[] {
      const reach = outward(),
        guides: StationGuide[] = [];
      /** The stretches of a room that end at the same place, and the part of each to lay anew. */
      const ends = new Map<
        string,
        { leg: StationGuideLeg; before: number; after: number }[]
      >();
      const add = (
        room: string,
        at: StationPoint,
        { onward, goal, cost }: Pick<Reach, "onward" | "goal" | "cost">,
        /** Off a stair or lift: its first metres stay as they are. */
        link = false,
      ) => {
        const { wing, deck } = rooms.get(room)!,
          next = onward ? ways.nodes.get(onward) : undefined,
          exit = exits.find((e) => e.id === goal && (next || e.room === room))!;
        const leg = next
          ? stationGuide(ways, { wing, deck, room, at }, room, [next])?.legs[0]
          : { wing, deck, room, points: squareWay(at, exit.at!) };
        if (leg && !leg.lock && leg.points.length > 1) {
          const inner = leg.points.length > 3 || !link,
            before = link && inner ? 1 : 0,
            after = next?.link && leg.points.length - before > 2 ? 1 : 0,
            key = `${room}/${leg.points.at(-1 - after)}`;
          ends.set(key, [...(ends.get(key) ?? []), { leg, before, after }]);
        }
        if (leg)
          guides.push({
            to: goal,
            distance: metresOf(cost),
            legs: [leg],
            fromM: -metresOf(cost),
          });
      };
      const walked = new Set<string>();
      for (const [id, { room, onward, goal, cost }] of reach) {
        const node = ways.nodes.get(id)!;
        if (onward && node.across.some(({ node: other }) => other === onward))
          continue;
        // Does anybody come in this way? From the other room of a door, or off a stair.
        const comes =
          node.kind === "door"
            ? node.rooms.some((from) => from !== room && passes(node, from))
            : passes(node, room);
        if (!comes) continue;
        walked.add(room);
        add(room, node.at, { onward, goal, cost }, node.kind === "link");
      }
      for (const room of ways.rooms.values()) {
        if (walked.has(room.id)) continue;
        const at = middle(room.rect),
          next = step(exits, reach, { ...room, room: room.id, at });
        if (next)
          add(room.id, at, {
            onward: next.node?.id,
            goal: next.goal,
            cost: next.distance,
          });
      }
      // Laid when somebody first looks into the room: a big station has a hundred of them.
      for (const list of ends.values()) {
        const { room, points } = list[0]!.leg,
          goal = points.at(-1 - list[0]!.after)!,
          starts = list.map(({ leg, before }) => leg.points[before]!);
        let way: ReturnType<typeof openFloor> | undefined;
        for (const { leg, before, after } of list) {
          const { points } = leg;
          let laid: StationPoint[] | undefined;
          Object.defineProperty(leg, "points", {
            enumerable: true,
            get: () =>
              (laid ??= [
                ...points.slice(0, before),
                ...(way ??= openFloor(
                  rooms.get(room)!.rect,
                  standing(room, furnish),
                  goal,
                  starts,
                ))(points[before]!),
                ...(after ? points.slice(-after) : []),
              ]),
          });
        }
      }
      return guides;
    },
  };
}
export type StationRoutes = ReturnType<typeof stationRoutes>;
