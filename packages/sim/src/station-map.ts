/**
 * What a character knows of a station (#1808): rooms they have seen, and rooms they have only read
 * about on a sign. Pure rules for the server, which keeps it, and for the map, which draws it.
 */
import {
  stationHangars,
  type StationFixture,
  type StationPlan,
  type StationPoint,
  type StationRoom,
} from "@sidereal/content/station-plan";
import {
  isOverheadSign,
  middle,
  stationSigns,
  stationWays,
  type StationWays,
  type WayNode,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import {
  stationFixtureSize,
  stationToWing,
  type CompiledStation,
} from "./station-structure";

/** Ids of rooms of the plan. A room stands in one of the two lists only. */
export interface StationMapMemory {
  /** Been in or looked into: shape and name. */
  readonly seen: readonly string[];
  /** Read on a sign: name and direction. */
  readonly told: readonly string[];
}
export const NOTHING_KNOWN: StationMapMemory = { seen: [], told: [] };

/** Metres from the edge of a kiosk or console where its map can be opened. */
export const KIOSK_REACH_M = 1.6;
/** Kinds of fixture that have the map of the station. */
export const STATION_MAP_SOURCES: ReadonlySet<string> = new Set([
  "map-kiosk",
  "berth-board",
  "power-console",
]);
/** From here an overhead sign can be read, and the plate at a door. */
export const SIGN_READ_M = 14;
export const DOOR_PLATE_READ_M = 5;

const mapped = (room: StationRoom | undefined): room is StationRoom =>
  !!room && room.kind !== "void";

/** What the map of a kiosk or a computer shows. Nobody is ever told of a secret room, and a hangar that
 * each ship has for itself is on nobody's map. In a staff area the staff rooms come too. */
export function stationMapRooms(
  plan: StationPlan,
  scope: "public" | "staff",
): string[] {
  const own = stationHangars(plan);
  return plan.rooms
    .filter(
      (room) =>
        mapped(room) &&
        !room.secret &&
        !own.has(room.id) &&
        (scope === "staff" || room.access === "public"),
    )
    .map(({ id }) => id);
}
/** What a fixture tells whoever opens its map, or undefined when it has none. */
export function stationMapScope(plan: StationPlan, fixture: StationFixture) {
  if (!STATION_MAP_SOURCES.has(fixture.kind)) return undefined;
  const room = plan.rooms.find(({ id }) => id === fixture.room);
  return room?.access === "staff" ? "staff" : "public";
}
/** Metres from somebody on the same deck to the edge of a fixture. */
export function mapSourceDistance(
  { plan }: CompiledStation,
  fixture: StationFixture,
  at: { deck: number; x: number; y: number },
): number {
  const wing = plan.wings.find(({ id }) => id === fixture.wing);
  if (!wing || at.deck !== fixture.deck) return Infinity;
  const [x, y] = stationToWing(wing, [at.x, at.y]),
    [w, d] = stationFixtureSize(fixture) ?? [0, 0];
  return Math.max(
    0,
    Math.hypot(fixture.at[0] - x, fixture.at[1] - y) - Math.max(w, d) / 2,
  );
}

const ways = new WeakMap<StationPlan, StationWays>();
const boards = new WeakMap<StationFixture, readonly string[]>();
/** Rooms that a hanging sign names. Worked out for one sign when somebody first stands near it: all
 * signs of a large station at once would hold up a step of the server. */
function namedOn(plan: StationPlan, fixture: StationFixture) {
  let named = boards.get(fixture);
  if (!named) {
    let known = ways.get(plan);
    if (!known) ways.set(plan, (known = stationWays(plan)));
    const rooms = new Set<string>();
    for (const sign of stationSigns({ ...plan, fixtures: [fixture] }, known))
      for (const board of [sign, sign.second])
        for (const row of board?.faces[0].rows ?? []) {
          rooms.add(row.to.room);
          for (const { room } of row.more ?? []) rooms.add(room);
        }
    boards.set(fixture, (named = [...rooms]));
  }
  return named;
}
/** Rooms that the signs near somebody name: those that hang in a room they see, and the plates of the
 * doors around them. */
export function roomsOnSigns(
  { plan, rooms }: CompiledStation,
  at: { deck: number; room: string; x: number; y: number },
  inView: ReadonlySet<string>,
): Set<string> {
  const read = new Set<string>(),
    wing = plan.wings.find(({ id }) => id === rooms.get(at.room)?.wing);
  if (!wing) return read;
  const [x, y] = stationToWing(wing, [at.x, at.y]),
    near = (
      p: { wing: string; deck: number; at: [number, number] },
      m: number,
    ) =>
      p.wing === wing.id &&
      p.deck === at.deck &&
      Math.hypot(p.at[0] - x, p.at[1] - y) <= m;
  for (const fixture of plan.fixtures)
    if (
      isOverheadSign(fixture) &&
      inView.has(fixture.room) &&
      near(fixture, SIGN_READ_M)
    )
      for (const id of namedOn(plan, fixture)) read.add(id);
  for (const door of plan.doors) {
    if (door.kind === "window" || !near(door, DOOR_PLATE_READ_M)) continue;
    if (door.a === at.room) read.add(door.b);
    else if (door.b === at.room) read.add(door.a);
  }
  return read;
}

/** The memory with something new in it, or undefined when nothing is: then nothing is written. A
 * secret room comes in by being seen and never by being told. */
export function learnRooms(
  plan: StationPlan,
  old: StationMapMemory,
  add: { seen?: Iterable<string>; told?: Iterable<string> },
): StationMapMemory | undefined {
  const seen = new Set(old.seen),
    told = new Set(old.told);
  let fresh = false;
  const room = (id: string) => plan.rooms.find((r) => r.id === id);
  for (const id of add.seen ?? [])
    if (!seen.has(id) && mapped(room(id))) {
      seen.add(id);
      told.delete(id);
      fresh = true;
    }
  for (const id of add.told ?? []) {
    if (seen.has(id) || told.has(id)) continue;
    const named = room(id);
    if (!mapped(named) || named.secret) continue;
    told.add(id);
    fresh = true;
  }
  return fresh ? { seen: [...seen].sort(), told: [...told].sort() } : undefined;
}

/** The ways between places that somebody knows, and no others. */
export const knownWays = (
  plan: StationPlan,
  known: ReadonlySet<string>,
  who: "public" | "staff" = "public",
): StationWays =>
  stationWays(
    { ...plan, rooms: plan.rooms.filter(({ id }) => known.has(id)) },
    who,
  );

/** At the edge of what somebody knows: a door, stair or lift, and the places behind it that they have
 * only read about. */
export interface StationSignpost {
  id: string;
  deck: number;
  wing: string;
  at: StationPoint;
  /** Which way it goes on, in the frame of the wing. None at a stair or lift. */
  push?: StationPoint;
  /** Stairs and lifts: the deck it leads to. */
  toDeck?: number;
  /** The nearest first. */
  rooms: string[];
}
export function stationSignposts(
  plan: StationPlan,
  seen: ReadonlySet<string>,
  told: Iterable<string>,
): StationSignpost[] {
  const rooms = new Map(plan.rooms.map((room) => [room.id, room])),
    dark = (id: string) => !seen.has(id) && !rooms.get(id)?.secret;
  /** Every step out of the known part, for visitors or for staff. */
  const edges = (ways: StationWays) => {
    const list: { node: WayNode; into: WayPlace; toDeck?: number }[] = [];
    for (const node of ways.nodes.values()) {
      const { wing, deck, at } = node;
      if (node.kind === "door")
        for (const [i, id] of node.rooms.entries()) {
          const into = node.rooms[1 - i]!;
          if (seen.has(id) && dark(into))
            list.push({ node, into: { wing, deck, at, room: into } });
        }
      else if (seen.has(node.rooms[0]!))
        for (const { node: id } of node.across) {
          const other = ways.nodes.get(id);
          if (other && dark(other.rooms[0]!))
            list.push({
              node,
              into: { ...other, room: other.rooms[0]! },
              toDeck: other.deck === deck ? undefined : other.deck,
            });
        }
    }
    return list;
  };
  const kept = new Map<
      string,
      { ways: StationWays; out: ReturnType<typeof edges> }
    >(),
    posts = new Map<string, StationSignpost & { far: Map<string, number> }>();
  for (const id of told) {
    const target = rooms.get(id);
    if (!target || target.secret || seen.has(id)) continue;
    let known = kept.get(target.access);
    if (!known) {
      const ways = stationWays(plan, target.access);
      kept.set(target.access, (known = { ways, out: edges(ways) }));
    }
    let best:
      { far: number; edge: ReturnType<typeof edges>[number] } | undefined;
    for (const edge of known.out) {
      const { serves } = edge.node;
      if (serves && serves !== id) continue;
      const far =
        edge.into.room === id ? 0 : known.ways.next(edge.into, id)?.distance;
      if (far !== undefined && (!best || far < best.far)) best = { far, edge };
    }
    if (!best) continue;
    const { node, into, toDeck } = best.edge,
      key = `${node.id}>${into.deck}`;
    let post = posts.get(key);
    if (!post) {
      const i = node.axis === "x" ? 1 : 0,
        side =
          Math.sign(middle(rooms.get(into.room)!.rect)[i]! - node.at[i]!) || 1;
      posts.set(
        key,
        (post = {
          id: key,
          deck: node.deck,
          wing: node.wing,
          at: node.at,
          push: node.kind === "door" ? (i ? [0, side] : [side, 0]) : undefined,
          toDeck,
          rooms: [],
          far: new Map(),
        }),
      );
    }
    post.far.set(id, best.far);
  }
  return [...posts.values()].map(({ far, ...post }) => ({
    ...post,
    rooms: [...far].sort((a, b) => a[1] - b[1]).map(([id]) => id),
  }));
}
