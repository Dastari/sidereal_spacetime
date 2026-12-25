/**
 * Furniture of a ship that is made for certain things: places instead of a plain
 * box. The gun locker has a rack, the suit locker a place for each piece of one
 * set, the cold store shelves for food and drink. Everything else that holds
 * things keeps the plain box. Pure.
 */
import { inventoryDefinition } from "@sidereal/content/inventory";
import { GUN_LOCKER_DESIGN, GUN_LOCKER_RACK } from "./gun-locker";
import {
  buildPlacesPolicy,
  buildSuitLockerPolicy,
  GOODS_SHELF_KIND,
  planSlotPolicyStock,
  SHELF_STACK,
  type DisplayFixturePreset,
  type PlaceSpec,
} from "./inventory-slot-policy";

const shelves = (
  rows: number,
  columns: number,
  place: PlaceSpec,
  maxMassKg: number,
): DisplayFixturePreset => ({
  ...buildPlacesPolicy(
    GOODS_SHELF_KIND,
    Array.from({ length: rows }, () =>
      Array.from({ length: columns }, () => place),
    ),
    SHELF_STACK,
  ),
  maxMassKg,
});
/** By the design of the furniture. */
export const FITTED_STORAGE: Readonly<Record<string, DisplayFixturePreset>> = {
  [GUN_LOCKER_DESIGN]: GUN_LOCKER_RACK,
  "cabin.locker.suit": buildSuitLockerPolicy("suit-locker-open"),
  "cabin.cold-store": shelves(
    4,
    3,
    { width: 2, height: 2, allowedTags: ["food", "drink"] },
    40,
  ),
  "cabin.safe": shelves(2, 3, { width: 2, height: 2 }, 25),
};

interface Held {
  id: string;
  definitionId: string;
  quantity?: number;
}
/** Where everything of an older plain box goes when it gets these places, or
 * undefined while something in it has no place there. */
export function placesInFitting(
  fitting: DisplayFixturePreset,
  items: readonly Held[],
) {
  const { policy } = fitting;
  if (items.some((item) => (item.quantity ?? 1) > policy.maxQuantityPerSlot))
    return undefined;
  const definitions = items.map((item) =>
    inventoryDefinition(item.definitionId),
  );
  if (definitions.some((d) => !d)) return undefined;
  const plan = planSlotPolicyStock(
    fitting,
    policy,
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
