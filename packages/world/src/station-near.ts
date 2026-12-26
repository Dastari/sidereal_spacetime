/** Which stations an account knows of and how near they are. Light, so that the choice of a place for
 * a new ship can ask without everything that a station does. */
import type { Identity } from "spacetimedb";
import type { Infer } from "spacetimedb/server";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import type { stationPlanHost } from "./station-plan-tables";
import { stationStructureFor } from "./station-plans";

export type StationPlace = Infer<typeof stationPlanHost.rowType>;

export const foundKey = (owner: Identity, stationId: string) =>
  `${owner.toHexString()}|${stationId}`;
/** May this account know that the station exists? */
export function stationKnownTo(
  db: {
    stationTester: { owner: { find(owner: Identity): unknown } };
    stationFound?: { key: { find(key: string): unknown } };
  },
  host: { stage: string; stationId: string },
  owner: Identity,
) {
  return (
    host.stage === "public" ||
    (host.stage === "testers" && !!db.stationTester.owner.find(owner)) ||
    (host.stage === "found" &&
      !!db.stationFound?.key.find(foundKey(owner, host.stationId)))
  );
}

/** Metres from a world point to the station's rooms, 0 when over them. */
export const distanceToStation = (
  db: unknown,
  host: Omit<StationPlace, "updatedMicros">,
  point: { x: number; y: number },
) => stationDistanceM(host, point, stationStructureFor(db, host));
