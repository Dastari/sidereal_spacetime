/**
 * Sitting on the furniture of a station (#490): the seat one can take from here
 * and how a sitter is drawn. The server checks every request again.
 */
import {
  stationSeatPresentation,
  type SeatPresentation,
} from "@sidereal/render/crew/seat-presentation";
import { stationSeatsInReach } from "@sidereal/sim/station-seats";
import {
  hostedStation,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";

export interface StationSeatAction {
  objectId: string;
  label: string;
}
/** The nearest free seat or bed. A place with a body on it is taken. */
export function stationSeatAction(
  here: StationSpot | undefined,
  others: Iterable<{ localX: number; localY: number }>,
): StationSeatAction | undefined {
  const station = here && hostedStation(here.station);
  if (!here || !station) return undefined;
  const bodies = [...others];
  const [seat] = stationSeatsInReach(station, here, ({ x, y }) =>
    bodies.some((b) => Math.hypot(b.localX - x, b.localY - y) < 0.05),
  );
  return (
    seat && {
      objectId: `${here.station.stationId}/seat/${seat.id}`,
      label:
        seat.spec.pose === "lie"
          ? `Lie down in ${seat.spec.name.toLowerCase()}`
          : `Sit on ${seat.spec.name.toLowerCase()}`,
    }
  );
}
/** The seat under somebody who sits on a station, from the height of their deck. */
export function seatOnStation(
  row: StationSpot["station"] | undefined,
  elevationM: number,
  x: number,
  y: number,
): SeatPresentation | undefined {
  const station = row && hostedStation(row);
  if (!station) return undefined;
  const { plan } = station,
    deck = stationDockDeck(plan) + Math.round(elevationM / plan.deckPitchM);
  return stationSeatPresentation(station, deck, x, y);
}
