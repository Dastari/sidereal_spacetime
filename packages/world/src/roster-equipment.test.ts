import { describe, expect, test } from "vitest";
import { ConnectionId } from "spacetimedb";
import { TestAuth } from "spacetimedb/server/test-utils";
import {
  STARTER_EQUIPMENT,
  STARTER_KIT_DEFINITION_IDS,
} from "@sidereal/content/definition-references";
import { inventoryDefinition } from "@sidereal/content/inventory";
import * as worldModule from "./index";
import {
  createDevJwtPayload,
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

function create(world: WorldTestContext, session: TestSession, name: string) {
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.createCrewCharacter(ctx, {
      name,
      appearanceJson: "{}",
      operationId: "create-" + name.toLowerCase(),
    }),
  );
  return world.harness.db.activeCharacterSession.owner.find(session.identity)!
    .characterId;
}
const view = (world: WorldTestContext, session: TestSession) =>
  worldModule.ownRosterEquipment(world.harness.viewContext(session.auth));
const slots = (world: WorldTestContext, session: TestSession, id: string) =>
  JSON.parse(
    view(world, session).find((row) => row.characterId === id)!.equipmentJson,
  );

/** What the create screen previews, as the roster view reports it. */
const STARTER = Object.fromEntries(
  STARTER_EQUIPMENT.map((item) => [item.equipmentSlot, item.definitionId]),
);

describe("the personal kit", () => {
  const owned = (world: WorldTestContext, id: string) =>
    [...world.harness.db.inventoryItem.by_character.filter(id)].sort((a, b) =>
      a.id < b.id ? -1 : 1,
    );
  test("is issued once, with the basic clothing worn, pinned and within the carry limit", () => {
    const world = createWorldTestContext();
    const alice = world.connectDevPlayer("alice-kit");
    const id = create(world, alice, "Kit");
    const kit = owned(world, id);
    expect(kit.map((item) => item.definitionId).sort()).toEqual(
      [...STARTER_KIT_DEFINITION_IDS].sort(),
    );
    expect(
      kit
        .filter((item) => item.equipmentSlot)
        .map(({ definitionId, equipmentSlot, containerId, quantity }) => ({
          definitionId,
          equipmentSlot,
          containerId,
          quantity,
        })),
    ).toEqual(
      expect.arrayContaining(
        STARTER_EQUIPMENT.map((item) => ({
          ...item,
          containerId: "",
          quantity: 1,
        })),
      ),
    );
    expect(kit.filter((item) => item.equipmentSlot)).toHaveLength(3);
    for (const item of kit)
      expect(
        world.harness.db.inventoryItemPin.itemId.find(item.id),
      ).toMatchObject({ definitionId: item.definitionId, itemRevision: 1n });
    const state = () =>
      worldModule.ownInventoryState(world.harness.viewContext(alice.auth))[0]!;
    // 11.1 kg of equipment and fuel, a 0.9 kg jumpsuit and 0.65 kg boots.
    expect(state().carriedMassKg).toBeCloseTo(12.65);
    expect(state().carriedMassKg).toBeLessThan(state().carryLimitKg);

    const { revision } = state();
    for (let i = 0; i < 2; i++)
      world.harness.withReducerTx(alice.auth, (ctx) =>
        worldModule.claimStarterKit(ctx, {}),
      );
    create(world, alice, "Kit");
    expect(owned(world, id)).toEqual(kit);
    expect(state().revision).toBe(revision);
  });

  test("leaves an existing character without the clothing as it was", () => {
    const world = createWorldTestContext();
    const { harness } = world;
    const alice = world.connectDevPlayer("alice-before-clothing");
    const id = create(world, alice, "Before");
    const clothing = owned(world, id).filter((item) =>
      item.definitionId.startsWith("wardrobe-basic-"),
    );
    expect(clothing).toHaveLength(2);
    harness.withReducerTx(alice.auth, (ctx) => {
      for (const item of clothing) ctx.db.inventoryItem.id.delete(item.id);
    });
    const before = owned(world, id);
    world.disconnectPlayer(alice);
    const again = world.reconnectDevPlayer(alice);
    world.enterPlayer(again, "Before");
    harness.withReducerTx(again.auth, (ctx) =>
      worldModule.claimStarterKit(ctx, {}),
    );
    expect(owned(world, id)).toEqual(before);
    expect(slots(world, again, id)).toEqual({ back: "field-pack" });
  });

  test("the clothing comes off and goes back on like any other item", () => {
    const world = createWorldTestContext();
    const { harness } = world;
    const alice = world.connectDevPlayer("alice-undress");
    const id = create(world, alice, "Undress");
    const pockets = [
      ...harness.db.inventoryContainer.by_character.filter(id),
    ].find((container) => container.carried)!;
    const suit = owned(world, id).find(
      (item) => item.equipmentSlot === "uniform",
    )!;
    const revision = () =>
      harness.db.inventoryState.characterId.find(id)!.revision;
    // 2 x 3 on its side fills part of the 4 x 2 pockets.
    let expectedRevision = revision();
    harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.moveInventoryItem(ctx, {
        itemId: suit.id,
        containerId: pockets.id,
        x: 0,
        y: 0,
        rotated: true,
        expectedRevision,
        operationId: "undress",
      }),
    );
    expect(slots(world, alice, id)).toEqual({
      back: STARTER.back,
      boots: STARTER.boots,
    });
    expectedRevision = revision();
    harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.equipInventoryItem(ctx, {
        itemId: suit.id,
        expectedRevision,
        operationId: "dress",
      }),
    );
    expect(slots(world, alice, id)).toEqual(STARTER);
    expect(inventoryDefinition(suit.definitionId).massKg).toBe(0.9);
  });
});

describe("own_roster_equipment", () => {
  test("returns equipped definition ids for the caller's active and inactive characters", () => {
    const world = createWorldTestContext();
    const { harness } = world;
    const alice = world.connectDevPlayer("alice-roster");
    const first = create(world, alice, "First");
    // The kit equips the pack and the basic clothing, as the create screen shows.
    expect(slots(world, alice, first)).toEqual(STARTER);

    const pistol = [
      ...harness.db.inventoryItem.by_character.filter(first),
    ].find((item) => item.definitionId === "compact-pistol")!;
    const { revision } = harness.db.inventoryState.characterId.find(first)!;
    harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.equipInventoryItem(ctx, {
        itemId: pistol.id,
        expectedRevision: revision,
        operationId: "equip-pistol",
      }),
    );
    const second = create(world, alice, "Second");

    // The first character is no longer active, so its inventory view is closed.
    expect(harness.db.character.id.find(first)!.connected).toBe(false);
    expect(
      worldModule
        .ownInventoryItems(harness.viewContext(alice.auth))
        .some((item) => item.id === pistol.id),
    ).toBe(false);
    expect(
      view(world, alice)
        .map((row) => row.characterId)
        .sort(),
    ).toEqual([first, second].sort());
    expect(slots(world, alice, first)).toEqual({
      ...STARTER,
      hand: "compact-pistol",
    });
    expect(slots(world, alice, second)).toEqual(STARTER);

    // Only the two columns, and nothing that is merely carried.
    for (const row of view(world, alice)) {
      expect(Object.keys(row).sort()).toEqual(["characterId", "equipmentJson"]);
      expect(row.equipmentJson).not.toContain("medkit");
      expect(row.equipmentJson).not.toContain(pistol.id);
    }
  });

  test("gives another account and callers without a game session nothing", () => {
    const world = createWorldTestContext();
    const alice = world.connectDevPlayer("alice-roster-private");
    const own = create(world, alice, "Private");
    const bob = world.connectDevPlayer("bob-roster-private");
    expect(view(world, bob)).toEqual([]);
    const bobs = create(world, bob, "Other");
    expect(view(world, bob).map((row) => row.characterId)).toEqual([bobs]);
    expect(view(world, alice).map((row) => row.characterId)).toEqual([own]);

    // Signed in at the transport, but never admitted to the game.
    const pending = world.connectOidcPlayer("pending-roster");
    expect(view(world, pending)).toEqual([]);
    // Losing the session closes the caller's own rows too.
    world.disconnectPlayer(alice);
    expect(view(world, alice)).toEqual([]);
  });

  test("gives an anonymous caller nothing", () => {
    const world = createWorldTestContext();
    create(world, world.connectDevPlayer("alice-roster-hidden"), "Hidden");
    // An identity the module has never seen: no session and no character.
    const anonymous = TestAuth.fromJwtPayload(
      createDevJwtPayload("anonymous-roster"),
      new ConnectionId(99n),
    );
    expect(
      worldModule.ownRosterEquipment(world.harness.viewContext(anonymous)),
    ).toEqual([]);
  });
});
