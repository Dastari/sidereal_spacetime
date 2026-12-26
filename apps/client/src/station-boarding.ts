/** What lies behind the hatch while a station's clamps hold the player's ship (#694): the station
 * for somebody aboard, their ship for somebody ashore. It is made ready before they walk through. */
import type { DbConnection } from "@sidereal/net";
import type { VesselAhead } from "@sidereal/render";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationHatches } from "@sidereal/sim/station-airlock";
import { berthDoorDeck, berthDoorstep } from "@sidereal/sim/station-doorstep";
import { berthHoldsShip, worldToStation } from "@sidereal/sim/station-docking";
import {
  hostedStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { activeCharacter } from "./character-roster";
import { hangarWayUp } from "./station-docking";

/** From here on a ship that is not there yet is loaded for somebody ashore (m). */
const NEAR_HATCH_M = 40;

export interface Boarding {
  /** Changes when `ahead` has to be given to the scene again. */
  key: string;
  /** Station files are wanted, though the ship may still be on its way in. */
  files: boolean;
  ahead?: NonNullable<VesselAhead>;
}
type Host = NonNullable<
  ReturnType<DbConnection["db"]["visibleStations"]["stationId"]["find"]>
>;
const stationAhead = (
  host: Host,
  station: CompiledStation,
  berthId: string,
  [x, y]: StationPoint,
) => ({
  key: JSON.stringify([host.stationId, host.revision.toString(), berthId]),
  ahead: {
    input: {
      station: {
        id: host.stationId,
        planId: host.planId,
        planRevision: host.planRevision,
        factionId: host.factionId,
      },
    },
    at: { deck: berthDoorDeck(station, berthId), x, y, heading: host.heading },
  },
});
/** The room behind the nearest hatch for somebody who floats in front of a station (#772). */
function floatingAhead(
  db: DbConnection["db"],
  characterId: string,
): Boarding | undefined {
  const body = [...db.ownEvaBody.iter()].find(
    (row) => row.characterId === characterId,
  );
  if (!body) return;
  let best: Boarding | undefined,
    least = NEAR_HATCH_M;
  for (const host of db.visibleStations.iter()) {
    const station = host.systemId === body.systemId && hostedStation(host);
    if (!station) continue;
    const at = worldToStation(host, [body.x, body.y]);
    for (const { id } of stationHatches(station.plan)) {
      const point = berthDoorstep(station, id),
        metres = point
          ? Math.hypot(point[0] - at[0], point[1] - at[1])
          : Infinity;
      if (!point || metres >= least) continue;
      least = metres;
      best = { files: true, ...stationAhead(host, station, id, point) };
    }
  }
  return best;
}
/** In front of the hatch behind which the ship of somebody ashore is docked, or of its stairs when they
 * stand beside it in its hangar. */
export function ownShipDoor(db: DbConnection["db"]) {
  const actor = activeCharacter(db),
    visit = [...db.ownStationVisit.iter()].find(
      (row) => row.characterId === actor?.id && row.stationId === actor.shipId,
    ),
    claim = visit && db.ownStationBerth.shipId.find(visit.returnShipId),
    host =
      claim &&
      claim.stationId === visit.stationId &&
      berthHoldsShip(claim.phase)
        ? db.visibleStations.stationId.find(claim.stationId)
        : undefined,
    station = host && hostedStation(host),
    point =
      station &&
      claim &&
      (hangarWayUp(db, claim.shipId) ?? berthDoorstep(station, claim.berthId));
  return point
    ? { deck: berthDoorDeck(station, claim!.berthId), x: point[0], y: point[1] }
    : undefined;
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
  const inside = floatingAhead(db, actor.id);
  if (inside) return inside;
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
    return { ...files, ...stationAhead(host, station, claim.berthId, point) };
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
