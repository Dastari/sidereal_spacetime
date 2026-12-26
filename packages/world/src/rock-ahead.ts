/**
 * The first rock that a ship flown by hand cannot pass, told in time to brake (#1743; wiki
 * `Systems/Flight and IFCS`, "Handling by hand"). Rocks go to a client within 400 m only, and a fast
 * ship needs more than that to stop. So the server looks along the way that the ship needs, and says
 * where the first rock is, and how large, when it is in sight or a working scanner of the ship reaches
 * it. Never what is in it.
 */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { meets } from "@sidereal/sim/autopilot";
import {
  SPACE_DISCOVERY_RADIUS_METERS,
  withinSpaceDiscovery,
} from "@sidereal/sim/spatial-cells";
import { ROCK_WARNING_S, warnedWay } from "@sidereal/sim/supercruise";
import { compiledCruiseSpeed } from "@sidereal/sim/flight-definition";
import { fieldRocksForShot } from "./asteroid-fields";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import { scannerReaches } from "./ship-mount-activation";
import type { ShipMotionRow } from "./ship-motion";
import { ownWorldAdmission } from "./shared-world-views";
import { rockInStation } from "./station-rocks";

/** Private. A row only while there is such a rock, written when it is another one. */
export const shipRockAhead = table(
  { name: "ship_rock_ahead" },
  {
    shipId: t.string().primaryKey(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    radius: t.f64(),
  },
);

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Steps between two looks: half a second. */
const EVERY = 10n;

export function rockLookout(ctx: Context, tick: bigint) {
  if (tick % EVERY) return;
  const { db } = ctx,
    found = new Set<string>();
  type Rock = { x: number; y: number; radius: number };
  function firstRock(
    ship: ShipMotionRow,
    definition: ReturnType<typeof resolveShipFlightDefinition>,
  ) {
    const owner = db.character.id.find(
      db.station.shipId.find(ship.shipId)?.occupantId ?? "",
    )?.owner;
    if (!owner || definition.status !== "ready") return;
    // The next look comes a little later.
    const to = warnedWay(
      ship,
      compiledCruiseSpeed(definition.actuators),
      definition.envelope,
      ROCK_WARNING_S + 1,
    );
    // The client has all rocks that are so near, and warns by itself.
    if (
      !to ||
      Math.hypot(to.x - ship.x, to.y - ship.y) < SPACE_DISCOVERY_RADIUS_METERS
    )
      return;
    const hullM = shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? 30,
      inStation = rockInStation(db, owner, ship.systemId),
      far = Math.hypot(to.x - ship.x, to.y - ship.y);
    let first: Rock | undefined,
      nearest = Infinity;
    // Of a carved rock one line finds one place. So both sides of the hull look too.
    for (const side of [0, -hullM, hullM]) {
      const beside = ({ x, y }: { x: number; y: number }) => ({
        x: x - ((to.y - ship.y) / far) * side,
        y: y + ((to.x - ship.x) / far) * side,
      });
      for (const { x, y, radius } of fieldRocksForShot(
        ...([db, ship.systemId, beside(ship), beside(to)] as const),
        inStation,
        side ? 0 : hullM,
      )) {
        const along = meets(ship, to, { x, y, radius: radius + hullM });
        if (along === undefined || along >= nearest) continue;
        nearest = along;
        first = { x, y, radius };
      }
    }
    return first &&
      (withinSpaceDiscovery(ship, first) || scannerReaches(ctx, ship, first))
      ? first
      : undefined;
  }
  return {
    /** For each ship that somebody flies by hand in this step. */
    look(...[ship, definition]: Parameters<typeof firstRock>) {
      const rock = firstRock(ship, definition);
      if (!rock) return;
      const { shipId, systemId } = ship,
        next = { shipId, systemId, ...rock },
        old = db.shipRockAhead.shipId.find(shipId);
      found.add(shipId);
      if (!old) db.shipRockAhead.insert(next);
      else if (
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
  shipId: t.string(),
  x: t.f64(),
  y: t.f64(),
  radius: t.f64(),
});
/** Only for whoever sits at the helm of that ship. */
export function ownRockAhead(ctx: ReadContext) {
  const admitted = ownWorldAdmission(ctx)[0];
  if (!admitted) return [];
  const { shipId, systemId, characterId } = admitted,
    rock = ctx.db.shipRockAhead.shipId.find(shipId);
  return rock?.systemId === systemId &&
    ctx.db.station.shipId.find(shipId)?.occupantId === characterId
    ? [{ shipId, x: rock.x, y: rock.y, radius: rock.radius }]
    : [];
}
