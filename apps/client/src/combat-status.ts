import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { weaponDefinitionOf } from "@sidereal/content/item-presentation";

/** The own `visible_combat_actions` fields the HUD reads. */
export interface OwnCombatAction {
  definitionId: string;
  reloadSequence: bigint;
  reloadUntilMicros: bigint;
}
export interface HeldWeapon {
  itemId: string;
  definitionId: string;
  energy: number;
}

/**
 * The reload that runs now, in page time. A new accepted reload (`reloadSequence` changes) takes as
 * long as this very gun needs, with its roll; the server refuses fire until its own time is over.
 * Half Load ends one early: its end moves and its number stays. The first number seen is a baseline.
 */
export function createReloadClock() {
  let seen: OwnCombatAction | undefined,
    last: HeldWeapon | undefined,
    running: { from: number; startedAt: number; until: number } | undefined;
  return {
    read(
      action: OwnCombatAction | undefined,
      weapon: HeldWeapon | undefined,
      now = performance.now(),
    ) {
      if (action) {
        if (seen && action.reloadSequence !== seen.reloadSequence) {
          const held =
            weapon?.definitionId === action.definitionId ? weapon : undefined;
          const ms = weaponDefinitionOf({
            id: held?.itemId,
            definitionId: action.definitionId,
          })?.reloadMs;
          running = {
            from: held && last?.itemId === held.itemId ? last.energy : 0,
            startedAt: now,
            until: now + (ms ?? 0),
          };
        } else if (seen && action.reloadUntilMicros < seen.reloadUntilMicros)
          running = undefined;
        seen = action;
      }
      last = weapon;
      return this.now(now) && action?.definitionId === weapon?.definitionId
        ? running
        : undefined;
    },
    /** Whether the hands are busy with it. */
    now: (now = performance.now()) => !!running && running.until > now,
  };
}

/**
 * Second HUD line under the weapon name. Tools, medical and utility items are held and equipped in
 * batch A, but their use (repair, heal, scan, cut) is batch B: say so instead of showing energy.
 */
export function combatNote(
  weaponDefinitionId: string | undefined,
  held: InventoryDefinition | undefined,
  /** The weapon instance, so its pinned revision (X-2) names mode and reach. */
  weaponItemId?: string,
): string | undefined {
  if (weaponDefinitionId === "fire-extinguisher")
    return "Hold fire to spray · Reload with distilled water";
  if (weaponDefinitionId) {
    const weapon = weaponDefinitionOf({
      id: weaponItemId,
      definitionId: weaponDefinitionId,
    });
    if (weapon?.mode === "thrown")
      return "Throw · lands at the aim · area damage";
    if (weapon?.mode === "melee")
      return "Melee · reach " + weapon.rangeMeters + " m";
    return weapon?.reloadMs ? "R reload" : undefined;
  }
  if (held && CONSUMABLE_EFFECTS[held.id]?.kind === "heal_self")
    return "Use it from a quick slot";
  if (held?.category && held.category !== "weapon")
    return `${held.category === "medical" ? "Medical" : held.category === "tool" ? "Tool" : "Utility"} · not yet usable (arrives in the next items batch)`;
  return undefined;
}
