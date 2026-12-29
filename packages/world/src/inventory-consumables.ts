import { EXTINGUISHER, FIRE } from "@sidereal/sim/ship-fire";
import { showSoon } from "./combat-told";
import { serviceAir } from "./ship-air";
import { isTestCopy, noteReload } from "./armoury";
import { nothingIsLost } from "./drones";
import { SenderError } from "spacetimedb/server";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import { evaSuitCheck } from "@sidereal/content/crew-wardrobe";
import {
  AMMO_REFILL_SPECS,
  isCompatibleAmmoItem,
  weaponSupplyKind,
} from "@sidereal/content/weapon-ammunition";
import {
  canReloadWeapon,
  reloadUntil,
  settledWeaponEnergy,
} from "@sidereal/sim/combat";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { clearAim, isStunned } from "./combat";
import { isDead } from "./combat-damage";
import { normalizeSuit, writeSuit } from "./eva";
import { access, transaction } from "./inventory";
import { reloadTimeNow, swallow } from "./substances";
import { showUse } from "./crew-work";
import { interruptMedkit, spendItemUnit, startMedkit } from "./medkit-use";

type Context = Parameters<typeof transaction>[0];
type Mutation = Parameters<typeof transaction>[1];
type Access = NonNullable<ReturnType<typeof access>> & { causationId?: string };

function fail(message: string): never {
  throw new SenderError(message);
}

/** Oxygen that somebody carried, into the suit they wear, in space as well as aboard (#1437). */
function addSuitOxygen(ctx: Context, a: Access, litres: number) {
  const worn = a.data.items.flatMap((i) =>
    i.equipmentSlot ? { slot: i.equipmentSlot, id: i.definitionId } : [],
  );
  if (!evaSuitCheck(worn).ready) fail("Wear a complete space suit first");
  const row = ctx.db.evaSuit.characterId.find(a.actor.id),
    suit = row && normalizeSuit(row),
    full = EVA_SUIT_RESOURCES.maxOxygenLitres;
  if (!suit || suit.oxygenLitres > full - 1)
    fail("The oxygen tank of your suit is full");
  writeSuit(ctx, {
    ...suit,
    oxygenLitres: Math.min(full, suit.oxygenLitres + litres),
    revision: suit.revision + 1n,
  });
}

/** Use one carried consumable inside an active inventory transaction. Everything but a medkit is
 * consumed at once. */
export function useItemInternal(
  ctx: Context,
  a: Access,
  itemId: string,
  targetItemId = "",
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (isDead(ctx, a.actor.id)) fail("You are dead");
  if (isStunned(ctx, a.actor.id, now)) fail("You are stunned");
  const item = a.data.items.find((i) => i.id === itemId);
  if (!item) fail("Item is unavailable");
  const carried =
    Boolean(item.equipmentSlot) || a.carriedContainer(item.containerId);
  if (!carried) fail("Carry the item before using it");
  if (a.data.containers.some((c) => c.parentItemId === item.id))
    fail("Container or reservoir items cannot be consumed");
  const effect = CONSUMABLE_EFFECTS[item.definitionId];
  const refillSpec = AMMO_REFILL_SPECS[item.definitionId];
  const isMagazineRefill = refillSpec?.supplyKind === "magazine";
  if (!effect && !isMagazineRefill) fail("Item cannot be used");

  // A medkit takes time: this only starts it, and the item is spent when the heal lands.
  if (effect?.kind === "heal_self") return startMedkit(ctx, a.actor, item);
  interruptMedkit(ctx, a.actor.id, "hands");
  // Rounds that cost the player nothing: test ones, or anything in the arena.
  const free = isTestCopy(ctx, item.id) || nothingIsLost(ctx, a.actor.id);
  if (effect?.kind === "substance") {
    if (nothingIsLost(ctx, a.actor.id)) fail("Not in the arena");
    swallow(ctx, a.actor.id, item.definitionId);
    showUse(ctx, a.actor, item.definitionId, "mouth");
  } else if (effect?.kind === "ship_air") {
    if (free) fail("Use real supplies aboard your ship");
    const held = a.data.items.find(
      (i) => i.equipmentSlot === "hand" && i.definitionId === EXTINGUISHER,
    );
    if (effect.service === "water" && targetItemId) {
      if (!held || targetItemId !== held.id)
        fail("Hold the extinguisher to refill it");
      const charge = ctx.db.weaponEnergy.itemId.find(held.id);
      if (!charge || charge.energy >= 1) fail("Extinguisher already full");
      ctx.db.weaponEnergy.itemId.update({
        ...charge,
        energy: Math.min(1, charge.energy + FIRE.refill),
        revision: charge.revision + 1n,
      });
    } else serviceAir(ctx, a.actor, effect.service);
  } else if (effect?.kind === "suit_oxygen") {
    addSuitOxygen(ctx, a, effect.litres);
    showUse(ctx, a.actor, item.definitionId, "suit");
  } else if (effect?.kind === "recharge_weapon") {
    const target = targetItemId
      ? a.data.items.find((i) => i.id === targetItemId)
      : a.data.items.find((i) => i.equipmentSlot === "hand");
    if (!target) fail("Select or equip a weapon to recharge");
    const targetCarried =
      Boolean(target.equipmentSlot) || a.carriedContainer(target.containerId);
    if (!targetCarried) fail("Carry the weapon before recharging it");
    const weaponDef = a.defs.weapon(target);
    if (!weaponDef) fail("Target item is not a rechargeable weapon");
    if (weaponSupplyKind(target.definitionId) !== "battery")
      fail("Power cells only recharge battery-powered weapons");
    const action = ctx.db.combatAction?.characterId.find(a.actor.id);
    const oldEnergy = ctx.db.weaponEnergy.itemId.find(target.id);
    if (
      (action?.reloadItemId === target.id && action.reloadUntilMicros > now) ||
      (oldEnergy?.checkpointMicros ?? 0n) > now
    )
      fail("Cannot recharge a weapon while reloading");
    const currentEnergy = oldEnergy
      ? settledWeaponEnergy(
          target.definitionId,
          oldEnergy.energy,
          weaponDef.capacity,
          oldEnergy.checkpointMicros,
          oldEnergy.lastShotMicros,
          now,
        )
      : weaponDef.capacity;
    if (currentEnergy >= weaponDef.capacity)
      fail("Weapon is already at full energy");
    const nextEnergy = Math.min(
      weaponDef.capacity,
      currentEnergy + effect.energyAmount,
    );
    noteReload(ctx, a.actor.id, target.id, {
      before: currentEnergy,
      after: nextEnergy,
      paid: free ? 0 : effect.energyAmount,
    });
    const energyRow = {
      itemId: target.id,
      energy: nextEnergy,
      checkpointMicros: now,
      lastShotMicros: oldEnergy?.lastShotMicros ?? 0n,
      revision: (oldEnergy?.revision ?? 0n) + 1n,
      shotSequence: oldEnergy?.shotSequence ?? 0n,
      lastShotAngle: oldEnergy?.lastShotAngle ?? 0,
      kept: oldEnergy?.kept ?? 0,
    };
    if (oldEnergy) ctx.db.weaponEnergy.itemId.update(energyRow);
    else ctx.db.weaponEnergy.insert(energyRow);
  } else if (isMagazineRefill) {
    const target = targetItemId
      ? a.data.items.find((i) => i.id === targetItemId)
      : a.data.items.find((i) => i.equipmentSlot === "hand");
    if (!target) fail("Select or equip a compatible weapon to reload");
    const targetCarried =
      Boolean(target.equipmentSlot) || a.carriedContainer(target.containerId);
    if (!targetCarried) fail("Carry the weapon before reloading it");
    const weaponDef = a.defs.weapon(target);
    if (!weaponDef) fail("Target item is not a reloadable weapon");
    if (!isCompatibleAmmoItem(target.definitionId, item.definitionId))
      fail("Incompatible magazine for this weapon");
    const action = ctx.db.combatAction?.characterId.find(a.actor.id);
    const oldEnergy = ctx.db.weaponEnergy.itemId.find(target.id);
    if (
      (action?.reloadItemId === target.id && action.reloadUntilMicros > now) ||
      (oldEnergy?.checkpointMicros ?? 0n) > now
    )
      fail("Weapon is already reloading");
    const currentEnergy = oldEnergy
      ? settledWeaponEnergy(
          target.definitionId,
          oldEnergy.energy,
          weaponDef.capacity,
          oldEnergy.checkpointMicros,
          oldEnergy.lastShotMicros,
          now,
        )
      : weaponDef.capacity;
    if (
      !canReloadWeapon(
        target.definitionId,
        currentEnergy,
        weaponDef.capacity,
        weaponDef.shotCost,
      )
    )
      fail("Weapon magazine is already full");
    noteReload(ctx, a.actor.id, target.id, {
      before: currentEnergy,
      after: weaponDef.capacity,
      paid: free ? 0 : weaponDef.capacity,
    });
    const until = weaponDef.reloadMs
      ? reloadUntil(now, reloadTimeNow(ctx, a.actor.id, weaponDef.reloadMs))
      : now;
    const energyRow = {
      itemId: target.id,
      energy: weaponDef.capacity,
      checkpointMicros: until,
      lastShotMicros: oldEnergy?.lastShotMicros ?? 0n,
      revision: (oldEnergy?.revision ?? 0n) + 1n,
      shotSequence: oldEnergy?.shotSequence ?? 0n,
      lastShotAngle: oldEnergy?.lastShotAngle ?? 0,
      kept: oldEnergy?.kept ?? 0,
    };
    if (oldEnergy) ctx.db.weaponEnergy.itemId.update(energyRow);
    else ctx.db.weaponEnergy.insert(energyRow);
    if (weaponDef.reloadMs && ctx.db.combatAction) {
      const started = {
        reloadStartMicros: now,
        reloadFromEnergy: currentEnergy,
        reloadPaid: !free,
      };
      const nextAction = action
        ? {
            ...action,
            shipId: a.actor.shipId,
            definitionId: target.definitionId,
            reloadSequence: action.reloadSequence + 1n,
            reloadItemId: target.id,
            reloadUntilMicros: until,
            // Half Load may stop this one too: without its own start it would count as nearly done.
            ...started,
          }
        : {
            characterId: a.actor.id,
            shipId: a.actor.shipId,
            deckId: "",
            definitionId: target.definitionId,
            mode: "",
            shotSequence: 0n,
            shotMicros: 0n,
            originX: 0,
            originY: 0,
            pointsJson: "[]",
            landX: 0,
            landY: 0,
            detonateMicros: 0n,
            detonated: false,
            blastRadiusM: 0,
            reloadSequence: 1n,
            reloadItemId: target.id,
            reloadUntilMicros: until,
            stunnedUntilMicros: 0n,
            stunSequence: 0n,
            spinItemId: "",
            spinStartMicros: 0n,
            spinShotMicros: 0n,
            ...started,
          };
      if (action) ctx.db.combatAction.characterId.update(nextAction);
      else ctx.db.combatAction.insert(nextAction);
      showSoon(a.actor.id);
    }
  }

  spendItemUnit(ctx, ctx.db.inventoryItem.id.find(item.id)!, {
    causationId: a.causationId ?? `consume:${a.actor.id}`,
    actorId: a.actor.id,
  });
  if (item.equipmentSlot === "hand" && ctx.db.combatAim)
    clearAim(ctx, a.actor.id);
}

export function useInventoryItem(
  ctx: Context,
  args: Mutation & { itemId: string; targetItemId: string },
) {
  transaction(ctx, args, "use-item", [args.itemId, args.targetItemId], (a) => {
    useItemInternal(ctx, a, args.itemId, args.targetItemId);
  });
}
