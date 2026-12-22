/** Plan stations are solid to the ships and spacewalkers who can see them. */
import type { ReducerCtx } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type { RigidBody } from "@sidereal/sim/collision";
import { EVA, evaWorldContact, type EvaFreeState } from "@sidereal/sim/eva";
import { stationHullModel, stationRigidBody } from "@sidereal/sim/station-hull";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import type world from "./index";
import { stationStructureFor } from "./station-plans";
import { poseOf, stationKnownTo } from "./station-plan-host";

type Db = ReducerCtx<(typeof world)["schemaType"]>["db"];
/** Farther than any ship flies in one tick, transit included. */
const NEAR_M = 2_000;

/** Bodies for the contact step of one system. */
export function stationBodies(
  db: Db,
  systemId: string,
  ships: readonly { shipId: string; x: number; y: number }[],
): RigidBody[] {
  const bodies: RigidBody[] = [];
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = stationStructureFor(db, host);
    if (!station || host.stage === "off") continue;
    const near = ships.filter(
      (ship) => stationDistanceM(host, ship, station) <= NEAR_M,
    );
    if (!near.length) continue;
    // Until it is public, only ships of people who know it can touch it.
    const solidFor = new Set(
      near
        .filter(({ shipId }) => {
          const owner = db.ship.id.find(shipId)?.owner;
          return !!owner && stationKnownTo(db, host, owner);
        })
        .map(({ shipId }) => shipId),
    );
    if (!solidFor.size && host.stage !== "public") continue;
    bodies.push(
      stationRigidBody(
        station,
        { id: `station:${host.stationId}`, ...poseOf(host) },
        host.stage === "public" ? undefined : solidFor,
      ),
    );
  }
  return bodies;
}

/** Pushes a spacewalker out of station walls. */
export function stationContact(
  db: Db,
  owner: Identity,
  systemId: string,
  body: EvaFreeState,
) {
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = stationStructureFor(db, host);
    if (
      !station ||
      stationDistanceM(host, body, station) > EVA.bodyRadiusM + 1 ||
      !stationKnownTo(db, host, owner)
    )
      continue;
    const contact = evaWorldContact(
      stationHullModel(station),
      poseOf(host),
      body,
      new Set(),
    );
    if (contact) return contact;
  }
  return undefined;
}
