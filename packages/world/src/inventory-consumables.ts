import { SenderError } from "spacetimedb/server";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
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
import { freshVitals, healCharacter } from "@sidereal/sim/combat-damage";
import { vitalsOf } from "./character-death";
import { clearAim, isStunned } from "./combat";
import { isDead } from "./combat-damage";
import { access, transaction } from "./inventory";
import { recordLifecycleEvent } from "./lifecycle";

type Context = Parameters<typeof transaction>[0];
type Mutation = Parameters<typeof transaction>[1];
type Access = NonNullable<ReturnType<typeof access>> & { causationId?: string };

function fail(message: string): never {
  throw new SenderError(message);
}

/** Consume one unit of a carried consumable item inside an active inventory transaction. */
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

  if (effect?.kind === "heal_self") {
    const row = ctx.db.characterVitals.characterId.find(a.actor.id);
    const before = row ? vitalsOf(row) : freshVitals(now);
    const healed = healCharacter(before, effect.healAmount, now);
    const next = {
      characterId: a.actor.id,
      ...healed.vitals,
      hitSequence: row?.hitSequence ?? 0n,
      lastHitDamage: row?.lastHitDamage ?? 0,
    };
    if (row) ctx.db.characterVitals.characterId.update(next);
    else ctx.db.characterVitals.insert(next);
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
    if (action?.reloadItemId === target.id && action.reloadUntilMicros > now)
      fail("Cannot recharge a weapon while reloading");
    const oldEnergy = ctx.db.weaponEnergy.itemId.find(target.id);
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
    const energyRow = {
      itemId: target.id,
      energy: nextEnergy,
      checkpointMicros: now,
      lastShotMicros: oldEnergy?.lastShotMicros ?? 0n,
      revision: (oldEnergy?.revision ?? 0n) + 1n,
      shotSequence: oldEnergy?.shotSequence ?? 0n,
      lastShotAngle: oldEnergy?.lastShotAngle ?? 0,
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
    if (action?.reloadItemId === target.id && action.reloadUntilMicros > now)
      fail("Weapon is already reloading");
    const oldEnergy = ctx.db.weaponEnergy.itemId.find(target.id);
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
    const until = weaponDef.reloadMs
      ? reloadUntil(now, weaponDef.reloadMs)
      : now;
    const energyRow = {
      itemId: target.id,
      energy: weaponDef.capacity,
      checkpointMicros: until,
      lastShotMicros: oldEnergy?.lastShotMicros ?? 0n,
      revision: (oldEnergy?.revision ?? 0n) + 1n,
      shotSequence: oldEnergy?.shotSequence ?? 0n,
      lastShotAngle: oldEnergy?.lastShotAngle ?? 0,
    };
    if (oldEnergy) ctx.db.weaponEnergy.itemId.update(energyRow);
    else ctx.db.weaponEnergy.insert(energyRow);
    if (weaponDef.reloadMs && ctx.db.combatAction) {
      const nextAction = action
        ? {
            ...action,
            shipId: a.actor.shipId,
            definitionId: target.definitionId,
            reloadSequence: action.reloadSequence + 1n,
            reloadItemId: target.id,
            reloadUntilMicros: until,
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
          };
      if (action) ctx.db.combatAction.characterId.update(nextAction);
      else ctx.db.combatAction.insert(nextAction);
    }
  }

  const qty = item.quantity ?? 1;
  const cause = {
    causationId: a.causationId ?? `consume:${a.actor.id}`,
    actorId: a.actor.id,
  };
  if (qty > 1) {
    ctx.db.inventoryItem.id.update({ ...item, quantity: qty - 1 });
    recordLifecycleEvent(
      ctx,
      {
        objectId: item.id,
        objectKind: "item",
        definitionRef: item.definitionId,
        frameId: item.containerId,
      },
      "object.updated",
      cause,
      { quantity: qty - 1, consumed: 1 },
    );
  } else {
    ctx.db.inventoryItem.id.delete(item.id);
    if (ctx.db.inventoryItemPin?.itemId.find(item.id))
      ctx.db.inventoryItemPin.itemId.delete(item.id);
    if (ctx.db.weaponEnergy?.itemId.find(item.id))
      ctx.db.weaponEnergy.itemId.delete(item.id);
    if (ctx.db.inventoryHotbar) {
      for (const h of ctx.db.inventoryHotbar.by_character.filter(a.actor.id))
        if (h.itemId === item.id)
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
    }
    if (item.equipmentSlot === "hand" && ctx.db.combatAim)
      clearAim(ctx, a.actor.id);
    recordLifecycleEvent(
      ctx,
      {
        objectId: item.id,
        objectKind: "item",
        definitionRef: item.definitionId,
        frameId: item.containerId,
      },
      "object.destroyed",
      cause,
      { reason: "consumed" },
    );
  }
}

export function useInventoryItem(
  ctx: Context,
  args: Mutation & { itemId: string; targetItemId: string },
) {
  transaction(ctx, args, "use-item", [args.itemId, args.targetItemId], (a) => {
    useItemInternal(ctx, a, args.itemId, args.targetItemId);
  });
}
