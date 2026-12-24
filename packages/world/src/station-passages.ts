/**
 * Which doors and links are open on a station right now, and where a step ends.
 * Walking, shots and room visibility all ask here and nowhere else. The answers
 * come from the live door, lift and gate rows in `station-ways.ts`.
 */
import {
  CLOSED_PASSAGES,
  stationDeckId,
  withStationObstacles,
  type StationPassages,
} from "@sidereal/sim/station-structure";
import { factoryObstacles } from "./factory-floor-space";
import type { StationPlace, StationReadContext } from "./station-visit";
import { stationStructureOf } from "./station-visit";
import {
  berthPassages,
  withBerthPassages,
} from "@sidereal/sim/station-berth-floor";
import { berthedShips, openHatches } from "./station-berths";
import { deepShipsOf } from "./station-channels";
import { settleOnWays, stationWaysNow } from "./station-ways";

export function stationPassages(
  ctx: StationReadContext,
  stationId: string,
): StationPassages {
  const station = stationStructureOf(ctx, stationId);
  if (!station) return CLOSED_PASSAGES;
  const ways = withBerthPassages(
    stationWaysNow(ctx, stationId, station),
    // Collars and ships in the bays (docking lane).
    berthPassages(
      station.plan,
      berthedShips(ctx.db, stationId),
      openHatches(ctx.db, stationId),
      deepShipsOf(ctx, stationId, station.plan),
    ),
  );
  return withStationObstacles(ways, (deck) =>
    factoryObstacles(ctx, stationId, stationDeckId(stationId, deck)),
  );
}

/** Where a step ends: on another deck by a stair, or into a lift cabin. A pure
 * rule over the live state, so that the client predicts the same. */
export const settleOnStation = (
  ctx: StationReadContext,
  place: StationPlace,
  to: { x: number; y: number },
): { deck: number; z: number; linkId: string } => settleOnWays(ctx, place, to);
