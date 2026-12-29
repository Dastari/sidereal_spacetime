/**
 * A new revision of a station while somebody is aboard (#876). Rooms, doors, furniture and people can
 * change round everybody who is there, as long as nobody loses the floor or the seat they are on, and
 * nothing that is in use goes: berths, lifts, machines and production lines stay as they are. New ones
 * may come, and a berth, a lift, stairs or a whole wing that nobody uses may go: that is how the landing
 * pads get onto Keystone and Tumbe, and how the old bay leaves Tumbe. Pure.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationBaseRevision } from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import { pointToPolygonDistance } from "./cargo-containers";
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
import { stationDeckFrame, stationHeadroom } from "./station-walk";
import type { StairLoad } from "./station-stairs";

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
    /** The stairs, the lift or the walkway that they are on. */
    readonly link?: string;
    /** Headroom envelope needed when standing on the floor. */
    readonly load?: StairLoad;
  }[];
  /** Who floats in space near it, and the ships that no berth holds. */
  readonly outside: readonly {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    /** Its size, metres round the middle. */
    readonly reachM?: number;
  }[];
  /** What lies on the floor. */
  readonly things: readonly {
    readonly deck: number;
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
  { deck, x, y, link = "", load = "standing" }: StationUse["people"][number],
) => {
  const frame = stationDeckFrame(
    station,
    "",
    deck,
    open(station),
    { x, y },
    link,
    load,
  );
  return (
    !!frame &&
    (!!link || stationHeadroom(station, { deck, x, y }, load)) &&
    canOccupyDeck(
      frame,
      { shipId: "", deckId: frame.deckId, position: [x, y] },
      STATION_BODY_RADIUS_M,
    )
  );
};
type Row = { readonly id: string; readonly kind?: string };
/** May go when nobody uses it. Who or what is still in a room of a wing is asked below; a way for ships
 * and the mark where they wait go with the last berth. Guns and masts stay. */
const FREE = new Set<string>(["wings", "joints", "links", "berths", "lanes"]),
  mayGo = (key: string, { kind }: Row) => FREE.has(key) || kind === "hold";
/** What keeps a part from changing. New parts are in nobody's way. */
function held(
  key: keyof typeof HELD,
  before: StationPlan,
  after: StationPlan,
  { ships }: StationUse,
): boolean {
  if (alike(before[key], after[key])) return false;
  // A wing may reach further than before, and have more decks.
  const rows = (plan: StationPlan): readonly Row[] =>
      key === "wings"
        ? plan.wings.map((wing) => ({ ...wing, bounds: 0, decks: 0 }))
        : ((plan[key] ?? []) as readonly Row[]),
    next = new Map(rows(after).map((row) => [row.id, row]));
  return rows(before).some((row) => {
    const now = next.get(row.id);
    if (!now) return !mayGo(key, row);
    // A berth without a ship may change too.
    return (
      !alike(row, now) &&
      (key !== "berths" || ships.some(({ berth }) => berth === row.id))
    );
  });
}
/** How far it is to the nearest room (m), whatever the deck. */
function nearestRoom({ rooms }: CompiledStation, x: number, y: number) {
  let best = { m: Infinity, name: "a room" };
  for (const { name, polygon } of rooms.values()) {
    const m = pointToPolygonDistance([x, y], polygon);
    if (m < best.m) best = { m, name };
  }
  return best;
}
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
      if (held(key, old, next, use))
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
    if (!sameWalls(room) || !next.berths.some(({ id }) => id === berth))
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
    const { name, deck, x, y, link } = person,
      room = before.roomAt(deck, x, y),
      up = old.gantries?.find(({ id }) => id === link);
    if (up) {
      // Who is up there is above everything that the rest asks about.
      if (
        !alike(
          up,
          next.gantries?.find(({ id }) => id === link),
        )
      )
        return `${name} is on a walkway that changes. They have to come down first`;
      continue;
    }
    if (link && !next.links.some(({ id }) => id === link))
      return `${name} is on stairs or in a lift that goes. They have to step off first`;
    if (room && !after.rooms.has(room.id))
      return `${name} is in ${room.name}, which goes. They have to leave it first`;
    // Who is climbing an unchanged stair is above furniture on the floor below.
    if (link && old.links.some((l) => l.id === link && l.kind === "stair"))
      continue;
    const seat = stationSeatAt(before, deck, x, y),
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
    } else if (
      standsFree(before, person) &&
      (!standsFree(after, person) ||
        (!link &&
          person.load === "crouched" &&
          stationHeadroom(before, person, "standing") &&
          !stationHeadroom(after, person, "standing")))
    ) {
      const load = person.load ?? "standing";
      const lostHeadroom =
        !link &&
        ((stationHeadroom(before, person, load) &&
          !stationHeadroom(after, person, load)) ||
          (person.load === "crouched" &&
            stationHeadroom(before, person, "standing") &&
            !stationHeadroom(after, person, "standing")));
      return lostHeadroom
        ? `${name} is where stairs will be. They have to step aside first`
        : `${name} is where a wall or a piece of furniture will be. They have to step aside first`;
    }
    const who = inWayOfNewPeople(before, after, person);
    if (who)
      return `${name} is where ${who} will be. They have to step aside first`;
  }
  for (const { deck, x, y } of use.things) {
    const room = before.roomAt(deck, x, y);
    if (!room) continue;
    const { access } = after.rooms.get(room.id) ?? {};
    if (!access) return `Something still lies in ${room.name}, which goes`;
    if (access === "staff" && room.access !== "staff")
      return `Something still lies in ${room.name}, which nobody can walk into any more`;
  }
  for (const { name, x, y, reachM = 1 } of use.outside) {
    const will = nearestRoom(after, x, y);
    if (will.m < reachM && will.m < nearestRoom(before, x, y).m)
      return `${name} floats where ${will.name} will be`;
  }
  return undefined;
}
