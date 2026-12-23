/** What lies behind the hatch while a station's clamps hold the player's ship (#694): the station
 * for somebody aboard, their ship for somebody ashore. It is made ready before they walk through. */
import type { DbConnection } from "@sidereal/net";
import type { VesselAhead } from "@sidereal/render";
import { berthDoorstep } from "@sidereal/sim/station-doorstep";
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import {
  hostedStation,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import { activeCharacter } from "./character-roster";

/** From here on a ship that is not there yet is loaded for somebody ashore (m). */
const NEAR_HATCH_M = 40;

export interface Boarding {
  /** Changes when `ahead` has to be given to the scene again. */
  key: string;
  /** Station files are wanted, though the ship may still be on its way in. */
  files: boolean;
  ahead?: NonNullable<VesselAhead>;
}
/** The inside of a ship as the player last saw it. */
export type ShipInside = NonNullable<
  NonNullable<VesselAhead>["input"]["construction"]
>;
/** `left`: the ship the player was aboard last. The server shows its inside to those aboard only. */
export function boardingAhead(
  db: DbConnection["db"],
  left?: ShipInside,
): Boarding | undefined {
  const actor = activeCharacter(db);
  if (!actor?.connected) return;
  const visit = [...db.ownStationVisit.iter()].find(
      (row) => row.characterId === actor.id && row.stationId === actor.shipId,
    ),
    shipId = visit?.returnShipId ?? actor.shipId,
    claim = db.ownStationBerth.shipId.find(shipId),
    host = claim && db.visibleStations.stationId.find(claim.stationId),
    station = host && hostedStation(host);
  if (!station || (visit && visit.stationId !== host.stationId)) return;
  const files = {
      files: claim.phase === "assigned" || berthHoldsShip(claim.phase),
    },
    point =
      berthHoldsShip(claim.phase) && berthDoorstep(station, claim.berthId);
  if (!point) return files.files ? { key: "files", ...files } : undefined;
  const [x, y] = point;
  if (!visit)
    return {
      key: JSON.stringify([
        host.stationId,
        host.revision.toString(),
        claim.berthId,
      ]),
      ...files,
      ahead: {
        input: {
          station: {
            id: host.stationId,
            planId: host.planId,
            planRevision: host.planRevision,
            factionId: host.factionId,
          },
        },
        at: {
          deck: stationDockDeck(station.plan),
          x,
          y,
          heading: host.heading,
        },
      },
    };
  if (left?.instanceId !== shipId) return { key: "files", ...files };
  const begin = Math.hypot(actor.localX - x, actor.localY - y) < NEAR_HATCH_M;
  return {
    key: JSON.stringify([shipId, String(left.furnishingRevision), begin]),
    ...files,
    ahead: {
      input: { construction: left, authoredFlightEffects: true },
      begin,
    },
  };
}
