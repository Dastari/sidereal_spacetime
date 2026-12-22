/** The map kiosks of a plan station (#490): which one is in reach, the map it
 * shows and the way it lights on the floor. Only this player's client knows
 * the way; the server is never told. */
import { createStationMap } from "@sidereal/canvas-ui/station-map";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
  type StationGuide,
  type StationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import {
  hostedStation,
  stationFixtureSize,
  stationToWing,
} from "@sidereal/sim/station-structure";

/** Where the character stands on a station, as the client's rows say it. */
export interface StationSpot {
  station: { stationId: string; planId: string; planRevision: number };
  deck: number;
  x: number;
  y: number;
}
/** Metres from the edge of a kiosk where its map can be opened. */
const KIOSK_REACH_M = 1.6;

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

/** The map kiosk the character can use from here. */
export function mapKioskNear(spot: StationSpot) {
  const place = placeOf(spot);
  if (!place) return undefined;
  const { at, room } = place.here;
  return place.plan.fixtures.find((fixture) => {
    if (fixture.kind !== "map-kiosk" || fixture.room !== room) return false;
    const [w, d] = stationFixtureSize(fixture);
    return (
      Math.hypot(fixture.at[0] - at[0], fixture.at[1] - at[1]) <=
      Math.max(w, d) / 2 + KIOSK_REACH_M
    );
  });
}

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
        return { ...last!, guiding: host.guiding() };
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
