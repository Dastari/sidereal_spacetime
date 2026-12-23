import { expect, test } from "vitest";
import {
  BURNING,
  EMERGENCY_SHIELD,
  KNOCKOUT,
  type ItemEffect,
} from "@sidereal/content/item-effects";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { burnStep, effectStarts } from "@sidereal/sim/item-effects";
import * as worldModule from "./index";
import { damageCharacter } from "./combat-damage";
import { startShotEffects } from "./item-effect-steps";
import { startEffect } from "./item-effects";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";

const CHEST = "wardrobe-epic-ridgeline-chest";
let operation = 0;
function setup() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PIN);
  const enter = (name: string) => {
    const session = world.connectDevPlayer(`${name}-effects`);
    return { ...session, ...world.enterPlayer(session, name) };
  };
  const alice = enter("Alice"),
    bob = enter("Bob");
  const { harness } = world,
    { db } = harness;
  const issue = (
    characterId: string,
    definitionId: string,
    effect?: ItemEffect,
    itemLevel = 1,
  ) => {
    harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorIssueRolledItem(ctx, {
        operationId: `issue-effects-${operation++}`,
        dryRun: false,
        characterId,
        definitionId,
        itemLevel,
        quality: "epic",
      }),
    );
    const roll = [...db.itemRoll.iter()].at(-1)!;
    if (effect)
      harness.withReducerTx(world.operatorAuth, (ctx) => {
        ctx.db.itemEffect.insert({
          itemId: roll.itemId,
          effectsJson: JSON.stringify([effect]),
          // Not drawn by the rules, so the check leaves it alone.
          ruleRevision: 0,
        });
      });
    return roll;
  };
  // Nobody has a row before the first damage.
  const vitals = (id: string) =>
    db.characterVitals.characterId.find(id) ?? {
      health: 100,
      maxHealth: 100,
      hitSequence: 0n,
    };
  return { world, harness, db, alice, bob, issue, vitals };
}
type Setup = ReturnType<typeof setup>;
const active = (s: Setup, targetId: string, effect: ItemEffect) =>
  s.db.activeEffect.id.find(`${targetId}|${effect}`);
const viewed = (s: Setup, who: Setup["alice"]) =>
  worldModule.visibleActiveEffects(s.world.harness.viewContext(who.auth));

test(
  "a burning shot takes its share in steps, pauses, and is seen without who did it",
  { timeout: 60_000 },
  () => {
    const s = setup(),
      { db, alice, bob } = s,
      gun = s.issue(alice.characterId, "carbine", "burning"),
      definition = LAB_WEAPONS.carbine!;
    const comesUp = (n: bigint) =>
      effectStarts(BURNING.chancePerSecond, definition, gun.seed, "burning", n);
    let yes = 0n;
    while (!comesUp(yes)) yes++;
    let no = 0n;
    while (comesUp(no)) no++;
    const actor = db.character.id.find(alice.characterId)!;
    const shoot = (sequence: bigint) =>
      s.harness.withReducerTx(alice.auth, (ctx) =>
        startShotEffects(ctx, {
          actor,
          deckId: "",
          item: { id: gun.itemId, definitionId: "carbine" },
          definition,
          sequence,
          hits: [
            {
              kind: "character",
              targetId: bob.characterId,
              distanceM: 4,
              point: [0, 0],
            },
          ],
          stun: () => expect.unreachable(),
        }),
      );
    shoot(no);
    expect(active(s, bob.characterId, "burning")).toBeFalsy();
    shoot(yes);
    const fire = active(s, bob.characterId, "burning")!;
    expect(fire).toMatchObject({
      sourceId: alice.characterId,
      arenaId: "",
      amount: burnStep(definition),
    });
    // Another hit does not make the fire bigger or longer.
    shoot(yes);
    expect(active(s, bob.characterId, "burning")).toEqual(fire);

    const seen = viewed(s, bob).filter((e) => e.targetId === bob.characterId);
    expect(seen).toEqual([
      {
        id: `${bob.characterId}|burning|${fire.startedMicros}`,
        targetId: bob.characterId,
        effect: "burning",
        startedMicros: fire.startedMicros,
        untilMicros: fire.untilMicros,
        shieldLeft: burnStep(definition),
      },
    ]);
    const before = s.vitals(bob.characterId);
    s.world.stepWorldTicks(90, 50_000n);
    const after = s.vitals(bob.characterId);
    expect(after.hitSequence - before.hitSequence).toBe(BigInt(BURNING.steps));
    expect(before.health - after.health).toBeGreaterThan(0);
    expect(before.health - after.health).toBeLessThanOrEqual(
      burnStep(definition) * BURNING.steps + 1e-6,
    );
    // It pauses, and then the row goes.
    shoot(yes);
    expect(active(s, bob.characterId, "burning")).toMatchObject({
      startedMicros: fire.startedMicros,
      stepMicros: 0n,
    });
    s.world.stepWorldTicks(100, 50_000n);
    expect(active(s, bob.characterId, "burning")).toBeFalsy();
  },
);

test(
  "a knock-out stuns once, and nobody can be knocked out again at once",
  { timeout: 60_000 },
  () => {
    const s = setup(),
      { db, alice, bob } = s,
      gun = s.issue(alice.characterId, "carbine", "knockout"),
      definition = LAB_WEAPONS.carbine!;
    let sequence = 0n;
    while (
      !effectStarts(
        KNOCKOUT.chancePerSecond,
        definition,
        gun.seed,
        "knockout",
        sequence,
      )
    )
      sequence++;
    const actor = db.character.id.find(alice.characterId)!,
      stuns: number[] = [];
    for (let i = 0; i < 2; i++)
      s.harness.withReducerTx(alice.auth, (ctx) =>
        startShotEffects(ctx, {
          actor,
          deckId: "",
          item: { id: gun.itemId, definitionId: "carbine" },
          definition,
          sequence,
          hits: [
            {
              kind: "structure",
              targetId: "wall",
              distanceM: 2,
              point: [0, 0],
            },
            {
              kind: "character",
              targetId: bob.characterId,
              distanceM: 4,
              point: [0, 0],
            },
          ],
          stun: (id, ms) => {
            expect(id).toBe(bob.characterId);
            stuns.push(ms);
          },
        }),
      );
    expect(stuns).toEqual([KNOCKOUT.stunMs]);
  },
);

test(
  "a hit that leaves the wearer low raises the shield, which takes the next damage",
  { timeout: 60_000 },
  () => {
    const s = setup(),
      { db, alice, bob } = s,
      { characterId } = alice,
      hurt = (damage: number) =>
        s.harness.withReducerTx(s.world.operatorAuth, (ctx) => {
          damageCharacter(ctx, characterId, damage, {
            causationId: `test:${operation++}`,
          });
        });
    const max = s.vitals(characterId).maxHealth;
    // Without the armour there is no shield.
    hurt(max * 0.55);
    expect(active(s, characterId, "shield")).toBeFalsy();
    const chest = s.issue(characterId, CHEST, "shield");
    const args = {
      itemId: chest.itemId,
      operationId: `equip-effects-${operation++}`,
      expectedRevision:
        db.inventoryState.characterId.find(characterId)!.revision,
    };
    s.harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.equipInventoryItem(ctx, args),
    );
    hurt(1);
    expect(active(s, characterId, "shield")).toMatchObject({
      amount: EMERGENCY_SHIELD.absorbs,
    });
    const low = s.vitals(characterId).health;
    hurt(5);
    expect(s.vitals(characterId).health).toBe(low);
    const left = active(s, characterId, "shield")!.amount;
    expect(left).toBeLessThan(EMERGENCY_SHIELD.absorbs);
    // Only the wearer sees what is left.
    const seen = (who: Setup["alice"]) =>
      viewed(s, who).find((e) => e.targetId === characterId);
    expect(seen(alice)?.shieldLeft).toBe(left);
    expect(seen(bob)?.shieldLeft ?? 0).toBe(0);
    s.world.stepWorldTicks(110, 50_000n);
    const later = s.vitals(characterId).health;
    hurt(5);
    // The time is over, and it pauses for a minute.
    expect(s.vitals(characterId).health).toBeLessThan(later);
    expect(active(s, characterId, "shield")!.untilMicros).toBeLessThan(
      active(s, characterId, "shield")!.readyMicros,
    );
  },
);

test("effects belong to their item: private, and gone with it", () => {
  const s = setup(),
    { db, alice, bob } = s,
    gun = s.issue(alice.characterId, "carbine", undefined, 30),
    own = (who: Setup["alice"]) =>
      worldModule.ownItemEffects(s.world.harness.viewContext(who.auth));
  expect(own(alice)).toEqual([
    {
      itemId: gun.itemId,
      effectsJson: db.itemEffect.itemId.find(gun.itemId)!.effectsJson,
    },
  ]);
  expect(own(bob)).toEqual([]);
  // The effects of an item can be checked against its seed, as its stats can.
  const check = () =>
    s.harness.withReducerTx(s.world.operatorAuth, (ctx) =>
      worldModule.operatorCheckItemRolls(ctx, {}),
    );
  check();
  const effects = db.itemEffect.itemId.find(gun.itemId)!;
  db.itemEffect.itemId.update({ ...effects, effectsJson: '["shield"]' });
  expect(check).toThrow(gun.itemId);
  // A low item has no row at all.
  const low = s.issue(alice.characterId, "carbine");
  expect(db.itemEffect.itemId.find(low.itemId)).toBeFalsy();
  s.harness.withReducerTx(s.world.operatorAuth, (ctx) => {
    ctx.db.itemBinding.insert({
      itemId: gun.itemId,
      characterId: alice.characterId,
      cause: "equip",
      boundMicros: 0n,
    });
  });
  const args = {
    itemId: gun.itemId,
    operationId: `destroy-effects-${operation++}`,
    expectedRevision: db.inventoryState.characterId.find(alice.characterId)!
      .revision,
  };
  s.harness.withReducerTx(alice.auth, (ctx) =>
    worldModule.destroyInventoryItem(ctx, args),
  );
  expect(db.itemEffect.itemId.find(gun.itemId)).toBeFalsy();
});

test("an effect does not start twice on one target", () => {
  const s = setup();
  s.harness.withReducerTx(s.world.operatorAuth, (ctx) => {
    const start = () =>
      startEffect(
        ctx,
        "burning",
        { id: "somebody", drone: false },
        { id: "a", weaponId: "" },
        { lastsMs: 1, pauseMs: 1000 },
      );
    const row = start();
    expect(row).toBeTruthy();
    expect(start()).toBeUndefined();
    ctx.db.activeEffect.id.update({ ...row!, arenaId: "arena" });
  });
  // A drone that is gone leaves nothing behind.
  s.world.stepWorldTicks(1, 50_000n);
  expect(s.db.activeEffect.count()).toBe(0n);
});
