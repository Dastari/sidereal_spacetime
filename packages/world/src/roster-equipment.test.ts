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

describe("the clothing gift for characters made before it", () => {
  const MARKER = "starter-clothing-v1:";
  const UNIFORM = "wardrobe-uniform-medical";
  type Items = Pick<WorldTestContext["harness"]["db"], "inventoryItem">;
  const itemsIn = (db: Items, id: string) => [
    ...db.inventoryItem.by_character.filter(id),
  ];
  const owned = (world: WorldTestContext, id: string) =>
    itemsIn(world.harness.db, id);
  const markers = (world: WorldTestContext, id: string) =>
    ["uniform", "boots"].filter((slot) =>
      world.harness.db.objectLifecycle.objectId.find(`${MARKER}${id}:${slot}`),
    );
  const revision = (world: WorldTestContext, id: string) =>
    world.harness.db.inventoryState.characterId.find(id)!.revision;
  const enter = (world: WorldTestContext, session: TestSession) =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.enterLab(ctx, { name: "Before" }),
    );
  /** Signed in with a character as the previous release left it: no clothing and no marker. */
  function before(name: string) {
    const world = createWorldTestContext();
    const session = world.connectDevPlayer(name);
    const id = create(world, session, "Before");
    world.harness.withReducerTx(session.auth, (ctx) => {
      for (const item of itemsIn(ctx.db, id))
        if (item.definitionId.startsWith("wardrobe-basic-")) {
          ctx.db.inventoryItem.id.delete(item.id);
          ctx.db.inventoryItemPin.itemId.delete(item.id);
          ctx.db.inventoryItemMembership.itemId.delete(item.id);
        }
      for (const slot of ["uniform", "boots"])
        ctx.db.objectLifecycle.objectId.delete(`${MARKER}${id}:${slot}`);
    });
    return { world, session, id, old: owned(world, id) };
  }
  type World = ReturnType<typeof before>;
  const change = (
    { world, session, id }: World,
    match: string,
    values: {
      definitionId?: string;
      equipmentSlot?: string;
      containerId?: string;
      quantity?: number;
    },
  ) =>
    world.harness.withReducerTx(session.auth, (ctx) => {
      const row = itemsIn(ctx.db, id).find((i) => i.definitionId === match)!;
      ctx.db.inventoryItem.id.update({ ...row, ...values });
      if (values.definitionId) {
        const pin = ctx.db.inventoryItemPin.itemId.find(row.id)!;
        ctx.db.inventoryItemPin.itemId.update({
          ...pin,
          definitionId: values.definitionId,
        });
      }
    });
  /** Load or empty the fuel tank to set the carried mass: 0.8 kg a litre. */
  const fuel = ({ world, session, id }: World, litres: number) =>
    world.harness.withReducerTx(session.auth, (ctx) => {
      const tank = [...ctx.db.inventoryContainer.by_character.filter(id)].find(
        (c) => c.kind === "liquid",
      )!;
      ctx.db.inventoryContainer.id.update({
        ...tank,
        capacityLitres: 100,
        maxMassKg: 80,
        amountLitres: litres,
      });
      const pack = [...ctx.db.inventoryContainer.by_character.filter(id)].find(
        (c) => c.name === "Field backpack",
      )!;
      ctx.db.inventoryContainer.id.update({ ...pack, maxMassKg: 100 });
    });

  test("fills both empty slots, worn, pinned and scoped, and touches nothing else", () => {
    const f = before("gift-both");
    const { world, session, id, old } = f;
    const was = revision(world, id);
    enter(world, session);
    expect(slots(world, session, id)).toEqual(STARTER);
    const now = owned(world, id);
    expect(now).toHaveLength(old.length + 2);
    expect(now).toEqual(expect.arrayContaining(old));
    for (const item of now.filter((i) => !old.some((o) => o.id === i.id))) {
      expect(item).toMatchObject({ containerId: "", quantity: 1 });
      expect(
        world.harness.db.inventoryItemPin.itemId.find(item.id),
      ).toMatchObject({ definitionId: item.definitionId, itemRevision: 1n });
      expect(
        world.harness.db.inventoryItemMembership.itemId.find(item.id),
      ).toMatchObject({ rootCharacterId: id });
    }
    expect(revision(world, id)).toBe(was + 1n);
    expect(
      worldModule.ownInventoryState(world.harness.viewContext(session.auth))[0]!
        .carriedMassKg,
    ).toBeCloseTo(12.65);
  });

  test("is given once across repeats, reconnects, a second session and select_character", () => {
    const { world, session, id } = before("gift-once");
    enter(world, session);
    const after = owned(world, id),
      at = revision(world, id);
    enter(world, session);
    const second = world.connectDevPlayer("gift-once");
    expect(second.identity.isEqual(session.identity)).toBe(true);
    enter(world, second);
    world.disconnectPlayer(second);
    world.disconnectPlayer(session);
    const again = world.reconnectDevPlayer(session);
    enter(world, again);
    world.harness.withReducerTx(again.auth, (ctx) =>
      worldModule.selectCharacter(ctx, {
        characterId: id,
        expectedRevision: ctx.db.activeCharacterSession.owner.find(
          again.identity,
        )!.revision,
        operationId: "select-again",
      }),
    );
    world.harness.withReducerTx(again.auth, (ctx) =>
      worldModule.claimStarterKit(ctx, {}),
    );
    expect(owned(world, id)).toEqual(after);
    expect(revision(world, id)).toBe(at);
  });

  test("leaves a filled slot alone and does not come back for it", () => {
    const f = before("gift-filled");
    const { world, session, id } = f;
    change(f, "medkit", {
      definitionId: UNIFORM,
      equipmentSlot: "uniform",
      containerId: "",
    });
    enter(world, session);
    expect(slots(world, session, id)).toEqual({
      ...STARTER,
      uniform: UNIFORM,
    });
    expect(markers(world, id)).toEqual(["uniform", "boots"]);
    // Losing the uniform later does not reopen the gift.
    world.harness.withReducerTx(session.auth, (ctx) => {
      const own = itemsIn(ctx.db, id).find((i) => i.definitionId === UNIFORM)!;
      ctx.db.inventoryItem.id.delete(own.id);
    });
    enter(world, session);
    expect(slots(world, session, id).uniform).toBeUndefined();
  });

  test("clothes taken off or lost do not come back", () => {
    const { world, session, id } = before("gift-lost");
    enter(world, session);
    const pockets = [
      ...world.harness.db.inventoryContainer.by_character.filter(id),
    ].find((c) => c.carried)!;
    const suit = owned(world, id).find((i) => i.equipmentSlot === "uniform")!;
    const expectedRevision = revision(world, id);
    world.harness.withReducerTx(session.auth, (ctx) => {
      worldModule.moveInventoryItem(ctx, {
        itemId: suit.id,
        containerId: pockets.id,
        x: 0,
        y: 0,
        rotated: true,
        expectedRevision,
        operationId: "take-off",
      });
    });
    world.harness.withReducerTx(session.auth, (ctx) => {
      const boots = itemsIn(ctx.db, id).find(
        (i) => i.equipmentSlot === "boots",
      )!;
      ctx.db.inventoryItem.id.delete(boots.id);
    });
    const after = owned(world, id);
    enter(world, session);
    expect(owned(world, id)).toEqual(after);
    expect(slots(world, session, id)).toEqual({ back: STARTER.back });
  });

  test("waits, without blocking entry, until the clothes fit the carry limit", () => {
    const f = before("gift-heavy");
    const { world, session, id, old } = f;
    // 9.5 kg of equipment besides the fuel. 28 L leaves 0.1 kg: room for neither garment.
    fuel(f, 28);
    const at = revision(world, id);
    enter(world, session);
    expect(world.harness.db.character.id.find(id)!.connected).toBe(true);
    expect(owned(world, id)).toEqual(old);
    expect(markers(world, id)).toEqual([]);
    expect(revision(world, id)).toBe(at);
    // Already over the limit is no different.
    fuel(f, 60);
    enter(world, session);
    expect(owned(world, id)).toEqual(old);
    // 0.7 kg to spare takes the 0.65 kg boots; the 0.9 kg jumpsuit stays due.
    fuel(f, 27.25);
    enter(world, session);
    expect(slots(world, session, id)).toEqual({
      back: STARTER.back,
      boots: STARTER.boots,
    });
    expect(markers(world, id)).toEqual(["boots"]);
    fuel(f, 2);
    enter(world, session);
    enter(world, session);
    expect(slots(world, session, id)).toEqual(STARTER);
    expect(owned(world, id)).toHaveLength(old.length + 2);
  });

  test("a damaged inventory still enters and keeps what it holds", () => {
    const f = before("gift-damaged");
    const { world, session, id } = f;
    change(f, "medkit", { containerId: "missing-container" });
    const held = owned(world, id);
    enter(world, session);
    expect(world.harness.db.character.id.find(id)!.connected).toBe(true);
    expect(owned(world, id)).toEqual(held);
    expect(markers(world, id)).toEqual([]);
  });

  test("a failed transaction leaves nothing behind and the next entry gives one set", () => {
    const { world, session, id, old } = before("gift-rollback");
    expect(() =>
      world.harness.withReducerTx(session.auth, (ctx) => {
        worldModule.enterLab(ctx, { name: "Before" });
        throw Error("later failure");
      }),
    ).toThrow("later failure");
    expect(owned(world, id)).toEqual(old);
    expect(markers(world, id)).toEqual([]);
    enter(world, session);
    expect(owned(world, id)).toHaveLength(old.length + 2);
  });

  test("a character without a kit gets the clothing with the kit and not again", () => {
    const { world, session, id } = before("gift-no-kit");
    world.harness.withReducerTx(session.auth, (ctx) => {
      for (const i of itemsIn(ctx.db, id)) {
        ctx.db.inventoryItem.id.delete(i.id);
        ctx.db.inventoryItemPin.itemId.delete(i.id);
        ctx.db.inventoryItemMembership.itemId.delete(i.id);
      }
      for (const c of [...ctx.db.inventoryContainer.by_character.filter(id)]) {
        ctx.db.inventoryContainer.id.delete(c.id);
        ctx.db.inventoryContainerScope.containerId.delete(c.id);
      }
      for (const h of [...ctx.db.inventoryHotbar.by_character.filter(id)])
        ctx.db.inventoryHotbar.id.delete(h.id);
      ctx.db.inventoryState.characterId.delete(id);
    });
    enter(world, session);
    expect(owned(world, id)).toEqual([]);
    expect(markers(world, id)).toEqual([]);
    // Only the old laboratory still issues a kit on request.
    world.harness.withReducerTx(session.auth, (ctx) => {
      const actor = ctx.db.character.id.find(id)!;
      ctx.db.character.id.update({ ...actor, shipId: "lab-ship" });
    });
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.claimStarterKit(ctx, {}),
    );
    const clothes = () =>
      owned(world, id).filter((i) =>
        i.definitionId.startsWith("wardrobe-basic-"),
      );
    expect(clothes()).toHaveLength(2);
    expect(markers(world, id)).toEqual(["uniform", "boots"]);
    world.harness.withReducerTx(session.auth, (ctx) => {
      const actor = ctx.db.character.id.find(id)!;
      ctx.db.character.id.update({ ...actor, shipId: "" });
    });
    enter(world, session);
    expect(clothes()).toHaveLength(2);
  });

  test("a character made after the change never gets a second set", () => {
    const world = createWorldTestContext();
    const session = world.connectDevPlayer("gift-new");
    const id = create(world, session, "New");
    expect(markers(world, id)).toEqual(["uniform", "boots"]);
    world.harness.withReducerTx(session.auth, (ctx) => {
      for (const i of itemsIn(ctx.db, id))
        if (i.definitionId.startsWith("wardrobe-basic-"))
          ctx.db.inventoryItem.id.delete(i.id);
    });
    const after = owned(world, id);
    enter(world, session);
    expect(owned(world, id)).toEqual(after);
  });
});

describe("neckwear in its own slot", () => {
  const SCARF = "wardrobe-study-scarf_olive";
  const SHAWL = "wardrobe-wear-shawl-homeport-rare";
  const HAT = "wardrobe-wear-hat-drifter-common";
  function wearer(name: string) {
    const world = createWorldTestContext();
    const { db } = world.harness;
    const session = world.connectDevPlayer(name);
    const id = create(world, session, "Scarf");
    const items = () =>
      [...db.inventoryItem.by_character.filter(id)].sort((a, b) =>
        a.id < b.id ? -1 : 1,
      );
    const revision = () => db.inventoryState.characterId.find(id)!.revision;
    const pack = [...db.inventoryContainer.by_character.filter(id)].find(
      (c) => c.name === "Field backpack",
    )!;
    /** An owned item, worn in `slot` or lying in the pack. */
    const add = (definitionId: string, slot: string, x = 0, y = 0) => {
      const itemId = `${name}-${definitionId}`;
      world.harness.withReducerTx(session.auth, (ctx) => {
        ctx.db.inventoryItem.insert({
          id: itemId,
          characterId: id,
          definitionId,
          containerId: slot ? "" : pack.id,
          equipmentSlot: slot,
          x,
          y,
          rotated: false,
          quantity: 1,
        });
        ctx.db.inventoryItemPin.insert({
          itemId,
          definitionId,
          itemRevision: 1n,
          weaponRevision: 0n,
          source: "created",
          pinnedMicros: 0n,
        });
      });
      return itemId;
    };
    const enter = () =>
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.enterLab(ctx, { name: "Scarf" }),
      );
    const equip = (itemId: string, operationId: string) => {
      const expectedRevision = revision();
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.equipInventoryItem(ctx, {
          itemId,
          expectedRevision,
          operationId,
        }),
      );
    };
    const worn = () => slots(world, session, id);
    return {
      world,
      db,
      session,
      id,
      items,
      revision,
      pack,
      add,
      enter,
      equip,
      worn,
    };
  }

  test("a scarf worn as headwear moves across on entry, once, and nothing else changes", () => {
    const f = wearer("neck-move");
    const scarf = f.add(SCARF, "helmet");
    // Far over the carry limit: the move needs no room and takes none.
    f.world.harness.withReducerTx(f.session.auth, (ctx) => {
      const tank = [
        ...ctx.db.inventoryContainer.by_character.filter(f.id),
      ].find((c) => c.kind === "liquid")!;
      ctx.db.inventoryContainer.id.update({
        ...tank,
        capacityLitres: 100,
        maxMassKg: 80,
        amountLitres: 60,
      });
    });
    const before = f.items(),
      at = f.revision();
    expect(f.worn().neck).toBeUndefined();
    f.enter();
    const after = before.map((i) =>
      i.id === scarf ? { ...i, equipmentSlot: "neck" } : i,
    );
    expect(f.items()).toEqual(after);
    expect(f.worn()).toEqual({ ...STARTER, neck: SCARF });
    expect(f.revision()).toBe(at + 1n);
    expect(f.db.inventoryItemPin.itemId.find(scarf)).toMatchObject({
      itemRevision: 1n,
    });
    f.enter();
    f.enter();
    expect(f.items()).toEqual(after);
    expect(f.revision()).toBe(at + 1n);
  });

  test("hats, eyewear and stored neckwear stay where they are", () => {
    const f = wearer("neck-leave");
    f.add(HAT, "helmet");
    f.add(SCARF, "", 0, 4);
    f.enter();
    const before = f.items(),
      at = f.revision();
    f.enter();
    expect(f.items()).toEqual(before);
    expect(f.revision()).toBe(at);
    expect(f.worn()).toEqual({ ...STARTER, helmet: HAT });
  });

  test("goes on beside a hat, and swaps with the one worn when the backpack is full", () => {
    const f = wearer("neck-swap");
    f.add(HAT, "helmet");
    const scarf = f.add(SCARF, "neck");
    const taken = new Set<string>();
    const take = (x: number, y: number, w: number, h: number) => {
      for (let i = x; i < x + w; i++)
        for (let j = y; j < y + h; j++) taken.add(`${i},${j}`);
    };
    for (const i of f.items().filter((i) => i.containerId === f.pack.id)) {
      const { width, height } = inventoryDefinition(i.definitionId);
      if (i.rotated) take(i.x, i.y, height, width);
      else take(i.x, i.y, width, height);
    }
    // The shawl takes the first free square, and magazines of one cell every other free cell.
    const [x, y] = Array.from(
      { length: f.pack.width * f.pack.height },
      (_, n) => [n % f.pack.width, Math.floor(n / f.pack.width)],
    ).find(
      ([x, y]) =>
        x + 2 <= f.pack.width &&
        y + 2 <= f.pack.height &&
        [0, 1, 2, 3].every((n) => !taken.has(`${x + (n % 2)},${y + (n >> 1)}`)),
    )!;
    const shawl = f.add(SHAWL, "", x, y);
    take(x, y, 2, 2);
    f.world.harness.withReducerTx(f.session.auth, (ctx) => {
      ctx.db.inventoryContainer.id.update({ ...f.pack, maxMassKg: 100 });
      for (let x = 0; x < f.pack.width; x++)
        for (let y = 0; y < f.pack.height; y++)
          if (!taken.has(`${x},${y}`)) {
            const id = `fill-${x}-${y}`;
            ctx.db.inventoryItem.insert({
              id,
              characterId: f.id,
              definitionId: "ammo-mag-heavy-slug",
              containerId: f.pack.id,
              equipmentSlot: "",
              x,
              y,
              rotated: false,
              quantity: 1,
            });
          }
    });
    const place = f.items().find((i) => i.id === shawl)!;
    const count = f.items().length;
    f.equip(shawl, "shawl-on");
    expect(f.worn()).toEqual({ ...STARTER, helmet: HAT, neck: SHAWL });
    expect(f.items().find((i) => i.id === scarf)).toMatchObject({
      containerId: f.pack.id,
      equipmentSlot: "",
      x: place.x,
      y: place.y,
    });
    expect(f.items()).toHaveLength(count);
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
