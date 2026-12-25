/**
 * A new revision of a station while somebody is aboard (#876). Rooms, doors, furniture and people can
 * change round everybody who is there, as long as nobody loses the floor or the seat they are on, and
 * nothing that is in use goes: berths, lifts, machines and production lines stay as they are. Pure.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationBaseRevision } from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import { canOccupyDeck } from "./construction-collision";
import { isServiceFixture } from "./station-draft";
import { stationPosts } from "./station-posts";
import {
  stationSeat,
  stationSeatAt,
  stationSeatExits,
  stationSeatTaken,
} from "./station-seats";
import {
  STATION_BODY_RADIUS_M,
  stationLinkKey,
  type CompiledStation,
  type StationPassages,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";

/** The same content, whatever the order of the keys: a published plan is written down sorted. */
function alike(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const one = a as Record<string, unknown>,
    two = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(one), ...Object.keys(two)]))
    if (!alike(one[key], two[key])) return false;
  return true;
}

/** Whether nothing but the people is different between two revisions. */
export function onlyPeopleDiffer(
  before: CompiledStation,
  after: CompiledStation,
): boolean {
  const layout = ({ plan, furnish }: CompiledStation) => ({
    // Cameras, power and machines go by the revision that the plan came from.
    plan: {
      ...plan,
      revision: 0,
      baseRevision: stationBaseRevision(plan),
      people: undefined,
    },
    furnish: furnish && { ...furnish, revision: 0 },
  });
  return (
    alike(layout(before), layout(after)) &&
    !alike(stationPeople(before.plan), stationPeople(after.plan))
  );
}

/** Half the side of the floor that somebody at a post takes, metres. */
const POST_M = 0.25;
const nobody = () => false;
/** What a post needs that is taken by somebody who stands or sits here, as it is called on the
 * station. Undefined when they are not in the way of anybody new. */
export function inWayOfNewPeople(
  before: CompiledStation,
  after: CompiledStation,
  at: { deck: number; x: number; y: number },
): string | undefined {
  const old = new Map(stationPosts(before.plan).map((post) => [post.id, post]));
  for (const post of stationPosts(after.plan)) {
    const { place, round, role, id } = post,
      was = old.get(id);
    if (round || "seat" in place || place.deck !== at.deck) continue;
    if (was && !was.round && alike(was.place, place)) continue;
    const reach = POST_M + STATION_BODY_RADIUS_M;
    if (
      Math.abs(place.at[0] - at.x) < reach &&
      Math.abs(place.at[1] - at.y) < reach
    )
      return role;
  }
  const seat = stationSeatAt(before, at.deck, at.x, at.y),
    next = seat && stationSeat(after, seat.id);
  if (!seat || !next) return undefined;
  if (
    stationSeatTaken(after, next, nobody) &&
    !stationSeatTaken(before, seat, nobody)
  ) {
    const wanted = new Set([next.id, ...next.shares]),
      sitter = stationPosts(after.plan).find(({ place, round }) =>
        (round?.stops ?? [place]).some(
          (stop) => "seat" in stop && wanted.has(stop.seat),
        ),
      );
    return sitter?.role ?? "somebody new";
  }
  // Nobody is walled in on their chair.
  return stationSeatExits(before, seat).length &&
    !stationSeatExits(after, next).length
    ? "somebody new"
    : undefined;
}

/** What keeps a station from being empty. Everything in the station frame, metres. */
export interface StationUse {
  readonly people: readonly {
    readonly name: string;
    readonly deck: number;
    readonly x: number;
    readonly y: number;
  }[];
  /** Who floats in space near it. */
  readonly outside: readonly {
    readonly name: string;
    readonly x: number;
    readonly y: number;
  }[];
  /** Ships at a berth, or on their way to it. */
  readonly ships: readonly { readonly name: string; readonly berth: string }[];
  /** Production lines, with the corners of what stands on the floor. */
  readonly lines: readonly {
    readonly name: string;
    readonly deck: number;
    readonly corners: readonly (readonly [number, number])[];
  }[];
}
export const inUse = ({ people, ships, lines }: StationUse) =>
  people.length + ships.length + lines.length > 0;
/** The parts of a plan that things in the world hold on to. */
const HELD = {
  wings: "wings",
  joints: "passages between the wings",
  links: "stairs and lifts",
  berths: "berths",
  lanes: "ways for ships",
  cargoBays: "cargo bays",
  outside: "guns and masts",
} as const satisfies Partial<Record<keyof StationPlan, string>>;
const machines = ({ fixtures }: StationPlan) =>
  fixtures.filter(isServiceFixture);
/** Every door open and every lift there: only walls and furniture stop anybody. */
const open = ({ plan, decks }: CompiledStation): StationPassages => ({
  doors: new Set(plan.doors.map(({ id }) => id)),
  links: new Set(
    [...decks.values()].flatMap(({ deck, links }) =>
      links.map(({ id }) => stationLinkKey(id, deck)),
    ),
  ),
});
const standsFree = (
  station: CompiledStation,
  { deck, x, y }: StationUse["people"][number],
) => {
  const frame = stationDeckFrame(station, "", deck, open(station), { x, y });
  return (
    !!frame &&
    canOccupyDeck(
      frame,
      { shipId: "", deckId: frame.deckId, position: [x, y] },
      STATION_BODY_RADIUS_M,
    )
  );
};
/** What has to go first. */
const leave = ({ people, ships, lines }: StationUse) => {
  const names = [...people, ...ships].map(({ name }) => name);
  return names.length
    ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} would have to leave first`
    : `the production line ${lines[0]!.name} would have to be taken away first`;
};
/** Why a station cannot get this revision while it is used like this, or nothing when it can. */
export function whyNotInUse(
  before: CompiledStation,
  after: CompiledStation,
  use: StationUse,
): string | undefined {
  const old = before.plan,
    next = after.plan;
  if (inUse(use)) {
    for (const key of Object.keys(HELD) as (keyof typeof HELD)[])
      if (!alike(old[key], next[key]))
        return `Its ${HELD[key]} change, and ${leave(use)}`;
    if (!alike(machines(old), machines(next)))
      return `Its machines change, and ${leave(use)}`;
  }
  const sameWalls = (id: string | undefined) =>
      !!id &&
      alike(before.rooms.get(id)?.polygon, after.rooms.get(id)?.polygon),
    inside = (id: string) => [
      after.furnish?.rooms[id] ?? [],
      next.fixtures.filter(({ room }) => room === id),
    ],
    wasInside = (id: string) => [
      before.furnish?.rooms[id] ?? [],
      old.fixtures.filter(({ room }) => room === id),
    ];
  for (const { name, berth } of use.ships) {
    const room = old.berths.find(({ id }) => id === berth)?.room;
    if (!sameWalls(room))
      return `${name} is docked at ${before.rooms.get(room ?? "")?.name ?? "a berth"}, which changes`;
  }
  for (const { name, deck, corners } of use.lines)
    for (const [x, y] of corners) {
      const room = before.roomAt(deck, x, y);
      if (
        room &&
        !(sameWalls(room.id) && alike(wasInside(room.id), inside(room.id)))
      )
        return `The production line ${name} stands in ${room.name}, which changes. Take it away first`;
    }
  for (const person of use.people) {
    const { name, deck, x, y } = person,
      seat = stationSeatAt(before, deck, x, y),
      still = seat && stationSeat(after, seat.id);
    if (seat) {
      if (
        !still ||
        Math.hypot(still.x - seat.x, still.y - seat.y) > 0.02 ||
        Math.abs(still.facing - seat.facing) > 0.02 ||
        (stationSeatExits(before, seat).length &&
          !stationSeatExits(after, still).length)
      )
        return `${name} sits on something that changes. They have to stand up first`;
    } else if (standsFree(before, person) && !standsFree(after, person))
      return `${name} is where a wall or a piece of furniture will be. They have to step aside first`;
    const who = inWayOfNewPeople(before, after, person);
    if (who)
      return `${name} is where ${who} will be. They have to step aside first`;
  }
  for (const { name, x, y } of use.outside)
    for (const { deck } of after.decks.values())
      if (after.roomAt(deck, x, y) && !before.roomAt(deck, x, y))
        return `${name} floats where a room will be`;
  return undefined;
}
