/** What a ship in supercruise could meet before it can stop (#1291). It flies up to 10 km in a step and
 * needs 200 km to run down the field, so what stands around it now is not enough. */
import type { ReducerCtx } from "spacetimedb/server";
import type { TransitObstacle } from "@sidereal/sim/supercruise";
import { gateRadiusM } from "@sidereal/sim/jump-gate";
import { stationHullModel } from "@sidereal/sim/station-hull";
import { massiveFieldRocksAlong } from "./asteroid-fields";
import type world from "./index";
import {
  ownStationKnownTo,
  ownStationRadiusM,
  ownStationsIn,
} from "./own-station";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { radiatingStars } from "./star-radiation";
import { harmfulAreas } from "./zones";
import { stationStructureFor } from "./station-plans";
import { knownGates, lookOf } from "./transit-gate";

type Db = ReducerCtx<(typeof world)["schemaType"]>["db"];
/** No station and no gate reaches farther from its middle. */
const REACH_M = 2_000;
/** Free space beyond both hulls. */
const CLEAR_M = 3;
/** So far a turn moves the end of one step sideways, and a little more. */
const TURN_M = 30;

/** Stations and gates that the owner of the ship knows of, massive asteroids and the radiation of stars. What nobody may
 * know of yet stays a secret: the ship passes through it, as in normal flight. */
export function cruiseObstacles(
  db: Db,
  systemId: string,
  ship: { shipId: string; x: number; y: number; heading: number },
  /** Half the size of the ship. */
  hullM: number,
  /** So far it has to look ahead. */
  lookM: number,
): TransitObstacle[] {
  const owner = db.ship.id.find(ship.shipId)?.owner,
    found: TransitObstacle[] = [];
  if (!owner) return found;
  const add = ({ x, y }: { x: number; y: number }, radiusM: number) =>
    found.push({ x, y, radius: radiusM + CLEAR_M, kind: "Traffic" });
  const inReach = (o: { x: number; y: number }) =>
    Math.hypot(o.x - ship.x, o.y - ship.y) <= lookM + REACH_M;
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stage === "off" || !inReach(host)) continue;
    const station =
      stationKnownTo(db, host, owner) && stationStructureFor(db, host);
    if (station) add(poseOf(host), stationHullModel(station).radiusM);
  }
  for (const { shipId, motion } of ownStationsIn(db, systemId))
    if (inReach(motion) && ownStationKnownTo(db, shipId, owner))
      add(motion, ownStationRadiusM(db, shipId));
  // Explicit rule (#3169): when already inside a star's radiation, take the direct route out or
  // across rather than collapsing supercruise immediately; preserve avoidance from outside.
  for (const { x, y, reachM } of radiatingStars(db, systemId))
    if (Math.hypot(ship.x - x, ship.y - y) > reachM)
      found.push({ x, y, radius: reachM, kind: "Radiation of the star" });
  // The field ends before a storm: nobody falls out of it in its heart, while a storm already
  // containing the ship is skipped so it can fly straight out or across.
  for (const { x, y, radius, name } of harmfulAreas(db, systemId, [ship]))
    found.push({ x, y, radius, kind: name });
  for (const gate of knownGates(db, systemId, owner, inReach))
    add(gate, gateRadiusM(lookOf(gate)));
  const to = {
    x: ship.x - Math.sin(ship.heading) * lookM,
    y: ship.y + Math.cos(ship.heading) * lookM,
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
