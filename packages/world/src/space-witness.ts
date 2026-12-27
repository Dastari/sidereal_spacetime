/** A strike is evidence of damage, not proof that the defender could identify its source. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { depotOf } from "@sidereal/content/star-systems";
import { SPACE_DISCOVERY_RADIUS_METERS as EYES } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { sightPastGiants } from "./giant-asteroids";
import { shipMotionOf } from "./ship-motion";
import { scannersSee } from "./ship-mount-activation";
import { isRunningDark } from "./ship-running-dark";
import { distanceToStation } from "./station-near";
import { stationStructureFor } from "./station-plans";
import { stationComputerOnline } from "./station-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
export function shipIdentifies(ctx: Context, observer: string, source: string) {
  const { db } = ctx,
    at = shipMotionOf(db, observer),
    other = shipMotionOf(db, source);
  if (
    !at ||
    !other ||
    at.systemId !== other.systemId ||
    sightPastGiants(db, at.systemId, () => at, true)?.(other) === false
  )
    return false;
  return (
    (Math.hypot(at.x - other.x, at.y - other.y) <= EYES &&
      (!!db.station?.shipId.find(observer)?.occupantId ||
        !!db.freighter?.shipId.find(observer) ||
        !!db.patrolShip?.shipId.find(observer) ||
        !!db.pirateShip?.shipId.find(observer) ||
        !!db.shipPowerState?.shipId.find(observer)?.corePowered)) ||
    (!isRunningDark(db, source) && scannersSee(ctx, at, other))
  );
}

/** Station traffic control is a local witness. Its computer needs power and a clear contact. */
export function stationIdentifies(
  ctx: Context,
  stationId: string,
  source: string,
) {
  const { db } = ctx,
    other = shipMotionOf(db, source);
  if (!other) return false;
  const host = db.stationPlanHost.stationId.find(stationId);
  if (host) {
    const station = stationStructureFor(db, host);
    return (
      host.systemId === other.systemId &&
      !!station &&
      stationComputerOnline(ctx, station, stationId) &&
      distanceToStation(db, host, other) <= EYES &&
      sightPastGiants(db, host.systemId, () => host)?.(other) !== false
    );
  }
  const depot = depotOf(other.systemId, (id) =>
    db.transitGateStructure?.gateId.find(id),
  );
  return (
    depot?.id === stationId &&
    Math.hypot(other.x - depot.x, other.y - depot.y) <= EYES + depot.radiusM &&
    sightPastGiants(db, other.systemId, () => depot)?.(other) !== false
  );
}
