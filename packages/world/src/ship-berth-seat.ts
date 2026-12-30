/** A ship that was built anew at its berth lies there as before: the claim, the collar and the way back. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabEvaModel } from "@sidereal/sim/eva";
import {
  fitBerth,
  shipDockProfile,
  stationToWorld,
  type BerthFit,
} from "@sidereal/sim/station-docking";
import type world from "./index";
import { updateShipWorldPose } from "./eva-docking";
import { shipMotionOf } from "./ship-motion";
import { berthClaimOf } from "./station-berths";
import { stationStructureFor } from "./station-plans";
import { saveBerthClaim } from "./station-sight-changes";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];

/** Verifies a docked ship's modified hull still fits its current station berth (#940). */
export function berthFitAfter(
  db: Db,
  shipId: string,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
):
  | { fit: BerthFit; hostX: number; hostY: number; hostHeading: number }
  | undefined {
  const claim = berthClaimOf(db, shipId);
  if (!claim || claim.phase !== "docked") return undefined;
  const host = db.stationPlanHost.stationId.find(claim.stationId);
  if (!host) return undefined;
  const structure = stationStructureFor(db, host);
  if (!structure) return undefined;
  const eva = prefabEvaModel(after, catalog);
  const res = fitBerth(
    structure.plan,
    claim.berthId,
    shipDockProfile(eva, after.sizeClass),
  );
  if (!res.ok)
    throw new SenderError("Your changed ship no longer fits this berth");
  return {
    fit: res.fit,
    hostX: host.x,
    hostY: host.y,
    hostHeading: host.heading,
  };
}

/** After the rows of the ship were written again. */
export function reseatInBerth(
  ctx: Context,
  S: string,
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const { db } = ctx;
  // Its doors are shut again, so the berth opens the one to the station once more.
  // If hull geometry changed while docked, re-seat the ship and collar to match the new hull fit (#940).
  const claim = berthClaimOf(db, S),
    next = db.constructionInstance.id.find(S)!;
  const hullChanged =
    JSON.stringify(before.volumes) !== JSON.stringify(after.volumes);
  if (claim) {
    // An engine or a side gun can change the clearance even on the same hull.
    const faceMounts = (doc: ShipPrefabDocumentV1) =>
      JSON.stringify(doc.mounts.filter((m) => m.attach === "face"));
    const refit =
      hullChanged ||
      claim.kind === "pad" ||
      faceMounts(before) !== faceMounts(after)
        ? berthFitAfter(db, S, after, catalog)
        : undefined;
    if (refit) {
      const { fit, hostX, hostY, hostHeading } = refit;
      const [wx, wy] = stationToWorld(
        { x: hostX, y: hostY, heading: hostHeading },
        [fit.pose.x, fit.pose.y],
      );
      const heading = Math.atan2(
        Math.sin(hostHeading + fit.pose.heading),
        Math.cos(hostHeading + fit.pose.heading),
      );
      const curMotion = shipMotionOf(db, S);
      if (
        curMotion &&
        (claim.toX !== 0 || claim.toY !== 0 || claim.collarM !== 0)
      ) {
        updateShipWorldPose(ctx, curMotion, {
          x: wx,
          y: wy,
          vx: 0,
          vy: 0,
          heading,
          omega: 0,
        });
      }
      saveBerthClaim(db, {
        ...claim,
        entryId: fit.entryId,
        collarM: fit.collarM,
        shiftM: fit.shiftM,
        toX: fit.pose.x,
        toY: fit.pose.y,
        toHeading: fit.pose.heading,
        doorOpened: false,
        revision: claim.revision + 1n,
      });
    } else {
      saveBerthClaim(db, {
        ...claim,
        doorOpened: false,
        revision: claim.revision + 1n,
      });
    }
  }
  // Whoever is on the station and has to be brought back to the ship comes to its entrance.
  for (const visit of [...db.stationVisit.iter()])
    if (visit.returnShipId === S)
      db.stationVisit.characterId.update({
        ...visit,
        returnX: next.spawnX,
        returnY: next.spawnY,
      });
}
