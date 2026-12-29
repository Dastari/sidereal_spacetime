import { openGaps } from "./surface-damage-tables";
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
import { padStairs, padStand } from "@sidereal/sim/station-pad";
import { berthedShips, openHatches } from "./station-berths";
import { settleOnWays, stationWaysNow } from "./station-ways";

export function stationPassages(
  ctx: StationReadContext,
  stationId: string,
  /** The own hangar of a ship, for who is in it: the ship and its stairs stand there. */
  hangarId = "",
): StationPassages {
  const station = stationStructureOf(ctx, stationId);
  if (!station) return CLOSED_PASSAGES;
  const ways = withBerthPassages(
    stationWaysNow(ctx, stationId, station),
    // Collars, and the ship in this hangar (docking lane).
    berthPassages(
      station.plan,
      berthedShips(ctx.db, stationId, hangarId),
      openHatches(ctx.db, stationId),
    ),
  );
  const broken = hangarId ? [] : openGaps(ctx.db, stationId);
  const passages = broken.length
    ? {
        ...ways,
        doors: new Set([...ways.doors, ...broken.map((g) => g.edgeId)]),
      }
    : ways;
  return withStationObstacles(passages, (deck) =>
    factoryObstacles(ctx, stationId, stationDeckId(stationId, deck, hangarId)),
  );
}

/** Where a step ends: on another deck by a stair, or into a lift cabin. A pure
 * rule over the live state, so that the client predicts the same. */
export const settleOnStation = (
  ctx: StationReadContext,
  place: StationPlace,
  to: { x: number; y: number },
): { deck: number; z: number; linkId: string } => {
  const next = settleOnWays(ctx, place, to);
  return place.hangarId
    ? { ...next, z: next.z + hangarStairM(ctx, place, [to.x, to.y]) }
    : next;
};
/** Height over the floor of a ship's own hangar at a point: that of its stairs. */
export function hangarStairM(
  ctx: StationReadContext,
  { stationId, hangarId }: Pick<StationPlace, "stationId" | "hangarId">,
  at: readonly [number, number],
) {
  const ship = berthedShips(ctx.db, stationId, hangarId).find(
      ({ shipId, kind }) => shipId === hangarId && kind === "pad",
    ),
    door =
      ship?.open && ship.model.entries.find(({ id }) => id === ship.entryId);
  return door
    ? padStairs(ship.pose, door, padStand(ship.model)).heightM(at)
    : 0;
}
