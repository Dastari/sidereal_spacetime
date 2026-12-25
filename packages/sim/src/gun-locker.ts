/**
 * The gun locker of a ship as a rack (#654): the same fixed places as a rack of
 * a station. Three long guns stand on end behind the glass, and the drawer
 * below holds their magazines. What stands behind the glass is what lies in the
 * container, for everybody who sees the room. Pure.
 */
import { inventoryDefinition } from "@sidereal/content/inventory";
import { itemTags } from "@sidereal/content/item-tags";
import {
  buildPlacesPolicy,
  planSlotPolicyStock,
  rackPlace,
  slotForPlacement,
  WEAPON_RACK_KIND,
  type ContainerSlotPolicy,
  type DisplayFixturePreset,
} from "./inventory-slot-policy";

export const GUN_LOCKER_DESIGN = "cabin.locker.gun";
/** A drawer place takes a stack of magazines; guns do not stack. */
const MAGAZINES = 4;
const GUN = rackPlace(["weapon.long-gun", "weapon.heavy"], true),
  MAGAZINE = rackPlace(["ammo"]);
export const GUN_LOCKER_RACK: DisplayFixturePreset = {
  ...buildPlacesPolicy(
    WEAPON_RACK_KIND,
    [[GUN, GUN, GUN], Array.from({ length: 6 }, () => MAGAZINE)],
    MAGAZINES,
  ),
  maxMassKg: 100,
};
/** The places behind the glass, from the left. */
export const GUN_LOCKER_HOOKS: readonly string[] = GUN_LOCKER_RACK.policy.slots
  .slice(0, 3)
  .map(({ slotId }) => slotId);

interface Held {
  id: string;
  definitionId: string;
  x: number;
  y: number;
  rotated: boolean;
  quantity?: number;
}
const isLongGun = (definitionId: string) => {
  const d = inventoryDefinition(definitionId),
    tags = d && itemTags(d);
  return !!tags && (tags.has("weapon.long-gun") || tags.has("weapon.heavy"));
};
/** What stands behind the glass. A locker from before it had places shows the
 * first long guns in it. */
export function gunLockerLooks(
  policy: ContainerSlotPolicy | undefined,
  items: Iterable<Held>,
): { slotId: string; definitionId: string }[] {
  const guns = [...items].filter((item) => isLongGun(item.definitionId));
  if (!policy)
    return guns
      .sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1))
      .slice(0, GUN_LOCKER_HOOKS.length)
      .map(({ definitionId }, i) => ({
        slotId: GUN_LOCKER_HOOKS[i]!,
        definitionId,
      }));
  return guns.flatMap((item) => {
    const { width, height } = inventoryDefinition(item.definitionId)!,
      [w, h] = item.rotated ? [height, width] : [width, height],
      slotId = slotForPlacement(policy, item.x, item.y, w, h)?.slotId;
    return slotId && GUN_LOCKER_HOOKS.includes(slotId)
      ? [{ slotId, definitionId: item.definitionId }]
      : [];
  });
}
/** Where everything of an older locker goes when it gets its places, or
 * undefined while something in it has no place here. */
export function placesInGunLocker(items: readonly Held[]) {
  if (items.some((item) => (item.quantity ?? 1) > MAGAZINES)) return undefined;
  const definitions = items.map((item) =>
    inventoryDefinition(item.definitionId),
  );
  if (definitions.some((d) => !d)) return undefined;
  const plan = planSlotPolicyStock(
    GUN_LOCKER_RACK,
    GUN_LOCKER_RACK.policy,
    [],
    definitions.map((d) => d!),
    () => undefined,
  );
  return plan.ok
    ? plan.placements.map(({ x, y, rotated }, i) => ({
        id: items[i]!.id,
        x,
        y,
        rotated,
      }))
    : undefined;
}
