/** A strike is evidence of damage, not proof that the defender could identify its source. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { depotOf } from "@sidereal/content/star-systems";
import { SPACE_DISCOVERY_RADIUS_METERS as EYES } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { sightPastGiants } from "./giant-asteroids";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { scannersSee } from "./ship-mount-activation";
import { prefabPowerReady } from "./ship-power";
import { isRunningDark } from "./ship-running-dark";
import { distanceToStation } from "./station-near";
import { stationStructureFor } from "./station-plans";
import { stationComputerOnline } from "./station-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
function observerComputerOnline(db: Context["db"], shipId: string) {
  if (prefabPowerReady({ db }, shipId)) return true;
  const dirty = db.shipSystemsDirty?.shipId.find(shipId);
  const power = db.shipPowerState?.shipId.find(shipId);
  const marker = db.shipPowerInstallation?.shipId.find(shipId);
  const justInstalledNpc =
    !power &&
    marker?.policy === "issued" &&
    marker.lastSolvedTick === 0n &&
    (!!db.freighter?.shipId.find(shipId) ||
      !!db.pirateShip?.shipId.find(shipId) ||
      !!db.patrolShip?.shipId.find(shipId));
  // A strike in this same transaction marks ship_systems_dirty before stepShipPower
  // runs, and a newly spawned NPC ship waits 1 tick for its first power solve.
  // Never permit if a solve was dropped after installation (lastSolvedTick > 0) or corePowered is false.
  if (!justInstalledNpc && (!dirty || !power?.corePowered)) return false;
  const doc = shipPrefabBinding(db, shipId)?.doc;
  if (!doc) return true;
  const cores = doc.mounts.filter((m) =>
    m.component.startsWith("computer-core."),
  );
  return (
    cores.length > 0 &&
    cores.some(
      (m) =>
        (db.shipComponentDamage?.id.find(`${shipId}|mount:${m.id}`)
          ?.performance ?? 1) > 0,
    )
  );
}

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
  const computerOnline = observerComputerOnline(db, observer);
  return (
    (Math.hypot(at.x - other.x, at.y - other.y) <= EYES &&
      (!!db.station?.shipId.find(observer)?.occupantId || computerOnline)) ||
    (!isRunningDark(db, source) &&
      computerOnline &&
      scannersSee(ctx, at, other))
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
