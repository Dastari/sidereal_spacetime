import { describe, expect, test } from "vitest";
import { ConnectionId } from "spacetimedb";
import { TestAuth } from "spacetimedb/server/test-utils";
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

describe("own_roster_equipment", () => {
  test("returns equipped definition ids for the caller's active and inactive characters", () => {
    const world = createWorldTestContext();
    const { harness } = world;
    const alice = world.connectDevPlayer("alice-roster");
    const first = create(world, alice, "First");
    // A new character wears no clothing: the kit equips only the field pack.
    expect(slots(world, alice, first)).toEqual({ back: "field-pack" });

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
      back: "field-pack",
      hand: "compact-pistol",
    });
    expect(slots(world, alice, second)).toEqual({ back: "field-pack" });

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
