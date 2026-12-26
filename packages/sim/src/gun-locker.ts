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
  return placeLooks(policy, guns).filter(({ slotId }) =>
    GUN_LOCKER_HOOKS.includes(slotId),
  );
}
/** The kind of thing in each place, and nothing else about it. */
function placeLooks(policy: ContainerSlotPolicy, items: Iterable<Held>) {
  const looks = new Map<string, string>();
  for (const { definitionId, x, y, rotated } of items) {
    const d = inventoryDefinition(definitionId);
    if (!d) continue;
    const [w, h] = rotated ? [d.height, d.width] : [d.width, d.height],
      slotId = slotForPlacement(policy, x, y, w, h)?.slotId;
    if (slotId && !looks.has(slotId)) looks.set(slotId, definitionId);
  }
  return [...looks].map(([slotId, definitionId]) => ({ slotId, definitionId }));
}

/** An open shelf: what stands on it is there for everybody who sees the room. */
export const FINDS_SHELF_DESIGN = "cabin.finds";
/** The furniture of a ship that shows what it holds. Everything else has doors, and says nothing. */
export const SHOWING_STORAGE: ReadonlySet<string> = new Set([
  GUN_LOCKER_DESIGN,
  FINDS_SHELF_DESIGN,
]);
export function storageLooks(
  design: string,
  policy: ContainerSlotPolicy | undefined,
  items: Iterable<Held>,
) {
  if (design === GUN_LOCKER_DESIGN) return gunLockerLooks(policy, items);
  return design === FINDS_SHELF_DESIGN && policy
    ? placeLooks(policy, items)
    : [];
}
