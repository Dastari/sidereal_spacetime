/** Plan stations are solid to the ships and spacewalkers who can see them, and
 * to every loose rock: a rock inside one would be drawn over its floor. */
import type { ReducerCtx } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type { RigidBody } from "@sidereal/sim/collision";
import {
  EVA,
  evaWorldContact,
  type EvaFreeState,
  type EvaStation,
} from "@sidereal/sim/eva";
import {
  stationChamberModels,
  stationHullModel,
  stationRigidBody,
} from "@sidereal/sim/station-hull";
import { stationPlatformModel } from "@sidereal/sim/station-guns";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import type world from "./index";
import type { SpaceMover } from "./shared-world-physics";
import { stationStructureFor } from "./station-plans";
import { poseOf, stationKnownTo } from "./station-plan-host";

type Db = ReducerCtx<(typeof world)["schemaType"]>["db"];
/** Farther than any ship flies in one tick. Supercruise looks farther: cruise-obstacles.ts. */
const NEAR_M = 2_000;
/** How far the airlock chambers stand out from the wall, and a step more. */
const CHAMBER_M = 6;
/** Farther than any rock drifts in one tick. */
const ROCK_NEAR_M = 100;

/** Bodies for the contact step of one system. */
export function stationBodies(
  db: Db,
  systemId: string,
  movers: readonly SpaceMover[],
): RigidBody[] {
  const bodies: RigidBody[] = [];
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = stationStructureFor(db, host);
    if (!station || host.stage === "off") continue;
    const near = movers.filter(
      (mover) =>
        stationDistanceM(host, mover, station) <=
        (mover.kind === "rock" ? ROCK_NEAR_M : NEAR_M),
    );
    if (!near.length) continue;
    // Until it is public, only ships of people who know it can touch it.
    let solidFor: Set<string> | undefined;
    if (host.stage !== "public") {
      solidFor = new Set(
        near
          .filter(({ id, kind }) => {
            if (kind === "rock") return true;
            const owner = db.ship.id.find(id)?.owner;
            return !!owner && stationKnownTo(db, host, owner);
          })
          .map(({ id }) => id),
      );
      if (!solidFor.size) continue;
    }
    bodies.push(
      stationRigidBody(
        station,
        { id: `station:${host.stationId}`, ...poseOf(host) },
        solidFor,
      ),
    );
  }
  return bodies;
}

/** The nearest station that a spacewalker can hold on to. */
export function stationBeside(
  db: Db,
  owner: Identity,
  systemId: string,
  at: { x: number; y: number },
): EvaStation | undefined {
  let near: EvaStation | undefined;
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const gapM = stationDistanceM(host, at, stationStructureFor(db, host));
    if (
      gapM <= Math.min(EVA.captureM, near?.gapM ?? Infinity) &&
      stationKnownTo(db, host, owner)
    )
      near = { id: host.stationId, gapM };
  }
  return near;
}

/** Pushes a spacewalker out of station walls and of the platforms of its guns. */
export function stationContact(
  db: Db,
  owner: Identity,
  systemId: string,
  body: EvaFreeState,
) {
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = stationStructureFor(db, host);
    if (!station) continue;
    // They stand far out from the rooms (#1739).
    const platform = evaWorldContact(
      stationPlatformModel(station),
      poseOf(host),
      body,
      new Set(),
    );
    if (
      (!platform &&
        stationDistanceM(host, body, station) > EVA.bodyRadiusM + CHAMBER_M) ||
      !stationKnownTo(db, host, owner)
    )
      continue;
    if (platform) return platform;
    const contact = evaWorldContact(
      stationHullModel(station),
      poseOf(host),
      body,
      new Set(),
    );
    if (contact) return contact;
    for (const [berthId, model] of stationChamberModels(station)) {
      const key = `${host.stationId}/${berthId}`;
      const pushed = evaWorldContact(model, poseOf(host), body, new Set());
      // The outer door is open, or a ship and its tube are there.
      if (
        pushed &&
        db.stationHatch.key.find(key)?.phase !== "space" &&
        !db.stationBerthClaim.berthKey.find(key)
      )
        return pushed;
    }
  }
  return undefined;
}
