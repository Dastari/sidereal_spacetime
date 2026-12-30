/** The shelf of finds and the kitchen cupboard hold things: on a new ship from
 * the start, on an older one as soon as its owner is back, and nothing that was aboard changes. */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { itemDefinitions } from "./item-definitions";
import { createWorldTestContext } from "./module-test-harness";
import {
  FED_WAYFARER_PIN,
  FED_WAYFARER_PLAN_PIN,
  REGISTERED_PREFAB_PINS,
  RJ_MARAUDER_PIN,
} from "./prefab-ship-pins";
import { insertShipStock } from "./ship-cargo-operator";

const HOLDS = /(cabin\.finds|kitchen\.standard)(#\d+)?$|galley_floor_unit$/;

test.each([
  ["the plan of today", FED_WAYFARER_PLAN_PIN, "Shelf of finds"],
  ["the first Wayfarer", FED_WAYFARER_PIN, "Kitchen cupboard"],
  // It was issued without any storage.
  ["an old Marauder", RJ_MARAUDER_PIN, "Kitchen cupboard"],
] as const)("%s", (_, pin, name) => {
  const world = createWorldTestContext(),
    db = world.harness.db as any;
  world.configureStarterPrefab(pin);
  const session = world.connectDevPlayer("shelf-owner"),
    { shipId, characterId } = world.enterPlayer(session, "Owner"),
    operate = (work: (ctx: any) => void) =>
      world.harness.withReducerTx(world.operatorAuth, work),
    bindings = () => [
      ...db.instanceInventoryBinding.by_instance.filter(shipId),
    ],
    piece = () => bindings().find((b) => HOLDS.test(b.placedObjectId)),
    put = (containerId: string, definitionId: string, x: number) => {
      const item = { id: "", definitionId, x, y: 0, rotated: false };
      operate((ctx) =>
        insertShipStock(
          ctx,
          itemDefinitions(ctx),
          ctx.db.inventoryContainer.id.find(containerId)!,
          ctx.db.inventoryContainerScope.containerId.find(containerId)!,
          [{ ...item, quantity: 1 }],
        ),
      );
    },
    aboard = () =>
      bindings().map((bound) => ({
        ...bound,
        box: db.inventoryContainer.id.find(bound.containerId),
        scope: db.inventoryContainerScope.containerId.find(bound.containerId),
        places: db.inventoryContainerSlotPolicy.containerId.find(
          bound.containerId,
        ),
        items: [...db.inventoryItem.by_container.filter(bound.containerId)],
      })),
    comeBack = () =>
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.enterLab(ctx, { name: "Owner" }),
      );

  const first = piece()!,
    policy = db.inventoryContainerSlotPolicy.containerId.find(
      first.containerId,
    );
  expect(db.inventoryContainer.id.find(first.containerId).name).toBe(name);
  expect(JSON.parse(policy.policyJson).slots).toHaveLength(6);

  // A ship from before: the piece holds nothing yet, everything else is in use.
  operate((ctx) => {
    ctx.db.instanceInventoryBinding.placedObjectId.delete(first.placedObjectId);
    ctx.db.inventoryContainerSlotPolicy.containerId.delete(first.containerId);
    ctx.db.inventoryContainerScope.containerId.delete(first.containerId);
    ctx.db.inventoryContainer.id.delete(first.containerId);
  });
  const crate = bindings().find((b) => /crate|cargo/.test(b.placedObjectId));
  if (crate) put(crate.containerId, "food-ration-bar", 0);
  const before = aboard(),
    instance = db.constructionInstance.id.find(shipId);
  comeBack();
  const made = piece()!;
  expect(made.placedObjectId).toBe(first.placedObjectId);
  // Fixed Cargo_crate_* bindings are promoted to real cargo crates on re-entry;
  // every non-crate built-in storage binding is untouched and promoted crates keep their items.
  const promotedIds = new Set(
    [...db.shipCargoContainer.by_ship.filter(shipId)].map((c: any) => c.id),
  );
  const byPlaced = (
    a: { placedObjectId: string },
    b: { placedObjectId: string },
  ) => a.placedObjectId.localeCompare(b.placedObjectId);
  expect(
    aboard()
      .filter((b) => b.containerId !== made.containerId)
      .sort(byPlaced),
  ).toEqual(
    before.filter((b) => !promotedIds.has(b.containerId)).sort(byPlaced),
  );
  if (crate && promotedIds.has(crate.containerId)) {
    expect(
      [...db.inventoryItem.by_container.filter(crate.containerId)].map(
        (i: any) => i.definitionId,
      ),
    ).toContain("food-ration-bar");
  }
  expect(db.constructionInstance.id.find(shipId)).toEqual(instance);

  // What is put in stays there, and coming back again adds nothing.
  put(made.containerId, "food-ration-bar", 0);
  const after = aboard();
  comeBack();
  expect(aboard()).toEqual(after);
  expect(db.character.id.find(characterId).shipId).toBe(shipId);
});

test("every ship with one of them is issued with it, so somebody can stand before it", () => {
  let ships = 0;
  for (const pin of REGISTERED_PREFAB_PINS) {
    if (!pin.issueEmptyStorage) continue;
    const world = createWorldTestContext();
    world.configureStarterPrefab(pin);
    const { shipId } = world.enterPlayer(
      world.connectDevPlayer(`shelf-${pin.prefabId}`),
      "Owner",
    );
    if (
      [
        ...world.harness.db.instanceInventoryBinding.by_instance.filter(shipId),
      ].some((b) => HOLDS.test(b.placedObjectId))
    )
      ships++;
  }
  expect(ships).toBeGreaterThan(7);
}, 240_000);
