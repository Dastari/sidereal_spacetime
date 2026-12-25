/**
 * Sitting on the furniture of a station (#490): the seat one can take from here
 * and how a sitter is drawn. The server checks every request again.
 */
import { actionText } from "@sidereal/canvas-ui/kit";
import {
  stationSeatPresentation,
  type SeatPresentation,
} from "@sidereal/render/crew/seat-presentation";
import {
  stationSeatsInReach,
  type StationSeat,
} from "@sidereal/sim/station-seats";
import {
  hostedStation,
  stationDeckId,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import type { StationSpot } from "./station-arena";

/** The words for a place on a piece of furniture, without its size class. */
export const seatLabel = (pose: "sit" | "lie", name: string) =>
  actionText(
    pose === "sit"
      ? // A desk or a mess table has its seats with it, an operating table is sat on.
        /^(?!operating).*(table|desk)\b(?! chair)/i.test(name)
        ? "Sit at"
        : "Sit on"
      : /bunk|pod/i.test(name)
        ? "Lie down in"
        : "Lie down on",
    name.replace(/ (XS|SM|MD|LG|XL)$/, ""),
  );

/**
 * The seat the character is in, where they are now. On a station there is no visit
 * to a ship's deck, so the row is compared with the station's deck: without it the
 * client walks off while the server keeps the sitter in place.
 */
export function ownSeat<
  Row extends { characterId: string; instanceId: string; deckId: string },
>(
  rows: Iterable<Row>,
  characterId: string | undefined,
  station: { stationId: string; deck: number } | undefined,
  ship: { instanceId: string; deckId: string } | undefined,
): Row | undefined {
  const here = station
    ? {
        instanceId: station.stationId,
        deckId: stationDeckId(station.stationId, station.deck),
      }
    : ship;
  if (!characterId || !here) return undefined;
  for (const row of rows)
    if (
      row.characterId === characterId &&
      row.instanceId === here.instanceId &&
      row.deckId === here.deckId
    )
      return row;
  return undefined;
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
