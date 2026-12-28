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
import { shipPart } from "@sidereal/content/ship-part-items";
import { crateOnGrid } from "./ship-stores-fit";
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { goesToFreight, machineName } from "@sidereal/content/factory";
import { itemTags } from "@sidereal/content/item-tags";
import { isInventoryItem } from "@sidereal/content/inventory";
import type { Bill } from "@sidereal/content/industry-core";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import type { Floor } from "@sidereal/sim/factory-floor";
import {
  handmadeOf,
  ofHands,
  handStock,
  handTake,
} from "@sidereal/sim/factory-orders";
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
import { gridStorageOf } from "./grid-storage";
import { recordItemMove } from "./lifecycle";
import { isOwnStation } from "./own-station";
import {
  bumpShipContainerRevision,
  planContainerReturn,
} from "./ship-build-queue";
import { markShipFlightDirty } from "./construction-flight-dirty";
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
  // Only anchored stations can send a component directly to their own grid.
  const box = db.inventoryContainer.id.find(containerId)!;
  const itemOf = isOwnStation(db, box.shipId) ? ofHands : handmadeOf;
  const definitionOf = (product: string) => itemOf(product) ?? stockId(product);
  const next = machineBox(floor, machineId, (product) => {
    const id = definitionOf(product);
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
    const id = definitionOf(product);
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

function spaceNeeded(def: ReturnType<Definitions["preview"]>) {
  return `${def.name} needs ${def.width} × ${def.height} cells and ${def.massKg} kg`;
}

function fitsCrate(def: ReturnType<Definitions["preview"]>) {
  const crate = CARGO_CONTAINER_SPECS["cargo-crate-large"];
  return (
    def.massKg <= crate.maxMassKg &&
    Math.max(def.width, def.height) <= crate.gridWidth &&
    Math.min(def.width, def.height) <= crate.gridHeight
  );
}

/** Only ship components can stand in their own sealed packaging. */
export function checkStationProduct(
  ctx: Context,
  shipId: string,
  product: string,
  gridOrder = false,
) {
  const id = ofHands(product);
  if (!id || (!gridOrder && (!isOwnStation(ctx.db, shipId) || shipPart(id))))
    return;
  const def = itemDefinitions(ctx).preview(id);
  if (gridOrder && !fitsCrate(def))
    throw Error(`${spaceNeeded(def)}. Use a manual order for boxed freight.`);
  if (!fitsCrate(def))
    throw Error(
      `${spaceNeeded(def)}. No cargo crate can hold it. Make it aboard a ship and collect it at a freight counter`,
    );
}

/** Called inside the authorised inventory transaction, before the box is refreshed or
 * dismantled. Plan the whole move first. No merging away an existing item's identity. */
export function storeStationOutput(
  ctx: Context,
  line: LineRow,
  floor: Floor,
  machineId: string,
  cause: { actorId: string; causationId: string },
) {
  const { db } = ctx;
  const goods: Bill = {},
    bill: Bill = {};
  for (const [product, count] of Object.entries(
    handStock(floor, machineId, "out"),
  )) {
    const id = ofHands(product);
    if (!id || !goesToFreight(floor.catalog.get(product)!)) continue;
    goods[product] = count;
    bill[id] = (bill[id] ?? 0) + count;
  }
  if (!Object.keys(goods).length) return false;
  const source = machineBoxId(line.id, machineId);
  const shown = sidesOf(ctx, source).filter(({ side }) => side === "out");
  const defs = itemDefinitions(ctx);
  const crates = gridStorageOf(db, line.instanceId).map(({ container }) => ({
    id: container.id,
    isShip: true,
  }));
  // A boxed component owns the entire footprint. Place it on the same
  // station and deck, with the usual checks for doors, equipment and crew.
  // A refusal anywhere rolls back every placement with the operation.
  const boxed = [];
  for (const [definitionId, count] of Object.entries(bill)) {
    if (!shipPart(definitionId)) continue;
    const current = shown.find(
      ({ item }) => item.definitionId === definitionId,
    );
    const def = current ? defs.item(current.item) : defs.preview(definitionId);
    if (fitsCrate(def)) continue;
    delete bill[definitionId];
    for (let n = 0; n < count; n++) {
      const sizeClass = "ship-part-box";
      const containerId = crateOnGrid(ctx, line.instanceId, [
        { sizeClass, label: `Boxed ${def.name}` },
      ]);
      if (
        !containerId ||
        db.shipCargoContainer.id.find(containerId)?.deckId !== line.deckId
      ) {
        const spec = CARGO_CONTAINER_SPECS[sizeClass];
        throw Error(
          `No room on the cargo grid. Boxed ${def.name} needs ${spec.footprintCellsX} × ${spec.footprintCellsY} m of clear floor on this deck and weighs ${def.massKg} kg`,
        );
      }
      const root = db.inventoryContainer.id.find(containerId)!;
      db.inventoryContainer.id.update({
        ...root,
        width: def.width,
        height: def.height,
        maxMassKg: def.massKg,
      });
      boxed.push({
        kind: "insert" as const,
        definitionId,
        containerId,
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
    }
  }
  const plan = planContainerReturn(ctx, defs, crates, bill, () => false);
  if (!plan.ok)
    throw Error(
      `No room on the cargo grid. ${spaceNeeded(defs.preview(plan.definitionId))} in a crate on this station`,
    );

  const touched = new Set<string>();
  for (const op of [...plan.ops, ...boxed]) {
    if (op.kind !== "insert") throw Error("Expected a free cargo space");
    const { definitionId, containerId, x, y, rotated, quantity } = op;
    const at = shown.findIndex(
      ({ item }) => item.definitionId === definitionId,
    );
    // Until the storage window opens, the line holds counts only.
    const existing = at < 0 ? undefined : shown.splice(at, 1)[0]!.item;
    const id = existing?.id ?? ctx.newUuidV4().toString();
    const item = {
      id,
      definitionId,
      containerId,
      x,
      y,
      rotated,
      quantity,
      grade: 1,
      characterId: "",
      equipmentSlot: "",
    };
    const membership = {
      itemId: id,
      containerId,
      rootContainerId: containerId,
      rootCharacterId: "",
    };
    if (existing) {
      const member = db.inventoryItemMembership.itemId.find(id)!;
      db.inventoryItem.id.update({
        ...existing,
        containerId,
        x,
        y,
        rotated,
        quantity,
      });
      db.inventoryItemMembership.itemId.update({
        ...membership,
        revision: member.revision + 1n,
      });
    } else {
      defs.stage(id, definitionId);
      db.inventoryItem.insert(item);
      db.inventoryItemMembership.insert({ ...membership, revision: 1n });
      commitPin(ctx, defs, id, CRAFTED_ITEM_SOURCE);
    }
    recordItemMove(
      ctx,
      existing ?? { ...item, containerId: source },
      item,
      cause,
    );
    touched.add(containerId);
  }
  for (const id of touched) bumpShipContainerRevision(ctx, id);
  markShipFlightDirty(ctx, line.instanceId);
  handTake(floor, machineId, "out", goods);
  return true;
}
