/**
 * Which rooms of a station the player can soon see: what shows from the places
 * around them, and behind the doors and at the other end of the lifts and
 * stairs within a walk of some metres. The view builds these ahead and releases
 * the rest.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";

/** Rooms this far ahead are built. */
export const STATION_AHEAD_M = 20;
/** What is built stays until its way in is this far away. The gap to the line
 * above keeps rooms from coming and going at a border. */
export const STATION_KEEP_M = 34;
/** What a ride adds to the way. */
const RIDE_M = 4;
/** How far inside a door the player is thought to stand. */
const STEP_M = 0.8;
/** Distances and number of the places around the player to look from. */
const AROUND_M = [6, 12, 18, 28];
const AROUND = 8;

interface Gate {
  at: StationPoint;
  deck: number;
  rooms: readonly string[];
  /** Places just past it. */
  past: readonly StationPoint[];
  /** The same lift or stair on other decks. */
  ride?: string;
  next: { gate: Gate; metres: number }[];
  /** Rooms in view just inside; found when first asked for. */
  shows?: ReadonlySet<string>;
}
const middleOf = (points: readonly StationPoint[]): StationPoint => [
  points.reduce((sum, [x]) => sum + x, 0) / points.length,
  points.reduce((sum, [, y]) => sum + y, 0) / points.length,
];
const between = (a: StationPoint, b: StationPoint) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);
const NONE: ReadonlySet<string> = new Set();

/** A step to the right of the way from a to b. */
const beside = (
  a: StationPoint,
  b: StationPoint,
  step: number,
): StationPoint => {
  const length = between(a, b) || 1,
    [x, y] = middleOf([a, b]);
  return [
    x + ((b[1] - a[1]) / length) * step,
    y - ((b[0] - a[0]) / length) * step,
  ];
};

const maps = new WeakMap<CompiledStation, readonly Gate[]>();
function gatesOf(station: CompiledStation) {
  const known = maps.get(station);
  if (known) return known;
  const gates = [...station.decks.values()].flatMap((deck): Gate[] => [
    ...deck.openings
      .filter(({ passable, kind }) => passable && kind !== "berth")
      .map(({ a, b, rooms }) => ({
        at: middleOf([a, b]),
        deck: deck.deck,
        rooms,
        past: [beside(a, b, STEP_M), beside(a, b, -STEP_M)],
        next: [],
      })),
    ...deck.links.map(({ id, room, polygon }) => ({
      at: middleOf(polygon),
      deck: deck.deck,
      rooms: [room],
      past: polygon.flatMap((a, i) => {
        const b = polygon[(i + 1) % polygon.length]!;
        return [beside(a, b, STEP_M), beside(a, b, -STEP_M)];
      }),
      ride: id,
      next: [],
    })),
  ]);
  for (const a of gates)
    for (const gate of gates) {
      if (a === gate) continue;
      if (a.ride && a.ride === gate.ride) a.next.push({ gate, metres: RIDE_M });
      else if (
        a.deck === gate.deck &&
        a.rooms.some((id) => gate.rooms.includes(id))
      )
        a.next.push({ gate, metres: between(a.at, gate.at) });
    }
  maps.set(station, gates);
  return gates;
}
function* showsAt(station: CompiledStation, gate: Gate) {
  if (gate.shows) return gate.shows;
  const { deck, rooms, past } = gate,
    shows = new Set(rooms.filter((id) => id));
  for (const [x, y] of past) {
    if (!rooms.includes(station.roomAt(deck, x, y)?.id ?? "")) continue;
    for (const id of visibleStationRooms(station, deck, x, y, NONE))
      shows.add(id);
    yield;
  }
  return (gate.shows = shows);
}

/**
 * Room id to the walk in metres until it can be in view, the nearest first. It
 * pauses after each place it looked from, for a caller that has other work.
 */
export function* stationRoomsAhead(
  station: CompiledStation,
  deck: number,
  player: StationPoint,
  /** Rooms in view now: the player can walk there without a door. */
  visible: ReadonlySet<string>,
  limitM = STATION_KEEP_M,
): Generator<undefined, ReadonlyMap<string, number>> {
  const own = station.roomAt(deck, ...player)?.id,
    walks = new Map<string, number>(),
    ways = new Map<Gate, number>(),
    done = new Set<Gate>();
  const add = (ids: ReadonlySet<string>, metres: number) => {
    for (const id of ids)
      if (metres < (walks.get(id) ?? Infinity)) walks.set(id, metres);
  };
  if (own === undefined) return walks;
  for (const metres of AROUND_M)
    for (let i = 0; i < AROUND; i++) {
      const angle = (i * 2 * Math.PI) / AROUND,
        x = player[0] + Math.cos(angle) * metres,
        y = player[1] + Math.sin(angle) * metres,
        room = station.roomAt(deck, x, y)?.id;
      if (metres > limitM || room === undefined || !visible.has(room)) continue;
      add(visibleStationRooms(station, deck, x, y, NONE), metres);
      yield;
    }
  for (const gate of gatesOf(station))
    if (gate.deck === deck && gate.rooms.includes(own))
      ways.set(gate, between(gate.at, player));
  for (;;) {
    let gate: Gate | undefined,
      metres = limitM;
    for (const [other, way] of ways)
      if (!done.has(other) && way <= metres) [gate, metres] = [other, way];
    if (!gate) break;
    done.add(gate);
    add(yield* showsAt(station, gate), metres);
    for (const { gate: other, metres: step } of gate.next)
      if (metres + step < (ways.get(other) ?? Infinity))
        ways.set(other, metres + step);
  }
  return new Map([...walks].sort(([, a], [, b]) => a - b));
}
