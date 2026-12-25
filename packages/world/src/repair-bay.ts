import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { touchShipAtmosphere } from "./airlock-field";
import { invalidateShipVoxelBreaches } from "./compartment-pressure";
import { prefabBindingOf } from "./combat-damage";
import { constructionCollision } from "./construction-doors";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { transaction } from "./inventory";
import { commitPin } from "./item-definitions";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { recordLifecycleEvent } from "./lifecycle";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { bayWantsFromGrid, takeFromGrid } from "./repair-bay-supply";
import { wakeShipPower } from "./ship-rest";
import { NORMAL_VECTOR } from "@sidereal/content/construction-grammar";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
  REPAIR_STOCK_ITEM_IDS,
  REPAIR_STOCK_MAX_STACK,
} from "@sidereal/content/inventory";
import {
  REPAIR_RECIPES,
  FACILITIES,
  type Bill,
} from "@sidereal/content/industry-core";
import {
  canOccupyDeck,
  canReachOnDeck,
} from "@sidereal/sim/construction-collision";
import {
  automaticStorage,
  firstInventoryPlacement,
  validateInventory,
} from "@sidereal/sim/inventory";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  prefabShipObjects,
  planRectToShip,
} from "@sidereal/sim/prefab-deck-objects";
import type { ShipSystemsInput } from "@sidereal/sim/ship-systems";
import type { PowerDevice } from "@sidereal/sim/ship-power";
import { emptyStructure } from "@sidereal/sim/structure-strike";
import { damagedMachinesInFloorState } from "@sidereal/sim/factory-floor";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { metresToVoxel } from "@sidereal/sim/ship-voxel-damage";
import { layoutOf } from "./factory-floor-space";
import { repairFactoryMachineByDrone } from "./factory-lines";
import {
  REPAIR_PATCH_KIT_ITEM_ID,
  droneCarriedKits,
  installRepairBay,
  loadDrone,
  repairPatchKitsForComponent,
  repairPatchKitsForIntegrity,
  stepRepairBay,
  type RepairBay,
} from "@sidereal/sim/repair-drones";
import { noteHullRepair, noteMountRepair } from "./scrap";
import {
  queueRepairBatch,
  runBatch,
  type Workcell,
} from "@sidereal/sim/manufacturing";
import {
  addLoad,
  takeLoads,
  trimLoads,
  type PartLoads,
} from "@sidereal/sim/batch-credit";
import { effectsOf, payBatch } from "./progression";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Binding = NonNullable<ReturnType<typeof prefabBindingOf>>;
type Point = [number, number];
type State = {
  stock: Bill;
  bench: Workcell;
  bay?: RepairBay;
  /** Who loaded the parts in `stock`, and those of the batch now being made (#471). */
  loads?: PartLoads;
  maker?: string;
  /** When each of them last used this bay or was aboard for a finished batch, in milliseconds. */
  seen?: Record<string, number>;
};
/** Remember that a loader is here now, and forget everyone who has nothing left in the bay. */
function noteSeen(state: State, characterId: string, nowMs: number) {
  const working = new Set(
    Object.values(state.loads ?? {}).flatMap((l) => l.map(({ by }) => by)),
  );
  if (state.maker) working.add(state.maker);
  const seen = Object.fromEntries(
    Object.entries({ ...state.seen, [characterId]: nowMs }).filter(([id]) =>
      working.has(id),
    ),
  );
  if (Object.keys(seen).length) state.seen = seen;
  else delete state.seen;
}
const nowMsOf = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch / 1000n);
const BATCH_NAMES = {
  "repair-drone": "repair drone made",
  "patch-kit": "patch kits made",
} as const;
const CRAFT_PARTS: ReadonlySet<string> = new Set(
  Object.values(REPAIR_RECIPES).flatMap((r) => Object.keys(r.inputs)),
);
type Row = NonNullable<
  ReturnType<Context["db"]["shipRepairBay"]["deviceId"]["find"]>
>;
const REPAIR_BAY_REACH_M = 1.8;
const REPAIR_STOCK_KEY_SET = new Set<string>(REPAIR_STOCK_ITEM_IDS);
const emptyState = (): State => ({
  stock: {},
  bench: { facility: "fabricator_sm" },
});
const repairBaySize = (definition: string) =>
  definition.match(/\/drone-bay\.(md|lg)@/)?.[1];
const componentIdOf = (definition: string) =>
  definition.split("/").at(-1)?.split("@")[0] ?? "";
const unpack = (row: Row): State => JSON.parse(row.stateJson);

// Leave space for every kit already promised by a job or refundable on recall.
function patchCapacity({ bench, bay }: Pick<State, "bench" | "bay">) {
  const inProcess = bench.job?.product === "patch-kit" ? bench.job.output : 0;
  const carried = bay?.drones.reduce((n, d) => n + droneCarriedKits(d), 0) ?? 0;
  return Math.max(0, REPAIR_STOCK_MAX_STACK - inProcess - carried);
}

function sanitizeRepairStock(stock: Bill | undefined): Bill {
  const out: Bill = {};
  if (!stock) return out;
  for (const key of REPAIR_STOCK_ITEM_IDS) {
    const n = stock[key];
    if (Number.isSafeInteger(n) && n > 0) out[key] = n;
  }
  return out;
}
function canonicalStockJson(stock: Bill | undefined): string {
  return JSON.stringify(sanitizeRepairStock(stock));
}

const mountBoxes = new WeakMap<
  Binding,
  Map<string, { min: Point; max: Point }>
>();
function layoutBoxes(binding: Binding) {
  let map = mountBoxes.get(binding);
  if (map) return map;
  const { doc, catalog } = binding;
  const mounts = new Map(doc.mounts.map((m) => [m.id, m]));
  map = new Map();
  for (const o of prefabShipObjects(doc, prefabComponentCatalogFor(catalog))) {
    if (o.kind !== "component") continue;
    const mount = mounts.get(o.sourceId);
    if (!mount) continue;
    const [min, , max] = planRectToShip(doc, [
      o.min[0],
      o.min[1],
      o.max[0],
      o.max[1],
    ]);
    if (o.attach === "face" && mount.normal) {
      const [a, b] = NORMAL_VECTOR[mount.normal],
        normal = [-b, a];
      for (const axis of [0, 1]) {
        if (normal[axis] === 0) continue;
        min[axis] = max[axis] =
          (normal[axis] > 0 ? min[axis] : max[axis]) - normal[axis] * 0.25;
      }
    } else if (o.attach !== "interior" && o.attach !== "top") {
      continue;
    }
    map.set(o.id, { min, max });
  }
  mountBoxes.set(binding, map);
  return map;
}

function createReachChecker(
  ctx: Read,
  actor: { id: string; shipId: string; localX: number; localY: number },
  now?: bigint,
): (mountId: string) => boolean {
  const { id, shipId } = actor;
  const visit = ctx.db.constructionLocation.characterId.find(id);
  if (
    !visit ||
    visit.instanceId !== shipId ||
    ctx.db.evaBody.characterId.find(id) ||
    ctx.db.couchSeat.characterId.find(id) ||
    ctx.db.constructionPilotSeat.characterId.find(id) ||
    ctx.db.constructionTraversal.characterId.find(id) ||
    ctx.db.constructionStairWalk.characterId.find(id) ||
    ctx.db.station?.shipId.find(shipId)?.occupantId === id
  )
    return () => false;
  const vitals = ctx.db.characterVitals.characterId.find(id);
  if (
    vitals &&
    (vitals.state !== "active" ||
      !(vitals.health > 0 && vitals.health <= vitals.maxHealth))
  )
    return () => false;
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (
    !instance ||
    visit.deckId !== instance.spawnDeckId ||
    !ownedGameShipAccess(ctx, shipId, visit.deckId, now).useObjects
  )
    return () => false;
  const binding = prefabBindingOf(instance);
  if (!binding) return () => false;
  const position: Point = [actor.localX, actor.localY];
  if (!position.every(Number.isFinite)) return () => false;
  const boxes = layoutBoxes(binding);
  const from = { shipId, deckId: visit.deckId, position };
  let frame: ReturnType<typeof constructionCollision> | undefined;
  let occupied: boolean | undefined;
  return (mountId: string) => {
    const box = boxes.get(mountId);
    if (!box) return false;
    const { min, max } = box;
    const x = Math.max(min[0], Math.min(max[0], position[0])),
      y = Math.max(min[1], Math.min(max[1], position[1]));
    const dx = position[0] - x,
      dy = position[1] - y,
      distance = Math.hypot(dx, dy);
    if (distance > REPAIR_BAY_REACH_M) return false;
    if (!frame) {
      frame = constructionCollision(ctx, instance, visit.deckId);
      occupied = canOccupyDeck(frame, from, 0.3);
    }
    if (!occupied) return false;
    const scale = distance > 0.005 ? 0.005 / distance : 1;
    return canReachOnDeck(
      frame,
      from,
      { ...from, position: [x + dx * scale, y + dy * scale] },
      REPAIR_BAY_REACH_M,
    );
  };
}

// Only the range operator can supply test parts until the cargo/industry bridge
// exists. No completed drones, immediate repairs, client counts or free refills.
export function supplyRepairBay(
  ctx: Context,
  args: { deviceId: string; operationId: string },
) {
  requireShipOperator(ctx);
  const { deviceId, operationId } = args,
    { db } = ctx;
  const kind = "supply-repair-bay",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  const device = db.shipPowerDevice.id.find(deviceId);
  const size = device ? repairBaySize(device.definition) : undefined;
  if (!device || !size) throw new SenderError("Installed repair bay required");
  const { shipId, mountId } = device;
  const old = db.shipRepairBay.deviceId.find(deviceId);
  const state: State = old ? unpack(old) : emptyState();
  const slots = size === "md" ? 2 : 4;
  if (
    state.bench.job ||
    state.bay?.drones.some((d) => d.phase !== "docked") ||
    Object.values(state.stock).some((n) => n > 0)
  )
    throw new SenderError("Use remaining repair supplies first");
  const stock = state.stock;
  for (const [id, recipe] of Object.entries(REPAIR_RECIPES)) {
    const batches =
      id === "repair-drone"
        ? slots - (state.bay?.drones.length ?? 0)
        : slots * 2;
    for (const [part, n] of Object.entries(recipe.inputs))
      stock[part] = (stock[part] ?? 0) + batches * n;
  }
  const row = {
    deviceId,
    shipId,
    mountId,
    enabled: old?.enabled ?? true,
    revision: (old?.revision ?? 0n) + 1n,
    stateJson: JSON.stringify(state),
  };
  if (old) db.shipRepairBay.deviceId.update(row);
  else db.shipRepairBay.insert(row);
  wakeShipPower(db, shipId);
  db.shipOperatorOperation.insert({
    operationId,
    kind,
    request,
    principal: ctx.sender,
    summaryJson: archiveJson({ shipId, mountId, stock }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

export function setRepairBay(
  ctx: Context,
  args: { deviceId: string; enabled: boolean; expectedRevision: bigint },
) {
  const { db, sender } = ctx;
  const actor = activeCharacterFor(db, sender);
  const device = db.shipPowerDevice.id.find(args.deviceId);
  const size = device ? repairBaySize(device.definition) : undefined;
  const row = db.shipRepairBay.deviceId.find(args.deviceId);
  if (
    !device ||
    !size ||
    !actor?.connected ||
    actor.shipId !== device.shipId ||
    db.evaBody.characterId.find(actor.id) ||
    !db.ship.id.find(device.shipId)?.owner.isEqual(sender) ||
    (row && (row.shipId !== device.shipId || row.mountId !== device.mountId))
  )
    throw new SenderError("Current ship owner aboard required");
  const currentRevision = row?.revision ?? 0n;
  const currentEnabled = row?.enabled ?? true;
  if (currentRevision !== args.expectedRevision)
    throw new SenderError("Repair bay settings changed");
  if (currentEnabled !== args.enabled) {
    if (row) {
      const state = unpack(row);
      noteSeen(state, actor.id, nowMsOf(ctx));
      db.shipRepairBay.deviceId.update({
        ...row,
        stateJson: JSON.stringify(state),
        enabled: args.enabled,
        revision: row.revision + 1n,
      });
    } else
      db.shipRepairBay.insert({
        deviceId: device.id,
        shipId: device.shipId,
        mountId: device.mountId,
        enabled: args.enabled,
        revision: 1n,
        stateJson: JSON.stringify(emptyState()),
      });
    wakeShipPower(db, device.shipId);
  }
}

export interface TransferRepairStockArgs {
  deviceId: string;
  operationId: string;
  expectedRevision: bigint;
  expectedInventoryRevision: bigint;
  definitionId: string;
  itemId: string;
  quantity: number;
  containerId: string;
  x: number;
  y: number;
}

export function transferRepairStock(
  ctx: Context,
  args: TransferRepairStockArgs,
) {
  transaction(
    ctx,
    {
      expectedRevision: args.expectedInventoryRevision,
      operationId: args.operationId,
    },
    "transfer-repair-stock",
    [
      args.deviceId,
      args.expectedRevision.toString(),
      args.definitionId,
      args.itemId,
      args.quantity,
      args.containerId,
      args.x,
      args.y,
    ],
    (a) => {
      const { db, sender } = ctx;
      const device = db.shipPowerDevice.id.find(args.deviceId);
      if (
        !device ||
        !repairBaySize(device.definition) ||
        !a.actor.shipId ||
        device.shipId !== a.actor.shipId ||
        !db.ship.id.find(device.shipId)?.owner.isEqual(sender)
      )
        throw new SenderError(
          "Current ship owner aboard with installed repair bay required",
        );
      const canReach = createReachChecker(
        ctx,
        a.actor,
        ctx.timestamp.microsSinceUnixEpoch,
      );
      if (!canReach(device.mountId))
        throw new SenderError("Stand within reach of the installed repair bay");
      const existing = db.shipRepairBay.deviceId.find(device.id);
      if (
        existing &&
        (existing.shipId !== device.shipId ||
          existing.mountId !== device.mountId)
      )
        throw new SenderError("Installed repair bay identity mismatch");
      const currentRevision = existing?.revision ?? 0n;
      if (currentRevision !== args.expectedRevision)
        throw new SenderError("Repair bay state changed");
      if (!REPAIR_STOCK_KEY_SET.has(args.definitionId))
        throw new SenderError("Unsupported repair bay stock item");
      if (
        !Number.isSafeInteger(args.quantity) ||
        args.quantity < 1 ||
        args.quantity > REPAIR_STOCK_MAX_STACK
      )
        throw new SenderError(
          `Transfer quantity must be between 1 and ${REPAIR_STOCK_MAX_STACK}`,
        );
      const state: State = existing ? unpack(existing) : emptyState();
      const rawStock = state.stock[args.definitionId];
      const currentStock =
        Number.isSafeInteger(rawStock) && rawStock > 0 ? rawStock : 0;
      const cause = {
        causationId: a.causationId ?? `repair-stock:${a.actor.id}`,
        actorId: a.actor.id,
      };

      if (args.itemId) {
        if (args.containerId)
          throw new SenderError(
            "Container must be empty when loading repair bay stock",
          );
        const item = a.data.items.find((i) => i.id === args.itemId);
        if (!item || !a.canItem(item.id))
          throw new SenderError("Item is unavailable");
        if (item.equipmentSlot)
          throw new SenderError("Unequip item before loading repair bay");
        if (!a.carriedContainer(item.containerId))
          throw new SenderError("Item must be in carried inventory");
        if (a.data.containers.some((c) => c.parentItemId === item.id))
          throw new SenderError(
            "Container items cannot be loaded into repair bay",
          );
        if (item.definitionId !== args.definitionId)
          throw new SenderError("Item definition mismatch");
        const itemQty = item.quantity ?? 1;
        if (args.quantity !== itemQty)
          throw new SenderError(
            "Load quantity must match the carried stack size",
          );
        const capacity =
          args.definitionId === "patch-kit"
            ? patchCapacity(state)
            : REPAIR_STOCK_MAX_STACK;
        if (currentStock + itemQty > capacity)
          throw new SenderError("Repair bay stock limit exceeded");
        const candidateItems = a.data.items.filter((i) => i.id !== item.id);
        validateInventory(
          { ...a.data, items: candidateItems },
          a.defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          a.pockets!.id,
          CHARACTER_CARRY_LIMIT_KG,
        );
        db.inventoryItem.id.delete(item.id);
        if (db.inventoryItemPin?.itemId.find(item.id))
          db.inventoryItemPin.itemId.delete(item.id);
        if (db.weaponEnergy?.itemId.find(item.id))
          db.weaponEnergy.itemId.delete(item.id);
        if (db.inventoryHotbar) {
          for (const h of db.inventoryHotbar.by_character.filter(a.actor.id))
            if (h.itemId === item.id)
              db.inventoryHotbar.id.update({ ...h, itemId: "" });
        }
        recordLifecycleEvent(
          ctx,
          {
            objectId: item.id,
            objectKind: "item",
            definitionRef: item.definitionId,
            frameId: item.containerId,
          },
          "object.destroyed",
          cause,
          {
            reason: "repair-bay-load",
            deviceId: device.id,
            quantity: itemQty,
          },
        );
        state.stock[args.definitionId] = currentStock + itemQty;
        if (CRAFT_PARTS.has(args.definitionId))
          addLoad((state.loads ??= {}), args.definitionId, a.actor.id, itemQty);
      } else {
        if (args.quantity > currentStock)
          throw new SenderError("Insufficient repair bay stock");
        const newItemId = ctx.newUuidV4().toString();
        if (
          db.inventoryItem.id.find(newItemId) ||
          db.inventoryContainer.id.find(newItemId)
        )
          throw new SenderError("Item identity conflict");
        a.defs.stage(newItemId, args.definitionId);
        let newItem: {
          id: string;
          characterId: string;
          definitionId: string;
          containerId: string;
          equipmentSlot: string;
          x: number;
          y: number;
          rotated: boolean;
          quantity: number;
        };
        if (args.containerId) {
          const target = a.data.containers.find(
            (c) => c.id === args.containerId,
          );
          if (
            !target ||
            target.kind !== "grid" ||
            !a.canContainer(target.id) ||
            !a.carriedContainer(target.id)
          )
            throw new SenderError(
              "Destination must be an accessible carried grid container",
            );
          newItem = {
            id: newItemId,
            characterId: a.actor.id,
            definitionId: args.definitionId,
            containerId: target.id,
            equipmentSlot: "",
            x: args.x,
            y: args.y,
            rotated: false,
            quantity: args.quantity,
          };
          validateInventory(
            { ...a.data, items: [...a.data.items, newItem] },
            a.defs.grid,
            LIQUID_DENSITY_KG_PER_LITRE,
            a.pockets!.id,
            CHARACTER_CARRY_LIMIT_KG,
          );
        } else {
          const targets = automaticStorage(a.data, a.pockets?.id);
          const staged = {
            id: newItemId,
            characterId: a.actor.id,
            definitionId: args.definitionId,
            containerId: "",
            equipmentSlot: "",
            x: 0,
            y: 0,
            rotated: false,
            quantity: args.quantity,
          };
          const snapshot = { ...a.data, items: [...a.data.items, staged] };
          let placed: ReturnType<typeof firstInventoryPlacement> | undefined;
          for (const containerId of targets) {
            placed = firstInventoryPlacement(
              snapshot,
              a.defs.grid,
              LIQUID_DENSITY_KG_PER_LITRE,
              a.pockets!.id,
              CHARACTER_CARRY_LIMIT_KG,
              newItemId,
              containerId,
            );
            if (placed) break;
          }
          if (!placed)
            throw new SenderError(
              "No room or carry capacity in carried inventory",
            );
          newItem = { ...staged, ...placed };
        }
        db.inventoryItem.insert(newItem);
        commitPin(
          ctx,
          a.defs,
          newItemId,
          args.definitionId in REPAIR_RECIPES ? CRAFTED_ITEM_SOURCE : undefined,
        );
        recordLifecycleEvent(
          ctx,
          {
            objectId: newItemId,
            objectKind: "item",
            definitionRef: newItem.definitionId,
            frameId: newItem.containerId,
          },
          "object.created",
          cause,
          {
            reason: "repair-bay-withdraw",
            deviceId: device.id,
            quantity: args.quantity,
          },
        );
        const remaining = currentStock - args.quantity;
        if (remaining > 0) state.stock[args.definitionId] = remaining;
        else delete state.stock[args.definitionId];
        if (state.loads) trimLoads(state.loads, args.definitionId, remaining);
      }
      noteSeen(state, a.actor.id, nowMsOf(ctx));

      const nextRow = {
        deviceId: device.id,
        shipId: device.shipId,
        mountId: device.mountId,
        enabled: existing?.enabled ?? true,
        revision: currentRevision + 1n,
        stateJson: JSON.stringify(state),
      };
      if (existing) db.shipRepairBay.deviceId.update(nextRow);
      else db.shipRepairBay.insert(nextRow);
      wakeShipPower(db, device.shipId);
    },
  );
}

export const repairBayProjection = t.row("RepairBayStatus", {
  deviceId: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  enabled: t.bool(),
  revision: t.u64(),
  componentId: t.string(),
  manufacturing: t.string(),
  remainingMs: t.u32(),
  patches: t.u32(),
  dronesJson: t.string(),
  patchCapacity: t.u32(),
  stockJson: t.string(),
  canTransfer: t.bool(),
});
export function ownRepairBays(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (
    !actor?.connected ||
    !actor.shipId ||
    !ctx.db.ship.id.find(actor.shipId)?.owner.isEqual(ctx.sender)
  )
    return [];
  const devices = [
    ...ctx.db.shipPowerDevice.by_ship.filter(actor.shipId),
  ].filter((d) => Boolean(repairBaySize(d.definition)));
  if (!devices.length) return [];
  const canReach = createReachChecker(ctx, actor);
  return devices.map((device) => {
    const existing = ctx.db.shipRepairBay.deviceId.find(device.id);
    const row =
      existing &&
      existing.shipId === device.shipId &&
      existing.mountId === device.mountId
        ? existing
        : undefined;
    const { stock, bench, bay } = row ? unpack(row) : emptyState();
    const canTransfer = canReach(device.mountId);
    return {
      deviceId: device.id,
      shipId: device.shipId,
      mountId: device.mountId,
      enabled: row?.enabled ?? true,
      revision: row?.revision ?? 0n,
      componentId: componentIdOf(device.definition),
      manufacturing: bench.job?.product ?? "",
      remainingMs: bench.job?.remainingMs ?? 0,
      patches: stock["patch-kit"] ?? 0,
      dronesJson: JSON.stringify(
        bay?.drones.map(({ slot, phase, position, workMs, carryingPatch }) => ({
          slot,
          phase,
          position,
          workMs,
          carryingPatch,
        })) ?? [],
      ),
      patchCapacity: canTransfer ? patchCapacity({ bench, bay }) : 0,
      stockJson: canTransfer ? canonicalStockJson(stock) : "{}",
      canTransfer,
    };
  });
}

export function repairMount(
  ctx: Context,
  shipId: string,
  id: string,
  objectId: string,
) {
  const db = ctx.db;
  db.shipComponentDamage.id.delete(id);
  const binding = db.constructionFlightBinding.shipId.find(shipId);
  if (binding) {
    const mount = "mount-" + objectId.slice("mount:".length);
    for (const f of db.constructionFlightFitting.by_ship.filter(shipId)) {
      if (
        !f.installed ||
        f.sourceDeviceId.split("#")[0] !== mount ||
        (f.kind !== "actuator" && f.kind !== "computer")
      )
        continue;
      db.constructionFlightFitting.id.update({
        ...f,
        availability: 1,
        revision: f.revision + 1n,
      });
    }
    db.constructionFlightBinding.shipId.update({
      ...binding,
      revision: binding.revision + 1n,
    });
    markShipFlightDirty(ctx, shipId);
  }
  markShipSystemsDirty(ctx, shipId, "damage");
  wakeShipPower(db, shipId);
}

// A row can be removed and created again at revision 1. Include its write
// timestamp to invalidate a welding pass even after manual repair and re-hit.
function targets(
  ctx: Context,
  shipId: string,
  input: ShipSystemsInput,
  claimed: Set<string>,
  scan: boolean,
) {
  // Read only in-flight reservations on normal ticks. A scan shares one
  // candidate list between all bays and never sorts a ship's full damage log.
  const readClaimed = <T>(
    prefix: string,
    find: (id: string) => T | null | undefined,
  ) => {
    const rows: T[] = [];
    for (const key of claimed) {
      if (!key.startsWith(prefix)) continue;
      const row = find(
        key.slice(2, key.lastIndexOf("/", key.lastIndexOf("/") - 1)),
      );
      if (row) rows.push(row);
    }
    return rows;
  };
  const ship = emptyStructure(),
    finish = new Map<string, () => void>();
  const voxels = ctx.db.shipVoxelDamage,
    components = ctx.db.shipComponentDamage;
  const assignedVoxels = readClaimed("v/", (id) => voxels.id.find(id));
  if (scan)
    for (const row of voxels.by_ship.filter(shipId)) {
      assignedVoxels.push(row);
      if (assignedVoxels.length >= 64 + claimed.size) break;
    }
  for (const r of assignedVoxels) {
    const key = "v/" + r.id + "/" + r.updatedMicros + "/" + r.revision;
    ship.damage[key] = {
      cell: { vx: r.vx, vy: r.vy, vz: r.vz, deckIndex: r.deckIndex },
      layer: "hull",
      hp: r.integrity,
      revision: 1,
    };
    finish.set(key, () => {
      ctx.db.shipVoxelDamage.id.delete(r.id);
      noteHullRepair(
        ctx,
        shipId,
        r,
        repairPatchKitsForIntegrity(Math.max(0.01, 1 - r.integrity)),
      );
      invalidateShipVoxelBreaches(shipId);
      touchShipAtmosphere(ctx, shipId);
    });
  }
  for (const r of scan
    ? components.by_ship.filter(shipId)
    : readClaimed("m/", (id) => components.id.find(id))) {
    const mount = input.components.find(
      (p) => p.id === r.objectId && p.componentId === r.componentId,
    );
    if (!mount || !r.objectId.startsWith("mount:")) continue;
    const key = "m/" + r.id + "/" + r.updatedMicros + "/" + r.revision;
    const kits = repairPatchKitsForComponent(r.hp, r.maxHp);
    const [vx, vy, vz] = mount.position.map(metresToVoxel);
    ship.damage[key] = {
      cell: { vx, vy, vz, deckIndex: 0 },
      layer: "hull",
      hp: r.hp / r.maxHp,
      revision: 1,
      kits,
    };
    finish.set(key, () => {
      repairMount(ctx, shipId, r.id, r.objectId);
      noteMountRepair(ctx, shipId, r.objectId, kits);
    });
  }
  const factoryLines = ctx.db.factoryLine;
  const factoryRuns = ctx.db.factoryRun;
  if (factoryLines?.by_instance && factoryRuns?.lineId) {
    const lineCandidates = new Map<
      string,
      ReturnType<typeof factoryLines.id.find>
    >();
    if (scan) {
      for (const line of factoryLines.by_instance.filter(shipId))
        lineCandidates.set(line.id, line);
    } else {
      for (const claimedKey of claimed) {
        if (!claimedKey.startsWith("f/")) continue;
        const raw = claimedKey.slice(
          2,
          claimedKey.lastIndexOf("/", claimedKey.lastIndexOf("/") - 1),
        );
        const hash = raw.lastIndexOf("#");
        if (hash <= 0) continue;
        const lineId = raw.slice(0, hash);
        if (!lineCandidates.has(lineId))
          lineCandidates.set(lineId, factoryLines.id.find(lineId));
      }
    }
    const deckIndexOf = (deckId: string) => {
      const deck = ctx.db.constructionDeck?.id.find(deckId);
      const sourceId = deck?.sourceDeckId ?? deckId;
      const match = /^deck-(\d+)$/.exec(sourceId);
      return match ? Number(match[1]) : 0;
    };
    for (const line of lineCandidates.values()) {
      if (!line || line.instanceId !== shipId || readStationDeckId(line.deckId))
        continue;
      const run = factoryRuns.lineId.find(line.id);
      if (
        !run ||
        (!run.stateJson.includes('"broken"') &&
          !run.stateJson.includes('"health"'))
      )
        continue;
      let damaged: ReturnType<typeof damagedMachinesInFloorState>;
      try {
        damaged = damagedMachinesInFloorState(
          layoutOf(line.layoutJson).layout,
          JSON.parse(run.stateJson),
        );
      } catch {
        continue;
      }
      if (!damaged.length) continue;
      const deckIndex = deckIndexOf(line.deckId);
      for (const m of damaged) {
        const key = `f/${line.id}#${m.machineId}/${m.hp}/${m.kits}`;
        ship.damage[key] = {
          cell: {
            vx: metresToVoxel(line.x + m.x),
            vy: metresToVoxel(line.y + m.y),
            vz: metresToVoxel(1),
            deckIndex,
          },
          layer: "hull",
          hp: m.hpRatio,
          revision: 1,
          kits: m.kits,
        };
        finish.set(key, () => {
          repairFactoryMachineByDrone(ctx, line.id, m.machineId);
        });
      }
    }
  }
  return { ship, finish };
}

// Prepare before the bus solve and commit only after service-route losses.
// A ship with no bays never reads the maintenance tables.
export function prepareRepairBays(
  ctx: Context,
  shipId: string,
  input: ShipSystemsInput,
  devices: PowerDevice[],
  isolated: ReadonlySet<string>,
  transit: boolean,
) {
  if (!devices.some((d) => d.definition.startsWith("drone-bay."))) return;
  const rows = [...ctx.db.shipRepairBay.by_ship.filter(shipId)].map((row) => ({
    row,
    state: unpack(row),
  }));
  const claimed = new Set<string>();
  for (const { state } of rows)
    for (const d of state.bay?.drones ?? [])
      if (d.target) claimed.add(d.target);
  const operations: ((supply: Readonly<Record<string, number>>) => void)[] = [];
  let shared: ReturnType<typeof targets> | undefined;
  let steady = true;
  const dispatchTick =
    (ctx.timestamp.microsSinceUnixEpoch / 50000n) % 10n === 0n;
  for (const d of devices) {
    if (
      !d.definition.startsWith("drone-bay.") ||
      isolated.has(d.id) ||
      !d.alive
    )
      continue;
    d.demandW = d.idleW;
    if (transit || (input.performance?.[d.id] ?? 1) < 1) continue;
    const record = rows.find(({ row }) => row.mountId === d.id);
    if (!record && !dispatchTick) {
      steady = false;
      continue;
    }
    // A bay nobody has used yet has no row until it takes its first goods.
    const device = record
      ? ctx.db.shipPowerDevice.id.find(record.row.deviceId)
      : [...ctx.db.shipPowerDevice.by_ship.filter(shipId)].find(
          ({ mountId }) => mountId === d.id,
        );
    const mount = input.components.find((p) => p.id === d.id);
    const definition = input.catalog.components.find(
      (c) => c.id === mount?.componentId,
    );
    if (
      !device ||
      device.shipId !== shipId ||
      device.mountId !== d.id ||
      !mount ||
      definition?.tool?.kind !== "drone-bay" ||
      !device.definition.endsWith("/" + d.definition)
    )
      continue;
    const state = record?.state ?? emptyState();
    let row: Row = record?.row ?? {
      deviceId: device.id,
      shipId,
      mountId: d.id,
      enabled: true,
      revision: 0n,
      stateJson: "",
    };
    const bay = (state.bay ??= installRepairBay(definition, [
      ...mount.position,
    ]));
    bay.origin = [...mount.position];
    const { bench, stock } = state;
    if (
      row.enabled &&
      !bench.job &&
      !(stock["patch-kit"] && bay.drones.length)
    ) {
      // Goods come from the cargo grid only while something waits for repair (#1241).
      if (!dispatchTick) steady = false;
      const wanted =
        dispatchTick && bayWantsFromGrid(ctx, shipId, state.stock, bay);
      if (
        wanted &&
        (shared ??= targets(ctx, shipId, input, claimed, dispatchTick)).finish
          .size
      ) {
        takeFromGrid(ctx, shipId, wanted);
        for (const [id, n] of Object.entries(wanted))
          stock[id] = (stock[id] ?? 0) + n;
        row = {
          ...row,
          revision: row.revision + 1n,
          stateJson: JSON.stringify(state),
        };
        if (record) ctx.db.shipRepairBay.deviceId.update(row);
        else ctx.db.shipRepairBay.insert(row);
        markShipFlightDirty(ctx, shipId);
      }
    }
    const build =
      row.enabled &&
      !bench.job &&
      (["repair-drone", "patch-kit"] as const).find(
        (id) =>
          (id !== "repair-drone" || bay.drones.length < bay.slots) &&
          (id !== "patch-kit" ||
            (stock["patch-kit"] ?? 0) + REPAIR_RECIPES["patch-kit"].output <=
              patchCapacity(state)) &&
          Object.entries(REPAIR_RECIPES[id].inputs).every(
            ([key, n]) => stock[key] >= n,
          ),
      );
    const crafting = row.enabled && (bench.job || build);
    const airborne = bay.drones.some((drone) => drone.phase !== "docked");
    const canDispatch =
      row.enabled &&
      stock["patch-kit"] > 0 &&
      bay.drones.some((drone) => drone.phase === "docked");
    const scan = canDispatch && dispatchTick;
    if (canDispatch && !dispatchTick) steady = false;
    if (!airborne && !crafting && !scan) continue;
    if (
      scan &&
      !airborne &&
      !crafting &&
      !(shared ??= targets(ctx, shipId, input, claimed, dispatchTick)).finish
        .size
    )
      continue;
    steady = false;
    d.demandW = bay.activeKw * 1000;
    operations.push((supply) => {
      if (!((supply[d.id] ?? 0) >= 1)) return;
      const capacityBefore = patchCapacity(state);
      const stockBefore = canonicalStockJson(stock);
      if (airborne || scan) {
        const { ship, finish } = (shared ??= targets(
          ctx,
          shipId,
          input,
          claimed,
          dispatchTick,
        ));
        const previous = bay.drones.map((drone) => drone.target);
        stepRepairBay(
          bay,
          ship,
          stock,
          50,
          bay.activeKw,
          row.enabled,
          claimed,
          scan,
        );
        for (const key of previous)
          if (key && !ship.damage[key]) {
            finish.get(key)?.();
            finish.delete(key);
          }
      }
      if (crafting) {
        if (build) {
          state.maker =
            state.loads &&
            takeLoads(state.loads, stock, REPAIR_RECIPES[build].inputs);
          queueRepairBatch(bench, stock, build);
          bench.job!.remainingMs = Math.round(
            bench.job!.remainingMs * effectsOf(ctx.db, state.maker).craftTime,
          );
        }
        const product = bench.job!.product;
        runBatch(bench, stock, 50, FACILITIES.fabricator_sm[0] * 50);
        if (!bench.job) {
          const { maker } = state;
          if (maker) {
            const loader = ctx.db.character.id.find(maker),
              now = nowMsOf(ctx),
              seen =
                loader?.connected && loader.shipId === shipId
                  ? now
                  : (state.seen?.[maker] ?? now);
            payBatch(
              ctx,
              maker,
              product,
              BATCH_NAMES[product as keyof typeof BATCH_NAMES],
              BigInt(seen) * 1000n,
            );
            delete state.maker;
            noteSeen(state, maker, seen);
          }
        }
        if (stock["repair-drone"] > 0) loadDrone(bay, stock);
      }
      const stockAfter = canonicalStockJson(stock);
      const stateJson = JSON.stringify(state);
      if (stateJson !== row.stateJson)
        ctx.db.shipRepairBay.deviceId.update({
          ...row,
          revision:
            stockAfter !== stockBefore ||
            capacityBefore !== patchCapacity(state)
              ? row.revision + 1n
              : row.revision,
          stateJson,
        });
    });
  }
  const run = (supply: Readonly<Record<string, number>>) => {
    for (const commit of operations) commit(supply);
  };
  return Object.assign(run, { steady });
}
