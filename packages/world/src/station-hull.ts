/** Plan stations are solid to the ships and spacewalkers who can see them, and
 * to every loose rock: a rock inside one would be drawn over its floor. */
import type { ReducerCtx } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type { RigidBody } from "@sidereal/sim/collision";
import {
  EVA,
  evaWorldContact,
  evaBodyBlocked,
  worldToShip,
  type EvaFreeState,
  type EvaShipModel,
  type EvaStation,
  type ShipPose,
} from "@sidereal/sim/eva";
import { gatePostModel } from "@sidereal/sim/jump-gate";
import {
  stationChamberModels,
  stationHullModel,
  stationRigidBody,
} from "@sidereal/sim/station-hull";
import {
  stationPlatformModel,
  stationStrutModel,
} from "@sidereal/sim/station-guns";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import type { StationPlace } from "./station-near";
import type world from "./index";
import type { SpaceMover } from "./shared-world-physics";
import { stationStructureFor } from "./station-plans";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { knownGates, lookOf } from "./transit-gate";
import { shipMotionsIn } from "./ship-motion";
import { shipRadiusOf } from "./jump-arrival";

type Db = ReducerCtx<(typeof world)["schemaType"]>["db"];
/** Farther than any ship flies in one tick. Supercruise looks farther: cruise-obstacles.ts. */
const NEAR_M = 2_000;
/** How far the airlock chambers stand out from the wall, and a step more. */
const CHAMBER_M = 6;
/** Farther than any rock drifts in one tick. */
const ROCK_NEAR_M = 100;
/** No post of a gate stands farther from its middle, with a step more. */
const GATE_NEAR_M = 200;

/** A change of stage can make a hull solid around an unsuspecting pilot.
 * Check the same walls as the contact step before changing anyone's view.
 * Ships already subject to the walls may be held right against a collar. */
export function stageObstruction(
  db: Db,
  host: StationPlace,
  previous?: StationPlace,
) {
  const station = stationStructureFor(db, host);
  if (!station) return;
  const pose = poseOf(host),
    shut = new Set<string>(),
    hull = stationHullModel(station);
  const newlySolid = (owner?: Identity) =>
    (host.stage === "public" || (!!owner && stationKnownTo(db, host, owner))) &&
    !(previous && owner && stationKnownTo(db, previous, owner));
  for (const ship of shipMotionsIn(db, host.systemId)) {
    const owner = db.ship.id.find(ship.shipId)?.owner;
    if (!newlySolid(owner)) continue;
    const at = worldToShip(pose, [ship.x, ship.y]);
    if (evaBodyBlocked(hull, at, shut, shipRadiusOf(db, ship.shipId)))
      return "A ship is in the way. Wait until it clears the station before changing its stage";
  }
  for (const body of db.evaBody.iter()) {
    if (body.systemId !== host.systemId) continue;
    if (!newlySolid(body.owner)) continue;
    const at = worldToShip(pose, [body.x, body.y]);
    if (
      [
        hull,
        stationPlatformModel(station),
        stationStrutModel(station),
        ...stationChamberModels(station).values(),
      ].some((wall) => evaBodyBlocked(wall, at, shut))
    )
      return "A spacewalker is in the way. Wait until they clear the station before changing its stage";
  }
}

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

/** Pushes a spacewalker out of station walls, of what stands off them on struts, and of the posts of
 * jump gates. */
export function stationContact(
  db: Db,
  owner: Identity,
  systemId: string,
  body: EvaFreeState,
  previous?: Pick<EvaFreeState, "x" | "y">,
  shipBlocks?: (x: number, y: number) => boolean,
  /** Reuse the same visibility and swept-distance checks for suit landings. */
  nearby?: StationPlace[],
) {
  const travel = previous
    ? Math.hypot(body.x - previous.x, body.y - previous.y)
    : 0;
  const walls: [EvaShipModel, ShipPose][] = [];
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = stationStructureFor(db, host);
    if (!station || !stationKnownTo(db, host, owner)) continue;
    const pose = poseOf(host);
    // They stand far out from the rooms (#1739).
    walls.push([stationPlatformModel(station), pose]);
    walls.push([stationStrutModel(station), pose]);
    if (
      stationDistanceM(host, body, station) >
      EVA.bodyRadiusM + CHAMBER_M + travel
    )
      continue;
    nearby?.push(host);
    walls.push([stationHullModel(station), pose]);
    for (const [berthId, model] of stationChamberModels(station)) {
      const key = `${host.stationId}/${berthId}`;
      // The outer door is open, or a ship and its tube are there.
      if (
        db.stationHatch.key.find(key)?.phase !== "space" &&
        !db.stationBerthClaim.berthKey.find(key)
      )
        walls.push([model, pose]);
    }
  }
  for (const gate of knownGates(
    db,
    systemId,
    owner,
    ({ x, y }) => Math.hypot(x - body.x, y - body.y) <= GATE_NEAR_M + travel,
  )) {
    const look = lookOf(gate);
    if (look) walls.push([gatePostModel(look), poseOf(gate)]);
  }
  let at = body,
    impactSpeed = 0,
    touched = false;
  // In a corner, one wall pushes somebody a little into the other.
  for (let pass = 0; pass < 4; pass++) {
    let pushed = false;
    for (const [model, pose] of walls) {
      const contact = evaWorldContact(
        model,
        pose,
        at,
        new Set(),
        pass === 0 ? previous : undefined,
      );
      if (!contact) continue;
      at = contact.body;
      impactSpeed = Math.max(impactSpeed, contact.impactSpeed);
      pushed = touched = true;
    }
    if (!pushed) break;
  }
  if (!touched) return;
  if (previous && shipBlocks?.(at.x, at.y)) {
    // Keep the last clear position in a pinch. If a hull has appeared
    // around the suit, find a nearby exit common to both obstacles.
    const shut = new Set<string>();
    const clear = (x: number, y: number) =>
      !shipBlocks(x, y) &&
      !walls.some(([model, pose]) =>
        evaBodyBlocked(model, worldToShip(pose, [x, y]), shut),
      );
    const stop = (x: number, y: number) => ({
      body: { ...at, x, y, vx: 0, vy: 0 },
      impactSpeed,
    });
    if (clear(previous.x, previous.y)) return stop(previous.x, previous.y);
    for (let ring = 1; ring <= 32; ring++) {
      const radius = ring * EVA.bodyRadiusM;
      for (let i = 0; i < 16; i++) {
        const angle = (i * Math.PI) / 8,
          x = previous.x + radius * Math.cos(angle),
          y = previous.y + radius * Math.sin(angle);
        if (clear(x, y)) return stop(x, y);
      }
    }
  }
  return { body: at, impactSpeed };
}
