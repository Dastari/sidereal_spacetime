/**
 * New and closed parts of a station while it is in use (landing pads on Keystone). A revision that builds
 * something on, or takes something away, and leaves every other wall, door, berth and piece of furniture
 * where it is, moves nobody and nothing: who and what is in the parts that stay can stay. Pure.
 */
import {
  stationBaseRevision,
  type StationBerth,
  type StationDoor,
  type StationLink,
  type StationRoom,
} from "@sidereal/content/station-plan";
import { alike } from "./station-people-change";
import type { CompiledStation } from "./station-structure";

export interface StationPartsChange {
  /** Rooms that are not there yet. */
  built: readonly StationRoom[];
  /** What is there no more. Nobody and nothing may be in it. */
  gone: {
    rooms: readonly StationRoom[];
    links: readonly StationLink[];
    berths: readonly StationBerth[];
  };
}
const byId = <T extends { id: string }>(rows: readonly T[] = []) =>
  new Map(rows.map((row) => [row.id, row]));
/** Undefined when something that stays is not the same any more. */
function difference<T extends { id: string }>(
  before: readonly T[] = [],
  after: readonly T[] = [],
) {
  const old = byId(before),
    next = byId(after);
  for (const [id, row] of old)
    if (next.has(id) && !alike(row, next.get(id))) return undefined;
  return {
    built: after.filter(({ id }) => !old.has(id)),
    gone: before.filter(({ id }) => !next.has(id)),
  };
}

/** Undefined when the two revisions differ in more than whole parts. */
export function stationPartsChange(
  before: CompiledStation,
  after: CompiledStation,
): StationPartsChange | undefined {
  const rest = ({ plan, furnish }: CompiledStation) => {
    return {
      ...plan,
      // These are compared part by part.
      ...{ rooms: 0, doors: 0, links: 0, berths: 0 },
      revision: 0,
      baseRevision: stationBaseRevision(plan),
      // A wing may reach further than before, and have more decks.
      wings: plan.wings.map((wing) => ({ ...wing, bounds: 0, decks: 0 })),
      furnish: furnish && { ...furnish, revision: 0 },
    };
  };
  if (!alike(rest(before), rest(after))) return undefined;
  const [a, b] = [before.plan, after.plan],
    rooms = difference<StationRoom>(a.rooms, b.rooms),
    links = difference<StationLink>(a.links, b.links),
    berths = difference<StationBerth>(a.berths, b.berths),
    doors = difference<StationDoor>(a.doors, b.doors);
  if (!rooms || !links || !berths || !doors) return undefined;
  // Between two rooms that stay, a doorway does not close on somebody.
  const lost = new Set(rooms.gone.map(({ id }) => id));
  if (doors.gone.some((door) => !lost.has(door.a) && !lost.has(door.b)))
    return undefined;
  return {
    built: rooms.built,
    gone: { rooms: rooms.gone, links: links.gone, berths: berths.gone },
  };
}
