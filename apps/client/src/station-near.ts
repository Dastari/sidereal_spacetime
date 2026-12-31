/** The station that matters to the player now, from the accepted rows. */
import type { DbConnection } from "@sidereal/net";
import {
  stationOutlineDistance,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { planOf } from "./station-plan";
import { activeCharacter } from "./character-roster";

type Db = DbConnection["db"];
type Host = NonNullable<ReturnType<Db["visibleStations"]["stationId"]["find"]>>;
export { planOf };

/** The ship the player is on, or came from, with the station that matters to it. */
export function around(db: Db, forView = false) {
  const actor = activeCharacter(db);
  if (!actor?.connected) return;
  let visit:
    | (ReturnType<Db["ownStationVisit"]["iter"]> extends Iterable<infer T>
        ? T
        : never)
    | undefined;
  for (const row of db.ownStationVisit.iter()) {
    if (row.characterId === actor.id) {
      visit = row;
      break;
    }
  }
  const shipId = visit?.returnShipId ?? actor.shipId;
  // The view through a suit visor follows the suit. A distant ship's
  // reservation must never choose or open a private hangar in this view.
  let body:
    | (ReturnType<Db["ownEvaBody"]["iter"]> extends Iterable<infer T>
        ? T
        : never)
    | undefined;
  if (forView && db.ownEvaBody) {
    for (const b of db.ownEvaBody.iter()) {
      if (b.characterId === actor.id) {
        body = b;
        break;
      }
    }
  }
  const claim = body ? undefined : db.ownStationBerth.shipId.find(shipId);
  const motion = db.visibleShipMotion.shipId.find(shipId);
  const from = body || motion;
  let host: Host | undefined,
    plan: ReturnType<typeof planOf>,
    rangeM = Infinity;
  const wanted = visit?.stationId ?? claim?.stationId;
  if (wanted) {
    const row = db.visibleStations.stationId.find(wanted);
    const p = row && planOf(row);
    if (row && p?.berths.length && (!body || row.systemId === body.systemId)) {
      host = row;
      plan = p;
      rangeM = from
        ? stationOutlineDistance(p, worldToStation(row, [from.x, from.y]))
        : 0;
    }
  } else {
    for (const row of db.visibleStations.iter()) {
      const p = planOf(row);
      // The halves of a jump gate have no berths; `jump-gate.ts` shows them.
      if (!p?.berths.length) continue;
      if (body && row.systemId !== body.systemId) continue;
      const distance = from
        ? stationOutlineDistance(p, worldToStation(row, [from.x, from.y]))
        : 0;
      if (distance >= rangeM) continue;
      host = row;
      plan = p;
      rangeM = distance;
    }
  }
  return host && plan
    ? { actor, visit, shipId, claim, motion, host, plan, rangeM }
    : undefined;
}
