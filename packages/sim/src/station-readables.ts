/** Where the things stand that can be read on a station (#1783), and from where one can read them. */
import { stationPieceRows } from "@sidereal/content/station-things";
import {
  STATION_READABLES,
  type StationReadable,
} from "@sidereal/content/station-readables";
import { wingToStation, type CompiledStation } from "./station-structure";

export interface ReadablePlace {
  readable: StationReadable;
  room: string;
  deck: number;
  x: number;
  y: number;
}
/** From the body to the middle of the thing. */
export const READ_REACH_M = 2.4;

const places = new WeakMap<
  CompiledStation,
  ReadonlyMap<string, ReadablePlace>
>();
/** By the id of the piece. */
export function readablePlaces(station: CompiledStation) {
  let found = places.get(station);
  if (!found) {
    const list = new Map<string, ReadablePlace>();
    for (const readable of STATION_READABLES) {
      if (readable.planId !== station.plan.id) continue;
      const roomId = readable.piece.split("/")[0]!,
        room = station.plan.rooms.find((r) => r.id === roomId),
        wing = station.plan.wings.find((w) => w.id === room?.wing),
        piece = stationPieceRows(station.furnish, roomId).find(
          ({ id }) => id === readable.piece,
        );
      if (!room || !wing || !piece) continue;
      const [x, y] = wingToStation(wing, [piece.row[1], piece.row[2]]);
      list.set(readable.piece, {
        ...{ readable, room: room.id, deck: room.deck, x, y },
      });
    }
    places.set(station, (found = list));
  }
  return found;
}
export const canReadAt = (
  place: ReadablePlace,
  at: { deck: number; room?: string; x: number; y: number },
) =>
  at.deck === place.deck &&
  at.room === place.room &&
  Math.hypot(at.x - place.x, at.y - place.y) <= READ_REACH_M;
