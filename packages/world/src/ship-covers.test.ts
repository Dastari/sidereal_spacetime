/** Covers on ships, on the real module: one place for each cover, looks only, and what others learn. */
import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { shipCover, type ShipCoverKind } from "@sidereal/content/ship-covers";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";

let operation = 0;
function setup() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PIN);
  const alice = world.connectDevPlayer("alice-cover");
  const { characterId, shipId } = world.enterPlayer(alice, "Alice");
  const { harness } = world,
    { db } = harness;
  /** A cover in the bags. It lies where a long gun was, which is bigger. */
  const carry = (kind: ShipCoverKind) => {
    harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorIssueRolledItem(ctx, {
        operationId: `issue-cover-${operation++}`,
        dryRun: false,
        characterId,
        definitionId: "escarp-ballistic",
        itemLevel: 1,
        quality: "",
      }),
    );
    const id = [...db.itemRoll.iter()].at(-1)!.itemId;
    db.itemRoll.itemId.delete(id);
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find(id)!,
      definitionId: shipCover(kind)!.id,
    });
    db.inventoryItemPin.itemId.delete(id);
    return id;
  };
  const fit = (
    kind: string,
    on: boolean,
    again: { operationId?: string; expectedRevision?: bigint } = {},
    { auth, id, ship } = { auth: alice.auth, id: characterId, ship: shipId },
  ) => {
    const args = {
      shipId: ship,
      kind,
      on,
      operationId: `cover-${operation++}`,
      expectedRevision: db.inventoryState.characterId.find(id)!.revision,
      ...again,
    };
    harness.withReducerTx(auth, (ctx) => worldModule.fitShipCover(ctx, args));
    return args;
  };
  /** Every place where this cover is. There must always be exactly one. */
  const places = (id: string) => [
    ...(db.inventoryItem.id.find(id) ? ["bags"] : []),
    ...[...db.shipCover.iter()]
      .filter((r) => r.itemId === id)
      .map((r) => r.key),
  ];
  const seen = (auth = alice.auth) =>
    worldModule.visibleShipCovers(harness.viewContext(auth));
  return {
    world,
    alice,
    characterId,
    shipId,
    db,
    harness,
    carry,
    fit,
    places,
    seen,
  };
}

test(
  "a cover goes onto the ship and comes off as the same item, never copied and never lost",
  { timeout: 30_000 },
  () => {
    const s = setup();
    const id = s.carry("engines"),
      count = [...s.db.inventoryItem.iter()].length,
      ship = { ...s.db.constructionInstance.id.find(s.shipId)! },
      power = [...s.db.shipPowerState.iter()];
    expect(s.seen()).toEqual([]);

    const on = s.fit("engines", true);
    expect(s.places(id)).toEqual([`${s.shipId}/engines`]);
    expect([...s.db.inventoryItem.iter()]).toHaveLength(count - 1);
    expect(s.db.inventoryItemMembership.itemId.find(id)).toBeFalsy();
    expect(s.seen()).toEqual([{ shipId: s.shipId, kinds: "engines" }]);
    // The ship itself is as before: a look and no figure.
    expect(s.db.constructionInstance.id.find(s.shipId)).toEqual(ship);
    expect([...s.db.shipPowerState.iter()]).toEqual(power);

    // The same message again changes nothing.
    s.fit("engines", true, on);
    expect(s.places(id)).toEqual([`${s.shipId}/engines`]);
    const second = s.carry("engines");
    expect(() => s.fit("engines", true)).toThrow(/has them already/);
    s.db.inventoryItem.id.delete(second);

    const off = s.fit("engines", false);
    expect(s.places(id)).toEqual(["bags"]);
    expect(s.db.inventoryItem.id.find(id)).toMatchObject({
      characterId: s.characterId,
      definitionId: "ship-cover-engines",
      quantity: 1,
    });
    expect(s.db.inventoryItemMembership.itemId.find(id)).toBeTruthy();
    expect(s.seen()).toEqual([]);
    s.fit("engines", false, off);
    expect(s.places(id)).toEqual(["bags"]);
    expect(() => s.fit("engines", false)).toThrow(/no such cover/);

    // Fitting and removing a crafted cover preserves its "crafted" pin source.
    const pin = s.db.inventoryItemPin.itemId.find(id)!;
    s.db.inventoryItemPin.itemId.update({ ...pin, source: "crafted" });
    s.fit("engines", true);
    s.fit("engines", false);
    expect(s.db.inventoryItemPin.itemId.find(id)?.source).toBe("crafted");
  },
);

test(
  "the server refuses what does not fit, and every refusal leaves the cover where it was",
  { timeout: 30_000 },
  () => {
    const s = setup();
    expect(() => s.fit("engines", true)).toThrow(/Carry the engine hoods/);
    expect(() => s.fit("sails", true)).toThrow(/No such cover/);
    const id = s.carry("engines");
    expect(() => s.fit("engines", true, { expectedRevision: 999n })).toThrow(
      /revision/i,
    );

    const bob = s.world.connectDevPlayer("bob-cover");
    const { characterId } = s.world.enterPlayer(bob, "Bob");
    const thief = { auth: bob.auth, id: characterId, ship: s.shipId };
    expect(() => s.fit("engines", true, {}, thief)).toThrow(/ownership/);

    // A ship without such a part.
    const instance = s.db.constructionInstance.id.find(s.shipId)!;
    const document = JSON.parse(instance.documentJson);
    document.prefab.document.mounts = document.prefab.document.mounts.filter(
      (m: { component: string }) => !/^(thrust|ion)/.test(m.component),
    );
    s.db.constructionInstance.id.update({
      ...instance,
      documentJson: JSON.stringify(document),
    });
    expect(() => s.fit("engines", true)).toThrow(/Nothing on this ship/);
    s.db.constructionInstance.id.update(instance);
    expect(s.places(id)).toEqual(["bags"]);

    s.fit("engines", true);
    expect(() => s.fit("engines", false, {}, thief)).toThrow(/ownership/);
    // Full bags: it stays on the ship. Small things fill every cell that is free.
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
              id: `filler-${c.id}-${x}-${y}`,
              characterId: s.characterId,
              definitionId: "silencer-short",
              containerId: c.id,
              equipmentSlot: "",
              quantity: 1,
              x,
              y,
              rotated: false,
            });
        }
    expect(() => s.fit("engines", false)).toThrow(/No room in your bags/);
    expect(s.places(id)).toEqual([`${s.shipId}/engines`]);
  },
);

test(
  "who sees the ship sees its covers, but never which item it is",
  { timeout: 30_000 },
  () => {
    const s = setup();
    const id = s.carry("engines");
    s.fit("engines", true);
    const row = [...s.db.shipCover.iter()][0]!;
    // The order of the list is always the same, whatever was fitted first.
    s.db.shipCover.insert({
      ...row,
      key: `${s.shipId}/dishes`,
      kind: "dishes",
      itemId: "other",
    });
    const bob = s.world.connectDevPlayer("bob-cover-view");
    s.world.enterPlayer(bob, "Bob");
    s.world.stepWorldTicks(2);
    const seen = s.seen(bob.auth);
    expect(seen).toEqual([{ shipId: s.shipId, kinds: "engines,dishes" }]);
    expect(JSON.stringify(seen)).not.toContain(id);
  },
);
