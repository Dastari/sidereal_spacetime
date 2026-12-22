/**
 * Which doors and links are open on a station right now. THE HOOK FOR THE WAYS
 * LANE: replace the body of `stationPassages` with a read of the live door and
 * lift rows. Walking, shots and room visibility all ask here and nowhere else.
 */
import type { StationPassages } from "@sidereal/sim/station-structure";
import { doorsNearPeople } from "@sidereal/sim/station-walk";
import { stationPowered } from "./station-hooks";
import type { StationPlace, StationReadContext } from "./station-visit";
import { stationStructureOf, stationPeople } from "./station-visit";
import {
  berthPassages,
  withBerthPassages,
} from "@sidereal/sim/station-berth-floor";
import { berthedShips } from "./station-berths";

/** Until doors have live state, a door stands open while somebody is at it. */
export function stationPassages(
  ctx: StationReadContext,
  stationId: string,
): StationPassages {
  const station = stationStructureOf(ctx, stationId);
  if (!station) return { doors: new Set() };
  // A door without power stays shut.
  const near = doorsNearPeople(station, stationPeople(ctx, stationId));
  return withBerthPassages(
    {
      doors: new Set(
        [...near].filter((id) =>
          stationPowered(ctx, stationId, { kind: "door", id }),
        ),
      ),
    },
    // Collars and ships in the bays (docking lane).
    berthPassages(station.plan, berthedShips(ctx.db, stationId)),
  );
}

/** Where a step ends: on another deck by a stair, or into a lift cabin. Must be
 * a pure rule over the live state, so that the client predicts the same. */
export function settleOnStation(
  _ctx: StationReadContext,
  place: StationPlace,
  _to: { x: number; y: number },
): { deck: number; z: number; linkId: string } {
  const { deck, z, linkId } = place.visit;
  return { deck, z, linkId };
}
