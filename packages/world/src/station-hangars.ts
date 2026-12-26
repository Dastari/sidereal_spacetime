/**
 * Whose hangar is it (landing pads)? Below a pad is one room that each ship has for itself. Who walks
 * through the inner door of its lock is from then on in the hangar of their own ship, or of one whose
 * owner let them in: `hangarId` of their visit. Nobody else learns of them there (`stationPeople`).
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type { StationPlan } from "@sidereal/content/station-plan";
import type world from "./index";
import { inOwnHangar, padAbove } from "@sidereal/sim/station-pad";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import type { BerthClaim } from "./station-berths";
import { stationStructureFor } from "./station-plans";

type Schema = InferSchema<typeof world>;
type Db = ViewCtx<Schema>["db"];
export type HangarContext = {
  db: Pick<Db, "character"> &
    Partial<
      Pick<Db, "stationBerthClaim" | "stationVisit" | "ship" | "hangarGuest">
    >;
};
export interface OpenHangar {
  claim: BerthClaim;
  mine: boolean;
}
export const guestKey = (shipId: string, characterId: string) =>
  `${shipId}/${characterId}`;

/** The pad above a place, when that place is in a hangar that each ship has for itself. */
export const padUnder = (
  station: CompiledStation,
  at: { deck: number; x: number; y: number },
) => padAbove(station.plan, station.roomAt(at.deck, at.x, at.y)?.id)?.id;
/** This deck has hangars that each ship has for itself. */
export const isHangarDeck = (plan: StationPlan, deck: number) =>
  plan.rooms.some((room) => room.deck === deck && padAbove(plan, room.id));

/**
 * The hangars somebody may go into now, the one they come into first: what they chose at the lock,
 * else of the ship they came with, else of another ship of theirs, else where they were let in.
 */
export function hangarsOf(
  { db }: HangarContext,
  characterId: string,
  stationId: string,
  /** Any pad of the station when left out. */
  padId?: string,
): OpenHangar[] {
  const body = db.character.id.find(characterId);
  if (!body) return [];
  const came = db.stationVisit?.characterId.find(characterId)?.returnShipId;
  let chosen: Map<string, bigint> | undefined;
  const found: OpenHangar[] = [];
  for (const claim of db.stationBerthClaim?.by_station.filter(stationId) ??
    []) {
    if (
      !inOwnHangar(claim.kind, claim.phase) ||
      (padId && claim.berthId !== padId)
    )
      continue;
    chosen ??= new Map(
      [...(db.hangarGuest?.by_character.filter(characterId) ?? [])].map(
        (row) => [row.shipId, row.chosenMicros],
      ),
    );
    const mine = !!db.ship?.id.find(claim.shipId)?.owner.isEqual(body.owner);
    if (mine || chosen.has(claim.shipId)) found.push({ claim, mine });
  }
  const when = ({ claim }: OpenHangar) => chosen?.get(claim.shipId) ?? 0n,
    rank = ({ claim, mine }: OpenHangar) =>
      claim.shipId === came && mine ? 0 : mine ? 1 : 2;
  return found.sort((a, b) =>
    when(a) !== when(b)
      ? when(a) > when(b)
        ? -1
        : 1
      : rank(a) - rank(b) || (a.claim.shipId < b.claim.shipId ? -1 : 1),
  );
}
/** The ship whose hangar somebody comes into under this pad. "" when there is none for them, and then
 * the door stays shut. */
export const hangarOf = (
  ctx: HangarContext,
  characterId: string,
  stationId: string,
  padId?: string,
): string =>
  hangarsOf(ctx, characterId, stationId, padId)[0]?.claim.shipId ?? "";

/** One hangar for each pad: where the lock under it leads them. */
export function hangarsEntered(open: readonly OpenHangar[]) {
  const byPad = new Map<string, string>();
  for (const { claim } of open)
    if (!byPad.has(claim.berthId)) byPad.set(claim.berthId, claim.shipId);
  return byPad;
}
/**
 * On a hangar deck: the ships in the hangars that this person is in or would come into through the lock.
 * They are not in space, so nothing else names them, and nobody else is told.
 */
export function shipsInHangarsOf(database: object, characterId: string) {
  const db = database as HangarContext["db"] &
      Partial<Pick<Db, "stationPlanHost">>,
    visit = db.stationVisit?.characterId.find(characterId),
    host = visit && db.stationPlanHost?.stationId.find(visit.stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  if (!plan || !isHangarDeck(plan, visit.deck)) return [];
  const ships = new Set(
    hangarsEntered(hangarsOf({ db }, characterId, visit.stationId)).values(),
  );
  if (visit.hangarId) ships.add(visit.hangarId);
  return [...ships];
}
/** Nobody has a pass to the hangar of a ship that is not there. */
export function endHangarPasses(
  { db }: { db: ReducerCtx<Schema>["db"] },
  shipId: string,
) {
  for (const { id } of [...(db.hangarGuest?.by_ship.filter(shipId) ?? [])])
    db.hangarGuest.id.delete(id);
}
