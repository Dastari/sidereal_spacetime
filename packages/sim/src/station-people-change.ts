/**
 * Other people on a station while somebody is aboard (#876). A revision of a plan that changes only who
 * works there, and where they stand or sit, moves no wall, door, berth or piece of furniture, so nobody
 * has to leave for it. Only the new people themselves can be in somebody's way. Pure.
 */
import { stationBaseRevision } from "@sidereal/content/station-plan";
import { stationPeople } from "@sidereal/content/station-posts";
import { stationPosts } from "./station-posts";
import {
  stationSeat,
  stationSeatAt,
  stationSeatExits,
  stationSeatTaken,
} from "./station-seats";
import {
  STATION_BODY_RADIUS_M,
  type CompiledStation,
} from "./station-structure";

/** The same content, whatever the order of the keys: a published plan is written down sorted. */
export function alike(a: unknown, b: unknown): boolean {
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
