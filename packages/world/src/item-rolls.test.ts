import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { expect, test } from "vitest";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { uniqueQuality } from "@sidereal/content/item-rolls";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import {
  readStatPoints,
  rolledWeapon,
  statFigure,
} from "@sidereal/sim/item-rolls";
import * as worldModule from "./index";
import { damageCharacter } from "./combat-damage";
import { itemDefinitions } from "./item-definitions";
import { createRoll } from "./item-rolls";
import { wornFigures } from "./item-gear";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { freshProgress } from "./progression";

const CHEST = "wardrobe-epic-ridgeline-chest";
let operation = 0;
function setup() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PIN);
  const alice = world.connectDevPlayer("alice-rolls");
  const { characterId } = world.enterPlayer(alice, "Alice");
  return { world, alice, characterId, db: world.harness.db };
}
function issue(
  world: WorldTestContext,
  characterId: string,
  definitionId: string,
  itemLevel: number,
  quality = "",
  { dryRun = false, auth = world.operatorAuth } = {},
) {
  const args = {
    operationId: `issue-roll-${operation++}`,
    dryRun,
    characterId,
    definitionId,
    itemLevel,
    quality,
  };
  world.harness.withReducerTx(auth, (ctx) =>
    worldModule.operatorIssueRolledItem(ctx, args),
  );
  return [...world.harness.db.itemRoll.iter()].at(-1)!;
}
function equip(
  world: WorldTestContext,
  session: TestSession,
  characterId: string,
  itemId: string,
) {
  const args = {
    itemId,
    operationId: `equip-roll-${operation++}`,
    expectedRevision:
      world.harness.db.inventoryState.characterId.find(characterId)!.revision,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.equipInventoryItem(ctx, args),
  );
}
const level = (
  world: WorldTestContext,
  characterId: string,
  experience: bigint,
) => {
  const table = world.harness.db.characterProgress,
    row = table.characterId.find(characterId);
  if (row) table.characterId.update({ ...row, experience });
  else
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.characterProgress.insert({
        ...freshProgress(characterId),
        experience,
      });
    });
};

test(
  "an issued item is rolled, private, checked against its seed, and made once",
  { timeout: 30_000 },
  () => {
    const { world, alice, characterId, db } = setup();
    issue(world, characterId, "carbine", 30, "epic", { dryRun: true });
    expect([...db.itemRoll.iter()]).toEqual([]);
    expect(() =>
      issue(world, characterId, "carbine", 30, "epic", { auth: alice.auth }),
    ).toThrow(/operator/i);
    expect(() => issue(world, characterId, "medkit", 1)).toThrow(/cannot/);
    const gun = issue(world, characterId, "carbine", 30, "epic");
    expect(gun).toMatchObject({
      definitionId: "carbine",
      quality: "epic",
      itemLevel: 30,
      qualityChosen: true,
    });
    expect([...db.itemOrigin.iter()].map((o) => o.itemId)).toEqual([
      gun.itemId,
    ]);

    // The owner sees the roll without its seed or event; a stranger sees nothing.
    const seen = worldModule.ownItemRolls(
      world.harness.viewContext(alice.auth),
    );
    expect(seen).toEqual([
      {
        itemId: gun.itemId,
        definitionId: "carbine",
        quality: "epic",
        itemLevel: 30,
        statsJson: gun.statsJson,
        makerName: "",
        // An older weapon has no marks and no skins.
        mark: 0,
        skin: "",
        silenced: false,
      },
    ]);
    const bob = world.connectDevPlayer("bob-rolls");
    world.enterPlayer(bob, "Bob");
    expect(
      worldModule.ownItemRolls(world.harness.viewContext(bob.auth)),
    ).toEqual([]);

    const check = () =>
      world.harness.withReducerTx(world.operatorAuth, (ctx) =>
        worldModule.operatorCheckItemRolls(ctx, {}),
      );
    issue(world, characterId, "compact-pistol", 5);
    check();
    db.itemRoll.itemId.update({ ...gun, statsJson: '{"damage":400}' });
    expect(check).toThrow(gun.itemId);
    db.itemRoll.itemId.update(gun);

    // The same event cannot make a second item, and a maker's name stays on what they made.
    const make = (itemId: string) =>
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        createRoll(ctx, {
          itemId,
          definitionId: "carbine",
          level: 3,
          source: "crafted",
          event: "machine:1:0",
          makerId: characterId,
        });
      });
    withEconomyFactors({ "setting:rarity-crafted:rare": { price: 0 } }, () =>
      make("made-1"),
    );
    check();
    expect(db.itemRoll.itemId.find("made-1")).toMatchObject({
      makerName: "Alice",
      qualityChosen: true,
      itemLevel: 3,
    });
    expect(() => make("made-2")).toThrow(/already/);
  },
);

test(
  "the server fights with the rolled figures and refuses an item above the level",
  { timeout: 30_000 },
  () => {
    const { world, alice, characterId, db } = setup();
    const gun = issue(world, characterId, "carbine", 30, "epic");
    expect(() => equip(world, alice, characterId, gun.itemId)).toThrow(
      /need level 30/,
    );
    level(world, characterId, 10_000_000n);
    equip(world, alice, characterId, gun.itemId);
    const roll = { points: readStatPoints(gun.statsJson) };
    const used = itemDefinitions({ db } as never).weapon({
      id: gun.itemId,
      definitionId: "carbine",
    });
    expect(used).toEqual(rolledWeapon(LAB_WEAPONS.carbine!, roll));
    expect(used!.damage).toBeGreaterThan(LAB_WEAPONS.carbine!.damage);
    expect(
      worldModule.ownCombat(world.harness.viewContext(alice.auth))[0],
    ).toMatchObject({ weaponItemId: gun.itemId, capacity: used!.capacity });

    // Health and armour of a worn chest: a higher limit at once, and hits cost less.
    const before = wornFigures(db as never, characterId);
    const hit = () => {
      let damage = 0;
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        damage = damageCharacter(ctx, characterId, 10, {
          causationId: "test-hit",
        }).damage;
      });
      return damage;
    };
    const bare = hit();
    const chest = issue(world, characterId, CHEST, 50, "legendary");
    equip(world, alice, characterId, chest.itemId);
    const points = readStatPoints(chest.statsJson),
      health = statFigure("health", points.health!);
    const vitals = () => db.characterVitals.characterId.find(characterId)!;
    expect(vitals().maxHealth).toBeCloseTo(100 + before.health + health, 5);
    // Putting it on never heals.
    expect(vitals().health).toBeLessThanOrEqual(100);
    expect(hit()).toBeLessThan(bare);

    // Taken off again, the limit goes back and nothing is above it.
    const args = {
      itemId: chest.itemId,
      destinationContainerId: "",
      operationId: "take-chest-off",
      expectedRevision:
        db.inventoryState.characterId.find(characterId)!.revision,
    };
    world.harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.unequipInventoryItem(ctx, args),
    );
    expect(vitals().maxHealth).toBeCloseTo(100 + before.health, 5);
    expect(vitals().health).toBeLessThanOrEqual(vitals().maxHealth);
  },
);

test("every Unique counts as once for a character, and a test copy as nothing", () => {
  const { world, characterId, db } = setup(),
    uniques = INVENTORY_DEFINITIONS.filter((d) => uniqueQuality(d.id));
  // 128 themed suit pieces, 16 military and 16 themed weapons, 96 faction guns and 10 signatures.
  expect(uniques).toHaveLength(128 + 16 + 16 + 96 + 10);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    for (const { id } of uniques) {
      const make = (copy: string, source: "found" | "test") =>
        createRoll(ctx, {
          itemId: `${id}#${copy}`,
          definitionId: id,
          level: 30,
          source,
          event: `source:${id}:${copy}`,
          characterId,
          unique: source === "found",
        });
      expect(make("copy", "test")?.quality, id).toBe(uniqueQuality(id));
      expect(ctx.db.uniqueGrant.id.find(`${characterId}|${id}`)).toBeFalsy();
      expect(make("first", "found")?.quality, id).toBe(uniqueQuality(id));
      expect(() => make("second", "found"), id).toThrow(/already had/);
      make("copy-2", "test");
    }
  });
  expect([...db.uniqueGrant.iter()]).toHaveLength(uniques.length);
});

test(
  "a Unique has one design, comes once to a character, and is theirs at once",
  { timeout: 30_000 },
  () => {
    const { world, characterId, db } = setup(),
      SCOUR = "legend-ps16-scour";
    expect(() => issue(world, characterId, SCOUR, 30, "rare")).toThrow(/fixed/);
    // Loot and machines leave it alone.
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      expect(
        createRoll(ctx, {
          itemId: "loot",
          definitionId: SCOUR,
          level: 30,
          source: "found",
          event: "wreck:1:0",
          characterId,
        }),
      ).toBeUndefined();
    });
    const first = issue(world, characterId, SCOUR, 30);
    expect(first).toMatchObject({ quality: "epic", itemLevel: 30 });
    expect(db.itemEffect.itemId.find(first.itemId)?.effectsJson).toBe(
      '["groundfault"]',
    );
    expect(db.itemBinding.itemId.find(first.itemId)?.characterId).toBe(
      characterId,
    );
    expect(() => issue(world, characterId, SCOUR, 30)).toThrow(/already had/);
    // Gone for good is gone for good.
    db.inventoryItem.id.delete(first.itemId);
    expect(() => issue(world, characterId, SCOUR, 40)).toThrow(/already had/);
    const bob = world.connectDevPlayer("bob-rolls"),
      { characterId: bobId } = world.enterPlayer(bob, "Bob"),
      second = issue(world, bobId, SCOUR, 30);
    expect(second.statsJson).toBe(first.statsJson);
    expect(second.seed).not.toBe(first.seed);
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorCheckItemRolls(ctx, {}),
    );
  },
);
