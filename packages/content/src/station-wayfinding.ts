import {
  mainLines,
  SECOND_BOARD_ROOMS,
  STATION_SIGN_RULES,
} from "./station-sign-rules";
import type {
  StationAccess,
  StationBerth,
  StationDistrict,
  StationDoor,
  StationFixture,
  StationLink,
  StationLinkKind,
  StationPlan,
  StationPoint,
  StationRect,
  StationRoom,
} from "./station-plan";
import { stationHangars, stationLinkOpening } from "./station-plan";
import { SIGN_CELL, signRowWidth } from "./station-sign-text";

/**
 * Finding the way on any station plan: the shortest walk between places, what
 * every sign says, and where the coloured floor lines run. Pure: the same plan
 * always gives the same answers. Positions are metres in the wing's own frame.
 */

/** Stairs and lifts cost a little more than the same distance on the flat. */
export const LINK_COST_M: Record<StationLinkKind, number> = {
  stair: 9,
  lift: 12,
  "goods-lift": 16,
  hoist: Infinity,
};
const JOINT_COST_M = 3;

/** A place where a walk leaves a room: a door, a stair or lift stop, a wing joint. */
export interface WayNode {
  id: string;
  kind: "door" | "link" | "joint";
  wing: string;
  deck: number;
  rooms: string[];
  at: StationPoint;
  /** Direction of a door opening, for a square approach to it. */
  axis?: "x" | "y";
  /** An airlock stands inside one of the rooms: there one comes to this door of it first. */
  lock?: { room: string; at: StationPoint };
  /** Half the width of that airlock. */
  halfM?: number;
  link?: { id: string; kind: StationLinkKind };
  /** A serving counter: the room behind it. People come as far as this for that room, and never walk
   * through. Not set where the counter is the only way in. */
  serves?: string;
  /** The other end of a stair, lift or joint. */
  across: { node: string; cost: number }[];
}
export interface WayPlace {
  wing: string;
  deck: number;
  room: string;
  at: StationPoint;
}
export interface WayStep {
  node: WayNode;
  /** Metres from the place to this node and on to the destination. */
  distance: number;
  /** For a stair or lift: the deck it takes you to. */
  toDeck?: number;
  /** Rooms still to walk into after this one, the destination included. */
  rooms: number;
}
export interface StationWays {
  plan: StationPlan;
  rooms: Map<string, StationRoom>;
  /** Those rooms and the own hangars, where the walk of a crew begins and ends. */
  walked: Map<string, StationRoom>;
  nodes: Map<string, WayNode>;
  nodesOf: Map<string, WayNode[]>;
  /** Next step on the shortest walk, or undefined if there is none or you are there. */
  next(from: WayPlace, room: string): WayStep | undefined;
  /** Every node from here to the room, in order. Empty when you are there. */
  walk(from: WayPlace, room: string): WayNode[] | undefined;
  reachable(room: string): boolean;
  /** Where a walk from here begins: in front of a counter, not in the room behind it. */
  start(from: WayPlace): WayPlace;
}
/** An airlock reaches into room b, as `compileStationWays` builds it. */
function lockFront(door: StationPlan["doors"][number], room: StationRoom) {
  if (door.kind !== "airlock" || !door.chamber) return undefined;
  const i = door.axis === "x" ? 1 : 0,
    at: StationPoint = [...door.at];
  at[i] += (room.rect[i] >= door.at[i] ? 1 : -1) * door.chamber;
  return { room: door.b, at };
}
/** A counter stands a little inside its room, so its customers do too. */
const COUNTER_FRONT_M = 0.8;

/** Things you walk round, such as the Atrium tree: fixtures of kind "tree". */
export function roundObstacles(
  plan: Pick<StationPlan, "fixtures">,
  room: string,
) {
  return plan.fixtures
    .filter((f) => f.kind === "tree" && f.room === room && f.size)
    .map((f) => ({ at: f.at, radius: f.size![0] / 2 }));
}
type Circle = { at: StationPoint; radius: number };

/** Straight distance, or round the circle when it is in the way. */
export function walkLength(
  a: StationPoint,
  b: StationPoint,
  circles: readonly Circle[],
) {
  const direct = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let extra = 0;
  for (const { at, radius } of circles) {
    const ax = a[0] - at[0],
      ay = a[1] - at[1],
      bx = b[0] - at[0],
      by = b[1] - at[1];
    const da = Math.hypot(ax, ay),
      db = Math.hypot(bx, by);
    if (da <= radius || db <= radius || !direct) continue;
    const t = Math.max(
      0,
      Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / direct ** 2),
    );
    if (Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)) >= radius) continue;
    const between = Math.acos(
      Math.max(-1, Math.min(1, (ax * bx + ay * by) / (da * db))),
    );
    const arc = between - Math.acos(radius / da) - Math.acos(radius / db);
    extra +=
      Math.sqrt(da * da - radius * radius) +
      Math.sqrt(db * db - radius * radius) +
      Math.max(0, arc) * radius -
      direct;
  }
  return direct + Math.max(0, extra);
}

/** @param who "public" keeps to rooms and doors open to visitors. A ship's own hangar is no room on
 * their map, but the walk of its crew begins there. */
export function stationWays(
  plan: StationPlan,
  who: StationAccess = "public",
): StationWays {
  const rooms = new Map(
    plan.rooms
      .filter(
        (r) =>
          r.kind !== "void" &&
          (who === "staff" || (r.access === who && !r.secret)),
      )
      .map((r) => [r.id, r]),
  );
  const hangars = stationHangars(plan),
    walked = new Map([
      ...plan.rooms
        .filter((r) => hangars.has(r.id))
        .map((r) => [r.id, r] as const),
      ...rooms,
    ]);
  const nodes = new Map<string, WayNode>();
  const add = (node: WayNode) => nodes.set(node.id, node);
  for (const door of plan.doors)
    if (
      door.kind !== "window" &&
      (who === "staff" || door.kind !== "staff") &&
      walked.has(door.a) &&
      walked.has(door.b)
    )
      add({
        id: door.id,
        kind: "door",
        wing: door.wing,
        deck: door.deck,
        rooms: [door.a, door.b],
        at: door.at,
        axis: door.axis,
        lock: lockFront(door, walked.get(door.b)!),
        halfM: door.width / 2,
        across: [],
      });
  for (const joint of plan.joints)
    if (rooms.has(joint.a.room) && rooms.has(joint.b.room))
      for (const [side, other] of [
        ["a", "b"],
        ["b", "a"],
      ] as const)
        add({
          id: `${joint.id}/${side}`,
          kind: "joint",
          wing: joint[side].wing,
          deck: joint.deck,
          rooms: [joint[side].room],
          at: joint[side].at,
          across: [{ node: `${joint.id}/${other}`, cost: JOINT_COST_M }],
        });
  for (const link of plan.links) {
    const stops = link.stops.filter((stop) => rooms.has(stop.room));
    if (!Number.isFinite(LINK_COST_M[link.kind]) || stops.length < 2) continue;
    for (const stop of stops)
      add({
        id: `${link.id}/${stop.deck}`,
        kind: "link",
        wing: link.wing,
        deck: stop.deck,
        rooms: [stop.room],
        at: linkFront(link, stop.deck),
        link: { id: link.id, kind: link.kind },
        across: stops
          .filter((other) => other !== stop)
          .map((other) => ({
            node: `${link.id}/${other.deck}`,
            cost: LINK_COST_M[link.kind] * Math.abs(other.deck - stop.deck),
          })),
      });
  }
  const nodesOf = new Map<string, WayNode[]>();
  for (const id of walked.keys()) nodesOf.set(id, []);
  for (const node of nodes.values())
    for (const room of node.rooms) nodesOf.get(room)!.push(node);
  for (const door of plan.doors) {
    const node = door.kind === "counter" ? nodes.get(door.id) : undefined;
    if (!node) continue;
    // The shop has fewer doors than the hall in front of it.
    const [shop] = [...node.rooms].sort(
      (a, b) => nodesOf.get(a)!.length - nodesOf.get(b)!.length,
    );
    if (nodesOf.get(shop!)!.length > 1) node.serves = shop;
  }
  const start = (from: WayPlace): WayPlace => {
    const counter = nodesOf
      .get(from.room)
      ?.find(
        ({ serves, at, axis }) =>
          serves === from.room &&
          Math.abs(from.at[axis === "x" ? 1 : 0] - at[axis === "x" ? 1 : 0]) <=
            COUNTER_FRONT_M,
      );
    return counter
      ? { ...from, room: counter.rooms.find((id) => id !== from.room)! }
      : from;
  };
  const circles = new Map(
    [...rooms.keys()].map((id) => [id, roundObstacles(plan, id)]),
  );
  const leg = (room: string, a: StationPoint, b: StationPoint) =>
    walkLength(a, b, circles.get(room) ?? []);

  // All signs ask about the same walks through a room. Measure each
  // directed leg once per plan and access level. Counters and the final
  // room still depend on the destination, and the first step on the reader.
  type Leg = { room: string; from: WayNode; length: number };
  const approaches = new Map<WayNode, Leg[]>();
  function legsTo(node: WayNode) {
    const known = approaches.get(node);
    if (known) return known;
    const steps: Leg[] = [];
    for (const room of node.rooms)
      for (const from of nodesOf.get(room)!)
        if (from !== node)
          steps.push({ room, from, length: leg(room, from.at, node.at) });
    approaches.set(node, steps);
    return steps;
  }

  type Reach = { cost: number; onward?: string };
  const cache = new Map<string, Map<string, Reach>>();
  /** Cost from each node to the room, and the node after it. */
  const toward = (target: string) => {
    const known = cache.get(target);
    if (known) return known;
    const best = new Map<string, Reach>();
    const open = new Map<string, number>();
    const closed = ({ serves }: WayNode) => !!serves && serves !== target;
    for (const node of nodesOf.get(target) ?? []) {
      if (closed(node)) continue;
      best.set(node.id, { cost: 0 });
      open.set(node.id, 0);
    }
    while (open.size) {
      let id = "",
        cost = Infinity;
      for (const [key, c] of open) {
        if (c < cost || (c === cost && key < id)) [id, cost] = [key, c];
      }
      open.delete(id);
      const node = nodes.get(id)!;
      const relax = (from: string, step: number) => {
        const old = best.get(from);
        if (old && old.cost <= cost + step + 1e-9) return;
        best.set(from, { cost: cost + step, onward: id });
        open.set(from, cost + step);
      };
      for (const { room, from, length } of legsTo(node))
        if (room !== target && !closed(from)) relax(from.id, length);
      for (const { node: other, cost: step } of node.across) relax(other, step);
    }
    cache.set(target, best);
    return best;
  };
  const next = (place: WayPlace, target: string): WayStep | undefined => {
    const from = start(place);
    if (place.room === target || from.room === target) return;
    const reach = toward(target);
    let found: { node: WayNode; distance: number } | undefined;
    for (const node of nodesOf.get(from.room) ?? []) {
      const onward = reach.get(node.id);
      if (!onward) continue;
      const distance = leg(from.room, from.at, node.at) + onward.cost;
      if (
        !found ||
        distance < found.distance - 1e-9 ||
        (distance < found.distance + 1e-9 && node.id < found.node.id)
      )
        found = { node, distance };
    }
    if (!found) return;
    const onward = reach.get(found.node.id)!.onward;
    const jumps =
      onward && found.node.across.some(({ node }) => node === onward);
    let count = 1,
      at: string | undefined = found.node.id;
    while ((at = reach.get(at)!.onward)) count++;
    return {
      ...found,
      toDeck: jumps && found.node.link ? nodes.get(onward!)!.deck : undefined,
      rooms: count,
    };
  };
  return {
    plan,
    rooms,
    walked,
    nodes,
    nodesOf,
    next,
    start,
    walk(from, target) {
      const step = next(from, target);
      if (!step)
        return [from.room, start(from).room].includes(target) ? [] : undefined;
      const path: WayNode[] = [];
      for (let id: string | undefined = step.node.id; id;)
        [path[path.length], id] = [
          nodes.get(id)!,
          toward(target).get(id)!.onward,
        ];
      return path;
    },
    reachable: (room) =>
      plan.berths.some(
        (b) =>
          rooms.has(b.room) &&
          (b.room === room ||
            !!next({ wing: b.wing, deck: 0, room: b.room, at: b.at }, room)),
      ),
  };
}
/** Where people step on or off a stair or lift. */
export function linkFront(link: StationLink, deck: number): StationPoint {
  const open = stationLinkOpening(link, deck);
  return open
    ? [(open.a[0] + open.b[0]) / 2, (open.a[1] + open.b[1]) / 2]
    : middle(link.rect);
}
/** So far in front of the door of a lift or the foot of a stair, clear of its frame, one turns to it. */
const LINK_FRONT_M = 1.2;
function beforeLink(
  link: StationLink | undefined,
  deck: number,
  room?: StationRect,
) {
  const open = link && stationLinkOpening(link, deck);
  if (!open || !room) return undefined;
  // The opening runs along this axis, and one comes to it along the wall.
  const along = open.a[0] === open.b[0] ? "y" : "x",
    i = along === "y" ? 0 : 1,
    at: StationPoint = [...linkFront(link, deck)];
  at[i] += Math.sign(at[i] - middle(link.rect)[i]) * LINK_FRONT_M;
  return at[i] > room[i] && at[i] < room[i + 2]!
    ? { at, reaching: along === "y" ? ("x" as const) : ("y" as const) }
    : undefined;
}
export const middle = ([x0, y0, x1, y1]: StationRect): StationPoint => [
  (x0 + x1) / 2,
  (y0 + y1) / 2,
];

/* ------------------------------------------------------------------ signs */

/** Which way the reader looks, in quarter turns clockwise from +Y (north). */
export type StationFacing = 0 | 1 | 2 | 3;
/** Eighths of a turn clockwise from straight ahead. 4 is the way back. */
export type SignArrow = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** Ahead first, then to the sides, the way back last. */
export const ARROW_ORDER: readonly SignArrow[] = [0, 1, 7, 2, 6, 3, 5, 4];

export interface SignTile {
  district: string;
  letter: string;
  color: string;
}
export interface SignRow {
  arrow: SignArrow;
  tile: SignTile;
  /** What the arrow leads to. */
  to: { room: string; district?: string; berths?: string[] };
  name: string;
  /** Right edge: room code or berth numbers. */
  code: string;
  /** Set when the way goes by stairs or lift first. */
  link?: { kind: StationLinkKind; toDeck: number };
  /** More areas the same way, given as letters after the name. */
  more?: (SignTile & { room: string })[];
  distance: number;
  /** How many of the panel's cells the line takes up. */
  cells: 1 | 2;
}
export interface SignFace {
  facing: StationFacing;
  rows: SignRow[];
}
export interface StationSign {
  id: string;
  wing: string;
  deck: number;
  room: string;
  at: StationPoint;
  /** The two sides of the panel are read looking along these. */
  across: readonly [StationFacing, StationFacing];
  /** 1 in a narrow passage. */
  columns: 1 | 2;
  /** Width of one column in metres. */
  cellWidth: number;
  /** One list for each side the panel can be turned to. */
  faces: readonly [SignFace, SignFace, SignFace, SignFace];
  /** A board at a right angle beside it, on the same frame, with its own rows. */
  second?: StationSign;
}

export function signArrow(
  from: StationPoint,
  to: StationPoint,
  facing: StationFacing,
): SignArrow {
  const bearing = Math.atan2(to[0] - from[0], to[1] - from[1]);
  return ((((Math.round((bearing / Math.PI) * 4) - facing * 2) % 8) + 8) %
    8) as SignArrow;
}

const compact = (ids: string[]) => {
  const m = ids.map((id) => /^([A-Z])(\d+)$/.exec(id));
  return ids.length > 2 && m.every((x) => x && x[1] === m[0]![1])
    ? `${ids[0]}–${ids.at(-1)}`
    : ids.join(" ");
};
/** Berth numbers a visitor looks for in a room, for example N1–N4. */
export const berthCode = (berths: readonly StationBerth[]) =>
  compact(berths.filter((b) => b.kind !== "eva").map((b) => b.id));

/** Lines on a panel: two columns of three, or one of four in a narrow passage. */
export const SIGN_LINES = { 1: 4, 2: 3 } as const;
/** Where ways part in many directions a wide panel may be one line taller. */
export const SIGN_MOST_LINES = { 1: 5, 2: 4 } as const;
/** Widest a panel with one column may be, where the passage allows it. */
const SINGLE_PANEL_M = 5.2;
/** Edge of a panel outside its columns. */
export const SIGN_PAD_M = 0.14;
/** Clear floor left beside a panel's frame. */
const PANEL_SIDE_M = 0.4;

/** What each overhead sign says, from the plan alone. */
export function stationSigns(
  plan: StationPlan,
  ways = stationWays(plan),
): StationSign[] {
  const work = stationSignSteps(plan, ways);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
/** The same in small steps, for a station that comes near while the game goes
 * on: the ways to all rooms of a large one take a while. */
export function* stationSignSteps(
  plan: StationPlan,
  ways = stationWays(plan),
): Generator<void, StationSign[]> {
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const tile = (d: StationDistrict): SignTile => ({
    district: d.id,
    letter: d.letter,
    color: d.color,
  });
  const signOf = function* (
    fixture: StationFixture,
  ): Generator<void, StationSign> {
    const place: WayPlace = fixture;
    const here = ways.rooms.get(fixture.room);
    const entries: (Draft & {
      aim: StationPoint;
      rank: number;
    })[] = [];
    const add = (room: StationRoom, district?: StationDistrict) => {
      const step = ways.next(place, room.id);
      if (!step) return;
      const berths = plan.berths.filter((b) => b.room === room.id);
      const linked = step.toDeck !== undefined;
      entries.push({
        to: { room: room.id, district: district?.id },
        tile: tile(district ?? districts.get(room.district)!),
        name: district?.name ?? room.name,
        code: district
          ? walkingDistance(step.distance)
          : berthCode(berths) || codeFrom(room, fixture.deck),
        link: linked
          ? { kind: step.node.link!.kind, toDeck: step.toDeck! }
          : undefined,
        distance: step.distance,
        inView: step.rooms === 1 && !linked,
        aim: aimAt(place.at, step.node, here),
        // Another deck comes after the same distance on this one.
        rank:
          (district ? 0 : step.rooms * 2) +
          (room.deck === fixture.deck ? 0 : 1) +
          step.distance / 40,
      });
    };
    // The other areas: each is where you first set foot in it.
    for (const district of plan.districts) {
      if (district.id === here?.district) continue;
      let nearest: { room: StationRoom; distance: number } | undefined;
      for (const room of ways.rooms.values()) {
        if (room.district !== district.id) continue;
        yield;
        const step = ways.next(place, room.id);
        if (step && (!nearest || step.distance < nearest.distance))
          nearest = { room, distance: step.distance };
      }
      if (nearest) add(nearest.room, district);
    }
    // This area: its rooms one by one, the near ones first.
    for (const room of ways.rooms.values())
      if (room.district === here?.district && room.id !== here.id) {
        yield;
        const step = ways.next(place, room.id);
        if (step && step.rooms <= 3) add(room);
      }
    // Berths along the quay you stand on.
    const quay = plan.berths.filter(
      (b) => b.room === fixture.room && b.kind !== "eva",
    );
    const turned = Math.round(fixture.rotationDeg / 90) % 2 !== 0;
    const front: StationFacing = turned ? 1 : 0;
    // One column in a narrow passage. Turned sideways it slides off the wall.
    const rect = here?.rect ?? plan.wings[0].bounds;
    const i = turned ? 1 : 0;
    const clear =
      2 * Math.min(place.at[i] - rect[i], rect[i + 2] - place.at[i]) -
      2 * PANEL_SIDE_M;
    const columns = clear >= SIGN_CELL.width * 2 ? 2 : 1;
    const cellWidth =
      columns === 2
        ? SIGN_CELL.width
        : Math.max(SIGN_CELL.width, Math.min(SINGLE_PANEL_M, clear));
    // Chosen once, then told from each side, so every side says the same.
    const choose = (facing: StationFacing): SignRow[] => {
      const groups = new Map<SignArrow, Draft[]>();
      const put = (arrow: SignArrow, row: Draft) =>
        groups.set(arrow, [...(groups.get(arrow) ?? []), row]);
      for (const { aim, rank: _rank, ...row } of [...entries].sort(
        (a, b) => a.rank - b.rank,
      ))
        put(signArrow(place.at, aim, facing), row);
      const sides = new Map<SignArrow, StationBerth[]>();
      for (const berth of quay) {
        const aim: StationPoint = [
          berth.at[0] - berth.normal[0] * 5,
          berth.at[1] - berth.normal[1] * 5,
        ];
        if (Math.hypot(aim[0] - place.at[0], aim[1] - place.at[1]) < 6)
          continue;
        const arrow = signArrow(place.at, aim, facing);
        sides.set(arrow, [...(sides.get(arrow) ?? []), berth]);
      }
      for (const [arrow, berths] of sides) {
        const near = Math.min(
          ...berths.map((b) =>
            Math.hypot(b.at[0] - place.at[0], b.at[1] - place.at[1]),
          ),
        );
        groups.set(arrow, [
          {
            to: { room: fixture.room, berths: berths.map((b) => b.id) },
            tile: tile(districts.get(here!.district)!),
            name: berths.length > 1 ? "Berths" : "Berth",
            code: berthCode(berths),
            distance: near,
          },
          ...(groups.get(arrow) ?? []),
        ]);
      }
      return chooseRows(groups, columns, cellWidth);
    };
    const rows = choose(front);
    const face = (facing: StationFacing): SignFace => ({
      facing,
      rows: rows
        .map((row) => ({
          ...row,
          arrow: ((row.arrow + 8 - 2 * (facing - front)) % 8) as SignArrow,
        }))
        .sort(
          (a, b) => ARROW_ORDER.indexOf(a.arrow) - ARROW_ORDER.indexOf(b.arrow),
        ),
    });
    return {
      id: fixture.id,
      wing: fixture.wing,
      deck: fixture.deck,
      room: fixture.room,
      at: fixture.at,
      across: turned ? [1, 3] : [0, 2],
      columns,
      cellWidth,
      faces: [face(0), face(1), face(2), face(3)],
    };
  };
  const signs: StationSign[] = [];
  for (const fixture of plan.fixtures.filter(isOverheadSign)) {
    const sign = yield* signOf(fixture);
    signs.push(sign);
    if (!SECOND_BOARD_ROOMS.has(sign.room) || sign.across[0] !== 1) continue;
    const [x0, , x1] = ways.rooms.get(sign.room)!.rect,
      [x, y] = sign.at;
    // All on the same side, so those in one street stay as far apart as their
    // signs; on the other side only where the street ends too soon.
    const { secondBoardM, secondBoardLeastM } = STATION_SIGN_RULES;
    const half = SIGN_CELL.width + SIGN_PAD_M,
      [lo, hi] = [x0 + half + PANEL_SIDE_M, x1 - half - PANEL_SIDE_M];
    const west = Math.max(lo, x - secondBoardM - half),
      at =
        x - west >= secondBoardLeastM + half
          ? west
          : Math.min(hi, x + secondBoardM + half);
    if (Math.abs(at - x) < secondBoardLeastM + half) continue;
    sign.second = yield* signOf({
      ...fixture,
      id: `${sign.id}/second`,
      at: [at, y],
      rotationDeg: 0,
    });
  }
  return signs;
}
export const isOverheadSign = (f: StationFixture) => f.kind === "sign-hanging";

/** Point at the middle of an opening; from inside it, straight through. */
export function aimAt(
  from: StationPoint,
  node: WayNode,
  here?: StationRoom,
): StationPoint {
  if (
    !here ||
    Math.hypot(node.at[0] - from[0], node.at[1] - from[1]) > 1 ||
    !node.axis
  )
    return node.at;
  const c = middle(here.rect);
  return node.axis === "x"
    ? [from[0], from[1] + Math.sign(node.at[1] - c[1]) * 10]
    : [from[0] + Math.sign(node.at[0] - c[0]) * 10, from[1]];
}

/** Walking distance as people say it: whole fives, and nothing under ten. */
export const walkingDistance = (metres: number) =>
  `${Math.max(10, Math.round(metres / 5) * 5)} m`;

type Draft = Omit<SignRow, "arrow" | "cells"> & { inView?: boolean };
const asRow = (
  row: Draft,
  arrow: SignArrow,
  width: number,
  more: Draft[] = [],
): SignRow => {
  const { inView: _inView, ...rest } = row;
  const full = {
    ...rest,
    arrow,
    ...(more.length
      ? { more: more.map((r) => ({ ...r.tile, room: r.to.room })) }
      : {}),
  };
  return { ...full, cells: signRowWidth(full) <= width ? 1 : 2 };
};
/**
 * Every other area is on every face, named or as a letter, so nobody is ever
 * left without a way on. The rooms close by get the lines that are left.
 */
function chooseRows(
  groups: Map<SignArrow, Draft[]>,
  columns: 1 | 2,
  width: number,
): SignRow[] {
  const maxCells = columns * SIGN_LINES[columns];
  const arrows = ARROW_ORDER.filter((arrow) => groups.has(arrow));
  const named = new Map<SignArrow, number>(),
    rooms = new Map<SignArrow, Draft[]>();
  const areas = (arrow: SignArrow) =>
    groups.get(arrow)!.filter((row) => row.to.district);
  for (const arrow of arrows) {
    named.set(arrow, Math.min(1, areas(arrow).length));
    rooms.set(arrow, []);
  }
  const lay = () =>
    arrows.flatMap((arrow) => {
      const list = areas(arrow),
        n = named.get(arrow)!;
      return [
        ...list
          .slice(0, n)
          .map((row, i) =>
            asRow(row, arrow, width, i === n - 1 ? list.slice(n) : []),
          ),
        ...rooms.get(arrow)!.map((row) => asRow(row, arrow, width)),
      ];
    });
  const cells = (rows: SignRow[]) => rows.reduce((n, r) => n + r.cells, 0);
  const spare = arrows
    .flatMap((arrow) =>
      groups
        .get(arrow)!
        .filter((row) => !row.to.district)
        .map((row) => ({ arrow, row })),
    )
    .sort(
      (a, b) =>
        Number(!!b.row.to.berths) - Number(!!a.row.to.berths) ||
        // First what you cannot see from here, then the doors in view.
        Number(a.row.inView) - Number(b.row.inView) ||
        a.row.distance - b.row.distance,
    );
  let rows = lay();
  const attempt = (change: () => void, undo: () => void) => {
    change();
    const next = lay();
    if (cells(next) <= maxCells) rows = next;
    else undo();
  };
  // One room for each direction first, then the rest by distance.
  for (const first of [true, false])
    for (const { arrow, row } of spare) {
      const list = rooms.get(arrow)!;
      if (list.includes(row) || (first && list.length + named.get(arrow)! > 0))
        continue;
      attempt(
        () => list.push(row),
        () => list.pop(),
      );
    }
  // Then spell out more of the areas.
  for (const arrow of arrows)
    while (named.get(arrow)! < areas(arrow).length) {
      const before = rows;
      attempt(
        () => named.set(arrow, named.get(arrow)! + 1),
        () => named.set(arrow, named.get(arrow)! - 1),
      );
      if (rows === before) break;
    }
  // Too long even across both columns: the distance goes.
  rows = rows.map((row) =>
    signRowWidth(row) > SIGN_CELL.wide ? { ...row, code: "" } : row,
  );
  // Many directions and long names: give up a distance before a direction,
  // then the stair picture: the stair has a sign of its own.
  const most = columns * SIGN_MOST_LINES[columns];
  for (const less of [{ code: "" }, { code: "", link: undefined }])
    for (let i = 0; i < rows.length && cells(rows) > most; i++) {
      const row = { ...rows[i], ...less };
      if (row.cells === 2 && signRowWidth(row) <= width)
        rows = rows.map((old, k) => (k === i ? { ...row, cells: 1 } : old));
    }
  return rows;
}

/** Code painted large on floors and blade signs: 2-M1 becomes M1. */
export const shortCode = (room: Pick<StationRoom, "code">) =>
  room.code.slice(room.code.indexOf("-") + 1);
/** A room's code as said on some deck: the deck is only news on another one. */
export const codeFrom = (
  room: Pick<StationRoom, "code" | "deck">,
  deck: number,
) => (room.deck === deck ? "" : `Deck ${room.deck} · `) + shortCode(room);

export interface StationDoorSign {
  door: string;
  wing: string;
  deck: number;
  /** Where the reader stands, and what is behind the door. */
  from: string;
  to: string;
  at: StationPoint;
  axis: "x" | "y";
  width: number;
  kind: StationDoor["kind"];
  /** Which way the reader looks to read it. */
  facing: StationFacing;
  code: string;
  name: string;
  tile: SignTile;
  access: StationAccess;
  /** The way in from the main halls. It also gets a header and a floor code. */
  entrance: boolean;
}
/** Where somebody stands who reads a door sign. At a counter that decides on which side of it they
 * are; anywhere else they are as good as in the door. */
export function doorSignReader({ kind, at, facing }: StationDoorSign) {
  if (kind !== "counter") return at;
  const back = COUNTER_FRONT_M + 0.5,
    [x, y] = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ][facing]!;
  return [at[0] - x! * back, at[1] - y! * back] satisfies StationPoint;
}
/** A plate for each side of every door that has a wall to put it on. */
export function stationDoorSigns(
  plan: StationPlan,
  ways = stationWays(plan, "staff"),
): StationDoorSign[] {
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const hub = stationHub(plan);
  const depth = (id: string) => {
    if (id === hub.id) return 0;
    const step = ways.next({ ...hub, room: hub.id, at: middle(hub.rect) }, id);
    return step ? step.rooms + step.distance / 1000 : Infinity;
  };
  return plan.doors
    .filter((door) => door.kind !== "window")
    .flatMap((door) =>
      [
        [door.a, door.b],
        [door.b, door.a],
      ]
        .filter(([, to]) => !rooms.get(to)!.secret)
        .map(([from, to]): StationDoorSign => {
          const target = rooms.get(to)!,
            c = middle(target.rect);
          const district = districts.get(target.district)!;
          return {
            door: door.id,
            wing: door.wing,
            deck: door.deck,
            from,
            to,
            at: door.at,
            axis: door.axis,
            width: door.width,
            kind: door.kind,
            facing:
              door.axis === "x"
                ? c[1] > door.at[1]
                  ? 0
                  : 2
                : c[0] > door.at[0]
                  ? 1
                  : 3,
            code: target.code,
            name: target.name,
            tile: {
              district: district.id,
              letter: district.letter,
              color: district.color,
            },
            access:
              door.kind === "staff" || target.access === "staff"
                ? "staff"
                : "public",
            entrance: depth(from) < depth(to),
          };
        }),
    );
}
/** The heart of the station: the room with the most ways out for visitors. */
export function stationHub(plan: StationPlan): StationRoom {
  const ways = stationWays(plan);
  let hub: StationRoom | undefined,
    best = -1;
  for (const room of ways.rooms.values()) {
    const areas = new Set(
      ways.nodesOf
        .get(room.id)!
        .flatMap((n) =>
          n.rooms.flatMap((id) => ways.rooms.get(id)?.district ?? []),
        ),
    ).size;
    const score = areas * 10 + ways.nodesOf.get(room.id)!.length;
    if (score > best) [hub, best] = [room, score];
  }
  return hub!;
}

export interface StationLinkSign {
  link: string;
  kind: StationLinkKind;
  wing: string;
  deck: number;
  room: string;
  at: StationPoint;
  rect: StationRect;
  /** Other decks this goes to, with the areas you find there. */
  stops: { deck: number; up: boolean; tiles: SignTile[]; name: string }[];
}
/** Deck numbers and what is on the other decks, at each stair and lift stop. */
export function stationLinkSigns(plan: StationPlan): StationLinkSign[] {
  const ways = stationWays(plan);
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  return plan.links
    .filter((link) => link.kind !== "hoist")
    .flatMap((link) =>
      link.stops.map((stop) => ({
        link: link.id,
        kind: link.kind,
        wing: link.wing,
        deck: stop.deck,
        room: stop.room,
        at: middle(link.rect),
        rect: link.rect,
        stops: link.stops
          .filter((other) => other !== stop)
          .sort((a, b) => b.deck - a.deck)
          .map((other) => {
            const from: WayPlace = {
              wing: link.wing,
              deck: other.deck,
              room: other.room,
              at: middle(link.rect),
            };
            const near = new Map<string, number>();
            for (const room of ways.rooms.values()) {
              if (room.deck !== other.deck || room.wing !== link.wing) continue;
              const d =
                room.id === other.room
                  ? 0
                  : (ways.next(from, room.id)?.distance ?? Infinity);
              if (d < 70)
                near.set(
                  room.district,
                  Math.min(d, near.get(room.district) ?? Infinity),
                );
            }
            return {
              deck: other.deck,
              up: other.deck > stop.deck,
              name: plan.rooms.find((r) => r.id === other.room)!.name,
              tiles: [...near]
                .sort((a, b) => a[1] - b[1])
                .slice(0, 5)
                .map(([id]) => {
                  const d = districts.get(id)!;
                  return { district: id, letter: d.letter, color: d.color };
                }),
            };
          }),
      })),
    );
}

/* ------------------------------------------------------------ guided way */

export interface StationGuideLeg {
  wing: string;
  deck: number;
  room: string;
  points: StationPoint[];
  /** Set when the way out of this room is an airlock that stands in it: its near door. */
  lock?: StationPoint;
  /** Set when this leg ends at a stair or lift. */
  link?: { id: string; kind: StationLinkKind; toDeck: number };
}
export interface StationGuide {
  to: string;
  distance: number;
  legs: StationGuideLeg[];
  /** Where on a longer way it begins, metres: the lights of its parts then run on as one. */
  fromM?: number;
  /** It leads on through that room to the ship at this berth. */
  berth?: string;
}
/** The lit way from here to a room: one square-cornered line in each room. */
export function stationGuide(
  ways: StationWays,
  place: WayPlace,
  to: string,
  /** Another way than the shortest. */
  path = ways.walk(place, to),
  /** Where in the last room it ends, and along which axis the wall there runs. Left out: inside the door. */
  end?: { at: StationPoint; axis?: "x" | "y" },
): StationGuide | undefined {
  const from = ways.start(place),
    goal = ways.walked.get(to);
  if (!path || !goal) return;
  const legs: StationGuideLeg[] = [];
  // Somebody in a lift leaves it by its door.
  const lift = ways.plan.links.find(
    (link) =>
      link.wing === from.wing &&
      link.stops.some((s) => s.deck === from.deck && s.side) &&
      crosses(from.at, from.at, link.rect),
  );
  let at = lift ? linkFront(lift, from.deck) : from.at,
    room = from.room,
    axis: "x" | "y" | undefined,
    arrived: WayNode | undefined,
    // Out of a lift or off a stair: first clear of its frame.
    out = beforeLink(lift, from.deck, ways.walked.get(room)?.rect)?.at;
  /** From where the way has come to, through this room to a point of it. */
  const across = (
    deck: number,
    to: StationPoint,
    into: { at?: StationPoint; reaching?: "x" | "y" },
  ) => {
    const rect = ways.walked.get(room)?.rect;
    return roundCircles(
      roundLinks(
        squareWay(out ?? at, into.at ?? to, axis, into.reaching, rect),
        ways.plan.links
          .filter((l) =>
            l.stops.some((s) => s.room === room && s.deck === deck),
          )
          .map(({ rect }) => rect),
        rect,
      ),
      roundObstacles(ways.plan, room),
    ).flatMap((p, i, all) => [
      ...(out && i === 0 ? [at] : []),
      p,
      ...(into.at && i === all.length - 1 ? [to] : []),
    ]);
  };
  for (const [i, node] of path.entries()) {
    const onward = path[i + 1];
    // The far end of a lift, stair or joint is where the next stretch begins, not one of its own.
    if (node !== arrived && (node.rooms.includes(room) || legs.length === 0)) {
      const jump =
        onward &&
        node.link &&
        node.across.some(({ node: id }) => id === onward.id);
      const lock =
        node.lock?.room === room && !insideLock(at, node)
          ? node.lock.at
          : undefined;
      const into = beforeLink(
        ways.plan.links.find(({ id }) => id === node.link?.id),
        node.deck,
        ways.walked.get(room)?.rect,
      );
      legs.push({
        wing: node.wing,
        deck: node.deck,
        room,
        points: lock
          ? lockWay(at, lock, node.at)
          : across(node.deck, node.at, into ?? { reaching: node.axis }),
        lock,
        link: jump ? { ...node.link!, toDeck: onward.deck } : undefined,
      });
    }
    at = node.at;
    axis = node.axis;
    arrived = undefined;
    // Into the room this node shares with the next one, or the last room.
    const target = onward ? onward.rooms : [to];
    if (node.kind === "door")
      room =
        node.rooms.find((id) => id !== room && target.includes(id)) ??
        node.rooms.find((id) => id !== room)!;
    else if (onward && node.across.some(({ node: id }) => id === onward.id)) {
      room = onward.rooms[0];
      // The next wing has a frame of its own.
      if (node.kind === "joint") at = onward.at;
      arrived = onward;
    }
    out =
      node.link &&
      beforeLink(
        ways.plan.links.find(({ id }) => id === node.link!.id),
        node.deck,
        ways.walked.get(room)?.rect,
      )?.at;
  }
  const distance = ways.next(from, to)?.distance ?? 0;
  if (end && room === to) {
    const points = across(goal.deck, end.at, { reaching: end.axis });
    legs.push({ wing: goal.wing, deck: goal.deck, room: to, points });
    return { to, distance: distance + wayLength(points), legs };
  }
  // A few steps into the room, so the line ends inside the door.
  const last = path.at(-1);
  if (last?.kind === "door" && !last.serves) {
    const c = middle(goal.rect);
    legs.push({
      wing: goal.wing,
      deck: goal.deck,
      room: to,
      points: [
        last.at,
        last.axis === "x"
          ? [last.at[0], last.at[1] + Math.sign(c[1] - last.at[1]) * 2]
          : [last.at[0] + Math.sign(c[0] - last.at[0]) * 2, last.at[1]],
      ],
    });
  }
  return { to, distance, legs };
}
/** The room in which one boards the ship at a berth. */
export const berthRoom = (berth: Pick<StationBerth, "room" | "hangar">) =>
  berth.hangar ?? berth.room;
/** So far inside the hatch of a berth somebody stands who is about to board, metres. */
const BOARDING_M = 1.5;
/** The lit way to the ship at a berth: through its room up to the hatch. In its own hangar the ship
 * stands before whoever comes in by the door. */
export function shipGuide(
  ways: StationWays,
  place: WayPlace,
  berthId: string,
): StationGuide | undefined {
  const berth = ways.plan.berths.find(({ id }) => id === berthId);
  if (!berth) return undefined;
  const to = berthRoom(berth),
    rect = ways.walked.get(to)?.rect;
  let end: { at: StationPoint; axis: "x" | "y" } | undefined;
  if (!berth.hangar && rect) {
    const [x, y] = berth.at,
      [nx, ny] = berth.normal,
      inside = [x - nx * BOARDING_M, y - ny * BOARDING_M] as const;
    end = {
      // The mark of a place in a bay lies outside of its room.
      at: [
        Math.max(rect[0], Math.min(rect[2], inside[0])),
        Math.max(rect[1], Math.min(rect[3], inside[1])),
      ],
      axis: Math.abs(nx) > Math.abs(ny) ? "y" : "x",
    };
  }
  const guide = stationGuide(ways, place, to, ways.walk(place, to), end);
  return guide && { ...guide, berth: berth.id };
}
/** How far from a wall the way runs between two doors in it: clear of what stands along it. */
const OFF_WALL_M = 5,
  NEAR_WALL_M = 1.5;
/** So far in front of an airlock the way runs along it: what lies in a bay is close behind. */
const LOCK_FRONT_M = 0.9;
/** To the near door of an airlock that stands in the room and through it, never through its side. */
function lockWay(
  a: StationPoint,
  lock: StationPoint,
  door: StationPoint,
): StationPoint[] {
  const i = lock[0] === door[0] ? 1 : 0,
    front = lock[i] + Math.sign(lock[i] - door[i]) * LOCK_FRONT_M,
    row = (along: number): StationPoint =>
      i ? [along, front] : [front, along];
  return Math.abs(a[1 - i]! - lock[1 - i]!) < 0.3
    ? [a, door]
    : [a, row(a[1 - i]!), row(lock[1 - i]!), door];
}
/** Between the two doors of an airlock. */
function insideLock(at: StationPoint, { lock, at: door, halfM = 0 }: WayNode) {
  if (!lock) return false;
  const i = lock.at[0] === door[0] ? 1 : 0;
  return (
    (at[i] - lock.at[i]) * (at[i] - door[i]) <= 0 &&
    Math.abs(at[1 - i]! - door[1 - i]!) <= halfM
  );
}
/** Leave and reach doors squarely, with one straight run between. */
export function squareWay(
  a: StationPoint,
  b: StationPoint,
  leaving?: "x" | "y",
  reaching?: "x" | "y",
  room?: StationRect,
): StationPoint[] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  // Along the wall that the door is in: out into the room first.
  const wall =
    reaching === "y" && Math.abs(dx) < NEAR_WALL_M && Math.abs(dy) > OFF_WALL_M
      ? 0
      : reaching === "x" &&
          Math.abs(dy) < NEAR_WALL_M &&
          Math.abs(dx) > OFF_WALL_M
        ? 1
        : undefined;
  if (wall !== undefined && room) {
    const half = (room[wall + 2]! - room[wall]!) / 2,
      side = Math.sign(room[wall]! + half - b[wall]),
      off = b[wall] + side * Math.min(OFF_WALL_M, half);
    return wall === 0
      ? [a, [off, a[1]], [off, b[1]], b]
      : [a, [a[0], off], [b[0], off], b];
  }
  if (Math.abs(dx) < 0.3 || Math.abs(dy) < 0.3) return [a, b];
  // An opening along x is walked through along y.
  const start = leaving ? (leaving === "x" ? "y" : "x") : undefined,
    end = reaching ? (reaching === "x" ? "y" : "x") : undefined;
  const first = start ?? (end === "x" ? "y" : "x"),
    last = end ?? (first === "x" ? "y" : "x");
  if (first !== last)
    return [a, first === "x" ? [b[0], a[1]] : [a[0], b[1]], b];
  if (first === "x") {
    const m = a[0] + dx / 2;
    return [a, [m, a[1]], [m, b[1]], b];
  }
  const m = a[1] + dy / 2;
  return [a, [a[0], m], [b[0], m], b];
}

/** Free floor between the way and a stair or lift that it goes round. */
const OFF_LINK_M = 1;
const crosses = (
  [ax, ay]: StationPoint,
  [bx, by]: StationPoint,
  [x0, y0, x1, y1]: StationRect,
) =>
  Math.max(ax, bx) > x0 + 0.05 &&
  Math.min(ax, bx) < x1 - 0.05 &&
  Math.max(ay, by) > y0 + 0.05 &&
  Math.min(ay, by) < y1 - 0.05;
/** The same way with square corners, but round the stairs and lifts that stand in it. */
function roundLinks(
  way: StationPoint[],
  links: readonly StationRect[],
  room?: StationRect,
): StationPoint[] {
  const [from, to] = [way[0]!, way.at(-1)!],
    free = (a: StationPoint, b: StationPoint) =>
      !links.some((rect) => crosses(a, b, rect));
  if (!room || way.every((p, i) => !i || free(way[i - 1]!, p))) return way;
  // Every line past a side of one of them, and of the two ends: the shortest way with few turns.
  const lines = (i: 0 | 1) => [
    ...new Set([
      from[i],
      to[i],
      ...links
        .flatMap((r) => [r[i]! - OFF_LINK_M, r[i + 2]! + OFF_LINK_M])
        .filter((v) => v > room[i]! && v < room[i + 2]!),
    ]),
  ];
  const TURN_M = 1.5,
    xs = lines(0),
    ys = lines(1);
  interface Step {
    at: StationPoint;
    along?: 0 | 1;
    cost: number;
    before?: Step;
  }
  const open: Step[] = [{ at: from, cost: 0 }],
    done = new Set<string>();
  while (open.length) {
    open.sort((a, b) => b.cost - a.cost);
    const step = open.pop()!,
      key = `${step.at}/${step.along}`;
    if (done.has(key)) continue;
    done.add(key);
    if (step.at[0] === to[0] && step.at[1] === to[1]) {
      const points: StationPoint[] = [];
      for (let s: Step | undefined = step; s; s = s.before) points.push(s.at);
      return points.reverse();
    }
    const next = (at: StationPoint, along: 0 | 1) => {
      if (along !== step.along && free(step.at, at))
        open.push({
          at,
          along,
          cost:
            step.cost +
            TURN_M +
            Math.abs(at[0] - step.at[0]) +
            Math.abs(at[1] - step.at[1]),
          before: step,
        });
    };
    for (const x of xs) next([x, step.at[1]], 0);
    for (const y of ys) next([step.at[0], y], 1);
  }
  return way;
}

/* ------------------------------------------------------------ floor lines */

/** Centre to centre of lines that run together, and their painted width. */
export const FLOOR_LINE_PITCH_M = 0.7;
export const FLOOR_LINE_WIDTH_M = 0.3;
/** Clear floor between the planter and the innermost line round it. */
const RING_GAP_M = 2.2;

export interface StationFloorLine {
  id: string;
  wing: string;
  deck: number;
  tile: SignTile;
  /** Runs towards the area it is named after. Corners and rings are smooth. */
  points: StationPoint[];
  /** The same way with square corners, to tell where it turns. */
  corners: StationPoint[];
  /** False for a line that stays inside its own area, such as the Wharf's. */
  oneWay: boolean;
  length: number;
}
export interface StationFloorRing {
  wing: string;
  deck: number;
  room: string;
  at: StationPoint;
  radius: number;
}

/** Floor lines from the plan's routes: side by side, never on top of each other. */
const JOIN_M = 4.5;
/** Draws each loose end on, straight ahead, to the first line it meets. */
function joinEnds(
  points: StationPoint[],
  others: readonly StationPoint[][],
  /** The line ends where it leads to; `dir` is the way it runs there. */
  held: (p: StationPoint, dir: StationPoint) => boolean,
) {
  const out = points.map(([x, y]): StationPoint => [x, y]);
  for (const [end, before] of [
    [0, 1],
    [out.length - 1, out.length - 2],
  ]) {
    const p = out[end],
      q = out[before];
    const long = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    const [dx, dy] = [(p[0] - q[0]) / long, (p[1] - q[1]) / long];
    if (held(p, [dx, dy])) continue;
    let best = Infinity;
    for (const other of others)
      for (let i = 0; i + 1 < other.length; i++) {
        const [a, b] = [other[i], other[i + 1]];
        const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
        const det = ex * dy - ey * dx;
        if (Math.abs(det) < 1e-9) continue;
        const [ax, ay] = [a[0] - p[0], a[1] - p[1]];
        const ahead = (ex * ay - ey * ax) / det,
          along = (dx * ay - dy * ax) / det;
        // Already on a line: nothing to add.
        if (along >= -1e-6 && along <= 1 + 1e-6 && ahead > -0.2)
          best = Math.min(best, ahead);
      }
    if (best > 0.05 && best <= JOIN_M)
      out[end] = [p[0] + dx * best, p[1] + dy * best];
  }
  return out;
}
export function stationFloorLines(plan: StationPlan): {
  lines: StationFloorLine[];
  rings: StationFloorRing[];
} {
  const districts = new Map(plan.districts.map((d) => [d.id, d]));
  const roomOf = (wing: string, deck: number, [x, y]: StationPoint) =>
    plan.rooms.find(
      ({ wing: w, deck: d, kind, rect: [x0, y0, x1, y1] }) =>
        w === wing &&
        d === deck &&
        kind !== "void" &&
        x >= x0 &&
        x <= x1 &&
        y >= y0 &&
        y <= y1,
    );
  const routes = plan.routes.map((route) => {
    const wing = route.wing ?? plan.wings[0].id;
    const area = new Map(plan.rooms.map((r) => [r.id, r.district]));
    const home = (p: StationPoint) =>
      roomOf(wing, route.deck, p)?.district === route.district ||
      plan.doors.some(
        (d) =>
          d.wing === wing &&
          d.deck === route.deck &&
          d.kind !== "window" &&
          Math.hypot(d.at[0] - p[0], d.at[1] - p[1]) <= 2.5 &&
          [d.a, d.b].some((id) => area.get(id) === route.district),
      );
    const [first, last] = [home(route.points[0]), home(route.points.at(-1)!)];
    const points = route.points.map(([x, y]): StationPoint => [x, y]);
    if (first && !last) points.reverse();
    return { ...route, wing, points, oneWay: first !== last, home };
  });
  const drafts = mainLines(
    routes,
    plan.districts.find((d) => d.id === "atrium")?.id,
    ({ home }, p) => home(p),
  );
  // 1. Lines that share a corridor lie next to each other at one pitch.
  type Run = {
    draft: number;
    from: number;
    axis: 0 | 1;
    level: number;
    lo: number;
    hi: number;
  };
  const byDeck = new Map<string, Run[]>();
  drafts.forEach((draft, index) => {
    for (let i = 0; i + 1 < draft.points.length; i++) {
      const [a, b] = [draft.points[i], draft.points[i + 1]];
      const axis = a[1] === b[1] ? 0 : a[0] === b[0] ? 1 : undefined;
      if (axis === undefined) continue;
      const key = `${draft.wing}/${draft.deck}/${axis}`;
      byDeck.set(key, [
        ...(byDeck.get(key) ?? []),
        {
          draft: index,
          from: i,
          axis,
          level: a[1 - axis],
          lo: Math.min(a[axis], b[axis]),
          hi: Math.max(a[axis], b[axis]),
        },
      ]);
    }
  });
  for (const runs of byDeck.values()) {
    const left = [...runs].sort(
      (a, b) => a.level - b.level || a.draft - b.draft,
    );
    while (left.length) {
      const bundle = [left.shift()!];
      for (let grown = true; grown;) {
        grown = false;
        for (const run of left)
          if (
            bundle.some(
              (b) =>
                Math.abs(b.level - run.level) <= 1.25 &&
                Math.min(b.hi, run.hi) - Math.max(b.lo, run.lo) > 0.5,
            )
          ) {
            bundle.push(...left.splice(left.indexOf(run), 1));
            grown = true;
            break;
          }
      }
      bundle.sort((a, b) => a.level - b.level || a.draft - b.draft);
      const mean =
        bundle.reduce((sum, run) => sum + run.level, 0) / bundle.length;
      bundle.forEach((run, i) => {
        const level =
          bundle.length === 1
            ? run.level
            : mean + (i - (bundle.length - 1) / 2) * FLOOR_LINE_PITCH_M;
        const { points } = drafts[run.draft];
        points[run.from][1 - run.axis] = level;
        points[run.from + 1][1 - run.axis] = level;
      });
    }
  }
  // 2. Finish at the door, not a step before it.
  for (const draft of drafts) {
    const end = draft.points.at(-1)!,
      before = draft.points.at(-2)!;
    const axis = before[1] === end[1] ? 0 : 1;
    for (const door of plan.doors)
      if (
        door.wing === draft.wing &&
        door.deck === draft.deck &&
        door.kind !== "window" &&
        (door.axis === "x") === (axis === 1) &&
        Math.abs(door.at[1 - axis] - end[1 - axis]) <= door.width / 2 &&
        Math.abs(door.at[axis] - end[axis]) <= 2.5
      )
        end[axis] = door.at[axis] - Math.sign(end[axis] - before[axis]) * 0.5;
  }
  // 3. Round the tree: lines that stop there end on its ring.
  const rings: StationFloorRing[] = [];
  const lines = drafts.map((draft) => ({ ...draft }));
  for (const tree of plan.fixtures.filter((f) => f.kind === "tree" && f.size)) {
    const base = tree.size![0] / 2 + RING_GAP_M;
    rings.push({
      wing: tree.wing,
      deck: tree.deck,
      room: tree.room,
      at: tree.at,
      radius: base,
    });
    let lane = 1;
    for (const line of lines) {
      if (line.wing !== tree.wing || line.deck !== tree.deck) continue;
      const inside = (p: StationPoint, r: number) =>
        Math.hypot(p[0] - tree.at[0], p[1] - tree.at[1]) < r;
      const ends =
        inside(line.points[0], base) || inside(line.points.at(-1)!, base);
      const radius = ends ? base : base + lane * FLOOR_LINE_PITCH_M;
      const circle = { at: tree.at, radius };
      const cut = clipEnds(line.points, circle);
      const next = roundCircles(cut, [circle]);
      if (!ends && next.length !== line.points.length) lane++;
      line.points = next;
    }
  }
  // 4. A line that starts beside another one starts on it.
  const painted = lines.map((line) => chamferWay(line.points, 2.4));
  const joined = painted.map((points, i) =>
    joinEnds(
      points,
      painted.filter(
        (_, k) =>
          k !== i &&
          lines[k].wing === lines[i].wing &&
          lines[k].deck === lines[i].deck,
      ),
      (p, dir) =>
        rings.some(
          (ring) =>
            ring.wing === lines[i].wing &&
            ring.deck === lines[i].deck &&
            Math.hypot(ring.at[0] - p[0], ring.at[1] - p[1]) <
              ring.radius + 0.6,
        ) ||
        plan.doors.some(
          (d) =>
            d.wing === lines[i].wing &&
            d.deck === lines[i].deck &&
            // A door beside the line is not where it leads.
            Math.abs(dir[d.axis === "x" ? 1 : 0]) > 0.7 &&
            Math.hypot(d.at[0] - p[0], d.at[1] - p[1]) < d.width / 2 + 0.6,
        ),
    ),
  );
  return {
    rings,
    lines: lines.map((line, i) => {
      const points = joined[i];
      const d = districts.get(line.district)!;
      return {
        id: line.id,
        wing: line.wing,
        deck: line.deck,
        tile: { district: d.id, letter: d.letter, color: d.color },
        points,
        corners: line.points,
        oneWay: line.oneWay,
        length: wayLength(points),
      };
    }),
  };
}
export const wayLength = (points: readonly StationPoint[]) =>
  points
    .slice(1)
    .reduce(
      (sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]),
      0,
    );
function crossings(a: StationPoint, b: StationPoint, { at, radius }: Circle) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    fx = a[0] - at[0],
    fy = a[1] - at[1];
  const A = dx * dx + dy * dy,
    B = 2 * (fx * dx + fy * dy),
    C = fx * fx + fy * fy - radius * radius,
    D = B * B - 4 * A * C;
  if (!A || D <= 0) return [];
  return [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)]
    .filter((t) => t > 1e-6 && t < 1 - 1e-6)
    .map((t): StationPoint => [a[0] + dx * t, a[1] + dy * t]);
}
/** Cut off a start or finish that lies inside the circle. */
function clipEnds(points: StationPoint[], circle: Circle): StationPoint[] {
  const inside = (p: StationPoint) =>
    Math.hypot(p[0] - circle.at[0], p[1] - circle.at[1]) < circle.radius - 1e-6;
  const trim = (way: StationPoint[]) => {
    if (!inside(way[0])) return way;
    for (let i = 0; i + 1 < way.length; i++) {
      const hit = crossings(way[i], way[i + 1], circle).at(-1);
      if (hit && !inside(way[i + 1])) return [hit, ...way.slice(i + 1)];
    }
    return way;
  };
  return trim(trim([...points]).reverse()).reverse();
}
/** Replace the part of a way that crosses a circle with the shorter arc. */
function roundCircles(
  points: StationPoint[],
  circles: readonly Circle[],
): StationPoint[] {
  for (const circle of circles) {
    const { at, radius } = circle;
    let entry: { i: number; p: StationPoint } | undefined,
      exit: { i: number; p: StationPoint } | undefined;
    for (let i = 0; i + 1 < points.length; i++)
      for (const p of crossings(points[i], points[i + 1], circle)) {
        entry ??= { i, p };
        exit = { i, p };
      }
    if (!entry || !exit || entry.p === exit.p) continue;
    const from = Math.atan2(entry.p[1] - at[1], entry.p[0] - at[0]),
      to = Math.atan2(exit.p[1] - at[1], exit.p[0] - at[0]);
    let turn = to - from;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    const steps = Math.max(2, Math.ceil(Math.abs(turn) / 0.12));
    const arc = Array.from({ length: steps - 1 }, (_, i): StationPoint => {
      const a = from + (turn * (i + 1)) / steps;
      return [at[0] + Math.cos(a) * radius, at[1] + Math.sin(a) * radius];
    });
    points = [
      ...points.slice(0, entry.i + 1),
      entry.p,
      ...arc,
      exit.p,
      ...points.slice(exit.i + 1),
    ];
  }
  return points;
}
/**
 * Square corners become two 45 degree bends. Lines side by side keep their
 * distance through the bend because each is cut at its own corner.
 */
export function chamferWay(points: StationPoint[], cutM: number) {
  const out: StationPoint[] = [points[0]];
  for (let i = 1; i + 1 < points.length; i++) {
    const [p, a, b] = [points[i], points[i - 1], points[i + 1]];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]),
      lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const u = [(a[0] - p[0]) / la, (a[1] - p[1]) / la],
      v = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    const cut = Math.min(cutM, la / 2, lb / 2);
    // Only real corners; the short steps of a ring stay as they are.
    if (-(u[0] * v[0] + u[1] * v[1]) > 0.8 || cut < 0.2) out.push(p);
    else
      out.push(
        [p[0] + u[0] * cut, p[1] + u[1] * cut],
        [p[0] + v[0] * cut, p[1] + v[1] * cut],
      );
  }
  out.push(points.at(-1)!);
  return out;
}

/* ----------------------------------------------------------------- alarm */

/** Red floor lines for an alarm: from each room to the nearest safe door. */
export function stationEscapes(
  plan: StationPlan,
  unsafe: (room: string) => boolean,
): StationGuide[] {
  const ways = stationWays(plan, "staff");
  const safe = [...ways.rooms.values()].filter((r) => !unsafe(r.id));
  const guides: StationGuide[] = [];
  for (const room of ways.rooms.values()) {
    if (!unsafe(room.id)) continue;
    const from: WayPlace = { ...room, room: room.id, at: middle(room.rect) };
    let best: { room: string; distance: number } | undefined;
    for (const { id } of safe) {
      const step = ways.next(from, id);
      if (step && (!best || step.distance < best.distance))
        best = { room: id, distance: step.distance };
    }
    const guide = best && stationGuide(ways, from, best.room);
    if (guide) guides.push(guide);
  }
  return guides;
}
