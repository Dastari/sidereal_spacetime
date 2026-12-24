/** The map kiosks of a plan station (#490): the map one
 * shows and the way it lights on the floor. Only this player's client knows
 * the way; the server is never told. */
import type { StationSpot } from "./station-arena";
import {
  createStationMap,
  type StationMapQuestPin,
} from "@sidereal/canvas-ui/station-map";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
  type StationGuide,
  type StationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { hostedStation, stationToWing } from "@sidereal/sim/station-structure";

/** Metres from the edge of a kiosk where its map can be opened. */
export const KIOSK_REACH_M = 1.6;

const known = new WeakMap<StationPlan, StationWays>();
function waysOf(plan: StationPlan) {
  let ways = known.get(plan);
  if (!ways) known.set(plan, (ways = stationWays(plan)));
  return ways;
}
function placeOf({ station: row, deck, x, y }: StationSpot) {
  const station = hostedStation(row),
    room = station?.roomAt(deck, x, y),
    wing = station?.plan.wings.find(({ id }) => id === room?.wing);
  if (!station || !room || !wing) return undefined;
  const at = stationToWing(wing, [x, y]);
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
