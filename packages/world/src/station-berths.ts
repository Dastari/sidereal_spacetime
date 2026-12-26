/**
 * Who has which berth of a station (issue #490), read from the private claim rows. Reads only: walking,
 * views, flight and door rules ask here. `station-docking.ts` changes the rows.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  berthHoldsShip,
  shipDockProfile,
  withWorkingDoors,
  type BerthTraffic,
  type ShipDockProfile,
} from "@sidereal/sim/station-docking";
import {
  BERTH_DOOR_HALF_M,
  stationToShip,
  type BerthedShip,
} from "@sidereal/sim/station-berth-floor";
import { inOwnHangar } from "@sidereal/sim/station-pad";
import { EVA } from "@sidereal/sim/eva";
import {
  openExteriorDoors,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import { stationPeople } from "./station-visit";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
export type BerthClaim = NonNullable<
  ReturnType<Db["stationBerthClaim"]["shipId"]["find"]>
>;
/** Tables may be missing in the small databases of older tests. */
type ClaimDb = Partial<Pick<Db, "stationBerthClaim">>;

export const berthClaimOf = (db: ClaimDb, shipId: string) =>
  db.stationBerthClaim?.shipId?.find(shipId) ?? undefined;

/** The place in `berthKey` of a ship that is down in its own hangar. */
export const belowKey = (shipId: string) => `below/${shipId}`;
/** Nobody else gets the pad above a ship that is down: it is still on its way up again without the
 * ship, or the ship is next to leave by it. Otherwise that pad is free. */
export const keepsPad = (
  claim: Pick<BerthClaim, "kind" | "phase" | "shipId" | "berthKey">,
) =>
  inOwnHangar(claim.kind, claim.phase) &&
  (claim.phase === "releasing" || claim.berthKey !== belowKey(claim.shipId));

/** The station holds this ship: no helm, no thrust, no supercruise. */
export function isShipClamped(db: ClaimDb, shipId: string): boolean {
  const claim = berthClaimOf(db, shipId);
  return !!claim && berthHoldsShip(claim.phase);
}

/** This open door leads into a station's air: the collar is on it, or the ship stands in a bay. At the
 * lock of a station that a player owns that is so for both of them. */
export function openToStationAir(
  db: ClaimDb & Partial<Pick<Db, "shipDockingLink" | "ownStation">>,
  shipId: string,
  entryId: string,
): boolean {
  const collar = `${shipId}/${entryId}`,
    link =
      db.shipDockingLink?.collarAKey?.find(collar) ??
      db.shipDockingLink?.collarBKey?.find(collar);
  // The station is always the first of a link.
  if (link?.state === "docked" && db.ownStation?.shipId.find(link.shipAId))
    return true;
  const claim = berthClaimOf(db, shipId);
  return (
    !!claim &&
    claim.kind !== "cargo" &&
    (claim.phase === "docked" || claim.phase === "releasing") &&
    (claim.kind === "bay" || claim.kind === "pad" || claim.entryId === entryId)
  );
}

export function berthTraffic(
  db: Pick<Db, "stationBerthClaim" | "stationBerthState"> &
    Partial<Pick<Db, "stationDeliveryShip">>,
  stationId: string,
  exceptShipId = "",
): BerthTraffic {
  const taken = new Set<string>(),
    closed = new Set<string>();
  for (const claim of db.stationBerthClaim.by_station.filter(stationId))
    if (
      claim.berthId &&
      claim.shipId !== exceptShipId &&
      (!inOwnHangar(claim.kind, claim.phase) || keepsPad(claim))
    )
      taken.add(claim.berthId);
  for (const { berthId } of db.stationDeliveryShip?.by_station.filter(
    stationId,
  ) ?? [])
    if (berthId) taken.add(berthId);
  for (const row of db.stationBerthState.by_station.filter(stationId))
    if (row.closed) closed.add(row.berthId);
  return { taken, closed };
}

/** The ship's hull and the outer doors that can really be opened. */
export function shipDockingProfile(
  binding: ShipPrefabBinding,
): ShipDockProfile {
  const doors = new Set(binding.logic?.doors.map(({ doorId }) => doorId));
  return withWorkingDoors(
    shipDockProfile(binding.eva, binding.doc.sizeClass),
    (id) => doors.has(id),
  );
}

/** The held ships of a station that people can walk to, for `berthPassages` and `berthBoarding`. A ship
 * in its own hangar is there only for who is in that hangar. */
export function berthedShips(
  tables: ClaimDb &
    Partial<Pick<Db, "constructionInstance" | "shipLogicState">>,
  stationId: string,
  hangarId = "",
): BerthedShip[] {
  const ships: BerthedShip[] = [];
  const { constructionInstance, shipLogicState } = tables;
  if (!tables.stationBerthClaim || !constructionInstance || !shipLogicState)
    return ships;
  const db = { constructionInstance, shipLogicState };
  for (const claim of tables.stationBerthClaim.by_station.filter(stationId)) {
    if (!berthHoldsShip(claim.phase) || claim.kind === "cargo") continue;
    const pad = claim.kind === "pad";
    if (
      pad &&
      (claim.shipId !== hangarId || !inOwnHangar(claim.kind, claim.phase))
    )
      continue;
    const binding = shipPrefabBinding(db, claim.shipId);
    if (!binding) continue;
    const bay = claim.kind === "bay";
    ships.push({
      shipId: claim.shipId,
      berthId: claim.berthId,
      kind: bay ? "bay" : pad ? "pad" : "collar",
      collarM: claim.collarM,
      shiftM: claim.shiftM,
      pose: { x: claim.toX, y: claim.toY, heading: claim.toHeading },
      model: binding.eva,
      entryId: claim.entryId,
      openEntries: openExteriorDoors(db, binding),
      open: claim.phase === "docked" && claim.collarOut,
    });
  }
  return ships.sort((a, b) => (a.berthId < b.berthId ? -1 : 1));
}

/** Hatches whose inner door is open for people with no ship there (`station-hatches.ts`). */
export function openHatches(
  db: Partial<Pick<Db, "stationHatch">>,
  stationId: string,
): ReadonlySet<string> {
  const open = new Set<string>();
  for (const row of db.stationHatch?.by_station.filter(stationId) ?? [])
    if (row.phase === "open") open.add(row.berthId);
  return open;
}

/** Somebody who walks on the station stands in this door of the ship. */
export function stationWalkerInDoor(
  ctx: Parameters<typeof stationPeople>[0] & { db: ClaimDb },
  shipId: string,
  entry: { hatch: readonly number[]; normal: readonly number[] },
): boolean {
  const claim = berthClaimOf(ctx.db, shipId);
  if (claim?.phase !== "docked" || claim.kind === "cargo") return false;
  const pose = { x: claim.toX, y: claim.toY, heading: claim.toHeading };
  for (const { x, y } of stationPeople(
    ctx,
    claim.stationId,
    claim.kind === "pad" ? shipId : "",
  )) {
    const p = stationToShip(pose, [x, y]),
      d = [p[0] - entry.hatch[0]!, p[1] - entry.hatch[1]!],
      out = d[0]! * entry.normal[0]! + d[1]! * entry.normal[1]!,
      along = Math.abs(d[0]! * entry.normal[1]! - d[1]! * entry.normal[0]!);
    if (
      Math.abs(out) < EVA.doorwayDepthM + EVA.bodyRadiusM &&
      along < BERTH_DOOR_HALF_M
    )
      return true;
  }
  return false;
}
