import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { clearAim } from "./combat";
import { isDead } from "./combat-damage";
import { requireSpawner } from "./ship-assign";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Add an owned ship at a server-reserved berth. No retirement, cargo transfer,
 * starter receipt change or implicit pilot grant. The original ship may coast. */
export function issuePrefabShip(
  ctx: Context,
  args: {
    operationId: string;
    characterId: string;
    expectedShipId: string;
    expectedInstanceRevision: bigint;
    prefabId: string;
    expectedCatalogRevision: string;
    expectedBlueprintSha256: string;
  },
) {
  requireShipOperator(ctx);
  const { db, sender } = ctx;
  const request = archiveJson(args);
  const kind = "issue-prefab";
  if (priorOperation(db, sender, args.operationId, kind, request)) return;
  const actor = db.character.id.find(args.characterId);
  const source = args.expectedShipId;
  const instance = db.constructionInstance.id.find(source);
  const access = db.gameShipAccess.shipId.find(source);
  const location = db.constructionLocation.characterId.find(args.characterId);
  const admission = db.worldAdmission.characterId.find(args.characterId);
  if (
    !source ||
    !actor ||
    actor.shipId !== source ||
    !instance ||
    instance.revision !== args.expectedInstanceRevision ||
    !instance.owner.isEqual(actor.owner) ||
    !db.ship.id.find(source)?.owner.isEqual(actor.owner) ||
    !access ||
    access.instanceId !== source ||
    access.characterId !== actor.id ||
    !access.owner.isEqual(actor.owner) ||
    access.lifecycle !== "active" ||
    access.instanceRevision !== instance.revision ||
    access.templateSha256 !== instance.blueprintSha256 ||
    location?.instanceId !== source ||
    location.deckId !== access.deckId ||
    admission?.shipId !== source ||
    !admission.owner.isEqual(actor.owner) ||
    admission.systemId !== shipMotionOf(db, source)?.systemId ||
    db.retiredIdentity.source.find(actor.owner)
  )
    throw new SenderError("Owned ship or admission changed");
  if (
    actor.connected ||
    db.inputControl.characterId.find(actor.id) ||
    isDead(ctx, actor.id) ||
    db.station.shipId.find(source)?.occupantId ||
    db.constructionPilotSeat.characterId.find(actor.id) ||
    db.couchSeat.characterId.find(actor.id) ||
    db.constructionTraversal.characterId.find(actor.id) ||
    db.constructionStairWalk.characterId.find(actor.id) ||
    db.constructionPassengerVisit.characterId.find(actor.id) ||
    db.constructionReviewOrigin.characterId.find(actor.id) ||
    db.evaBody.characterId.find(actor.id) ||
    db.evaAirlockCycle.characterId.find(actor.id)
  )
    throw new SenderError(
      "Character must be offline and standing aboard their own ship",
    );
  const spawner = requireSpawner(
    args.prefabId,
    args.expectedCatalogRevision,
    false,
  );
  const { shipId, deckId } = spawner.spawn(ctx, actor, {
    pose: { kind: "berth" },
    name: "",
    boardActor: true,
  });
  const target = db.constructionInstance.id.find(shipId);
  const grant = db.gameShipAccess.shipId.find(shipId);
  const aboard = db.constructionLocation.characterId.find(actor.id);
  if (
    source === shipId ||
    !target ||
    target.blueprintSha256 !== args.expectedBlueprintSha256 ||
    !target.owner.isEqual(actor.owner) ||
    grant?.characterId !== actor.id ||
    grant.lifecycle !== "active" ||
    grant.deckId !== deckId ||
    aboard?.instanceId !== shipId ||
    aboard.deckId !== deckId ||
    db.character.id.find(actor.id)?.shipId !== shipId ||
    db.worldAdmission.characterId.find(actor.id)?.shipId !== shipId ||
    db.gameShipAccess.shipId.find(source)?.characterId !== actor.id
  )
    throw new SenderError("Issued ship blueprint or boarding mismatch");
  clearAim(ctx, actor.id);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: sender,
    kind,
    request,
    summaryJson: archiveJson({
      characterId: actor.id,
      sourceShipId: source,
      shipId,
      deckId,
      prefabId: args.prefabId,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
