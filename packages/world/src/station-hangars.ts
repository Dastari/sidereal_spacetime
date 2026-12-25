/**
 * Whose hangar is it (landing pads)? Below a pad is one room that each ship has for itself. Who walks
 * through the inner door of its lock is from then on in the hangar of their own ship: `hangarId` of
 * their visit. Nobody else learns of them there (`stationPeople`).
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { inOwnHangar, padAbove } from "@sidereal/sim/station-pad";
import type { CompiledStation } from "@sidereal/sim/station-structure";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
type HangarContext = {
  db: Pick<Db, "character"> &
    Partial<Pick<Db, "stationBerthClaim" | "stationVisit" | "ship">>;
};

/** The pad above a place, when that place is in a hangar that each ship has for itself. */
export const padUnder = (
  station: CompiledStation,
  at: { deck: number; x: number; y: number },
) => padAbove(station.plan, station.roomAt(at.deck, at.x, at.y)?.id)?.id;

/** The ship whose hangar somebody comes into under this pad: the one they came with, else another of
 * their own that is down there. "" when they have none, and then the door stays shut. */
export function hangarOf(
  { db }: HangarContext,
  characterId: string,
  stationId: string,
  /** Any pad of the station when left out. */
  padId?: string,
): string {
  const body = db.character.id.find(characterId);
  if (!body) return "";
  const came = db.stationVisit?.characterId.find(characterId)?.returnShipId;
  let first = "";
  for (const claim of db.stationBerthClaim?.by_station.filter(stationId) ??
    []) {
    if (
      !inOwnHangar(claim.kind, claim.phase) ||
      (padId && claim.berthId !== padId) ||
      !db.ship?.id.find(claim.shipId)?.owner.isEqual(body.owner)
    )
      continue;
    if (claim.shipId === came) return came;
    if (!first || claim.shipId < first) first = claim.shipId;
  }
  return first;
}
/** The pad under which their ship is, for the door of the lock. */
export function padOfWalker(
  ctx: HangarContext,
  characterId: string,
  stationId: string,
): string | undefined {
  const ship = hangarOf(ctx, characterId, stationId);
  return ship
    ? ctx.db.stationBerthClaim?.shipId.find(ship)?.berthId
    : undefined;
}
