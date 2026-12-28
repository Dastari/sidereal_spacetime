/** The station that matters to the player now, from the accepted rows. */
import type { DbConnection } from "@sidereal/net";
import {
  stationOutlineDistance,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { pinnedStationPlan } from "@sidereal/sim/station-structure";
import { activeCharacter } from "./character-roster";

type Db = DbConnection["db"];
type Host = NonNullable<ReturnType<Db["visibleStations"]["stationId"]["find"]>>;
export const planOf = (host: Host) =>
  pinnedStationPlan(host.planId, host.planRevision)?.plan;

/** The ship the player is on, or came from, with the station that matters to it. */
export function around(db: Db) {
  const actor = activeCharacter(db);
  if (!actor?.connected) return;
  const visit = [...db.ownStationVisit.iter()].find(
    (row) => row.characterId === actor.id,
  );
  const shipId = visit?.returnShipId ?? actor.shipId;
  const claim = db.ownStationBerth.shipId.find(shipId);
  const motion = db.visibleShipMotion.shipId.find(shipId);
  let host: Host | undefined,
    rangeM = Infinity;
  const wanted = visit?.stationId ?? claim?.stationId;
  for (const row of db.visibleStations.iter()) {
    const plan = planOf(row);
    // The halves of a jump gate have no berths; `jump-gate.ts` shows them.
    if (!plan?.berths.length || (wanted && row.stationId !== wanted)) continue;
    const distance = motion
      ? stationOutlineDistance(plan, worldToStation(row, [motion.x, motion.y]))
      : 0;
    if (distance >= rangeM) continue;
    host = row;
    rangeM = distance;
  }
  const plan = host && planOf(host);
  return host && plan
    ? { actor, visit, shipId, claim, motion, host, plan, rangeM }
    : undefined;
}
