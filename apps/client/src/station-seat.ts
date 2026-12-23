/**
 * Sitting on the furniture of a station (#490): the seat one can take from here
 * and how a sitter is drawn. The server checks every request again.
 */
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

export interface StationSeatAction {
  objectId: string;
  label: string;
  /** The other way to use the same piece: to sit on a bed, to lie on a couch. */
  other?: StationSeatAction;
}
/** What the key prompt says for a place on a piece of furniture. */
export const seatLabel = (pose: "sit" | "lie", name: string) =>
  `${pose === "sit" ? "Sit" : "Lie down"} ${pose === "lie" && /bunk|pod/i.test(name) ? "in" : "on"} ${name.toLowerCase()}`;
/** The edge of a ship's bed is a place of its own beside the bed, `<bed>:edge-1`. */
const bedOf = (placementId: string) => placementId.replace(/:edge-\d+$/, "");
/** The pose of a place in a ship: beds are lain in, their edges and all else sat on. */
export const shipSeatPose = (row: { placementId: string; assetId: string }) =>
  /bunk|bed/i.test(row.assetId) && bedOf(row.placementId) === row.placementId
    ? "lie"
    : "sit";
/**
 * Of the free places in reach, nearest first: the bed itself when the nearest
 * is only its edge, and the other way to use that bed.
 */
export function shipSeatChoice<
  Row extends { kind: string; placementId: string; assetId: string },
>(first: Row | undefined, free: readonly Row[]) {
  if (first?.kind !== "seat") return { first, other: undefined };
  const bed = bedOf(first.placementId),
    main = free.find((row) => row.placementId === bed) ?? first;
  return {
    first: main,
    other: free.find(
      (row) =>
        row !== main &&
        row.placementId.startsWith(bed + ":edge-") &&
        shipSeatPose(main) === "lie",
    ),
  };
}
/**
 * The nearest free piece to sit or lie on: first what it is made for, then the
 * other way when that is free too. A place with a body on it is taken.
 */
export function stationSeatAction(
  here: StationSpot | undefined,
  others: Iterable<{ localX: number; localY: number }>,
): StationSeatAction | undefined {
  const station = here && hostedStation(here.station);
  if (!here || !station) return undefined;
  const bodies = [...others];
  const free = stationSeatsInReach(station, here, ({ x, y }) =>
    bodies.some((b) => Math.hypot(b.localX - x, b.localY - y) < 0.05),
  );
  const places = free.filter(({ piece }) => piece === free[0]!.piece),
    first = places.find(({ main }) => main) ?? places[0],
    other = places.find(({ spec }) => spec.pose !== first!.spec.pose);
  const action = ({ id, spec }: StationSeat): StationSeatAction => ({
    objectId: `${here.station.stationId}/seat/${id}`,
    label: seatLabel(spec.pose, spec.name),
  });
  return first && { ...action(first), ...(other && { other: action(other) }) };
}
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
