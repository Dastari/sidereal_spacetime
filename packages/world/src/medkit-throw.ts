/**
 * A thrown medkit (#471): it leaves the bag at once, flies to where the person stood, and heals whoever
 * it was meant for when they are still there. Otherwise it lies on the deck for anybody to pick up.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { settledVitals } from "@sidereal/sim/combat-damage";
import { hasTalent, showCue } from "./ability-state";
import { isTestCopy } from "./armoury";
import { vitalsOf } from "./character-death";
import { isDead } from "./combat-damage";
import { apartM, deckOf } from "./cover";
import { nothingIsLost } from "./drones";
import { access } from "./inventory";
import { groundWrapper } from "./inventory-ground";
import { createGroundAccess } from "./inventory-ground-access";
import { commitPin, itemDefinitions } from "./item-definitions";
import { recordLifecycleEvent } from "./lifecycle";
import { takeCarriedMedkit, treatAtOnce } from "./medkit-use";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;
type Flight = NonNullable<
  ReturnType<Context["db"]["medkitFlight"]["characterId"]["find"]>
>;
/** The sign of somebody who caught one. */
export const CAUGHT = "caught-medkit";
const CAUGHT_MS = 1_200;

/** Spends the best medkit and sends it on its way. Returns how long it flies, in milliseconds. */
export function throwKit(ctx: Context, actor: Actor, target: Actor) {
  const carried = takeCarriedMedkit(ctx, actor.id)!,
    // What costs nothing leaves nothing behind.
    free = nothingIsLost(ctx, actor.id) || isTestCopy(ctx, carried.id),
    space = !!ctx.db.evaBody.characterId.find(actor.id),
    { localX, localY } = target,
    itemId = ctx.newUuidV4().toString();
  let placementId = "";
  if (!free && !space && access(ctx))
    try {
      placementId = createGroundAccess(ctx, {
        ...actor,
        localX,
        localY,
      }).drop(itemId);
    } catch {
      // No place for things on this deck: what nobody catches is gone.
    }
  const { definitionId } = takeCarriedMedkit(ctx, actor.id, true)!;
  const { throwMps, throwMinMs } = ABILITY_RULES,
    ms = Math.max(
      throwMinMs,
      ((apartM(ctx, actor, target) ?? 0) / throwMps) * 1000,
    );
  const row = {
    characterId: actor.id,
    targetId: target.id,
    definitionId,
    landsMicros:
      ctx.timestamp.microsSinceUnixEpoch + BigInt(Math.round(ms)) * 1000n,
    frameId: space ? "" : actor.shipId,
    deckId: space ? "" : deckOf(ctx, actor.id),
    localX,
    localY,
    itemId: placementId && itemId,
    placementId,
  };
  if (ctx.db.medkitFlight.characterId.find(actor.id))
    ctx.db.medkitFlight.characterId.update(row);
  else ctx.db.medkitFlight.insert(row);
  return ms;
}

/** World tick: what has landed by now. */
export function stepThrownKits(ctx: Context) {
  if (!ctx.db.medkitFlight.count()) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const flight of [...ctx.db.medkitFlight.iter()])
    if (flight.landsMicros <= now) {
      ctx.db.medkitFlight.characterId.delete(flight.characterId);
      if (catches(ctx, flight, now)) {
        const { characterId, targetId, definitionId } = flight;
        treatAtOnce(ctx, characterId, targetId, definitionId, 1);
        showCue(ctx, targetId, CAUGHT, CAUGHT_MS);
        if (hasTalent(ctx.db, characterId, "throw-medkit+"))
          treatAtOnce(
            ctx,
            ...([characterId, characterId, definitionId] as const),
            ABILITY_RULES.throwSelf,
          );
      } else if (flight.itemId) layDown(ctx, flight);
    }
}
function catches(ctx: Context, flight: Flight, now: bigint) {
  const body = ctx.db.character.id.find(flight.targetId),
    row = ctx.db.characterVitals.characterId.find(flight.targetId);
  if (!body?.connected || !row || isDead(ctx, body.id)) return false;
  if (settledVitals(vitalsOf(row), now).health >= row.maxHealth) return false;
  const space = !!ctx.db.evaBody.characterId.find(body.id);
  if (space || !flight.frameId) return space && !flight.frameId;
  return (
    body.shipId === flight.frameId &&
    deckOf(ctx, body.id) === flight.deckId &&
    Math.hypot(body.localX - flight.localX, body.localY - flight.localY) <=
      ABILITY_RULES.catchM
  );
}
function layDown(ctx: Context, flight: Flight) {
  const { characterId, definitionId, itemId, placementId } = flight,
    pockets = [
      ...ctx.db.inventoryContainer.by_character.filter(characterId),
    ].find((c) => c.carried && !c.parentItemId && c.kind === "grid"),
    state = ctx.db.inventoryState.characterId.find(characterId);
  if (!pockets || !state) return;
  const before = legacyInventorySnapshot(ctx, characterId),
    defs = itemDefinitions(ctx);
  defs.stage(itemId, definitionId);
  const { container, binding } = groundWrapper(
    ctx,
    pockets,
    defs.item({ id: itemId, definitionId }),
    { ...flight, shipId: flight.frameId },
    placementId,
  );
  ctx.db.inventoryContainer.insert(container);
  ctx.db.storageBinding.insert(binding);
  ctx.db.inventoryItem.insert({
    grade: 1,
    id: itemId,
    characterId,
    definitionId,
    containerId: container.id,
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  commitPin(ctx, defs, itemId);
  recordLifecycleEvent(
    ctx,
    {
      objectId: itemId,
      objectKind: "item",
      definitionRef: definitionId,
      frameId: container.id,
    },
    "object.created",
    {
      causationId: `medkit-throw:${characterId}@${flight.landsMicros}`,
      actorId: characterId,
    },
    { reason: "thrown" },
  );
  ctx.db.inventoryState.characterId.update({
    ...state,
    revision: state.revision + 1n,
  });
  synchronizeLegacyInventory(ctx, characterId, before);
}
