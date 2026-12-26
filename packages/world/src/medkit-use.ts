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
import { ABILITY_RULES } from "@sidereal/content/progression";
import { abilityOf } from "@sidereal/sim/abilities";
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
import {
  SHIELD_PATIENT,
  TREAT,
  abilityKey,
  effectsOf,
  hasTalent,
  setWait,
  showCue,
} from "./ability-state";
import { wornFigures } from "./item-gear";
import { forgetRoll } from "./item-rolls";
import { clearThrow, peopleNear } from "./people-near";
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

/** Somebody hurt right beside the player (#1465). */
function patientBeside(ctx: Context, characterId: string) {
  const actor = ctx.db.character.id.find(characterId),
    now = ctx.timestamp.microsSinceUnixEpoch,
    { treatReachM } = ABILITY_RULES;
  return (
    actor &&
    peopleNear(ctx, actor, treatReachM).find((body) => {
      const row = ctx.db.characterVitals.characterId.find(body.id);
      return (
        !!row &&
        settledVitals(vitalsOf(row), now).health < row.maxHealth &&
        clearThrow(ctx, actor, body, treatReachM)
      );
    })
  );
}
/** Start using a carried medkit. Refusals leave everything as it was. Who is not hurt treats the
 * nearest hurt person beside them. */
export function startMedkit(
  ctx: Context,
  actor: { id: string },
  item: { id: string; definitionId: string },
  slow = false,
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
  const patient =
    (!settled || settled.health >= settled.maxHealth) && !slow
      ? patientBeside(ctx, actor.id)
      : undefined;
  if (!patient && (!settled || settled.health >= settled.maxHealth))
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
    slow,
    patientId: patient?.id ?? "",
  });
  if (!patient) return;
  showCue(ctx, actor.id, TREAT, effect.useMs, patient.id);
  // Shield the Patient: a treatment that is broken off does not protect again at once.
  const rests =
    ctx.db.abilityWait.key.find(abilityKey(actor.id, SHIELD_PATIENT))
      ?.readyMicros ?? 0n;
  if (!hasTalent(ctx.db, actor.id, SHIELD_PATIENT) || rests > now) return;
  for (const id of [actor.id, patient.id])
    showCue(ctx, id, SHIELD_PATIENT, effect.useMs);
  setWait(ctx, actor.id, SHIELD_PATIENT, ABILITY_RULES.shieldRestMs);
}
/**
 * The carried medkit that heals most, the first of equals by id. With `spend` it is used up at once
 * and the wait begins, as if the use had just finished.
 */
export function takeCarriedMedkit(
  ctx: Context,
  characterId: string,
  spend = false,
): ItemRow | undefined {
  const strength = (item: ItemRow) =>
    medkitEffect(item.definitionId)?.healAmount ?? 0;
  const item = [...ctx.db.inventoryItem.by_character.filter(characterId)]
    .filter((i) => strength(i) > 0 && isCarried(ctx, i))
    .sort((a, b) => strength(b) - strength(a) || (a.id < b.id ? -1 : 1))[0];
  if (item && spend) {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    spendMedkit(ctx, characterId, item, `medkit:${characterId}@${now}`);
    end(ctx, { characterId, definitionId: item.definitionId }, "healed");
  }
  return item;
}

function end(
  ctx: Context,
  use: Pick<UseRow, "characterId" | "definitionId"> & { patientId?: string },
  outcome: "healed" | "treated" | MedkitInterruption,
  healed = 0,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.medkitUse.characterId.delete(use.characterId);
  if (use.patientId) {
    ctx.db.abilityCue.key.delete(abilityKey(use.characterId, TREAT));
    for (const id of [use.characterId, use.patientId])
      ctx.db.abilityCue.key.delete(abilityKey(id, SHIELD_PATIENT));
  }
  const old = ctx.db.medkitWait.characterId.find(use.characterId);
  const waitMs = medkitEffect(use.definitionId)?.waitMs ?? 0;
  const row = {
    characterId: use.characterId,
    sequence: (old?.sequence ?? 0n) + 1n,
    readyMicros:
      outcome === "healed" || outcome === "treated"
        ? now + millisToMicros(waitMs)
        : (old?.readyMicros ?? 0n),
    endedMicros: now,
    outcome,
    healed,
  };
  if (old) ctx.db.medkitWait.characterId.update(row);
  else ctx.db.medkitWait.insert(row);
}

/** How much stronger medkits are in these hands. */
const medicineOf = (ctx: Context, characterId: string) =>
  1 +
  effectsOf(ctx.db, characterId).medkitHealth +
  wornFigures(ctx.db, characterId).medicine / 100;
/** What a slow medkit heals in a second: more in all, over its whole time. */
function dosePerSecond(ctx: Context, characterId: string, amount: number) {
  return (
    (amount * ABILITY_RULES.slowDose * medicineOf(ctx, characterId)) /
    (abilityOf("slow-dose")!.lastsMs / 1000)
  );
}
/** The medkit is used up: from now on it heals slowly. */
export function startDose(ctx: Context, characterId: string, amount: number) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    { id, lastsMs } = abilityOf("slow-dose")!;
  const row = {
    characterId,
    perSecond: dosePerSecond(ctx, characterId, amount),
    untilMicros: now + millisToMicros(lastsMs),
    paidMicros: now,
  };
  if (ctx.db.slowDose.characterId.find(characterId))
    ctx.db.slowDose.characterId.update(row);
  else ctx.db.slowDose.insert(row);
  showCue(ctx, characterId, id, lastsMs);
}

/** A medkit works at once on somebody, with the skill and the gear of who gives it. */
export function treatAtOnce(
  ctx: Context,
  giverId: string,
  characterId: string,
  definitionId: string,
  share: number,
): number {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    row = ctx.db.characterVitals.characterId.find(characterId);
  if (!row) return 0;
  const { vitals, applied } = healCharacter(
    settledVitals(vitalsOf(row), now),
    (medkitEffect(definitionId)?.healAmount ?? 0) *
      medicineOf(ctx, giverId) *
      share,
    now,
  );
  ctx.db.characterVitals.characterId.update({ ...row, ...vitals });
  return applied;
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

/** Take one unit of an item, or more, out of the game, with its hotbar, pin and energy rows. */
export function spendItemUnit(
  ctx: Context,
  item: ItemRow,
  cause: { causationId: string; actorId: string },
  reason = "consumed",
  units = 1,
  /** It leaves these hands and still exists: its pin and its bonuses stay under its id (#1438). */
  keep = false,
) {
  if (nothingIsLost(ctx, item.characterId)) return;
  const quantity = item.quantity ?? 1;
  const object = {
    objectId: item.id,
    objectKind: "item" as const,
    definitionRef: item.definitionId,
    frameId: item.containerId,
  };
  if (quantity > units) {
    ctx.db.inventoryItem.id.update({ ...item, quantity: quantity - units });
    recordLifecycleEvent(ctx, object, "object.updated", cause, {
      quantity: quantity - units,
      consumed: units,
    });
    return;
  }
  ctx.db.inventoryItem.id.delete(item.id);
  if (!keep && ctx.db.inventoryItemPin?.itemId.find(item.id))
    ctx.db.inventoryItemPin.itemId.delete(item.id);
  if (ctx.db.weaponEnergy?.itemId.find(item.id))
    ctx.db.weaponEnergy.itemId.delete(item.id);
  if (!keep) forgetRoll(ctx, item.id);
  if (ctx.db.inventoryHotbar)
    for (const h of ctx.db.inventoryHotbar.by_character.filter(
      item.characterId,
    ))
      if (h.itemId === item.id)
        ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
  recordLifecycleEvent(
    ctx,
    object,
    keep ? "object.updated" : "object.destroyed",
    cause,
    { reason },
  );
}

/** The heal lands: health up, one medkit gone, the wait begins. One transaction. */
function finish(ctx: Context, use: UseRow) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const effect = medkitEffect(use.definitionId);
  const item = ctx.db.inventoryItem.id.find(use.itemId);
  if (!effect || !item || item.definitionId !== use.definitionId)
    return end(ctx, use, "kit");
  const causationId = `medkit:${use.characterId}@${use.startedMicros}`;
  if (use.patientId) {
    const applied = treatAtOnce(
      ctx,
      use.characterId,
      use.patientId,
      use.definitionId,
      1,
    );
    if (!applied) return end(ctx, use, "full");
    spendMedkit(ctx, use.characterId, item, causationId);
    return end(ctx, use, "treated", applied);
  }
  const row = ctx.db.characterVitals.characterId.find(use.characterId);
  const vitals = settledVitals(row ? vitalsOf(row) : freshVitals(now), now);
  // Regeneration can fill the last points during the 2 s: keep the medkit.
  if (!row || vitals.health >= vitals.maxHealth) return end(ctx, use, "full");
  let applied = 0;
  if (use.slow) startDose(ctx, use.characterId, effect.healAmount);
  else {
    const healed = healCharacter(
      vitals,
      effect.healAmount * medicineOf(ctx, use.characterId),
      now,
    );
    ctx.db.characterVitals.characterId.update({ ...row, ...healed.vitals });
    ({ applied } = healed);
  }
  spendMedkit(ctx, use.characterId, item, causationId);
  end(ctx, use, "healed", applied);
}
/** One medkit leaves the bags, and everything that counts them knows. */
function spendMedkit(
  ctx: Context,
  characterId: string,
  item: ItemRow,
  causationId: string,
) {
  const before = legacyInventorySnapshot(ctx, characterId);
  spendItemUnit(ctx, item, { causationId, actorId: characterId });
  const state = ctx.db.inventoryState.characterId.find(characterId);
  if (state)
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
  synchronizeLegacyInventory(ctx, characterId, before);
  const shipId = ctx.db.character.id.find(characterId)?.shipId;
  if (shipId) markShipFlightDirty(ctx, shipId);
}

/** Whoever is treated is still there, alive and in reach. Wounds that close by themselves are seen
 * at the end. */
function stillBeside(ctx: Context, use: UseRow) {
  const actor = ctx.db.character.id.find(use.characterId),
    { treatReachM } = ABILITY_RULES;
  return (
    !!actor &&
    peopleNear(ctx, actor, treatReachM).some(({ id }) => id === use.patientId)
  );
}
/** World tick: stop or finish every running use. Rows last 2 s, so the table stays tiny. */
export function stepMedkits(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const use of [...ctx.db.medkitUse.iter()]) {
    const reason =
      medkitInterruption(use, condition(ctx, use.characterId, use.itemId)) ??
      (use.patientId && !stillBeside(ctx, use) ? "apart" : undefined);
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
