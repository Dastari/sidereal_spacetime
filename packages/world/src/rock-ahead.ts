/** Twice a second the flight computer checks the braking path. Only the distance to
 * the first solid cell leaves the server, even with a working scanner (#1743). */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { meets } from "@sidereal/sim/autopilot";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { warnedWay } from "@sidereal/sim/supercruise";
import { compiledCruiseSpeed } from "@sidereal/sim/flight-definition";
import { fieldRocksForShot } from "./asteroid-fields";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import type { ShipMotionRow } from "./ship-motion";
import { prefabPowerReady } from "./ship-power";
import { ownWorldAdmission } from "./shared-world-views";
import { rockInStation } from "./station-rocks";

/** Private. A row only while there is such a rock, sampled twice a second. */
export const shipRockAhead = table(
  { name: "ship_rock_ahead" },
  {
    shipId: t.string().primaryKey(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    radius: t.f64(),
    distanceM: t.u32().default(0),
  },
);

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Steps between two looks: half a second. */
const EVERY = 10n;

export function firstRockAhead(
  db: Context["db"],
  ship: ShipMotionRow,
  definition: ReturnType<typeof resolveShipFlightDefinition>,
  minimumM = 0,
) {
  if (
    definition.status !== "ready" ||
    !definition.computer.installed ||
    !definition.computer.powered
  )
    return;
  const to = warnedWay(
    ship,
    compiledCruiseSpeed(definition.actuators),
    definition.envelope,
  );
  if (!to || Math.hypot(to.x - ship.x, to.y - ship.y) < minimumM) return;
  const owner = db.ship.id.find(ship.shipId)?.owner;
  if (!owner) return;
  const hullM = shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? 30,
    inStation = rockInStation(db, owner, ship.systemId);
  let first:
      { x: number; y: number; radius: number; distanceM: number } | undefined,
    nearest = Infinity;
  for (const { x, y, radius } of fieldRocksForShot(
    ...([db, ship.systemId, ship, to, inStation, hullM] as const),
  )) {
    const along = meets(ship, to, { x, y, radius: radius + hullM });
    if (along === undefined || along >= nearest) continue;
    nearest = along;
    first = { x, y, radius, distanceM: Math.round(along) };
  }
  return first;
}

export function rockLookout(ctx: Context, tick: bigint) {
  if (tick % EVERY) return;
  const { db } = ctx,
    found = new Set<string>();
  return {
    /** For each ship that somebody flies by hand in this step. */
    look(
      ship: ShipMotionRow,
      definition: ReturnType<typeof resolveShipFlightDefinition>,
    ) {
      // Shorter paths are covered by the ordinary picture.
      const rock = firstRockAhead(
        db,
        ship,
        definition,
        SPACE_DISCOVERY_RADIUS_METERS,
      );
      if (!rock) return;
      const { shipId, systemId } = ship,
        next = { shipId, systemId, ...rock },
        old = db.shipRockAhead.shipId.find(shipId);
      found.add(shipId);
      if (!old) db.shipRockAhead.insert(next);
      else if (
        old.distanceM !== next.distanceM ||
        old.x !== next.x ||
        old.y !== next.y ||
        old.radius !== next.radius ||
        old.systemId !== systemId
      )
        db.shipRockAhead.shipId.update(next);
    },
    /** After all of them: the others have none, or nobody flies them. */
    done() {
      for (const { shipId } of [...db.shipRockAhead.iter()])
        if (!found.has(shipId)) db.shipRockAhead.shipId.delete(shipId);
    },
  };
}

export const ownRockAheadProjection = t.row("RockAhead", {
  distanceM: t.u32(),
});
/** Only for whoever sits at the helm of that ship. */
export function ownRockAhead(ctx: ReadContext) {
  const admitted = ownWorldAdmission(ctx)[0];
  if (!admitted) return [];
  const { shipId, systemId, characterId } = admitted,
    rock = ctx.db.shipRockAhead.shipId.find(shipId);
  return rock?.systemId === systemId &&
    ctx.db.station.shipId.find(shipId)?.occupantId === characterId &&
    prefabPowerReady({ db: ctx.db }, shipId)
    ? [{ distanceM: rock.distanceM }]
    : [];
}
