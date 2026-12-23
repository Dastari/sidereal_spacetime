/**
 * Server adapter for medkit use (#470). `use_inventory_item` and the hotbar only start a use here;
 * the world tick finishes or stops it. The medkit leaves the inventory in the same transaction that
 * restores the health, so a stopped use costs nothing. Rules and reasons: sim `medkit-use`.
 */
import { nothingIsLost } from "./drones";
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import {
  freshVitals,
  healCharacter,
  settledVitals,
} from "@sidereal/sim/combat-damage";
import {
  medkitInterruption,
  millisToMicros,
  waitSeconds,
  type MedkitCondition,
  type MedkitInterruption,
} from "@sidereal/sim/medkit-use";
import { activeCharacterFor } from "./active-character";
import { vitalsOf } from "./character-death";
import { isDead } from "./combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { recordLifecycleEvent } from "./lifecycle";
import { effectsOf } from "./progression";
import { wornFigures } from "./item-gear";
import { forgetRoll } from "./item-rolls";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type ItemRow = NonNullable<
  ReturnType<Context["db"]["inventoryItem"]["id"]["find"]>
>;
type UseRow = NonNullable<
  ReturnType<Context["db"]["medkitUse"]["characterId"]["find"]>
>;

function fail(message: string): never {
  throw new SenderError(message);
}

export function medkitEffect(definitionId: string) {
  const effect = Object.hasOwn(CONSUMABLE_EFFECTS, definitionId)
    ? CONSUMABLE_EFFECTS[definitionId]
    : undefined;
  return effect?.kind === "heal_self" ? effect : undefined;
}

/** Worn, or inside something the character wears or has in the pockets. */
function isCarried(ctx: Context, item: ItemRow) {
  let containerId = item.containerId;
  if (item.equipmentSlot) return true;
  for (let depth = 0; depth < 7; depth++) {
    const container = ctx.db.inventoryContainer.id.find(containerId);
    if (!container || container.characterId !== item.characterId) return false;
    if (!container.parentItemId) return container.carried;
    const parent = ctx.db.inventoryItem.id.find(container.parentItemId);
    if (!parent || parent.characterId !== item.characterId) return false;
    if (parent.equipmentSlot) return true;
    containerId = parent.containerId;
  }
  return false;
}

function condition(
  ctx: Context,
  characterId: string,
  itemId: string,
): MedkitCondition {
  const actor = ctx.db.character.id.find(characterId);
  const item = ctx.db.inventoryItem.id.find(itemId);
  const pilot = ctx.db.constructionPilotSeat.characterId.find(characterId);
  const couch = ctx.db.couchSeat.characterId.find(characterId);
  const station = actor && ctx.db.station.shipId.find(actor.shipId);
  let hand = "";
  for (const row of ctx.db.inventoryItem.by_character.filter(characterId))
    if (row.equipmentSlot === "hand") hand = row.id;
  return {
    connected: !!actor?.connected,
    dead: isDead(ctx, characterId),
    stunned:
      (ctx.db.combatAction.characterId.find(characterId)?.stunnedUntilMicros ??
        0n) > ctx.timestamp.microsSinceUnixEpoch,
    sprinting: !!actor?.sprinting,
    cycling: !!ctx.db.evaAirlockCycle.characterId.find(characterId),
    seat: JSON.stringify([
      actor?.shipId ?? "",
      !!pilot,
      couch?.objectId ?? "",
      station?.occupantId === characterId,
      !!ctx.db.evaBody.characterId.find(characterId),
    ]),
    hand,
    kit:
      item && item.characterId === characterId && isCarried(ctx, item)
        ? JSON.stringify([
            item.containerId,
            item.equipmentSlot,
            item.x,
            item.y,
            item.rotated,
          ])
        : "",
  };
}

/** Start using a carried medkit. Refusals leave everything as it was. */
export function startMedkit(
  ctx: Context,
  actor: { id: string },
  item: { id: string; definitionId: string },
) {
  const effect = medkitEffect(item.definitionId);
  if (!effect) fail("Item cannot be used");
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (ctx.db.medkitUse.characterId.find(actor.id))
    fail("Already using a medkit");
  const wait = waitSeconds(
    ctx.db.medkitWait.characterId.find(actor.id)?.readyMicros ?? 0n,
    now,
  );
  if (wait) fail(`Next medkit in ${wait} s`);
  const vitals = ctx.db.characterVitals.characterId.find(actor.id);
  const settled = vitals && settledVitals(vitalsOf(vitals), now);
  if (!settled || settled.health >= settled.maxHealth)
    fail("Health is already full");
  const state = condition(ctx, actor.id, item.id);
  if (state.stunned) fail("You are stunned");
  if (state.cycling) fail("Wait for the airlock to finish");
  if (state.sprinting) fail("Stop sprinting to use a medkit");
  const action = ctx.db.combatAction.characterId.find(actor.id);
  if (
    action &&
    action.reloadUntilMicros > now &&
    action.reloadItemId === state.hand
  )
    fail("Finish reloading first");
  if (!state.kit) fail("Carry the item before using it");
  ctx.db.medkitUse.insert({
    characterId: actor.id,
    itemId: item.id,
    definitionId: item.definitionId,
    startedMicros: now,
    finishMicros: now + millisToMicros(effect.useMs),
    seat: state.seat,
    hand: state.hand,
    kit: state.kit,
  });
}

function end(
  ctx: Context,
  use: UseRow,
  outcome: "healed" | MedkitInterruption,
  healed = 0,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.medkitUse.characterId.delete(use.characterId);
  const old = ctx.db.medkitWait.characterId.find(use.characterId);
  const waitMs = medkitEffect(use.definitionId)?.waitMs ?? 0;
  const row = {
    characterId: use.characterId,
    sequence: (old?.sequence ?? 0n) + 1n,
    readyMicros:
      outcome === "healed"
        ? now + millisToMicros(waitMs)
        : (old?.readyMicros ?? 0n),
    endedMicros: now,
    outcome,
    healed,
  };
  if (old) ctx.db.medkitWait.characterId.update(row);
  else ctx.db.medkitWait.insert(row);
}

/** Stop a running use now. The medkit is kept and no wait starts; nothing happens without one. */
export function interruptMedkit(
  ctx: Context,
  characterId: string,
  reason: MedkitInterruption,
) {
  const use = ctx.db.medkitUse?.characterId.find(characterId);
  if (use) end(ctx, use, reason);
}

/** The player's own cancel. Safe to repeat. */
export function cancelMedkit(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  interruptMedkit(ctx, actor.id, "cancelled");
}

/** Take one unit of an item out of the game, with its hotbar, pin and energy rows. */
export function spendItemUnit(
  ctx: Context,
  item: ItemRow,
  cause: { causationId: string; actorId: string },
  reason = "consumed",
) {
  if (nothingIsLost(ctx, item.characterId)) return;
  const quantity = item.quantity ?? 1;
  const object = {
    objectId: item.id,
    objectKind: "item" as const,
    definitionRef: item.definitionId,
    frameId: item.containerId,
  };
  if (quantity > 1) {
    ctx.db.inventoryItem.id.update({ ...item, quantity: quantity - 1 });
    recordLifecycleEvent(ctx, object, "object.updated", cause, {
      quantity: quantity - 1,
      consumed: 1,
    });
    return;
  }
  ctx.db.inventoryItem.id.delete(item.id);
  if (ctx.db.inventoryItemPin?.itemId.find(item.id))
    ctx.db.inventoryItemPin.itemId.delete(item.id);
  if (ctx.db.weaponEnergy?.itemId.find(item.id))
    ctx.db.weaponEnergy.itemId.delete(item.id);
  forgetRoll(ctx, item.id);
  if (ctx.db.inventoryHotbar)
    for (const h of ctx.db.inventoryHotbar.by_character.filter(
      item.characterId,
    ))
      if (h.itemId === item.id)
        ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
  recordLifecycleEvent(ctx, object, "object.destroyed", cause, {
    reason,
  });
}

/** The heal lands: health up, one medkit gone, the wait begins. One transaction. */
function finish(ctx: Context, use: UseRow) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const effect = medkitEffect(use.definitionId);
  const item = ctx.db.inventoryItem.id.find(use.itemId);
  if (!effect || !item || item.definitionId !== use.definitionId)
    return end(ctx, use, "kit");
  const row = ctx.db.characterVitals.characterId.find(use.characterId);
  const vitals = settledVitals(row ? vitalsOf(row) : freshVitals(now), now);
  // Regeneration can fill the last points during the 2 s: keep the medkit.
  if (!row || vitals.health >= vitals.maxHealth) return end(ctx, use, "full");
  const healed = healCharacter(
    vitals,
    effect.healAmount *
      (1 +
        effectsOf(ctx.db, use.characterId).medkitHealth +
        wornFigures(ctx.db, use.characterId).medicine / 100),
    now,
  );
  ctx.db.characterVitals.characterId.update({ ...row, ...healed.vitals });
  const before = legacyInventorySnapshot(ctx, use.characterId);
  spendItemUnit(ctx, item, {
    causationId: `medkit:${use.characterId}@${use.startedMicros}`,
    actorId: use.characterId,
  });
  const state = ctx.db.inventoryState.characterId.find(use.characterId);
  if (state)
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
  synchronizeLegacyInventory(ctx, use.characterId, before);
  const shipId = ctx.db.character.id.find(use.characterId)?.shipId;
  if (shipId) markShipFlightDirty(ctx, shipId);
  end(ctx, use, "healed", healed.applied);
}

/** World tick: stop or finish every running use. Rows last 2 s, so the table stays tiny. */
export function stepMedkits(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const use of [...ctx.db.medkitUse.iter()]) {
    const reason = medkitInterruption(
      use,
      condition(ctx, use.characterId, use.itemId),
    );
    if (reason) end(ctx, use, reason);
    else if (now >= use.finishMicros) finish(ctx, use);
  }
}

export const medkitProjection = t.row("OwnMedkitUseRow", {
  characterId: t.string().primaryKey(),
  /** The medkit in use, "" when none. */
  itemId: t.string(),
  startedMicros: t.u64(),
  finishMicros: t.u64(),
  /** The next use may start from here. */
  readyMicros: t.u64(),
  sequence: t.u64(),
  endedMicros: t.u64(),
  outcome: t.string(),
  healed: t.f64(),
});
/** The player's own running use, wait and latest result. */
export function ownMedkitView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const use = ctx.db.medkitUse.characterId.find(actor.id);
  const wait = ctx.db.medkitWait.characterId.find(actor.id);
  if (!use && !wait) return [];
  return [
    {
      characterId: actor.id,
      itemId: use?.itemId ?? "",
      startedMicros: use?.startedMicros ?? 0n,
      finishMicros: use?.finishMicros ?? 0n,
      readyMicros: wait?.readyMicros ?? 0n,
      sequence: wait?.sequence ?? 0n,
      endedMicros: wait?.endedMicros ?? 0n,
      outcome: wait?.outcome ?? "",
      healed: wait?.healed ?? 0,
    },
  ];
}

export const visibleMedkitProjection = t.row("VisibleMedkitUseRow", {
  characterId: t.string().primaryKey(),
  definitionId: t.string(),
  startedMicros: t.u64(),
  finishMicros: t.u64(),
});
/** Running uses of bodies the viewer already sees (deck or space), the viewer included. No item
 * ids, waits, results or health. */
export function visibleMedkitView(ctx: ReadContext, bodies: Iterable<string>) {
  const out = [];
  for (const characterId of new Set(bodies)) {
    const use = ctx.db.medkitUse.characterId.find(characterId);
    if (use)
      out.push({
        characterId,
        definitionId: use.definitionId,
        startedMicros: use.startedMicros,
        finishMicros: use.finishMicros,
      });
  }
  return out;
}
