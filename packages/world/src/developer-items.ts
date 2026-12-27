/** Test items from the World inspector use the same marks and lifetime as a station rack. */
import { SenderError } from "spacetimedb/server";
import type { Context } from "./developer-drafts";
import { access, transaction } from "./inventory";
import { deliver } from "./station-shops";
import { spendItemUnit } from "./medkit-use";
import { hasSilencer } from "./gun-looks";
import { nothingIsLost } from "./drones";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { registryReader } from "./item-definitions";
import {
  newInstancePin,
  resolveItemDefinition,
} from "@sidereal/sim/pinned-definitions";

type Gift = { id: string; definitionId: string; quantity: number };
export type GiftEffect = Gift & { did: "gift"; itemId?: string };
interface Work {
  readonly ctx: Context;
  readonly operationId: string;
  readonly basis: unknown[];
  readonly lines: string[];
  readonly warnings: string[];
}

/** Undo only touches the intact, marked stack in the intended character's bag. */
export function testGift(w: Work, gift: Gift, takeBack?: string): GiftEffect {
  const { ctx } = w,
    { db } = ctx,
    { id, definitionId, quantity } = gift;
  const person = db.character.id.find(id);
  if (!person || !db.stationTester.owner.find(person.owner))
    throw new SenderError("Choose a character on a tester account");
  const inventory = access(
    { db, sender: person.owner },
    ctx.timestamp.microsSinceUnixEpoch,
  );
  const state = db.inventoryState.characterId.find(id);
  if (!inventory?.pockets || inventory.actor.id !== id || !state)
    throw new SenderError("The tester must be playing this character");
  if (nothingIsLost(ctx, id)) throw new SenderError("Leave the arena first");
  const definition = inventory.defs.preview(definitionId);
  const limit = definition.maxStack ?? 1;
  if (quantity > limit)
    throw new SenderError("Give one stack at a time, up to " + limit);
  const what = quantity + " × " + definition.name;
  w.basis.push(
    id,
    state.revision,
    newInstancePin(inventory.defs.reader, definitionId),
    takeBack,
  );
  let itemId: string | undefined;
  transaction(
    ctx,
    {
      expectedRevision: state.revision,
      operationId: "gift:" + ctx.newUuidV4().toString(),
    },
    "developer-test-item",
    [w.operationId, definitionId, quantity, takeBack],
    (a) => {
      if (takeBack) {
        const item = db.inventoryItem.id.find(takeBack);
        if (
          !item ||
          item.characterId !== id ||
          item.definitionId !== definitionId ||
          (item.quantity ?? 1) !== quantity ||
          db.armouryCopy.itemId.find(takeBack)?.characterId !== id ||
          db.inventoryItemPin.itemId.find(takeBack)?.source !== "developer-test"
        )
          throw new SenderError("The test item is gone or the stack changed");
        if (item.equipmentSlot || !a.carriedContainer(item.containerId))
          throw new SenderError(
            "Put the test item in the character’s bag first",
          );
        if (hasSilencer(db, item))
          throw new SenderError("Remove the silencer first");
        for (const box of a.data.containers.filter(
          (c) => c.parentItemId === takeBack,
        )) {
          if (
            box.amountLitres > 0 ||
            a.data.items.some((i) => i.containerId === box.id)
          )
            throw new SenderError("Empty the test item first");
          db.inventoryContainer.id.delete(box.id);
        }
        spendItemUnit(
          ctx,
          item,
          { causationId: w.operationId, actorId: id },
          "developer-return",
          quantity,
        );
        db.armouryCopy.itemId.delete(takeBack);
        markShipFlightDirty(ctx, person.shipId);
        w.lines.push(
          "Take the test copy of " + what + " back from " + person.name,
        );
      } else {
        itemId = deliver(
          ctx,
          a,
          { definitionId, quality: "common", level: 1 },
          quantity,
          w.operationId,
          false,
          {
            rollSource: "test",
            itemSource: "developer-test",
            reason: "developer-test",
          },
        );
        db.armouryCopy.insert({
          itemId,
          characterId: id,
          owner: person.owner,
          stationId: db.stationVisit.characterId.find(id)?.stationId ?? "",
        });
        w.lines.push(person.name + " gets a test copy of " + what);
        w.warnings.push(
          "Test copies disappear on leaving a station. Undo needs the intact stack in the bag.",
        );
      }
    },
    inventory,
  );
  return { did: "gift", id, definitionId, quantity, itemId };
}

/** Offer only items that can be issued now. No draft fields leave the server. */
export function testItems(db: Context["db"]) {
  const reader = registryReader(db);
  const ids = new Set(INVENTORY_DEFINITIONS.map((d) => d.id));
  for (const h of db.contentDefinitionHead.by_kind.filter("item"))
    if (h.latestRevision > 0n) ids.add(h.definitionId);
  return Array.from(ids).flatMap((id) => {
    const revision = reader.currentRevision?.("item", id) ?? 1n;
    if (!revision || reader.currentRevision?.("weapon", id) === 0n) return [];
    const d = resolveItemDefinition(reader, id, revision);
    return d
      ? [{ id, name: d.name, massKg: d.massKg, maxStack: d.maxStack }]
      : [];
  });
}
