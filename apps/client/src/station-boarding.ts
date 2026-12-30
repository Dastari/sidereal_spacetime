/** What lies behind the hatch while a station's clamps hold the player's ship (#694): the station
 * for somebody aboard, their ship for somebody ashore. It is made ready before they walk through. */
import type { DbConnection } from "@sidereal/net";
import { constructionInstances } from "@sidereal/net/visited-ship";
import type { VesselAhead } from "@sidereal/render";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationHatches } from "@sidereal/sim/station-airlock";
import { berthDoorDeck, berthDoorstep } from "@sidereal/sim/station-doorstep";
import { berthHoldsShip, worldToStation } from "@sidereal/sim/station-docking";
import {
  hostedStation,
  type CompiledStation,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";
import { activeCharacter } from "./character-roster";
import { hangarWayUp } from "./station-docking";

/** From here on a ship that is not there yet is loaded for somebody ashore (m). */
const NEAR_HATCH_M = 70;

export interface Boarding {
  /** Changes when `ahead` has to be given to the scene again. */
  key: string;
  /** The files of this station are wanted, though the ship may still be on its way in. */
  files?: StationPlanRef;
  ahead?: NonNullable<VesselAhead>;
}
type Host = NonNullable<
  ReturnType<DbConnection["db"]["visibleStations"]["stationId"]["find"]>
>;
const planRef = ({
  stationId,
  planId,
  planRevision,
}: Host): StationPlanRef => ({
  stationId,
  planId,
  planRevision,
});
const stationAhead = (
  host: Host,
  station: CompiledStation,
  berthId: string,
  [x, y]: StationPoint,
) => ({
  key: JSON.stringify([
    host.stationId,
    host.revision.toString(),
    host.paint,
    berthId,
  ]),
  ahead: {
    input: {
      station: {
        id: host.stationId,
        planId: host.planId,
        planRevision: host.planRevision,
        factionId: host.paint ?? host.factionId,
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
      best = {
        files: planRef(host),
        ...stationAhead(host, station, id, point),
      };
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
/** From here on the rooms of a station of a player are loaded, for somebody on their way to its lock (m). */
const NEAR_LOCK_M = 90;
/** So far away they are dropped again (m). */
const LEFT_LOCK_M = 400;
function insideOf(
  row: ReturnType<typeof constructionInstances>[number] | undefined,
): ShipInside | undefined {
  return (
    row && {
      instanceId: row.id,
      documentJson: row.documentJson,
      furnishingsJson: row.furnishingsJson,
      furnishingRevision: row.furnishingRevision,
      deckId: row.spawnDeckId,
    }
  );
}
/** The vessel at the other end of the collar. On the way to a player's station it is loaded before the
 * collars close, because both hatches open with them. */
function collarAhead(
  db: DbConnection["db"],
  shipId: string,
  seen: ReadonlyMap<string, ShipInside>,
): Boarding | undefined {
  const metres = new Map<string, number>();
  for (const table of [db.ownShipDockingLinks, db.visibleShipDockingLinks])
    for (const { shipAId, shipBId, state } of table?.iter() ?? [])
      if (state === "docked" && (shipAId === shipId || shipBId === shipId))
        metres.set(shipAId === shipId ? shipBId : shipAId, 0);
  const ship = metres.size
    ? undefined
    : db.visibleShipMotion?.shipId.find(shipId);
  if (ship)
    for (const station of db.visibleOwnStations?.iter() ?? [])
      if (station.systemId === ship.systemId && station.shipId !== shipId)
        metres.set(
          station.shipId,
          Math.hypot(station.x - ship.x, station.y - ship.y),
        );
  // One's own first. Of a vessel that the player may not enter the server says nothing.
  const [next] = [...metres]
    .filter(([, far]) => far < LEFT_LOCK_M)
    .flatMap(([id, far]) => {
      const inside =
        insideOf(constructionInstances(db).find((row) => row.id === id)) ??
        seen.get(id);
      return inside
        ? [{ inside, far, other: Number(!db.ownShips?.id.find(id)) }]
        : [];
    })
    .sort((a, b) => a.other - b.other || a.far - b.far);
  if (!next) return;
  const { inside, far } = next,
    begin = far < NEAR_LOCK_M;
  return {
    key: JSON.stringify([
      inside.instanceId,
      String(inside.furnishingRevision),
      inside.documentJson.length,
      begin,
    ]),
    ahead: {
      input: { construction: inside, authoredFlightEffects: true },
      begin,
    },
  };
}
/** A guest learns what stands in the first room as they step in. The vessel that was made ready does not
 * know it yet: it is shown at once, and the room is filled in after that. */
export const asPrepared = <T extends ShipInside>(
  inside: T,
  prepared: ShipInside | undefined,
): T =>
  prepared?.instanceId === inside.instanceId &&
  prepared.deckId === inside.deckId
    ? {
        ...inside,
        documentJson: prepared.documentJson,
        furnishingsJson: prepared.furnishingsJson,
        furnishingRevision: prepared.furnishingRevision,
      }
    : inside;
/** `left`: the ship the player was aboard last. Of their own ship at the berth the server tells the
 * inside, of the ship of somebody else only to those aboard. */
export function boardingAhead(
  db: DbConnection["db"],
  left?: ShipInside,
  /** Vessels the player was aboard of, by id. */
  seen: ReadonlyMap<string, ShipInside> = new Map(),
): Boarding | undefined {
  const actor = activeCharacter(db);
  if (!actor?.connected) return;
  const inside = floatingAhead(db, actor.id);
  if (inside) return inside;
  const collar = collarAhead(db, actor.shipId, seen);
  if (collar) return collar;
  const visit = [...db.ownStationVisit.iter()].find(
      (row) => row.characterId === actor.id && row.stationId === actor.shipId,
    ),
    shipId = visit?.returnShipId ?? actor.shipId,
    claim = db.ownStationBerth.shipId.find(shipId),
    host = claim && db.visibleStations.stationId.find(claim.stationId),
    station = host && hostedStation(host);
  if (!station || (visit && visit.stationId !== host.stationId)) return;
  const files = {
      files:
        claim.phase === "assigned" || berthHoldsShip(claim.phase)
          ? planRef(host)
          : undefined,
    },
    point =
      berthHoldsShip(claim.phase) && berthDoorstep(station, claim.berthId);
  if (!point) return files.files ? { key: "files", ...files } : undefined;
  const [x, y] = point;
  if (!visit)
    return { ...files, ...stationAhead(host, station, claim.berthId, point) };
  // Cached visits can warm a deck but never grant a look inside from the collar.
  const row = constructionInstances(db).find(({ id }) => id === shipId);
  const disclosed = insideOf(row);
  const entryDoor =
    disclosed && claim.phase === "docked" && db.ownShips?.id.find(shipId)
      ? claim.entryId
      : undefined;
  const ship =
    disclosed ??
    seen.get(shipId) ??
    (left?.instanceId === shipId ? left : undefined);
  if (!ship) return { key: "files", ...files };
  const begin = Math.hypot(actor.localX - x, actor.localY - y) < NEAR_HATCH_M;
  return {
    key: JSON.stringify([
      shipId,
      String(ship.furnishingRevision),
      // A refit at the yard while they are ashore.
      row ? String(row.revision) : ship.documentJson.length,
      entryDoor,
      begin,
    ]),
    ...files,
    ahead: {
      input: { construction: ship, authoredFlightEffects: true },
      ...(entryDoor && begin && { entryDoor }),
      begin,
    },
  };
}
