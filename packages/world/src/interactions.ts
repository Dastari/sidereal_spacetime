import { saveCharacter } from "./character-place";
import { commitFlightCharacter } from "./construction-flight-dirty";
import { activeCharacterFor } from "./active-character";
import { freshUuid } from "./fresh-uuid";
import {
  constructionInteractionView,
  interactWithConstructionObject,
  releaseConstructionSeat,
} from "./construction-interactions";
import { clearAim } from "./combat";
import { releaseAllControls } from "./input-release";
import { interactWithStationSeat, leaveStationSeat } from "./station-seats";
import {
  SenderError,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import { LAB_INTERACTIONS } from "@sidereal/content/interactions";
import {
  DEFAULT_INTERACTION_REACH_M,
  interactionLineOfSight,
  validateInteraction,
} from "@sidereal/sim/interactions";
import {
  interactionRules,
  pinNewInteractionObject,
} from "./interaction-definitions";
import { CABIN_PARTITIONS } from "@sidereal/content/interior";
const cabinLineOfSight = (ax: number, ay: number, bx: number, by: number) =>
  interactionLineOfSight(ax, ay, bx, by, CABIN_PARTITIONS);
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export function seedInteractions(ctx: Context, shipId: string) {
  const existing = new Set(
    [...ctx.db.interactionObject.by_ship.filter(shipId)].map(
      (row) => row.placementId,
    ),
  );
  for (const definition of LAB_INTERACTIONS)
    if (!existing.has(definition.placementId)) {
      const id = freshUuid(
        ctx,
        (candidate) =>
          !!ctx.db.interactionObject.id.find(candidate) ||
          !!ctx.db.interactionObjectPin?.objectId.find(candidate),
        () =>
          ctx.db.interactionObject.count() +
          (ctx.db.interactionObjectPin?.count() ?? 0n),
        "Could not seed ship interactions. Try again.",
      );
      ctx.db.interactionObject.insert({
        id,
        shipId,
        placementId: definition.placementId,
        revision: 1n,
        enabled: true,
      });
      pinNewInteractionObject(ctx, id, definition.kind);
    }
}
export function clearInteractionInput(ctx: Context, characterId: string) {
  releaseAllControls(ctx.db, characterId);
}
export function leaveCouch(
  ctx: Context,
  characterId: string,
  reason: "stand" | "disconnect" | "auth-loss" = "stand",
) {
  if (leaveStationSeat(ctx, characterId)) return;
  if (releaseConstructionSeat(ctx, characterId, reason).handled) return;
  const seat = ctx.db.couchSeat.characterId.find(characterId);
  if (!seat) return;
  const object = ctx.db.interactionObject.id.find(seat.objectId);
  const definition = LAB_INTERACTIONS.find(
    (d) => d.placementId === object?.placementId,
  );
  const actor = ctx.db.character.id.find(characterId);
  ctx.db.couchSeat.characterId.delete(characterId);
  if (object)
    ctx.db.interactionObject.id.update({
      ...object,
      revision: object.revision + 1n,
    });
  if (actor && definition)
    commitFlightCharacter(
      ctx,
      {
        ...actor,
        localX: definition.approachX,
        localY: definition.approachY,
        sprinting: false,
      },
      (row) => saveCharacter(ctx, row),
    );
  clearInteractionInput(ctx, characterId);
}
export const interactionProjection = t.row("VisibleInteraction", {
  id: t.string().primaryKey(),
  placementId: t.string(),
  assetId: t.string(),
  name: t.string(),
  kind: t.string(),
  localX: t.f64(),
  localY: t.f64(),
  revision: t.u64(),
  enabled: t.bool(),
  occupied: t.bool(),
  seatedByYou: t.bool(),
  reachable: t.bool(),
});
export function interactionView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  if (ctx.db.constructionLocation.characterId.find(actor.id))
    return constructionInteractionView(ctx);
  return [...ctx.db.interactionObject.by_ship.filter(actor.shipId)].flatMap(
    (object) => {
      const d = LAB_INTERACTIONS.find(
        (d) => d.placementId === object.placementId,
      );
      if (!d) return [];
      const seat = ctx.db.couchSeat.objectId.find(object.id);
      return [
        {
          id: object.id,
          placementId: d.placementId,
          assetId: d.assetId,
          name: d.name,
          kind: d.kind,
          localX: d.x,
          localY: d.y,
          revision: object.revision,
          enabled: object.enabled,
          occupied: !!seat,
          seatedByYou: seat?.characterId === actor.id,
          reachable:
            Math.hypot(actor.localX - d.x, actor.localY - d.y) <=
              (interactionRules(ctx.db, object.id, d.kind)?.reachM ??
                DEFAULT_INTERACTION_REACH_M) &&
            cabinLineOfSight(
              actor.localX,
              actor.localY,
              d.approachX,
              d.approachY,
            ),
        },
      ];
    },
  );
}
export function interact(
  ctx: Context,
  args: {
    objectId: string;
    action: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  if (interactWithStationSeat(ctx, args)) return;
  if (interactWithConstructionObject(ctx, args)) return;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  const object = ctx.db.interactionObject.id.find(args.objectId);
  const d = LAB_INTERACTIONS.find((d) => d.placementId === object?.placementId);
  if (!object || object.shipId !== actor.shipId || !d)
    throw new SenderError("Object unavailable");
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(args.operationId))
    throw new SenderError("Invalid operation ID");
  const distance = Math.hypot(actor.localX - d.x, actor.localY - d.y);
  const rules = interactionRules(ctx.db, object.id, d.kind);
  if (
    distance > (rules?.reachM ?? DEFAULT_INTERACTION_REACH_M) ||
    !cabinLineOfSight(actor.localX, actor.localY, d.approachX, d.approachY)
  )
    throw new SenderError("Move closer to the object");
  const request = JSON.stringify({
    ...args,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipts = [...ctx.db.interactionReceipt.by_character.filter(actor.id)];
  const previous = receipts.find((r) => r.operationId === args.operationId);
  if (previous) {
    if (previous.request !== request)
      throw new SenderError("Operation ID already used");
    return;
  }
  if (object.revision !== args.expectedRevision)
    throw new SenderError("Object changed; try again");
  const occupied = ctx.db.couchSeat.objectId.find(object.id);
  try {
    validateInteraction(
      d.kind,
      args.action,
      distance,
      !!occupied,
      occupied?.characterId === actor.id,
      rules,
    );
  } catch (error) {
    throw new SenderError(
      error instanceof Error ? error.message : "Invalid interaction",
    );
  }
  const receiptId = freshUuid(
    ctx,
    (candidate) => !!ctx.db.interactionReceipt.id.find(candidate),
    () => ctx.db.interactionReceipt.count(),
    "Could not record interaction. Try again.",
  );
  if (args.action === "sit") {
    clearAim(ctx, actor.id);
    leaveCouch(ctx, actor.id);
    const helm = ctx.db.station.shipId.find(actor.shipId);
    if (helm?.occupantId === actor.id)
      ctx.db.station.id.update({ ...helm, occupantId: undefined });
    ctx.db.couchSeat.insert({ characterId: actor.id, objectId: object.id });
    commitFlightCharacter(
      ctx,
      {
        ...actor,
        localX: d.seatX,
        localY: d.seatY,
        sprinting: false,
      },
      (row) => saveCharacter(ctx, row),
    );
    clearInteractionInput(ctx, actor.id);
  } else if (args.action === "stand") {
    ctx.db.couchSeat.characterId.delete(actor.id);
    commitFlightCharacter(
      ctx,
      {
        ...actor,
        localX: d.approachX,
        localY: d.approachY,
        sprinting: false,
      },
      (row) => saveCharacter(ctx, row),
    );
    clearInteractionInput(ctx, actor.id);
  }
  ctx.db.interactionObject.id.update({
    ...object,
    revision: object.revision + 1n,
    enabled:
      args.action === "set-light-on"
        ? true
        : args.action === "set-light-off"
          ? false
          : object.enabled,
  });
  ctx.db.interactionReceipt.insert({
    id: receiptId,
    characterId: actor.id,
    operationId: args.operationId,
    request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  if (receipts.length >= 128)
    for (const receipt of receipts
      .sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1))
      .slice(0, receipts.length - 127))
      ctx.db.interactionReceipt.id.delete(receipt.id);
}
