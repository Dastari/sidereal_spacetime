/** The place just inside a berth's hatch: where people from the ship there come in (#694). */
import type { StationPoint } from "@sidereal/content/station-plan";
import { berthFrame } from "./station-docking";
import {
  stationDockDeck,
  wingToStation,
  type CompiledStation,
} from "./station-structure";

/** A docked ship is at most this far from its hatch, metres. */
const TUBE_M = 20;
/** How far inside a hatch the player is thought to stand. */
const HATCH_STEP_M = 1.5;

/** The deck people come in on from a ship at this berth. */
export const berthDoorDeck = (station: CompiledStation, berthId: string) => {
  const hangar = station.plan.berths.find(({ id }) => id === berthId)?.hangar;
  return (
    station.plan.rooms.find(({ id }) => id === hangar)?.deck ??
    stationDockDeck(station.plan)
  );
};
/** Just inside a berth, where somebody from the ship there comes in. */
export function berthDoorstep(
  station: CompiledStation,
  berthId: string,
): StationPoint | undefined {
  const berth = station.plan.berths.find(({ id }) => id === berthId);
  if (!berth) return;
  if (berth.hangar) {
    // Beside the ship in its own hangar, on the side of the lock.
    const door = station.plan.doors.find(({ a }) => a === berth.hangar),
      room = station.plan.rooms.find(({ id }) => id === berth.hangar),
      wing = station.plan.wings.find(({ id }) => id === room?.wing);
    if (!door || !room || !wing) return;
    // The wall runs along `axis`; the hangar is on the side of its middle.
    const across = door.axis === "x" ? 1 : 0,
      middle = (room.rect[across]! + room.rect[across + 2]!) / 2,
      at: [number, number] = [door.at[0], door.at[1]];
    at[across] += Math.sign(middle - at[across]!) * HATCH_STEP_M;
    return wingToStation(wing, at);
  }
  const { at, out } = berthFrame(station.plan, berth),
    deck = stationDockDeck(station.plan);
  // A place in a bay is in its room already.
  return [HATCH_STEP_M, 0]
    .map((step): StationPoint => [at[0] - out[0] * step, at[1] - out[1] * step])
    .find((point) => station.roomAt(deck, ...point)?.id === berth.room);
}
/** For somebody in no room, on the way between a ship and its hatch. */
export function stationDoorstep(
  station: CompiledStation,
  deck: number,
  player: StationPoint,
): StationPoint | undefined {
  if (deck !== stationDockDeck(station.plan)) return;
  let best: StationPoint | undefined,
    least = TUBE_M;
  for (const { id, hangar } of station.plan.berths) {
    if (hangar) continue;
    const point = berthDoorstep(station, id),
      metres = point
        ? Math.hypot(point[0] - player[0], point[1] - player[1])
        : Infinity;
    if (metres < least) [best, least] = [point, metres];
  }
  return best;
}
