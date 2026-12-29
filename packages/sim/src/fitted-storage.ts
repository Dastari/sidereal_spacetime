/**
 * Furniture of a ship that is made for certain things: places instead of a plain
 * box. The gun locker has a rack, the suit locker a place for each piece of one
 * set, the cold store shelves for food and drink, the shelf of finds six places to
 * show something. Everything else that holds things keeps the plain box. Pure.
 */
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  DRINKS_CABINET_DESIGN,
  KITCHEN_CUPBOARD_DESIGN,
  TOOL_CASE_DESIGN,
} from "@sidereal/content/wayfarer-authored-gameplay";
import {
  FUEL_TANK_PLACE,
  QUANTUM_TANK_PLACE,
  storagePlaceDesign,
} from "./prefab-cargo-sockets";
import {
  FINDS_SHELF_DESIGN,
  GUN_LOCKER_DESIGN,
  GUN_LOCKER_RACK,
} from "./gun-locker";
import {
  buildPlacesPolicy,
  buildSuitLockerPolicy,
  isSuitLockerKind,
  GOODS_SHELF_KIND,
  planSlotPolicyStock,
  SHELF_STACK,
  TANK_PLACE_KIND,
  type DisplayFixturePreset,
  type PlaceSpec,
} from "./inventory-slot-policy";

const oneCanister = (
  place: PlaceSpec,
  maxMassKg: number,
): DisplayFixturePreset => ({
  // A canister is a holder itself.
  ...buildPlacesPolicy(TANK_PLACE_KIND, [
    [{ ...place, allowNestedStorage: true, allowReservoir: true }],
  ]),
  maxMassKg,
});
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
  "extinguisher-holder": {
    ...buildPlacesPolicy("extinguisher-holder", [
      [{ width: 2, height: 3, allowedTags: ["extinguisher"] }],
    ]),
    maxMassKg: 5,
  },
  [GUN_LOCKER_DESIGN]: GUN_LOCKER_RACK,
  "cabin.locker.suit": buildSuitLockerPolicy("suit-locker-open"),
  "cabin.cold-store": shelves(
    4,
    3,
    { width: 2, height: 2, allowedTags: ["food", "drink"] },
    40,
  ),
  "cabin.safe": shelves(
    2,
    3,
    { width: 2, height: 2, allowNestedStorage: true, allowReservoir: true },
    25,
  ),
  // Two boards in three parts, as the piece is built.
  [FINDS_SHELF_DESIGN]: shelves(
    2,
    3,
    { width: 2, height: 2, allowedTags: ["size.compact"] },
    30,
  ),
  [KITCHEN_CUPBOARD_DESIGN]: shelves(
    2,
    3,
    { width: 2, height: 2, allowedTags: ["food", "drink"] },
    20,
  ),
  [DRINKS_CABINET_DESIGN]: shelves(
    3,
    2,
    { width: 2, height: 2, allowedTags: ["food", "drink"] },
    20,
  ),
  [TOOL_CASE_DESIGN]: shelves(
    2,
    3,
    { width: 2, height: 2, allowedTags: ["tool", "gun-part", "patch-kit"] },
    15,
  ),
  [FUEL_TANK_PLACE]: oneCanister(
    { width: 1, height: 2, allowedTags: ["fuel.engine"] },
    8,
  ),
  [QUANTUM_TANK_PLACE]: oneCanister(
    { width: 2, height: 3, allowedTags: ["fuel.quantum"] },
    40,
  ),
};
/** Clothes stay with the owner of a ship, also when a friend has the right to its cargo. By the key
 * of its place, `<room>/<design>`. */
export const isOwnersStorage = (socketKey: string) => {
  const design = storagePlaceDesign(socketKey),
    fitting = design && FITTED_STORAGE[design];
  return !!fitting && isSuitLockerKind(fitting.policy.fixtureKind);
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
