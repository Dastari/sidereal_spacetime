import { expect, test } from "vitest";
import { SILENCERS, type SilencerSize } from "@sidereal/content/silencers";
import { inventoryDefinition } from "@sidereal/content/inventory";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { firesQuietly } from "./station-sight";

const PISTOL = "postern-ballistic",
  SHOTGUN = "escarp-ballistic";
let operation = 0;
function setup() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PIN);
  const alice = world.connectDevPlayer("alice-silencer");
  const { characterId } = world.enterPlayer(alice, "Alice");
  const { harness } = world,
    { db } = harness;
  const gun = (definitionId: string) => {
    harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorIssueRolledItem(ctx, {
        operationId: `issue-silencer-${operation++}`,
        dryRun: false,
        characterId,
        definitionId,
        itemLevel: 1,
        quality: "",
      }),
    );
    return [...db.itemRoll.iter()].at(-1)!.itemId;
  };
  /** A silencer in the bags. It lies where a pistol was, which is bigger. */
  const silencer = (size: SilencerSize) => {
    const { id: definitionId } = SILENCERS.find((s) => s.size === size)!,
      id = gun(PISTOL);
    db.itemRoll.itemId.delete(id);
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find(id)!,
      definitionId,
    });
    db.inventoryItemPin.itemId.delete(id);
    return id;
  };
  const command = () => ({
    operationId: `silencer-${operation++}`,
    expectedRevision: db.inventoryState.characterId.find(characterId)!.revision,
  });
  // Every argument is read before the transaction opens.
  const send = <A>(
    reducer: (ctx: any, args: A & ReturnType<typeof command>) => void,
    args: A,
    again: Partial<ReturnType<typeof command>> = {},
  ) => {
    const all = { ...args, ...command(), ...again };
    harness.withReducerTx(alice.auth, (ctx) => reducer(ctx, all));
    return all;
  };
  const fit = (gunId: string, silencerId: string, again = {}) =>
    send(worldModule.fitGunSilencer, { gunId, silencerId }, again);
  /** Every place where this silencer is. There must always be exactly one. */
  const places = (id: string) => [
    ...(db.inventoryItem.id.find(id) ? ["bags"] : []),
    ...[...db.itemRoll.iter()]
      .filter((r) => r.silencerId === id)
      .map((r) => r.itemId),
  ];
  const worn = () =>
    JSON.parse(
      worldModule.ownRosterEquipment(harness.viewContext(alice.auth))[0]!
        .equipmentJson,
    );
  const shown = (id: string) =>
    worldModule
      .ownItemRolls(harness.viewContext(alice.auth))
      .find((r) => r.itemId === id)!.silenced;
  return {
    world,
    alice,
    characterId,
    db,
    harness,
    gun,
    silencer,
    send,
    fit,
    places,
    worn,
    shown,
  };
}

test(
  "a silencer goes onto a gun and comes off as the same item, never copied and never lost",
  { timeout: 30_000 },
  () => {
    const s = setup();
    const gun = s.gun(PISTOL),
      silencer = s.silencer("s"),
      rolled = s.db.itemRoll.itemId.find(gun)!,
      count = [...s.db.inventoryItem.iter()].length;
    s.send(worldModule.equipInventoryItem, { itemId: gun });
    const quiet = () =>
      s.harness.withReducerTx(s.alice.auth, (ctx) =>
        firesQuietly(ctx, s.characterId, PISTOL),
      );
    expect(quiet()).toBe(false);
    expect(s.shown(gun)).toBe(false);

    const on = s.fit(gun, silencer);
    expect(s.places(silencer)).toEqual([gun]);
    expect([...s.db.inventoryItem.iter()]).toHaveLength(count - 1);
    expect(s.db.inventoryItemMembership.itemId.find(silencer)).toBeFalsy();
    expect(s.db.inventoryItemPin.itemId.find(silencer)).toBeFalsy();
    // Nothing else about the gun changes.
    expect(s.db.itemRoll.itemId.find(gun)).toEqual({
      ...rolled,
      silencerId: silencer,
    });
    expect(quiet()).toBe(true);
    expect(s.shown(gun)).toBe(true);
    // Others see it on the gun, and not its id.
    expect(s.worn()["hand:look"]).toBe(`${rolled.mark}.${rolled.skin}.quiet`);
    expect(JSON.stringify(s.worn())).not.toContain(silencer);

    // The same message again changes nothing.
    s.fit(gun, silencer, on);
    expect(s.places(silencer)).toEqual([gun]);
    expect(() => s.fit(gun, silencer)).toThrow(/silencer already/);

    const off = s.fit(gun, "");
    expect(s.places(silencer)).toEqual(["bags"]);
    expect(s.db.itemRoll.itemId.find(gun)).toEqual(rolled);
    expect(s.db.inventoryItem.id.find(silencer)).toMatchObject({
      characterId: s.characterId,
      definitionId: "silencer-short",
      quantity: 1,
    });
    expect(s.db.inventoryItemMembership.itemId.find(silencer)).toBeTruthy();
    expect(quiet()).toBe(false);
    s.fit(gun, "", off);
    expect(s.places(silencer)).toEqual(["bags"]);
    expect([...s.db.inventoryItem.iter()]).toHaveLength(count);
    expect(() => s.fit(gun, "")).toThrow(/no silencer/);

    // Fitting and removing a crafted silencer preserves its "crafted" pin source.
    const pin = s.db.inventoryItemPin.itemId.find(silencer)!;
    s.db.inventoryItemPin.itemId.update({ ...pin, source: "crafted" });
    s.fit(gun, silencer);
    s.fit(gun, "");
    expect(s.db.inventoryItemPin.itemId.find(silencer)?.source).toBe("crafted");
  },
);

test(
  "it goes along with a gun that is laid down, and only who has the gun can take it off",
  { timeout: 30_000 },
  () => {
    const s = setup();
    const gun = s.gun(PISTOL),
      silencer = s.silencer("s");
    s.fit(gun, silencer);
    s.send(worldModule.dropInventoryItem, { itemId: gun });
    expect(s.places(silencer)).toEqual([gun]);
    expect(() => s.fit(gun, "")).toThrow(/Carry the gun/);
    s.send(worldModule.transferInventoryItem, { itemId: gun, containerId: "" });
    expect(s.places(silencer)).toEqual([gun]);

    // Whoever holds the gun next also has the silencer.
    const bob = s.world.connectDevPlayer("bob-silencer");
    const { characterId } = s.world.enterPlayer(bob, "Bob");
    s.db.inventoryItem.id.update({
      ...s.db.inventoryItem.id.find(gun)!,
      characterId,
      containerId: "",
      equipmentSlot: "hand",
    });
    s.db.inventoryItemMembership.itemId.delete(gun);
    const { revision } = s.db.inventoryState.characterId.find(characterId)!;
    s.harness.withReducerTx(bob.auth, (ctx) =>
      worldModule.fitGunSilencer(ctx, {
        gunId: gun,
        silencerId: "",
        expectedRevision: revision,
        operationId: "bob-takes-it-off",
      }),
    );
    expect(s.places(silencer)).toEqual(["bags"]);
    expect(s.db.inventoryItem.id.find(silencer)!.characterId).toBe(characterId);
    expect(() => s.fit(gun, "")).toThrow(/Carry the gun/);
  },
);

test(
  "the server refuses what does not fit, and every refusal leaves both as they were",
  { timeout: 30_000 },
  () => {
    const s = setup();
    const gun = s.gun(PISTOL),
      shotgun = s.gun(SHOTGUN),
      short = s.silencer("s"),
      long = s.silencer("l");
    expect(() => s.fit(shotgun, short)).toThrow(/No silencer fits/);
    expect(() => s.fit(gun, long)).toThrow(/takes the short silencer/);
    expect(() => s.fit(gun, shotgun)).toThrow(/takes the short silencer/);
    expect(() => s.fit(gun, "nothing")).toThrow(/Carry the silencer/);
    expect(() => s.fit(short, short)).toThrow(/No silencer fits/);
    expect(() => s.fit(gun, short, { expectedRevision: 999n })).toThrow(
      /revision/i,
    );

    const copy = {
      characterId: s.characterId,
      owner: s.db.character.id.find(s.characterId)!.owner,
      stationId: "station",
    };
    s.db.armouryCopy.insert({ itemId: gun, ...copy });
    expect(() => s.fit(gun, short)).toThrow(/test gun/);
    s.db.armouryCopy.itemId.delete(gun);
    s.db.armouryCopy.insert({ itemId: short, ...copy });
    expect(() => s.fit(gun, short)).toThrow(/Test parts/);
    s.db.armouryCopy.itemId.delete(short);

    const roll = s.db.itemRoll.itemId.find(gun)!;
    s.db.itemRoll.itemId.delete(gun);
    expect(() => s.fit(gun, short)).toThrow(/old gun/);
    s.db.itemRoll.insert(roll);
    expect(s.places(short)).toEqual(["bags"]);

    s.fit(gun, short);
    // A bound gun can be destroyed, but not with a silencer on it.
    s.db.itemBinding.insert({
      itemId: gun,
      characterId: s.characterId,
      cause: "equip",
      boundMicros: 0n,
    });
    expect(() =>
      s.send(worldModule.destroyInventoryItem, { itemId: gun }),
    ).toThrow(/Take the silencer off/);
    s.db.itemBinding.itemId.delete(gun);
    // Full bags: it stays on the gun. Small things fill every cell that is free.
    for (const c of [...s.db.inventoryContainer.iter()])
      for (let x = 0; x < c.width; x++)
        for (let y = 0; y < c.height; y++) {
          const taken = [...s.db.inventoryItem.iter()].some((i) => {
            const d = inventoryDefinition(i.definitionId)!,
              [w, h] = i.rotated ? [d.height, d.width] : [d.width, d.height];
            return (
              i.containerId === c.id &&
              x >= i.x &&
              x < i.x + w &&
              y >= i.y &&
              y < i.y + h
            );
          });
          if (!taken)
            s.db.inventoryItem.insert({
              ...s.db.inventoryItem.id.find(long)!,
              id: `filler-${c.id}-${x}-${y}`,
              definitionId: "silencer-short",
              containerId: c.id,
              x,
              y,
              rotated: false,
            });
        }
    expect(() => s.fit(gun, "")).toThrow(/No room in your bags/);
    expect(s.places(short)).toEqual([gun]);
  },
);
