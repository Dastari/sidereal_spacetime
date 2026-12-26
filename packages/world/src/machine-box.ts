import {
  itemKey,
  stockId,
  stockGrade,
  gradeMark,
} from "@sidereal/content/material-stock";
/**
 * What lies in a machine, as things in a storage (#565, owner 2026-12-25). The state of the line
 * counts the goods. The things in this container follow it: they are made when somebody opens the
 * machine, go when nobody stands at it any more, and what people move is booked on the state. So
 * nothing is lost with them.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { machineName } from "@sidereal/content/factory";
import { itemTags } from "@sidereal/content/item-tags";
import { isInventoryItem } from "@sidereal/content/inventory";
import type { Bill } from "@sidereal/content/industry-core";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import type { Floor } from "@sidereal/sim/factory-floor";
import { handmadeOf } from "@sidereal/sim/factory-orders";
import {
  parseContainerSlotPolicy,
  slotForPlacement,
} from "@sidereal/sim/inventory-slot-policy";
import {
  boxSide,
  machineBox,
  machineBoxId,
  type BoxSide,
} from "@sidereal/sim/machine-box";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { commitPin, itemDefinitions } from "./item-definitions";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Definitions = ReturnType<typeof itemDefinitions>;
type LineRow = NonNullable<ReturnType<Db["factoryLine"]["id"]["find"]>>;

/** The things in a box by the side they lie on. */
function sidesOf({ db }: Pick<Context, "db">, containerId: string) {
  const box = db.inventoryContainer.id.find(containerId);
  const row = db.inventoryContainerSlotPolicy.containerId.find(containerId);
  const policy = box && row && parseContainerSlotPolicy(row.policyJson, box);
  return [...db.inventoryItem.by_container.filter(containerId)].map((item) => {
    const slot = policy && slotForPlacement(policy, item.x, item.y, 1, 1);
    return { item, side: boxSide(slot?.slotId ?? "in") };
  });
}
export type BoxGoods = Record<BoxSide, Bill>;
export function boxGoods(ctx: Pick<Context, "db">, containerId: string) {
  const goods: BoxGoods = { in: {}, out: {} };
  for (const { item, side } of sidesOf(ctx, containerId))
    goods[side][itemKey(item)] =
      (goods[side][itemKey(item)] ?? 0) + (item.quantity ?? 1);
  return goods;
}

function forget({ db }: Pick<Context, "db">, itemId: string) {
  db.inventoryItem.id.delete(itemId);
  db.inventoryItemMembership.itemId.delete(itemId);
  db.inventoryItemPin.itemId.delete(itemId);
}
/** Close the box of a machine. Its goods stay in the machine. */
export function dropMachineBox(ctx: Pick<Context, "db">, containerId: string) {
  const { db } = ctx;
  if (!db.inventoryContainer.id.find(containerId)) return;
  for (const { id } of [...db.inventoryItem.by_container.filter(containerId)])
    forget(ctx, id);
  db.inventoryContainerSlotPolicy.containerId.delete(containerId);
  db.inventoryContainerScope.containerId.delete(containerId);
  db.inventoryContainer.id.delete(containerId);
}
/** The boxes of these machines that somebody opened. */
export const openBoxes = (
  { db }: Pick<Context, "db">,
  line: Pick<LineRow, "id">,
  { machines }: Pick<FactoryLayout, "machines">,
) =>
  machines
    .map((machine) => ({ machine, id: machineBoxId(line.id, machine.id) }))
    .filter(({ id }) => db.inventoryContainer.id.find(id));

/** The place of a box; what is in it comes with `fillMachineBox`. */
export function addMachineBox(
  { db }: Context,
  line: LineRow,
  { id, facility, size, x, y }: FactoryLayout["machines"][number],
  floor: { elevationM: number; revision: bigint },
) {
  const containerId = machineBoxId(line.id, id);
  if (db.inventoryContainer.id.find(containerId)) return;
  const at = [line.x + x, line.y + y] as const;
  db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: machineName(facility, size),
    width: 1,
    height: 1,
    maxMassKg: 0,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: line.instanceId,
    localX: at[0],
    localY: at[1],
    carried: false,
  });
  db.inventoryContainerScope.insert({
    containerId,
    rootContainerId: containerId,
    revision: 1n,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: line.instanceId,
    deckId: line.deckId,
    placedObjectId: `factory:${containerId}`,
    instanceRevision: floor.revision,
    definitionRevision: "factory-machine",
    accessX: at[0],
    accessY: at[1],
    accessZ: floor.elevationM,
    lifecycle: "active",
  });
}

/** Make the things in a box agree with what the machine holds. A thing keeps its id while there is
 * one like it, so that a hand on its way to it does not miss. */
export function fillMachineBox(
  ctx: Context,
  defs: Definitions,
  floor: Floor,
  machineId: string,
  containerId: string,
) {
  const { db } = ctx;
  // A machine counts a gun or a magazine as `item:` and its name; people hold the thing itself.
  const next = machineBox(floor, machineId, (product) => {
    const id = handmadeOf(product) ?? stockId(product);
    if (!isInventoryItem(id)) return undefined;
    const def = defs.preview(id);
    const tags = [...itemTags(def)];
    return {
      name: def.name + gradeMark(product),
      tag: tags.find((tag) => tag.startsWith("material.")) ?? tags[0]!,
      width: def.width,
      height: def.height,
      massKg: def.massKg,
      maxStack: def.maxStack,
    };
  });
  if (!next) return dropMachineBox(ctx, containerId);
  const lying = sidesOf(ctx, containerId);
  for (const { side, id: product, quantity, x, y } of next.holds) {
    const id = handmadeOf(product) ?? stockId(product);
    const at = lying.findIndex(
      (one) =>
        one.side === side &&
        one.item.definitionId === id &&
        (one.item.grade ?? 1) === stockGrade(product),
    );
    if (at >= 0) {
      const [{ item }] = lying.splice(at, 1) as [(typeof lying)[number]];
      if (item.quantity !== quantity || item.x !== x || item.y !== y)
        db.inventoryItem.id.update({ ...item, quantity, x, y, rotated: false });
      continue;
    }
    const itemId = ctx.newUuidV4().toString();
    defs.stage(itemId, id);
    db.inventoryItem.insert({
      id: itemId,
      characterId: "",
      definitionId: id,
      grade: stockGrade(product),
      containerId,
      equipmentSlot: "",
      x,
      y,
      rotated: false,
      quantity,
    });
    commitPin(
      ctx,
      defs,
      itemId,
      side === "out" ? CRAFTED_ITEM_SOURCE : undefined,
    );
    db.inventoryItemMembership.insert({
      itemId,
      revision: 1n,
      containerId,
      rootContainerId: containerId,
      rootCharacterId: "",
    });
  }
  for (const { item } of lying) forget(ctx, item.id);
  const box = db.inventoryContainer.id.find(containerId)!;
  const { width, height, maxMassKg, policy } = next;
  if (
    box.width !== width ||
    box.height !== height ||
    box.maxMassKg !== maxMassKg
  )
    db.inventoryContainer.id.update({ ...box, width, height, maxMassKg });
  const old = db.inventoryContainerSlotPolicy.containerId.find(containerId);
  const policyJson = JSON.stringify(policy);
  if (old?.policyJson === policyJson) return;
  const row = {
    containerId,
    instanceId: box.shipId,
    fixtureKind: policy.fixtureKind,
    policyJson,
    revision: (old?.revision ?? 0n) + 1n,
  };
  if (old) db.inventoryContainerSlotPolicy.containerId.update(row);
  else db.inventoryContainerSlotPolicy.insert(row);
}
