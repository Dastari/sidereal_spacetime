/** The map kiosks of a plan station (#490): the map one
 * shows and the way it lights on the floor. Only this player's client knows
 * the way; the server is never told. */
import type { StationSpot } from "./station-arena";
import {
  createStationMap,
  type StationMapQuestPin,
} from "@sidereal/canvas-ui/station-map";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
  type StationGuide,
  type StationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { stationDoorstep } from "@sidereal/sim/station-doorstep";
import {
  hostedStation,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";

/** Metres from the edge of a kiosk where its map can be opened. */
export const KIOSK_REACH_M = 1.6;

const known = new WeakMap<StationPlan, StationWays>();
export function waysOf(plan: StationPlan) {
  let ways = known.get(plan);
  if (!ways) known.set(plan, (ways = stationWays(plan)));
  return ways;
}
/** The room that the lift somebody stands in opens to on this deck. Up there it hangs in a void. */
function liftRoom(plan: StationPlan, deck: number, spot: StationPoint) {
  for (const { wing: id, rect, stops } of plan.links) {
    const stop = stops.find((s) => s.deck === deck && s.side),
      wing = stop && plan.wings.find((w) => w.id === id);
    if (!stop || !wing) continue;
    const [x, y] = stationToWing(wing, spot);
    if (x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3])
      return plan.rooms.find((r) => r.id === stop.room);
  }
}
function placeOf({ station: row, deck, foot, ...person }: StationSpot) {
  const [x, y] = foot ?? [person.x, person.y],
    station = hostedStation(row),
    inside = station?.roomAt(deck, x, y),
    // On the gangway from their ship: as if at its end.
    step =
      station && !inside ? stationDoorstep(station, deck, [x, y]) : undefined,
    room =
      (station && liftRoom(station.plan, deck, [x, y])) ??
      (step ? station?.roomAt(deck, ...step) : inside),
    wing = station?.plan.wings.find(({ id }) => id === room?.wing);
  if (!station || !room || !wing) return undefined;
  const at = stationToWing(wing, step ?? [x, y]);
  const here: WayPlace = { wing: wing.id, deck, room: room.id, at };
  return { plan: station.plan, here };
}

/** The room a character stands in. */
export const stationRoomHere = (spot: StationSpot | undefined) =>
  spot && placeOf(spot)?.here.room;

/** The way from a spot to a room, for the lit line on the floor. */
export function stationWayTo(
  spot: StationSpot,
  room: string,
): StationGuide | undefined {
  const place = placeOf(spot);
  return place && stationGuide(waysOf(place.plan), place.here, room);
}

/** The next door, stair or lift on the way to a room, for the marker of a quest: straight at a far
 * room it would point through walls and away from the lit line. The distance is that of the whole way. */
export function stationNextStep(spot: StationSpot, room: string) {
  const way = stationWayTo(spot, room);
  const placed = hostedStation(spot.station);
  if (!way || !placed) return;
  for (const [i, leg] of way.legs.entries()) {
    const wing = placed.plan.wings.find(({ id }) => id === leg.wing),
      end = leg.points.at(-1);
    if (!wing || !end) return;
    // The near door of an airlock, not the far one on the other side of it.
    if (leg.lock) {
      const [x, y] = wingToStation(wing, leg.lock);
      return { x, y, deck: leg.deck, distance: way.distance };
    }
    // In the middle of a cabin: from the threshold its doors would not shut.
    const cabin =
        leg.link?.kind === "lift" &&
        placed.plan.links.find(({ id }) => id === leg.link!.id)?.rect,
      [x, y] = wingToStation(
        wing,
        cabin ? [(cabin[0] + cabin[2]) / 2, (cabin[1] + cabin[3]) / 2] : end,
      );
    // In a doorway the next one counts already, not before: from there it lies behind the wall.
    if (
      i < way.legs.length - 1 &&
      !leg.link &&
      Math.hypot(x - spot.x, y - spot.y) < DOORWAY_M
    )
      continue;
    return { x, y, deck: leg.deck, distance: way.distance };
  }
}
const DOORWAY_M = 1.2;

export function openStationMap(host: {
  spot: () => StationSpot | undefined;
  guiding: () => string | undefined;
  questPins?: () => readonly StationMapQuestPin[];
  guide: (room: string | undefined) => void;
  close: () => void;
  reducedMotion: () => boolean;
}) {
  // The last good place, for the frame between leaving and closing.
  const first = host.spot();
  let last = first && placeOf(first);
  if (!last) return undefined;
  return {
    display: createStationMap(
      () => {
        const spot = host.spot();
        last = (spot && placeOf(spot)) || last;
        return {
          ...last!,
          guiding: host.guiding(),
          questPins: host.questPins?.(),
        };
      },
      {
        guide: host.guide,
        close: host.close,
        reducedMotion: host.reducedMotion,
      },
    ),
    dispose() {},
  };
}
