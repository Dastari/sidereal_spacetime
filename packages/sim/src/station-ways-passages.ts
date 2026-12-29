import type { StationPoint, StationWing } from "@sidereal/content/station-plan";
import { stationDoorOpen } from "./station-door";
import {
  stationToWing,
  wingToStation,
  type CompiledStation,
  type StationPassages,
} from "./station-structure";
import {
  compileStationWays,
  settleStationPlace,
  stationHeight,
  stationStairPace,
  stationWayCollision,
  type StationLive,
  type StationPlace,
  type StationWays,
} from "./station-ways";

/** Joins the ways to the walking, shots and sight of a hosted station. Outside
 * this file positions are in the station frame; the ways count in wing metres. */
const compiled = new WeakMap<CompiledStation, StationWays>();
export function stationWaysOf(station: CompiledStation): StationWays {
  let ways = compiled.get(station);
  if (!ways)
    compiled.set(station, (ways = compileStationWays(station.plan, station)));
  return ways;
}

export interface StationAt {
  deck: number;
  x: number;
  y: number;
}
/** The place in the wing that holds this point: by its room, else by a stair or
 * shaft that stands there. */
export function wingPlace(
  station: CompiledStation,
  at: StationAt,
  link = "",
): StationPlace | undefined {
  const { plan } = station;
  const id =
    station.roomAt(at.deck, at.x, at.y)?.wing ??
    plan.links.find((l) => l.id === link)?.wing;
  const wing = plan.wings.find((w) => w.id === id);
  if (!wing) {
    // A landing can extend past the edge of its room. A local collision
    // query only knows a point, so find the link under it on this deck.
    for (const candidate of plan.links) {
      if (!candidate.stops.some((stop) => stop.deck === at.deck)) continue;
      const owner = plan.wings.find((w) => w.id === candidate.wing)!;
      const [x, y] = stationToWing(owner, [at.x, at.y]);
      const [x0, y0, x1, y1] = candidate.rect;
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1)
        return { wing: owner.id, deck: at.deck, x, y, link };
    }
    return undefined;
  }
  const [x, y] = stationToWing(wing, [at.x, at.y]);
  return { wing: wing.id, deck: at.deck, x, y, link };
}

type Pace = (x: number, y: number) => number;
const paces = new WeakMap<StationWays, Map<number, Pace | undefined>>();
/** How fast people walk at a point of this deck: slower on the stairs that start or
 * end here. The same function each time; undefined on a deck without stairs. */
function stairPaceOf(
  ways: StationWays,
  deck: number,
  riding: boolean,
): Pace | undefined {
  let known = paces.get(ways);
  if (!known) paces.set(ways, (known = new Map()));
  const key = deck * 2 + Number(riding);
  if (!known.has(key)) {
    const stairs = [...ways.stairs.values()]
      .filter((stair) => stair.lower === deck || stair.upper === deck)
      .map((stair) => ({
        stair,
        wing: ways.plan.wings.find((w) => w.id === stair.link.wing)!,
      }));
    known.set(
      key,
      stairs.length
        ? (x, y) => {
            let pace = 1;
            for (const { stair, wing } of stairs) {
              const at = stationToWing(wing, [x, y]);
              pace = Math.min(
                pace,
                stationStairPace(
                  stair,
                  at[0],
                  at[1],
                  riding || deck === stair.upper,
                ),
              );
            }
            return pace;
          }
        : undefined,
    );
  }
  return known.get(key);
}

/** A sweep uses just one wing. In a wing at the station origin the rails
 * and door leaves are already in station coordinates. */
function stationColliders(
  wing: StationWing,
  { floors, segments }: ReturnType<typeof stationWayCollision>,
) {
  const aligned =
    wing.angleDeg === 0 && wing.origin[0] === 0 && wing.origin[1] === 0;
  return {
    floors: floors.map(([x, y, X, Y]) => {
      const polygon: StationPoint[] = [
        [x, y],
        [X, y],
        [X, Y],
        [x, Y],
      ];
      return aligned ? polygon : polygon.map((p) => wingToStation(wing, p));
    }),
    segments: aligned
      ? segments
      : segments.map((s) => ({
          ...s,
          a: wingToStation(wing, s.a),
          b: wingToStation(wing, s.b),
        })),
  };
}

/** Doors, stairs and shafts for `stationDeckFrame` and the sight rules. `now` is
 * missing in database views; they ask only for `doors`, which needs no clock. */
export function stationWaysPassages(
  station: CompiledStation,
  live: StationLive,
  openRows: Iterable<string>,
  now: bigint | undefined,
): StationPassages {
  const ways = stationWaysOf(station);
  const doors = new Set<string>();
  for (const id of openRows)
    if (stationDoorOpen(live.door(id)))
      // Either side of an airlock counts as its plan door.
      doors.add(ways.doorways.get(id)?.door.id ?? id);
  return {
    doors,
    ownDoors: true,
    ownLinks: true,
    extra: (deck, at, link, load) => {
      if (now === undefined) return {};
      const pace = stairPaceOf(ways, deck, !!link && ways.stairs.has(link));
      if (at) {
        const place = wingPlace(station, { deck, ...at });
        if (!place) return { pace };
        const wing = station.plan.wings.find((w) => w.id === place.wing)!;
        const local = stationWayCollision(ways, live, place, now, link, load);
        return { pace, ...stationColliders(wing, local) };
      }
      const all = station.plan.wings.map((wing) =>
        stationColliders(
          wing,
          stationWayCollision(
            ways,
            live,
            { wing: wing.id, deck },
            now,
            link,
            load,
          ),
        ),
      );
      return {
        pace,
        floors: all.flatMap((f) => f.floors),
        segments: all.flatMap((f) => f.segments),
      };
    },
  };
}

/** Where a step ends: the deck it belongs to, the stair or cabin it is on, and
 * the height of the floor there. Server and prediction use the same call. */
export function settleStationWalk(
  station: CompiledStation,
  live: StationLive,
  at: StationAt,
  now: bigint,
  /** The link before this step: up on a gantry one stays up. */
  was = "",
): { deck: number; z: number; linkId: string } {
  const ways = stationWaysOf(station);
  const place = wingPlace(station, at, was);
  if (!place) return { deck: at.deck, z: 0, linkId: "" };
  const settled = settleStationPlace(ways, live, place);
  return {
    deck: settled.deck,
    linkId: settled.link,
    z: stationHeight(ways, live, settled, now),
  };
}
