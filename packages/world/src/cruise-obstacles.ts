/** What a ship in supercruise could meet in one step (#1291). It flies up to 10 km then, so what
 * stands around it now is not enough. */
import type { ReducerCtx } from "spacetimedb/server";
import {
  TRANSIT_STEP_M,
  type TransitObstacle,
} from "@sidereal/sim/supercruise";
import { stationHullModel } from "@sidereal/sim/station-hull";
import { massiveFieldRocksAlong } from "./asteroid-fields";
import type world from "./index";
import { AUTOPILOT } from "./ship-autopilot";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { knownGates } from "./transit-gate";

type Db = ReducerCtx<(typeof world)["schemaType"]>["db"];
/** No station and no gate reaches farther from its middle. */
const REACH_M = TRANSIT_STEP_M + 2_000;
/** Free space beyond both hulls. */
const CLEAR_M = 3;
/** So far a turn moves the end of the step sideways, and a little more. */
const TURN_M = 30;

/** Stations and gates that the owner of the ship knows of, and massive asteroids. What nobody may
 * know of yet stays a secret: the ship passes through it, as in normal flight. */
export function cruiseObstacles(
  db: Db,
  systemId: string,
  ship: { shipId: string; x: number; y: number; heading: number },
  /** Half the size of the ship. */
  hullM: number,
): TransitObstacle[] {
  const owner = db.ship.id.find(ship.shipId)?.owner,
    found: TransitObstacle[] = [];
  if (!owner) return found;
  const add = ({ x, y }: { x: number; y: number }, radiusM: number) =>
    found.push({ x, y, radius: radiusM + CLEAR_M, kind: "Traffic" });
  const inReach = (o: { x: number; y: number }) =>
    Math.abs(o.x - ship.x) <= REACH_M && Math.abs(o.y - ship.y) <= REACH_M;
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stage === "off" || !inReach(host)) continue;
    const station =
      stationKnownTo(db, host, owner) && stationStructureFor(db, host);
    if (station) add(poseOf(host), stationHullModel(station).radiusM);
  }
  for (const gate of knownGates(db, systemId, owner, inReach))
    add(gate, AUTOPILOT.gateM);
  const to = {
    x: ship.x - Math.sin(ship.heading) * TRANSIT_STEP_M,
    y: ship.y + Math.cos(ship.heading) * TRANSIT_STEP_M,
  };
  for (const rock of massiveFieldRocksAlong(
    db,
    systemId,
    ship,
    to,
    hullM + TURN_M,
  ))
    add(rock, rock.radius);
  return found;
}
