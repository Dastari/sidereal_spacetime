import { mayAboard } from "./ship-crew-access";
import { DRONE_ITEM_ID } from "@sidereal/content/drone-rules";
import { prefabShipSystemsInput } from "@sidereal/sim/prefab-ship-systems";
import { requireItemLevel, rollOf } from "./item-gear";
import { forgetRoll } from "./item-rolls";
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
import { prefabBindingOf, setMountAvailability } from "./combat-damage";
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
import { bayWantsFromGrid, takeFromGrid } from "./repair-bay-supply";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { wakeShipPower } from "./ship-rest";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { NORMAL_VECTOR } from "@sidereal/content/construction-grammar";
import {
  LIQUID_DENSITY_KG_PER_LITRE,
  REPAIR_STOCK_ITEM_IDS,
  REPAIR_STOCK_MAX_STACK,
} from "@sidereal/content/inventory";
import {
  REPAIRS,
  REPAIR_RECIPES,
  type Bill,
} from "@sidereal/content/industry-core";
import { machineNumbers } from "@sidereal/content/machine-numbers";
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
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import {
  metresToVoxel,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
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
import { repairMount } from "./ship-mount-repair";
import {
  isRepairPace,
  queueRepairBatch,
  repairRecipe,
  runBatch,
  type RepairPace,
  type Workcell,
} from "@sidereal/sim/manufacturing";
import {
  addLoad,
  takeLoads,
  trimLoads,
  type PartLoads,
} from "@sidereal/sim/batch-credit";
import { DRONE_FOREMAN, effectsOf, hasTalent } from "./ability-state";
import { payBatch } from "./progression";
import { noteShipWounds } from "./ship-wounds";
import { stepStarts } from "./world-clock";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Binding = NonNullable<ReturnType<typeof prefabBindingOf>>;
type Point = [number, number];
type State = {
  /** Legacy enabled rows allowed manufacturing by default, never evidence of consent. */
  automatic?: boolean;
  stock: Bill;
  bench: Workcell;
  bay?: RepairBay;
  /** Who loaded the parts in `stock`, and those of the batch now being made (#471). */
  loads?: PartLoads;
  maker?: string;
  /** When each of them last used this bay or was aboard for a finished batch, in milliseconds. */
  seen?: Record<string, number>;
  /** Chosen by somebody with Rush Job (#471). It holds while they keep the skill. */
  pace?: { by: string; kind: Exclude<RepairPace, ""> };
  /** Drone Foreman (#1465): the damaged part they fix first. It holds until the part is whole. */
  focus?: { by: string; objectId: string };
};
/** The part that goes first now. */
const focusOf = (db: Read["db"], shipId: string, { focus }: State) =>
  focus &&
  hasTalent(db, focus.by, DRONE_FOREMAN) &&
  db.shipComponentDamage.id.find(`${shipId}|${focus.objectId}`)
    ? focus.objectId
    : "";
/** The pace that counts now. */
const paceOf = (db: Read["db"], { pace }: State): RepairPace =>
  pace && hasTalent(db, pace.by, PACE_NODE[pace.kind]) ? pace.kind : "";
const PACE_NODE = { rush: "rush-job", thrift: "rush-job+" } as const;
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

/** Which placed parts of their own ship this character can reach from where they stand. */
export function createReachChecker(
  ctx: Read,
  actor: { id: string; shipId: string; localX: number; localY: number },
  now?: bigint,
  reachM = REPAIR_BAY_REACH_M,
): (mountId: string) => boolean {
  const { id, shipId } = actor;
  const visit = ctx.db.constructionLocation.characterId.find(id);
  if (
    !visit ||
    visit.instanceId !== shipId ||
    ctx.db.evaBody.characterId.find(id) ||
    ctx.db.couchSeat.characterId.find(id) ||
    ctx.db.constructionPilotSeat.characterId.find(id) ||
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
    if (distance > reachM) return false;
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
      reachM,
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
  if (ctx.env?.SIDEREAL_TEST_REPAIR_STOCK !== "1")
    throw new SenderError("Test stock is disabled on this database");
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

/** The installed bay of a ship its owner stands in, or a refusal. */
function ownBay(ctx: Context, deviceId: string, expectedRevision: bigint) {
  const { db, sender } = ctx;
  const actor = activeCharacterFor(db, sender);
  const device = db.shipPowerDevice.id.find(deviceId);
  const size = device ? repairBaySize(device.definition) : undefined;
  const row = db.shipRepairBay.deviceId.find(deviceId);
  if (
    !device ||
    !size ||
    !actor?.connected ||
    actor.shipId !== device.shipId ||
    db.evaBody.characterId.find(actor.id) ||
    !mayAboard(
      ctx,
      actor.id,
      device.shipId,
      "machines",
      ctx.timestamp.microsSinceUnixEpoch,
    ) ||
    (row && (row.shipId !== device.shipId || row.mountId !== device.mountId))
  )
    throw new SenderError("Machine and repair access required");
  if ((row?.revision ?? 0n) !== expectedRevision)
    throw new SenderError("Repair bay settings changed");
  const save = (change: { enabled?: boolean }, edit?: (s: State) => void) => {
    const state = row ? unpack(row) : emptyState();
    edit?.(state);
    if (row) noteSeen(state, actor.id, nowMsOf(ctx));
    const next = {
      deviceId: device.id,
      shipId: device.shipId,
      mountId: device.mountId,
      enabled: row?.enabled ?? true,
      ...change,
      revision: expectedRevision + 1n,
      stateJson: JSON.stringify(state),
    };
    if (row) db.shipRepairBay.deviceId.update(next);
    else db.shipRepairBay.insert(next);
    wakeShipPower(db, device.shipId);
  };
  return { actor, row, save };
}

export function setRepairBay(
  ctx: Context,
  args: { deviceId: string; enabled: boolean; expectedRevision: bigint },
) {
  const { row, save } = ownBay(ctx, args.deviceId, args.expectedRevision);
  if (
    !row ||
    row.enabled !== args.enabled ||
    unpack(row).automatic !== args.enabled
  )
    save({ enabled: args.enabled }, (state) => {
      state.automatic = args.enabled;
    });
}

/** Rush Job (#471): the pace of every batch that starts from now on. */
export function setRepairBayPace(
  ctx: Context,
  args: { deviceId: string; pace: string; expectedRevision: bigint },
) {
  const { pace } = args;
  if (!isRepairPace(pace)) throw new SenderError("Unknown pace");
  const { actor, save } = ownBay(ctx, args.deviceId, args.expectedRevision);
  if (pace && !hasTalent(ctx.db, actor.id, PACE_NODE[pace]))
    throw new SenderError(
      pace === "rush" ? "Learn Rush Job first" : "Master Rush Job first",
    );
  save({}, (state) => {
    if (pace) state.pace = { by: actor.id, kind: pace };
    else delete state.pace;
  });
}

/** Drone Foreman: the damage at one part of the ship goes first in all its bays; "" for none. */
export function aimRepairDrones(ctx: Context, args: { objectId: string }) {
  const { db } = ctx,
    { objectId } = args,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (!hasTalent(db, actor.id, DRONE_FOREMAN))
    throw new SenderError("Learn Drone Foreman first");
  const { shipId } = actor;
  if (objectId && !db.shipComponentDamage.id.find(`${shipId}|${objectId}`))
    throw new SenderError("There is nothing to repair here");
  const bays = [...db.shipPowerDevice.by_ship.filter(shipId)].filter((d) =>
    repairBaySize(d.definition),
  );
  if (!bays.length) throw new SenderError("Your ship has no repair bay");
  for (const { id } of bays) {
    const revision = db.shipRepairBay.deviceId.find(id)?.revision ?? 0n;
    ownBay(ctx, id, revision).save({}, (state) => {
      if (objectId) state.focus = { by: actor.id, objectId };
      else delete state.focus;
    });
  }
}
export const hasRepairBay = (
  db: Pick<Read["db"], "shipPowerDevice">,
  shipId: string,
) =>
  [...db.shipPowerDevice.by_ship.filter(shipId)].some((d) =>
    repairBaySize(d.definition),
  );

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

/** Keep a slot for any drone the fabricator has already started. */
function freeCradle(state: State, slots: number) {
  return (
    (state.bay?.drones.length ?? 0) +
      (state.bench.job?.product === DRONE_ITEM_ID
        ? state.bench.job.output
        : 0) +
      (state.stock[DRONE_ITEM_ID] ?? 0) <
    slots
  );
}

/** Describe the physical bay without exposing its stock or work queue. */
export function droneSlotStatus(
  db: Read["db"],
  device: { id: string; definition: string; shipId: string; mountId: string },
) {
  const size = repairBaySize(device.definition);
  if (!size) return;
  const row = db.shipRepairBay.deviceId.find(device.id);
  if (row && (row.shipId !== device.shipId || row.mountId !== device.mountId))
    return;
  const state = row ? unpack(row) : emptyState();
  if (!freeCradle(state, state.bay?.slots ?? (size === "md" ? 2 : 4)))
    return "full";
  if (db.shipDeviceSwitch.deviceId.find(device.id)?.enabled === false)
    return "switched off";
  return row && !row.enabled ? "paused" : "free";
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
      const { db } = ctx;
      const device = db.shipPowerDevice.id.find(args.deviceId);
      if (
        !device ||
        !repairBaySize(device.definition) ||
        !a.actor.shipId ||
        device.shipId !== a.actor.shipId ||
        !mayAboard(
          ctx,
          a.actor.id,
          device.shipId,
          "machines",
          ctx.timestamp.microsSinceUnixEpoch,
        ) ||
        !mayAboard(
          ctx,
          a.actor.id,
          device.shipId,
          "cargo",
          ctx.timestamp.microsSinceUnixEpoch,
        )
      )
        throw new SenderError(
          "Cargo and machine access aboard a ship with a repair bay required",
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
      // A bought drone goes directly into a cradle. It is never loose stock
      // that another transfer could withdraw or fold into a stack.
      const install = args.definitionId === DRONE_ITEM_ID && !!args.itemId;
      if (!install && !REPAIR_STOCK_KEY_SET.has(args.definitionId))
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
        if ((item.grade ?? 1) > 1)
          throw new SenderError(
            "Choose Use as G1 in your bag before loading better stock",
          );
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
          a.carryLimitKg,
        );
        if (install) {
          requireItemLevel(ctx, a.actor.id, item);
          if (itemQty !== 1) throw new SenderError("Load one drone at a time");
          const instance = db.constructionInstance.id.find(device.shipId);
          const binding = instance && prefabBindingOf(instance);
          const input =
            binding && prefabShipSystemsInput(binding.doc, binding.catalog);
          const mount = input?.components.find((m) => m.id === device.mountId);
          const definition = input?.catalog.components.find(
            (part) => part.id === mount?.componentId,
          );
          if (
            !mount ||
            definition?.tool?.kind !== "drone-bay" ||
            definition.id !== componentIdOf(device.definition)
          )
            throw new SenderError("Installed drone bay required");
          const bay = (state.bay ??= installRepairBay(definition, [
            ...mount.position,
          ]));
          if (!freeCradle(state, bay.slots))
            throw new SenderError("No free drone slot");
          const roll = rollOf(db, item);
          loadDrone(bay, { [DRONE_ITEM_ID]: 1 }, roll);
          forgetRoll(ctx, item.id);
        }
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
        if (!install) state.stock[args.definitionId] = currentStock + itemQty;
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
            a.carryLimitKg,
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
              a.carryLimitKg,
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
        db.inventoryItem.insert({ ...newItem, grade: 1 });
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
  /** How it works a batch: "", "rush" or "thrift" (#471). */
  pace: t.string(),
  /** Drone Foreman (#1465): the part its drones fix first, or "". */
  focus: t.string(),
});
export function ownRepairBays(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (
    !actor?.connected ||
    !actor.shipId ||
    !mayAboard(ctx, actor.id, actor.shipId, "machines")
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
    const state = row ? unpack(row) : emptyState();
    const { stock, bench, bay } = state;
    const canTransfer = canReach(device.mountId);
    return {
      deviceId: device.id,
      shipId: device.shipId,
      mountId: device.mountId,
      enabled: !!row?.enabled && !!state.automatic,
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
      pace: paceOf(ctx.db, state),
      focus: focusOf(ctx.db, device.shipId, state),
    };
  });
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
  const assignedVoxels = readClaimed("v/", (id) => voxels.id.find(id)).filter(
    (row) => row.shipId === shipId,
  );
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
        repairPatchKitsForIntegrity(
          Math.max(0.01, 1 - r.integrity),
          REPAIRS.cell,
        ),
      );
      invalidateShipVoxelBreaches(shipId);
      touchShipAtmosphere(ctx, shipId);
      noteShipWounds(ctx, shipId);
    });
  }
  for (const r of scan
    ? components.by_ship.filter(shipId)
    : readClaimed("m/", (id) => components.id.find(id)).filter(
        (row) => row.shipId === shipId,
      )) {
    const mount = input.components.find(
      (p) => p.id === r.objectId && p.componentId === r.componentId,
    );
    if (!mount || r.state === "detached" || !r.objectId.startsWith("mount:"))
      continue;
    const key = "m/" + r.id + "/" + r.updatedMicros + "/" + r.revision;
    const kits = repairPatchKitsForComponent(r.hp, r.maxHp, REPAIRS.component);
    const [vx, vy, vz] = mount.position.map(metresToVoxel);
    ship.damage[key] = {
      cell: { vx, vy, vz, deckIndex: 0 },
      layer: "hull",
      hp: r.hp / r.maxHp,
      revision: 1,
      kits,
    };
    finish.set(key, () => {
      repairMount(ctx, r);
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
          REPAIRS.machine,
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

/** The damage of a docked ship that the drones were sent to (#1465), at its place in the frame of
 * the ship they come from. */
function docked(
  ctx: Context,
  shipId: string,
  inputOf: ((shipId: string) => ShipSystemsInput | undefined) | undefined,
  claimed: Set<string>,
  scan: boolean,
) {
  const sent =
    ctx.db.skillPact?.count() &&
    [...ctx.db.skillPact.by_ship.filter(shipId)].find(
      (pact) => pact.kind === DRONE_FOREMAN,
    );
  if (!sent) return undefined;
  const { otherShipId } = sent,
    here = shipMotionOf<ShipMotionRow>(ctx.db, shipId),
    there = shipMotionOf<ShipMotionRow>(ctx.db, otherShipId),
    input = inputOf?.(otherShipId);
  if (!here || !there || !input) return undefined;
  const work = targets(ctx, otherShipId, input, claimed, scan);
  for (const flaw of Object.values(work.ship.damage)) {
    const [x, y, z] = voxelToMetresCenter(flaw.cell),
      [vx, vy, vz] = [...worldToShip(here, shipToWorld(there, [x, y])), z].map(
        metresToVoxel,
      ) as [number, number, number];
    flaw.cell = { ...flaw.cell, vx, vy, vz };
  }
  return work;
}
/** All work for the bays of a ship: its own, and that of a ship they were sent to, which goes first. */
function allTargets(
  ctx: Context,
  shipId: string,
  input: ShipSystemsInput,
  claimed: Set<string>,
  scan: boolean,
  inputOf?: (shipId: string) => ShipSystemsInput | undefined,
) {
  const own = targets(ctx, shipId, input, claimed, scan),
    other = docked(ctx, shipId, inputOf, claimed, scan),
    sentTo = new Set(Object.keys(other?.ship.damage ?? {}));
  if (other) {
    Object.assign(own.ship.damage, other.ship.damage);
    for (const [key, finish] of other.finish) own.finish.set(key, finish);
  }
  return { ...own, sentTo };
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
  /** The parts of another ship, for drones that were sent there. */
  inputOf?: (shipId: string) => ShipSystemsInput | undefined,
  safetyCheck = false,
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
  let shared: ReturnType<typeof allTargets> | undefined;
  // Damage of another ship does not wake this one.
  let steady = !(
    ctx.db.skillPact?.count() &&
    [...ctx.db.skillPact.by_ship.filter(shipId)].some(
      (pact) => pact.kind === DRONE_FOREMAN,
    )
  );
  // A resting ship already waited for a full scan before sleeping. Its staggered
  // safety check can fall between scans. Check for work now instead of reporting
  // a deferred scan as a change of power demand.
  const dispatchTick =
    safetyCheck || stepStarts(ctx.timestamp.microsSinceUnixEpoch, 500_000n);
  const work = () =>
    (shared ??= allTargets(ctx, shipId, input, claimed, dispatchTick, inputOf));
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
    const away = new Set(
      [...(ctx.db.shipSalvageDrone?.by_ship.filter(shipId) ?? [])]
        .filter(
          (job) => "mount:" + job.mountId === d.id || job.mountId === d.id,
        )
        .map((job) => job.slot),
    );
    const available = bay.drones.filter((drone) => !away.has(drone.slot));
    // An independently powered bay can restore a failed computer, including
    // while a computer order has paused for loss of power.
    const queue = ctx.db.shipBuildQueue?.shipId.find(shipId);
    const automatic =
      row.enabled &&
      state.automatic === true &&
      (!queue || queue.status === "paused_no_power");
    if (automatic && !bench.job && !(stock["patch-kit"] && bay.drones.length)) {
      // Goods come from the cargo grid only while something waits for repair (#1241).
      if (!dispatchTick) steady = false;
      const wanted =
        dispatchTick &&
        bayWantsFromGrid(ctx, shipId, state.stock, bay, paceOf(ctx.db, state));
      if (wanted && work().finish.size) {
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
    const canBuild = (id: keyof typeof REPAIR_RECIPES, pace: RepairPace) => {
      const { inputs, output } = repairRecipe(id, pace);
      return (
        (id === "repair-drone"
          ? bay.drones.length + output <= bay.slots
          : (stock["patch-kit"] ?? 0) + output <= patchCapacity(state)) &&
        Object.entries(inputs).every(([key, n]) => stock[key] >= n)
      );
    };
    // Without room or parts for the chosen pace a batch runs as usual.
    let pace = row.enabled && !bench.job ? paceOf(ctx.db, state) : "";
    let build: keyof typeof REPAIR_RECIPES | undefined;
    if (row.enabled && !bench.job)
      for (const id of ["repair-drone", "patch-kit"] as const) {
        if (pace && canBuild(id, pace)) build = id;
        else if (canBuild(id, "")) {
          build = id;
          pace = "";
        }
        if (build) break;
      }
    const crafting = row.enabled && (bench.job || build);
    const airborne = bay.drones.some((drone) => drone.phase !== "docked");
    const canDispatch =
      automatic &&
      stock["patch-kit"] > 0 &&
      available.some((drone) => drone.phase === "docked");
    const scan = canDispatch && dispatchTick;
    if (canDispatch && !dispatchTick) steady = false;
    if (!airborne && !crafting && !scan) continue;
    if (scan && !airborne && !crafting && !work().finish.size) continue;
    steady = false;
    d.demandW = bay.activeKw * 1000;
    operations.push((supply) => {
      if (!((supply[d.id] ?? 0) >= 1)) return;
      const capacityBefore = patchCapacity(state);
      const stockBefore = canonicalStockJson(stock);
      if (airborne || scan) {
        const { ship, finish, sentTo } = work();
        const first = focusOf(ctx.db, shipId, state),
          at = first && input.components.find((p) => p.id === first)?.position;
        if (state.focus && !first) delete state.focus;
        const previous = available.map((drone) => drone.target);
        stepRepairBay(
          { ...bay, drones: available },
          ship,
          stock,
          50,
          bay.activeKw,
          automatic,
          claimed,
          scan,
          (key, cell) => {
            if (sentTo.has(key)) return 1;
            if (!at) return 2;
            const [x, y] = voxelToMetresCenter(cell);
            return Math.hypot(x - at[0], y - at[1]) <= ABILITY_RULES.foremanM
              ? 0
              : 2;
          },
          REPAIRS.cell,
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
            takeLoads(state.loads, stock, repairRecipe(build, pace).inputs);
          queueRepairBatch(bench, stock, build, pace);
          bench.job!.remainingMs = Math.round(
            bench.job!.remainingMs * effectsOf(ctx.db, state.maker).craftTime,
          );
        }
        const product = bench.job!.product;
        runBatch(
          bench,
          stock,
          50,
          machineNumbers("fabricator_sm").powerKw * 50,
        );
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
        while (stock["repair-drone"] > 0 && bay.drones.length < bay.slots)
          loadDrone(bay, stock);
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
