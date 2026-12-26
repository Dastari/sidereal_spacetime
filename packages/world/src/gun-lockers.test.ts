import { GUN_LOCKER_RACK } from "@sidereal/sim/gun-locker";
import { beforeAll, describe, expect, test } from "vitest";
import { saveCharacter } from "./character-place";
import * as worldModule from "./index";
import { itemDefinitions } from "./item-definitions";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { FED_WAYFARER_PIN, FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";
import { insertShipStock } from "./ship-cargo-operator";
import { saveFuel, tanksOf } from "./ship-running";

interface Player {
  session: TestSession;
  id: string;
  shipId: string;
}
let world: WorldTestContext,
  owner: Player,
  guest: Player,
  locker: string,
  count = 0;
const db = () => world.harness.db;
const as = (p: Player, reducer: string, args: object) =>
  world.harness.withReducerTx(p.session.auth, (ctx) =>
    (worldModule as any)[reducer](ctx, args),
  );
const operate = (work: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, work);
const scope = (id = locker) =>
  db().inventoryContainerScope.containerId.find(id)!;
const inside = () => [...db().inventoryItem.by_container.filter(locker)];
/** What the player sees behind the glass, by place. */
const seen = (p: Player) =>
  (worldModule as any)
    .visibleRackSlots(world.harness.viewContext(p.session.auth))
    // The magazine of the ship has a row too, without a place.
    .filter((row: any) => row.slotId)
    .map((row: any) => `${row.slotId} ${row.definitionId}`)
    .sort();
const put = (p: Player, x: number, y: number) =>
  operate((ctx) =>
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(p.id)!,
      localX: x,
      localY: y,
    }),
  );
const beside = (p: Player) => put(p, scope().accessX, scope().accessY);
const pockets = () =>
  [...db().inventoryContainer.by_character.filter(owner.id)].find(
    (c) => c.name === "Pockets",
  )!.id;
function stock(
  definitionId: string,
  x: number,
  y: number,
  quantity = 1,
  into = locker,
) {
  const items = [{ id: "", definitionId, x, y, rotated: false, quantity }];
  operate((ctx) =>
    insertShipStock(
      ctx,
      itemDefinitions(ctx),
      ctx.db.inventoryContainer.id.find(into)!,
      ctx.db.inventoryContainerScope.containerId.find(into)!,
      items,
    ),
  );
  return items[0]!.id;
}
const move = (itemId: string, from: string, to: string, x = 0, y = 0) =>
  as(owner, "transferScopedCargoItem", {
    operationId: `gun-locker-${++count}`,
    expectedCharacterRevision: db().inventoryState.characterId.find(owner.id)!
      .revision,
    itemId,
    expectedItemRevision:
      db().inventoryItemMembership.itemId.find(itemId)!.revision,
    sourceContainerId: from,
    expectedSourceRevision: scope(from).revision,
    destinationContainerId: to,
    expectedDestinationRevision: scope(to).revision,
    x,
    y,
    rotated: false,
  });
const take = (itemId: string) => {
  as(owner, "equipScopedCargoItem", {
    operationId: `gun-locker-${++count}`,
    expectedCharacterRevision: db().inventoryState.characterId.find(owner.id)!
      .revision,
    itemId,
    expectedItemRevision:
      db().inventoryItemMembership.itemId.find(itemId)!.revision,
    sourceContainerId: locker,
    expectedSourceRevision: scope().revision,
  });
  forget(itemId);
};
const forget = (itemId: string) =>
  operate((ctx) => {
    ctx.db.inventoryItem.id.delete(itemId);
    ctx.db.inventoryItemMembership.itemId.delete(itemId);
  });
const refused = (definitionId: string, x: number, y: number) => {
  const id = own(definitionId);
  try {
    hang(id, x, y);
  } catch (error) {
    return String(error);
  } finally {
    forget(id);
  }
};
/** Something new in the pockets of the owner. */
function own(definitionId: string) {
  const id = stock(definitionId, 0, 0),
    box = pockets();
  operate((ctx) => {
    ctx.db.inventoryItem.id.update({
      ...ctx.db.inventoryItem.id.find(id)!,
      characterId: owner.id,
      containerId: box,
    });
    ctx.db.inventoryItemMembership.itemId.update({
      ...ctx.db.inventoryItemMembership.itemId.find(id)!,
      containerId: box,
      rootContainerId: box,
      rootCharacterId: owner.id,
    });
  });
  return id;
}
const hang = (itemId: string, x: number, y: number) =>
  move(itemId, pockets(), locker, x, y);
const sight = (p: Player) =>
  (worldModule as any).ownInteriorVisibility(
    world.harness.viewContext(p.session.auth),
  )[0];
const policy = () => db().inventoryContainerSlotPolicy.containerId.find(locker);

function board() {
  const { shipId } = owner,
    at = db().shipWorldMotion.shipId.find(shipId)!;
  operate((ctx) =>
    ctx.db.shipWorldMotion.shipId.update({
      ...ctx.db.shipWorldMotion.shipId.find(guest.shipId)!,
      x: at.x + 30,
      y: at.y + 30,
    }),
  );
  as(owner, "grantShipPassenger", {
    shipId,
    granteeId: guest.id,
    expectedInstanceRevision:
      db().constructionInstance.id.find(shipId)!.revision,
    expectedFlightRevision:
      db().constructionFlightBinding.shipId.find(shipId)!.revision,
    durationSeconds: 3600,
    operationId: "gun-locker-invite",
  });
  const grant = [
      ...db().constructionPassengerGrant.by_grantee.filter(
        guest.session.identity,
      ),
    ][0]!,
    place = db().constructionLocation.characterId.find(guest.id)!;
  as(guest, "boardShipPassenger", {
    grantId: grant.id,
    expectedGrantRevision: grant.revision,
    expectedVisitId: place.visitId,
    expectedLocationRevision: place.revision,
    expectedAdmissionRevision: db().worldAdmission.characterId.find(guest.id)!
      .revision,
    operationId: "gun-locker-board",
  });
}

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WAYFARER_PLAN_PIN);
  const enter = (name: string): Player => {
    const session = world.connectDevPlayer(name),
      { characterId, shipId } = world.enterPlayer(session, name);
    return { session, id: characterId, shipId };
  };
  owner = enter("Owner of the guns");
  guest = enter("Guest");
  world.stepWorldTicks(2);
  locker = [
    ...db().instanceInventoryBinding.by_instance.filter(owner.shipId),
  ].find((b) => b.placedObjectId.endsWith("/cabin.locker.gun"))!.containerId;
}, 180_000);

describe("the gun locker of a ship", () => {
  test("is a rack from the start, and empty", () => {
    expect(JSON.parse(policy()!.policyJson)).toEqual(GUN_LOCKER_RACK.policy);
    expect(db().inventoryContainer.id.find(locker)).toMatchObject({
      name: "Gun locker",
      width: 6,
      height: 6,
    });
    expect(seen(owner)).toEqual([]);
  });

  test("shows the guns that lie in it, and nothing of the drawer", () => {
    stock("ammo-mag-carbine", 0, 4, 4);
    const rifle = stock("long-rifle", 4, 0);
    expect(seen(owner)).toEqual(["place-3 long-rifle"]);
    beside(owner);
    take(rifle);
    expect(seen(owner)).toEqual([]);
    hang(own("carbine"), 2, 0);
    expect(seen(owner)).toEqual(["place-2 carbine"]);
    // A hook is for guns, the drawer for magazines.
    expect(refused("carbine", 0, 0)).toBeUndefined();
    expect(refused("carbine", 0, 2)).toBeTruthy();
    expect(refused("medkit", 0, 0)).toMatch(/Long guns/);
    expect(refused("medkit", 0, 4)).toBeTruthy();
  });

  test("a guest sees them only from where the locker is in sight", () => {
    board();
    beside(guest);
    // Without any right to open it.
    expect(seen(guest)).toEqual(["place-2 carbine"]);
    const room = JSON.parse(sight(guest).observerRoomIdsJson)[0],
      away = [...db().instanceInventoryBinding.by_instance.filter(owner.shipId)]
        .map((b) => scope(b.containerId))
        .find((s) => {
          put(guest, s.accessX, s.accessY);
          return !JSON.parse(sight(guest).visibleRoomIdsJson).includes(room);
        });
    expect(away).toBeTruthy();
    expect(seen(guest)).toEqual([]);
    expect(seen(owner)).toEqual(["place-2 carbine"]);
  });

  test("an open shelf shows what stands on it by the same rule, a piece with doors nothing", () => {
    const [shelf, safe, coldStore] = ["finds", "safe", "cold-store"].map(
      (piece) =>
        [
          ...db().instanceInventoryBinding.by_instance.filter(owner.shipId),
        ].find((b) => b.placedObjectId.includes(`/cabin.${piece}`))!
          .containerId,
    ) as [string, string, string];
    const things = [
      stock("medkit", 2, 2, 1, shelf),
      stock("medkit", 0, 0, 1, safe),
      stock("food-ration-bar", 0, 0, 1, coldStore),
    ];
    const before = (id: string) =>
        put(guest, scope(id).accessX, scope(id).accessY),
      goods = () => seen(guest).filter((row: string) => !/carbine/.test(row));
    before(shelf);
    expect(goods()).toEqual(["place-5 medkit"]);
    // Only the kind: without the right a guest gets nothing of the thing itself.
    expect(
      (worldModule as any).ownReachableCargoItems(
        world.harness.viewContext(guest.session.auth),
      ),
    ).toEqual([]);
    const room = JSON.parse(sight(guest).observerRoomIdsJson)[0];
    for (const closed of [safe, coldStore]) {
      before(closed);
      if (!JSON.parse(sight(guest).visibleRoomIdsJson).includes(room))
        expect(goods()).toEqual([]);
      expect(goods()).not.toContain("place-1 medkit");
      expect(goods()).not.toContain("place-1 food-ration-bar");
    }
    things.forEach(forget);
    before(shelf);
    expect(goods()).toEqual([]);
  });

  test("one from before gets its places once all in it has one", () => {
    for (const { id } of inside()) forget(id);
    operate((ctx) => {
      ctx.db.inventoryContainerSlotPolicy.containerId.delete(locker);
      ctx.db.inventoryContainer.id.update({
        ...ctx.db.inventoryContainer.id.find(locker)!,
        width: 14,
        height: 14,
        maxMassKg: 500,
      });
    });
    const kit = stock("medkit", 8, 8);
    stock("long-rifle", 9, 1);
    beside(owner);
    expect(seen(owner)).toEqual(["place-1 long-rifle"]);
    hang(own("carbine"), 4, 1);
    // The medkit has no place in a rack, so nothing changes yet.
    expect(policy()).toBeFalsy();
    expect(seen(owner)).toEqual(["place-1 carbine", "place-2 long-rifle"]);
    move(kit, locker, pockets());
    expect(policy()).toBeTruthy();
    expect(db().inventoryContainer.id.find(locker)).toMatchObject({
      width: 6,
      height: 6,
      maxMassKg: 100,
    });
    expect(inside()).toHaveLength(2);
    expect(seen(owner)).toHaveLength(2);
    take(inside().find((i) => i.definitionId === "long-rifle")!.id);
    expect(seen(owner)).toEqual([expect.stringContaining("carbine")]);
  });
});

test("the suit locker holds one set, and one press changes into it and back", () => {
  const suits = [
    ...db().instanceInventoryBinding.by_instance.filter(owner.shipId),
  ]
    .filter((b) => b.placedObjectId.includes("/cabin.locker.suit"))
    .map((b) => b.containerId)
    .find((id) => [...db().inventoryItem.by_container.filter(id)].length > 0)!;
  const inside = () =>
      [...db().inventoryItem.by_container.filter(suits)].map((i) => i.id),
    worn = () =>
      [...db().inventoryItem.by_character.filter(owner.id)]
        .filter((i) => i.equipmentSlot && i.equipmentSlot !== "hand")
        .map((i) => i.id);
  expect(
    JSON.parse(
      db().inventoryContainerSlotPolicy.containerId.find(suits)!.policyJson,
    ).fixtureKind,
  ).toBe("suit-locker-open");
  // One from before is a plain box. It has its places when its owner comes back.
  operate((ctx) => {
    ctx.db.inventoryContainerSlotPolicy.containerId.delete(suits);
    ctx.db.inventoryContainer.id.update({
      ...ctx.db.inventoryContainer.id.find(suits)!,
      width: 14,
      height: 14,
      maxMassKg: 500,
    });
  });
  as(owner, "enterLab", { name: "Owner of the guns" });
  expect(
    db().inventoryContainerSlotPolicy.containerId.find(suits)?.fixtureKind,
  ).toBe("suit-locker-open");
  const suit = inside(),
    clothes = worn();
  put(owner, scope(suits).accessX, scope(suits).accessY);
  const change = () =>
    as(owner, "exchangeSuitLocker", {
      operationId: `suit-locker-${++count}`,
      expectedCharacterRevision: db().inventoryState.characterId.find(owner.id)!
        .revision,
      sourceContainerId: suits,
      expectedSourceRevision: scope(suits).revision,
    });
  change();
  expect(worn()).toEqual(expect.arrayContaining(suit));
  // Nothing is lost: what was worn hangs in the locker, or is still worn.
  expect([...inside(), ...worn()].sort()).toEqual([...suit, ...clothes].sort());
  change();
  expect(inside().sort()).toEqual([...suit].sort());
});

test("the place at the tank: a canister goes in, empties into the ship and fills again", () => {
  const key = ({ placedObjectId }: { placedObjectId: string }) =>
      placedObjectId.endsWith("/fuel-tank.canister"),
    placeOf = () =>
      [...db().instanceInventoryBinding.by_instance.filter(owner.shipId)].find(
        key,
      )!;
  // A ship from before has none. It gets one when its owner comes back.
  const { containerId, placedObjectId } = placeOf();
  operate((ctx) => {
    ctx.db.instanceInventoryBinding.placedObjectId.delete(placedObjectId);
    ctx.db.inventoryContainerSlotPolicy.containerId.delete(containerId);
    ctx.db.inventoryContainerScope.containerId.delete(containerId);
    ctx.db.inventoryContainer.id.delete(containerId);
  });
  as(owner, "enterLab", { name: "Owner of the guns" });
  locker = placeOf().containerId;
  expect(db().inventoryContainer.id.find(locker)!.name).toBe("Fuel tank");
  beside(owner);

  const item = [...db().inventoryItem.by_character.filter(owner.id)].find(
      (i) => i.definitionId === "resource-canister",
    )!,
    inside = () =>
      [...db().inventoryContainer.iter()].find(
        (c) => c.parentItemId === item.id,
      )!,
    fuel = () =>
      tanksOf(db() as any, owner.shipId).reduce((n, t) => n + t.remainingL, 0),
    setFuel = (share: number) =>
      operate((ctx) =>
        saveFuel(
          ctx.db,
          owner.shipId,
          tanksOf(ctx.db, owner.shipId).map((t) => ({
            ...t,
            remainingL: t.capacityL * share,
          })),
        ),
      ),
    pour = (reducer: string, args = {}) =>
      as(owner, reducer, {
        ...{ containerId: inside().id, operationId: `tank-${++count}` },
        expectedRevision: db().inventoryState.characterId.find(owner.id)!
          .revision,
        ...args,
      });
  // Only canisters of engine fuel.
  expect(refused("ammo-mag-carbine", 0, 0)).toBeTruthy();
  move(item.id, item.containerId, locker);
  setFuel(0.5);
  const all = fuel() + inside().amountLitres,
    before = scope(inside().id).revision;
  pour("refuelShipFromCanister", { tankId: "", litres: 5 });
  expect(inside().amountLitres).toBe(0);
  expect(fuel()).toBeCloseTo(all, 6);
  expect(scope(inside().id).revision).toBeGreaterThan(before);
  pour("fillCanisterFromShip");
  expect(inside().amountLitres).toBe(inside().capacityLitres);
  expect(fuel()).toBeCloseTo(all - 5, 6);
  expect(() => pour("fillCanisterFromShip")).toThrow("already full");
  pour("refuelShipFromCanister", { tankId: "", litres: 5 });
  // What every station gives for nothing cannot be carried away.
  setFuel(0.1);
  expect(() => pour("fillCanisterFromShip")).toThrow("needs the fuel");
  // Out of reach of the tank nothing flows.
  setFuel(0.5);
  put(owner, scope().accessX + 4, scope().accessY);
  expect(() => pour("fillCanisterFromShip")).toThrow("out of reach");
  // The empty canister comes back out.
  beside(owner);
  move(item.id, locker, item.containerId, item.x, item.y);
  expect(db().inventoryItem.id.find(item.id)).toMatchObject({
    containerId: item.containerId,
  });
});

test("the drinks cabinet and the tool case of the first Wayfarer open like any storage", () => {
  const old = createWorldTestContext();
  old.configureStarterPrefab(FED_WAYFARER_PIN);
  const session = old.connectDevPlayer("first hull"),
    { characterId, shipId } = old.enterPlayer(session, "First hull"),
    rows = old.harness.db,
    boxOf = (piece: string) => {
      const bound = [
        ...rows.instanceInventoryBinding.by_instance.filter(shipId),
      ].find((b) => b.placedObjectId.endsWith(":" + piece));
      return bound && rows.inventoryContainer.id.find(bound.containerId)!;
    };
  for (const [piece, name, tags] of [
    ["Hall_fridge_cabinet", "Drinks cabinet", ["food", "drink"]],
    ["Galley_bench_case", "Tool case", ["tool", "gun-part", "patch-kit"]],
  ] as const) {
    // One that flies already has nothing in the piece yet: opening it makes the storage.
    const { id } = boxOf(piece)!,
      at = rows.inventoryContainerScope.containerId.find(id)!;
    old.harness.withReducerTx(old.operatorAuth, (ctx) => {
      ctx.db.instanceInventoryBinding.placedObjectId.delete(at.placedObjectId);
      ctx.db.inventoryContainerSlotPolicy.containerId.delete(id);
      ctx.db.inventoryContainerScope.containerId.delete(id);
      ctx.db.inventoryContainer.id.delete(id);
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX: at.accessX,
        localY: at.accessY,
      });
    });
    const state = rows.shipFurnishingState.shipId.find(shipId);
    old.harness.withReducerTx(session.auth, (ctx) =>
      (worldModule as any).editShipFurnishing(ctx, {
        ...{ instanceId: shipId, sourceObjectId: piece, action: "open" },
        ...{ dx: 0, dy: 0, yaw: 0, snap: true, operationId: piece },
        expectedRevision: state?.revision ?? 0n,
      }),
    );
    const box = boxOf(piece)!;
    expect(box.name).toBe(name);
    expect(
      JSON.parse(
        rows.inventoryContainerSlotPolicy.containerId.find(box.id)!.policyJson,
      ).slots[0].allowedTags,
    ).toEqual(tags);
  }
}, 60_000);
