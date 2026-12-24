/**
 * Server-authoritative drone build queue for player ship edits (#986).
 *
 * Rules (wiki "Players Build Their Own Ships", sections "5. Material, price and time" & "Drones build it"):
 * - Server switch (`ship_build_policy`): "instant" (default: first version for credits) or "queue".
 * - All required material must be present across hold, crates aboard, player inventory, and
 *   station storage (while docked), and is set aside in one atomic step before the queue starts.
 * - Progress is derived from timestamps; `ship_build_wake` fires once per finished piece so there
 *   is one database write per finished piece, continuing offline and surviving server restarts.
 * - Station dock lends 4 small drones; away from a station the ship needs its own powered drone bay.
 * - Stopping returns 100% of all unbuilt reserved materials/parts.
 */
import { ScheduleAt } from "spacetimedb";
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { Bill } from "@sidereal/content/industry-core";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  addBill,
  SHIP_MATERIALS_REVISION,
} from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";
import { shipLeftovers } from "@sidereal/sim/ship-build-contents";
import {
  buildDroneSpecFor,
  buildOrderMaterials,
  buildQueueSteps,
  STATION_BUILD_DRONES,
  type BuildDroneTier,
  type BuildQueueStep,
  type ShipBuildMode,
} from "@sidereal/sim/ship-build-queue";
import {
  droneSpecFor,
  fleetThroughput,
  isDroneQuality,
  stationLenderFleet,
  summarizeDroneFleet,
  type DroneQuality,
  type DroneSpec,
} from "@sidereal/sim/drone-rules";
import {
  SHIP_BUILD_SHOP_ID,
  type MaterialSourceBreakdown,
} from "@sidereal/sim/ship-build-quote";
import { shipOrder } from "@sidereal/sim/ship-order";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { editVessel, PLAYER_PROFILE } from "@sidereal/sim/vessel-edit";
import { activeCharacterFor } from "./active-character";
import { connectedActor } from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { wakeShip } from "./ship-rest";
import { assertShipSizeAllowed } from "./hull-plans";
import { commitPin, itemDefinitions } from "./item-definitions";
import {
  berthFitAfter,
  contentsOf,
  designAfter,
  matchStorage,
  moveStorage,
  nextRevision,
  readOrder,
  rebuild,
  settleGuns,
  settleStorage,
  shipInBerth,
} from "./ship-build";
import type {
  ownShipBuildQueueProjection,
  shipBuildWake,
} from "./ship-build-tables";
import { shipBuildId } from "./ship-feature-qualification";
import {
  archiveJson,
  isShipOperator,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { devicesOf } from "./ship-running";
import { berthClaimOf } from "./station-berths";
import {
  freightIsCrafted,
  freightRow,
  keepFreight,
  takeFreight,
} from "./station-freight";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { requireOpen, servedAt } from "./station-shops";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type Actor = ReturnType<typeof connectedActor>;
type WakeRow = Infer<typeof shipBuildWake.rowType>;
type QueueViewRow = Infer<typeof ownShipBuildQueueProjection>;

export const SHIP_BUILD_POLICY_ID = "global";
const COMMON = "common";
const RETRY_NO_POWER_MICROS = 15_000_000n;
const WAKE_APART_MICROS = 50_000n;

function fail(message: string): never {
  throw new SenderError(message);
}

/** Active server build mode: defaults to "queue" (drones build over time).
 * Instant refit remains available for developers/testers or explicit operator policy override. */
export function shipBuildMode(
  db: Pick<ReadContext["db"], "shipBuildPolicy">,
): ShipBuildMode {
  return db.shipBuildPolicy?.id.find(SHIP_BUILD_POLICY_ID)?.mode === "instant"
    ? "instant"
    : "queue";
}

/** Whether this caller is allowed to run instant refit (`changeShip`): developers, testers,
 * or servers explicitly switched to `"instant"` mode by an operator. */
export function canInstantShipBuild(
  ctx: Pick<ReadContext, "db" | "sender">,
): boolean {
  if (shipBuildMode(ctx.db) === "instant") return true;
  return isShipOperator(ctx) || !!ctx.db.stationTester?.owner.find(ctx.sender);
}

export function operatorSetShipBuildMode(
  ctx: Context,
  args: { operationId: string; mode: string },
) {
  requireShipOperator(ctx);
  if (args.mode !== "instant" && args.mode !== "queue")
    fail('Ship build mode must be "instant" or "queue"');
  const request = JSON.stringify({ mode: args.mode });
  if (
    priorOperation(
      ctx.db,
      ctx.sender,
      args.operationId,
      "ship-build-mode",
      request,
    )
  )
    return;
  const prior = ctx.db.shipBuildPolicy.id.find(SHIP_BUILD_POLICY_ID);
  const row = {
    id: SHIP_BUILD_POLICY_ID,
    mode: args.mode,
    revision: (prior?.revision ?? 0n) + 1n,
    operationId: args.operationId,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (prior) ctx.db.shipBuildPolicy.id.update(row);
  else ctx.db.shipBuildPolicy.insert(row);
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind: "ship-build-mode",
    request,
    summaryJson: archiveJson({
      mode: args.mode,
      previous: prior?.mode ?? "instant",
      revision: row.revision,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ------------------------------------------------------------------ scheduling

function scheduleQueueWake(ctx: Context, shipId: string, at: bigint) {
  const old = ctx.db.shipBuildWake.shipId.find(shipId);
  if (old) ctx.db.shipBuildWake.scheduledId.delete(old.scheduledId);
  const others = [...ctx.db.shipBuildWake.iter()]
    .map(({ scheduledAt }) =>
      scheduledAt.tag === "Time" ? scheduledAt.value.microsSinceUnixEpoch : 0n,
    )
    .sort((a, b) => (a < b ? -1 : 1));
  let target = at;
  for (const other of others)
    if (
      target < other + WAKE_APART_MICROS &&
      other < target + WAKE_APART_MICROS
    )
      target = other + WAKE_APART_MICROS;
  ctx.db.shipBuildWake.insert({
    scheduledId: 0n,
    scheduledAt: ScheduleAt.time(target),
    shipId,
  });
}

function clearQueueWake(db: Db, shipId: string) {
  const old = db.shipBuildWake.shipId.find(shipId);
  if (old) db.shipBuildWake.scheduledId.delete(old.scheduledId);
}

// ------------------------------------------------------------------ drones & power

interface StoredBayDrone {
  readonly quality?: string;
  readonly itemLevel?: number;
}
interface DroneBayState {
  bay?: { activeKw?: number; drones?: readonly StoredBayDrone[] };
}

/** Resolves loaded drones in enabled, powered drone bays aboard a ship with their RPG quality/level. */
export function shipBayDrones(
  ctx: Pick<Context, "db">,
  shipId: string,
): {
  tier: BuildDroneTier;
  quality: DroneQuality;
  itemLevel: number;
  count: number;
  fleet: DroneSpec[];
  problem?: string;
} {
  const bays = [...ctx.db.shipRepairBay.by_ship.filter(shipId)];
  if (!bays.length)
    return {
      tier: "common",
      quality: "common",
      itemLevel: 1,
      count: 0,
      fleet: [],
      problem: "Dock at a station or install a drone bay to build here",
    };
  let enabledBays = 0;
  const fleet: DroneSpec[] = [];
  let activeKw = 0;
  for (const row of bays) {
    if (!row.enabled) continue;
    const dev = ctx.db.shipPowerDevice.id.find(row.deviceId);
    if (!dev || !dev.definition.includes("/drone-bay.")) continue;
    enabledBays++;
    const state = JSON.parse(row.stateJson) as DroneBayState;
    const drones = state.bay?.drones ?? [];
    for (const d of drones) {
      const q: DroneQuality =
        d.quality && isDroneQuality(d.quality) && d.quality !== "station"
          ? d.quality
          : "common";
      fleet.push(droneSpecFor(q, d.itemLevel ?? 1));
    }
    if (drones.length > 0) activeKw += state.bay?.activeKw ?? 25;
  }
  if (!enabledBays)
    return {
      tier: "common",
      quality: "common",
      itemLevel: 1,
      count: 0,
      fleet: [],
      problem: "Turn on a drone bay to build away from a station",
    };
  if (!fleet.length)
    return {
      tier: "common",
      quality: "common",
      itemLevel: 1,
      count: 0,
      fleet: [],
      problem: "Load drones into your drone bay first",
    };
  // Check ship power: reject if ship power level reports brownout/no core power or power state is depleted.
  const powerLevel = ctx.db.shipPowerLevel.shipId.find(shipId);
  if (powerLevel && (powerLevel.brownout || !powerLevel.corePowered))
    return {
      tier: "common",
      quality: "common",
      itemLevel: 1,
      count: 0,
      fleet: [],
      problem: "Drone bay has no power",
    };
  const powerState = ctx.db.shipPowerState.shipId.find(shipId);
  if (
    powerState &&
    (powerState.brownout ||
      !powerState.corePowered ||
      (powerState.demandW > powerState.generationW && powerState.energyJ <= 0))
  )
    return {
      tier: "common",
      quality: "common",
      itemLevel: 1,
      count: 0,
      fleet: [],
      problem: "Drone bay has no power",
    };
  const devices = devicesOf(ctx.db, shipId);
  const hasPowerSupply = devices.some((d) => {
    const sw = ctx.db.shipDeviceSwitch.deviceId.find(d.id);
    if (sw && !sw.enabled) return false;
    return (
      d.definition.includes("/reactor.") ||
      d.definition.includes("/aux-generator.") ||
      d.definition.includes("/solar-array.") ||
      d.energyJ > 0
    );
  });
  if (!hasPowerSupply && activeKw > 0)
    return {
      tier: "common",
      quality: "common",
      itemLevel: 1,
      count: 0,
      fleet: [],
      problem: "Drone bay has no power",
    };
  const summary = summarizeDroneFleet(fleet);
  return {
    tier: summary.quality,
    quality: summary.quality,
    itemLevel: summary.itemLevel,
    count: fleet.length,
    fleet,
  };
}

/** Selects the active build fleet for a ship: while docked, lends 4 slow basic station drones
 * (or uses the ship's own powered drone bay if it is faster). */
export function buildDronesForShip(
  ctx: Pick<Context, "db">,
  shipId: string,
  docked: boolean,
): {
  source: "station" | "bay";
  tier: BuildDroneTier;
  quality: DroneQuality;
  itemLevel: number;
  count: number;
  fleet: DroneSpec[];
  problem?: string;
} {
  const bay = shipBayDrones(ctx, shipId);
  if (!docked) {
    return { source: "bay", ...bay };
  }
  const stationFleet = stationLenderFleet();
  if (
    !bay.problem &&
    bay.fleet.length > 0 &&
    fleetThroughput(bay.fleet) > fleetThroughput(stationFleet)
  ) {
    return { source: "bay", ...bay };
  }
  return {
    source: "station",
    tier: STATION_BUILD_DRONES.tier,
    quality: STATION_BUILD_DRONES.quality,
    itemLevel: STATION_BUILD_DRONES.itemLevel,
    count: STATION_BUILD_DRONES.count,
    fleet: stationFleet,
  };
}

// ------------------------------------------------------------------ material sources

/** All grid containers owned by this ship (hold sockets + crates aboard) and personal inventory. */
function sourceContainers(
  db: Db,
  actorId: string,
  shipId: string,
): { id: string; isShip: boolean }[] {
  const seen = new Set<string>();
  const out: { id: string; isShip: boolean }[] = [];
  const push = (id: string, isShip: boolean) => {
    if (seen.has(id)) return;
    const c = db.inventoryContainer.id.find(id);
    if (!c || c.kind !== "grid") return;
    seen.add(id);
    out.push({ id, isShip });
  };
  // 1. Ship hold / socket storage
  for (const b of db.instanceInventoryBinding.by_instance.filter(shipId))
    push(b.containerId, true);
  // 2. Crates aboard the ship
  for (const crate of db.shipCargoContainer.by_ship.filter(shipId))
    push(crate.id, true);
  // 3. Player's personal inventory (pockets + equipped bags)
  for (const c of db.inventoryContainer.by_character.filter(actorId))
    push(c.id, false);
  return out;
}

/** Per-source quantities across station storage, ship hold, crates aboard, and personal inventory. */
export function availableMaterialSources(
  ctx: Pick<Context, "db">,
  actorId: string,
  shipId: string,
  stationId: string,
): Record<string, MaterialSourceBreakdown> {
  const out: Record<
    string,
    { station: number; hold: number; crates: number; inventory: number }
  > = {};
  const add = (
    id: string,
    bucket: "station" | "hold" | "crates" | "inventory",
    qty: number,
  ) => {
    if (qty <= 0) return;
    const row = (out[id] ??= { station: 0, hold: 0, crates: 0, inventory: 0 });
    row[bucket] += qty;
  };
  if (stationId) {
    for (const row of ctx.db.stationFreight.by_character.filter(actorId)) {
      if (row.stationId === stationId && row.quality === COMMON)
        add(row.definitionId, "station", row.quantity);
    }
  }
  const seen = new Set<string>();
  const scan = (
    containerId: string,
    bucket: "hold" | "crates" | "inventory",
  ) => {
    if (seen.has(containerId)) return;
    const c = ctx.db.inventoryContainer.id.find(containerId);
    if (!c || c.kind !== "grid") return;
    seen.add(containerId);
    for (const item of ctx.db.inventoryItem.by_container.filter(containerId)) {
      if (item.equipmentSlot) continue;
      if ([...ctx.db.inventoryContainer.by_parent_item.filter(item.id)].length)
        continue;
      add(item.definitionId, bucket, item.quantity ?? 1);
    }
  };
  for (const b of ctx.db.instanceInventoryBinding.by_instance.filter(shipId))
    scan(b.containerId, "hold");
  for (const crate of ctx.db.shipCargoContainer.by_ship.filter(shipId))
    scan(crate.id, "crates");
  for (const c of ctx.db.inventoryContainer.by_character.filter(actorId))
    scan(c.id, "inventory");
  return out;
}

function availableMaterials(
  ctx: Context,
  actorId: string,
  shipId: string,
  stationId: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (id: string, qty: number) => {
    if (qty > 0) counts.set(id, (counts.get(id) ?? 0) + qty);
  };
  // Station storage counts while docked.
  if (stationId) {
    for (const row of ctx.db.stationFreight.by_character.filter(actorId)) {
      if (row.stationId === stationId && row.quality === COMMON)
        add(row.definitionId, row.quantity);
    }
  }
  for (const { id } of sourceContainers(ctx.db, actorId, shipId)) {
    for (const item of ctx.db.inventoryItem.by_container.filter(id)) {
      if (item.equipmentSlot) continue;
      if ([...ctx.db.inventoryContainer.by_parent_item.filter(item.id)].length)
        continue;
      add(item.definitionId, item.quantity ?? 1);
    }
  }
  return counts;
}

function bumpShipContainerRevision(ctx: Context, containerId: string) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
  const cargo = ctx.db.shipCargoContainer.id.find(containerId);
  const nextRev =
    (scope && cargo
      ? scope.revision > cargo.revision
        ? scope.revision
        : cargo.revision
      : (scope?.revision ?? cargo?.revision ?? 0n)) + 1n;
  if (cargo) {
    ctx.db.shipCargoContainer.id.update({
      ...cargo,
      revision: nextRev,
      updatedMicros: now,
    });
  }
  if (scope) {
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: nextRev,
    });
  }
}

function findGridSlot(
  width: number,
  height: number,
  existing: readonly {
    x: number;
    y: number;
    w: number;
    h: number;
  }[],
  itemW: number,
  itemH: number,
): { x: number; y: number; rotated: boolean } | null {
  const occupied = new Uint8Array(width * height);
  for (const box of existing) {
    for (let dy = 0; dy < box.h; dy++) {
      for (let dx = 0; dx < box.w; dx++) {
        const gx = box.x + dx;
        const gy = box.y + dy;
        if (gx >= 0 && gx < width && gy >= 0 && gy < height)
          occupied[gy * width + gx] = 1;
      }
    }
  }
  const orientations: [number, number, boolean][] =
    itemW === itemH
      ? [[itemW, itemH, false]]
      : [
          [itemW, itemH, false],
          [itemH, itemW, true],
        ];
  for (const [w, h, rotated] of orientations) {
    for (let y = 0; y <= height - h; y++) {
      for (let x = 0; x <= width - w; x++) {
        let free = true;
        for (let dy = 0; dy < h && free; dy++) {
          for (let dx = 0; dx < w; dx++) {
            if (occupied[(y + dy) * width + (x + dx)]) {
              free = false;
              break;
            }
          }
        }
        if (free) return { x, y, rotated };
      }
    }
  }
  return null;
}

function itemLabel(definitionId: string): string {
  try {
    return inventoryDefinition(definitionId).name;
  } catch {
    return definitionId;
  }
}

function isCraftedItem(db: Db, itemId: string): boolean {
  return (
    db.inventoryItemPin.itemId.find(itemId)?.source === CRAFTED_ITEM_SOURCE ||
    db.itemRoll?.itemId.find(itemId)?.source === CRAFTED_ITEM_SOURCE
  );
}

/** Atomically deducts `bill` from station freight (when docked), ship hold, crates, and inventory.
 * Returns definitionIds where any reserved unit came from a crafted stack (preserves #1081 cap). */
function reserveMaterialBill(
  ctx: Context,
  actor: Actor,
  shipId: string,
  stationId: string,
  bill: Readonly<Bill>,
): string[] {
  const containers = sourceContainers(ctx.db, actor.id, shipId);
  const touchedShip = new Set<string>();
  const craftedDefs = new Set<string>();
  let touchedPersonal = false;

  for (const [definitionId, needed] of Object.entries(bill)) {
    let left = needed;
    if (left <= 0) continue;
    // 1. Station storage while docked
    if (stationId) {
      const f = freightRow(ctx, actor.id, stationId, definitionId, COMMON);
      if (f && f.quantity > 0) {
        const take = Math.min(left, f.quantity);
        if (freightIsCrafted(ctx.db, f.id)) craftedDefs.add(definitionId);
        takeFreight(ctx, f, take);
        left -= take;
      }
    }
    // 2. Ship hold, crates aboard, personal inventory
    for (const { id: containerId, isShip } of containers) {
      if (left <= 0) break;
      const items = [...ctx.db.inventoryItem.by_container.filter(containerId)]
        .filter(
          (i) =>
            i.definitionId === definitionId &&
            !i.equipmentSlot &&
            ![...ctx.db.inventoryContainer.by_parent_item.filter(i.id)].length,
        )
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      for (const item of items) {
        if (left <= 0) break;
        const have = item.quantity ?? 1;
        const take = Math.min(left, have);
        if (isCraftedItem(ctx.db, item.id)) craftedDefs.add(definitionId);
        if (take < have) {
          ctx.db.inventoryItem.id.update({ ...item, quantity: have - take });
        } else {
          ctx.db.inventoryItem.id.delete(item.id);
          ctx.db.inventoryItemMembership.itemId.delete(item.id);
          ctx.db.inventoryItemPin.itemId.delete(item.id);
        }
        left -= take;
        if (isShip) touchedShip.add(containerId);
        else touchedPersonal = true;
      }
    }
    if (left > 0) fail(`Missing material: ${itemLabel(definitionId)}`);
  }

  for (const cid of touchedShip) bumpShipContainerRevision(ctx, cid);
  if (touchedShip.size) markShipFlightDirty(ctx, shipId);
  if (touchedPersonal) {
    const st = ctx.db.inventoryState.characterId.find(actor.id);
    if (st)
      ctx.db.inventoryState.characterId.update({
        ...st,
        revision: st.revision + 1n,
      });
  }
  return [...craftedDefs].sort();
}

type PlannedReturnOp =
  | {
      kind: "merge";
      containerId: string;
      isShip: boolean;
      itemId: string;
      definitionId: string;
      add: number;
    }
  | {
      kind: "insert";
      containerId: string;
      isShip: boolean;
      definitionId: string;
      x: number;
      y: number;
      rotated: boolean;
      quantity: number;
    };

/** Dry-run planner for returning a full bill to ship hold/crates/inventory without overlap or overflow. */
function planContainerReturn(
  ctx: Context,
  defs: ReturnType<typeof itemDefinitions>,
  containers: readonly { id: string; isShip: boolean }[],
  bill: Readonly<Bill>,
):
  | { ok: true; ops: PlannedReturnOp[] }
  | { ok: false; definitionId: string; missing: number; reason: string } {
  const sim = containers.map(({ id, isShip }) => {
    const c = ctx.db.inventoryContainer.id.find(id)!;
    const rawItems = [...ctx.db.inventoryItem.by_container.filter(id)];
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const stacks: { id: string; definitionId: string; quantity: number }[] = [];
    let usedMassKg = 0;
    for (const item of rawItems) {
      const d = defs.find(item);
      const w = d ? (item.rotated ? d.height : d.width) : 1;
      const h = d ? (item.rotated ? d.width : d.height) : 1;
      boxes.push({ x: item.x, y: item.y, w, h });
      const qty = item.quantity ?? 1;
      usedMassKg += (d?.massKg ?? 0) * qty;
      if (!item.equipmentSlot) {
        stacks.push({
          id: item.id,
          definitionId: item.definitionId,
          quantity: qty,
        });
      }
    }
    return {
      id,
      isShip,
      width: c.width,
      height: c.height,
      maxMassKg: c.maxMassKg > 0 ? c.maxMassKg : Infinity,
      usedMassKg,
      boxes,
      stacks,
    };
  });

  const ops: PlannedReturnOp[] = [];
  for (const [definitionId, total] of Object.entries(bill)) {
    let left = total;
    if (left <= 0) continue;
    const def = defs.preview(definitionId);
    const maxStack = def.maxStack ?? 1;
    const unitMass = def.massKg ?? 0;
    const massCapFor = (c: (typeof sim)[number], want: number) => {
      if (unitMass <= 0 || !Number.isFinite(c.maxMassKg)) return want;
      const roomKg = Math.max(0, c.maxMassKg - c.usedMassKg + 1e-9);
      return Math.min(want, Math.floor(roomKg / unitMass));
    };

    // 1. Stack onto existing stacks first.
    for (const c of sim) {
      if (left <= 0) break;
      for (const stack of c.stacks) {
        if (left <= 0) break;
        if (stack.definitionId !== definitionId || stack.quantity >= maxStack)
          continue;
        const add = massCapFor(c, Math.min(left, maxStack - stack.quantity));
        if (add <= 0) continue;
        stack.quantity += add;
        c.usedMassKg += add * unitMass;
        ops.push({
          kind: "merge",
          containerId: c.id,
          isShip: c.isShip,
          itemId: stack.id,
          definitionId,
          add,
        });
        left -= add;
      }
    }

    // 2. Place remaining units as new stacks in genuinely free grid slots.
    for (const c of sim) {
      if (left <= 0) break;
      while (left > 0) {
        const units = massCapFor(c, Math.min(left, maxStack));
        if (units <= 0) break;
        const slot = findGridSlot(
          c.width,
          c.height,
          c.boxes,
          def.width,
          def.height,
        );
        if (!slot) break;
        const w = slot.rotated ? def.height : def.width;
        const h = slot.rotated ? def.width : def.height;
        c.boxes.push({ x: slot.x, y: slot.y, w, h });
        c.usedMassKg += units * unitMass;
        ops.push({
          kind: "insert",
          containerId: c.id,
          isShip: c.isShip,
          definitionId,
          x: slot.x,
          y: slot.y,
          rotated: slot.rotated,
          quantity: units,
        });
        left -= units;
      }
    }

    if (left > 0) {
      return {
        ok: false,
        definitionId,
        missing: left,
        reason: `Make room for ${left} ${itemLabel(definitionId)} first`,
      };
    }
  }
  return { ok: true, ops };
}

/** Returns materials/parts to station Freight exchange (when docked) or ship hold/crates/inventory.
 * Preserves crafted provenance (#1081) and refuses cleanly if containers away from a station lack room. */
function returnMaterials(
  ctx: Context,
  actor: Actor,
  shipId: string,
  stationId: string,
  bill: Readonly<Bill>,
  craftedDefs: ReadonlySet<string>,
) {
  if (stationId) {
    for (const [definitionId, quantity] of Object.entries(bill)) {
      if (quantity > 0)
        keepFreight(
          ctx,
          actor,
          stationId,
          definitionId,
          COMMON,
          quantity,
          Infinity,
          craftedDefs.has(definitionId) ? CRAFTED_ITEM_SOURCE : undefined,
        );
    }
    return;
  }
  const defs = itemDefinitions(ctx);
  const containers = sourceContainers(ctx.db, actor.id, shipId);
  const plan = planContainerReturn(ctx, defs, containers, bill);
  if (!plan.ok) fail(plan.reason);

  const touchedShip = new Set<string>();
  let touchedPersonal = false;
  for (const op of plan.ops) {
    const isCrafted = craftedDefs.has(op.definitionId);
    if (op.kind === "merge") {
      const item = ctx.db.inventoryItem.id.find(op.itemId)!;
      ctx.db.inventoryItem.id.update({
        ...item,
        quantity: (item.quantity ?? 1) + op.add,
      });
      if (isCrafted) {
        const pin = ctx.db.inventoryItemPin.itemId.find(item.id);
        if (pin && pin.source !== CRAFTED_ITEM_SOURCE) {
          ctx.db.inventoryItemPin.itemId.update({
            ...pin,
            source: CRAFTED_ITEM_SOURCE,
          });
        }
      }
    } else {
      const itemId = ctx.newUuidV4().toString();
      defs.stage(itemId, op.definitionId);
      ctx.db.inventoryItem.insert({
        id: itemId,
        characterId: op.isShip ? "" : actor.id,
        definitionId: op.definitionId,
        containerId: op.containerId,
        equipmentSlot: "",
        x: op.x,
        y: op.y,
        rotated: op.rotated,
        quantity: op.quantity,
      });
      const scope = ctx.db.inventoryContainerScope.containerId.find(
        op.containerId,
      );
      if (scope) {
        ctx.db.inventoryItemMembership.insert({
          itemId,
          containerId: op.containerId,
          rootContainerId: scope.rootContainerId,
          rootCharacterId: scope.rootCharacterId,
          revision: 1n,
        });
      }
      commitPin(ctx, defs, itemId, isCrafted ? CRAFTED_ITEM_SOURCE : "created");
    }
    if (op.isShip) touchedShip.add(op.containerId);
    else touchedPersonal = true;
  }

  for (const cid of touchedShip) bumpShipContainerRevision(ctx, cid);
  if (touchedShip.size) markShipFlightDirty(ctx, shipId);
  if (touchedPersonal) {
    const st = ctx.db.inventoryState.characterId.find(actor.id);
    if (st)
      ctx.db.inventoryState.characterId.update({
        ...st,
        revision: st.revision + 1n,
      });
  }
}

// ------------------------------------------------------------------ reducers

export interface StartShipBuildQueueArgs {
  shipId: string;
  expectedInstanceRevision: bigint;
  commandsJson: string;
  operationId: string;
}

export function startShipBuildQueue(
  ctx: Context,
  args: StartShipBuildQueueArgs,
) {
  const { db } = ctx;
  if (shipBuildMode(db) !== "queue")
    fail("Drone build queue is not enabled on this server");
  const actor = connectedActor(ctx);
  const { shipId } = args;
  const request = JSON.stringify([
    shipId,
    args.expectedInstanceRevision.toString(),
    args.commandsJson,
  ]);
  const operationId = `ship-build-queue:${args.operationId}`;
  const claim = berthClaimOf(db, shipId);
  const dockedStationId = claim?.phase === "docked" ? claim.stationId : "";
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  if (db.shipBuildQueue.shipId.find(shipId))
    fail("A build queue is already running on this ship");

  let droneTier: BuildDroneTier;
  let droneCount: number;
  let droneLevel = 1;
  let droneFleet: DroneSpec[];
  if (dockedStationId) {
    // At a station: must be served at the open Ship Hall counter; dock lends 4 basic drones
    // (or uses the ship's own powered bay when faster).
    const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
    requireOpen(ctx, place, shop);
    if (place.stationId !== dockedStationId)
      fail("Your ship has to lie at a berth of this station");
    const resolved = buildDronesForShip(ctx, shipId, true);
    droneTier = resolved.tier;
    droneLevel = resolved.itemLevel;
    droneCount = resolved.count;
    droneFleet = resolved.fleet;
  } else {
    // Away from a station: ship needs its own powered drone bay with loaded drones.
    const bay = shipBayDrones(ctx, shipId);
    if (bay.problem) fail(bay.problem);
    droneTier = bay.tier;
    droneLevel = bay.itemLevel;
    droneCount = bay.count;
    droneFleet = bay.fleet;
  }

  const berthed = shipInBerth(ctx, actor, dockedStationId, shipId, {
    requireStation: !!dockedStationId,
  });
  const { design, catalog, instance } = berthed;
  if (instance.revision !== args.expectedInstanceRevision)
    fail("Your ship has changed since. Open it again");

  const plannedRev = nextRevision(instance, request);
  const commands = readOrder(args.commandsJson, plannedRev);
  const after = designAfter(berthed, commands);
  assertShipSizeAllowed(ctx, actor.id, design.sizeClass, after.sizeClass);
  berthFitAfter(db, shipId, after, catalog);
  const order = shipOrder(design, after, catalog);
  if (
    !order.goesIn.length &&
    !order.comesOut.length &&
    !order.moves.length &&
    !Object.keys(order.needs).length &&
    !Object.keys(order.left).length &&
    JSON.stringify(design.rooms) === JSON.stringify(after.rooms)
  )
    fail("Nothing would change");
  // Check storage compatibility up front before taking any materials.
  matchStorage(ctx, berthed, after);

  const available = availableMaterials(ctx, actor.id, shipId, dockedStationId);
  const { required, missing } = buildOrderMaterials(
    order,
    catalog,
    (id) => available.get(id) ?? 0,
  );
  if (missing.length) {
    const first = missing[0]!;
    const name = (() => {
      try {
        return inventoryDefinition(first.definitionId).name;
      } catch {
        return first.definitionId;
      }
    })();
    fail(`Missing material: ${name} (${first.quantity} needed)`);
  }

  const drone = buildDroneSpecFor(droneTier, droneLevel);
  const [ox, oy] = prefabOrigin(design);
  const floorM =
    db.constructionDeck.id.find(instance.spawnDeckId)?.elevation ?? 0;
  const steps = buildQueueSteps(
    design,
    after,
    commands,
    catalog,
    drone,
    droneCount,
    required,
    { fleet: droneFleet },
  ).map((s) =>
    s.targetPlanAt
      ? {
          ...s,
          targetLocal: [
            oy - s.targetPlanAt[1],
            s.targetPlanAt[0] - ox,
            floorM + (s.targetExterior ? 2.9 : 2.35),
          ] as readonly [number, number, number],
        }
      : s,
  );
  if (!steps.length) fail("Nothing would change");

  // Atomically reserve all required materials in one step.
  const craftedDefs = reserveMaterialBill(
    ctx,
    actor,
    shipId,
    dockedStationId,
    required,
  );

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const firstEnd = now + BigInt(steps[0]!.durationMicros);
  db.shipBuildQueue.insert({
    shipId,
    characterId: actor.id,
    stationId: dockedStationId,
    operationId,
    droneTier,
    droneCount,
    targetDocumentJson: JSON.stringify(after),
    stepsJson: JSON.stringify(steps),
    currentStep: 0,
    stepStartedMicros: now,
    stepFinishesMicros: firstEnd,
    workSecondsUsed: 0,
    reservedJson: JSON.stringify(required),
    spentJson: JSON.stringify({}),
    craftedJson: JSON.stringify(craftedDefs),
    status: "active",
    statusReason: "",
    materialsRevision: SHIP_MATERIALS_REVISION,
    createdMicros: now,
    revision: 1n,
  });
  scheduleQueueWake(ctx, shipId, firstEnd);
  wakeShip(ctx.db, shipId);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: dockedStationId || "field",
    operationId,
    kind: "ship-build-queue-start",
    request,
    targetId: shipId,
    creditsDelta: 0n,
    resultingRevision: instance.revision,
  });
}

/** Scheduled reducer: executes ONE finished piece per wake, continuing offline and across restarts. */
export function wakeShipBuildQueue(ctx: Context, args: { wake: WakeRow }) {
  const { db } = ctx;
  const { shipId } = args.wake;
  const queue = db.shipBuildQueue.shipId.find(shipId);
  if (!queue) return;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (now < queue.stepFinishesMicros) {
    scheduleQueueWake(ctx, shipId, queue.stepFinishesMicros);
    return;
  }

  const actor = db.character.id.find(queue.characterId);
  if (!actor) {
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }

  // Away from a station: verify drone bay still has power before completing this piece.
  if (!queue.stationId) {
    const bay = shipBayDrones(ctx, shipId);
    if (bay.problem) {
      db.shipBuildQueue.shipId.update({
        ...queue,
        status: "paused_no_power",
        statusReason: bay.problem,
        revision: queue.revision + 1n,
      });
      scheduleQueueWake(ctx, shipId, now + RETRY_NO_POWER_MICROS);
      return;
    }
  }

  const steps = JSON.parse(queue.stepsJson) as BuildQueueStep[];
  const step = steps[queue.currentStep];
  if (!step) {
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }

  // Apply this single finished step onto the live ship (one write for this finished piece).
  const berthed = shipInBerth(ctx, actor, queue.stationId, shipId, {
    requireStation: !!queue.stationId,
  });
  const { design, catalog, instance } = berthed;
  const edit = editVessel(design, step.commands, {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (!edit.ok) {
    // Unexpected mid-queue conflict: pause cleanly rather than losing materials.
    db.shipBuildQueue.shipId.update({
      ...queue,
      status: "paused_no_power",
      statusReason: edit.problems[0]?.text ?? "Build paused",
      revision: queue.revision + 1n,
    });
    clearQueueWake(db, shipId);
    return;
  }
  const after = edit.document;
  const order = shipOrder(design, after, catalog);
  const { rounds } = shipLeftovers(
    order,
    after,
    catalog,
    contentsOf(ctx, shipId),
  );
  const storage = matchStorage(ctx, berthed, after);
  const back: Bill = { ...step.backBill };
  addBill(back, rounds);
  if (!queue.stationId && Object.keys(back).length) {
    const fit = planContainerReturn(
      ctx,
      itemDefinitions(ctx),
      sourceContainers(ctx.db, actor.id, shipId),
      back,
    );
    if (!fit.ok) {
      db.shipBuildQueue.shipId.update({
        ...queue,
        status: "paused_no_room",
        statusReason: fit.reason,
        revision: queue.revision + 1n,
      });
      scheduleQueueWake(ctx, shipId, now + RETRY_NO_POWER_MICROS);
      return;
    }
  }
  const revision = nextRevision(
    instance,
    `${queue.operationId}:step:${queue.currentStep}`,
  );

  moveStorage(ctx, berthed, storage);
  const built = rebuild(ctx, actor, berthed, after, revision);
  settleStorage(ctx, berthed, storage);
  settleGuns(ctx, shipId, order, catalog);

  const craftedDefs = new Set<string>(
    JSON.parse(queue.craftedJson || "[]") as string[],
  );
  // Return any removed parts, material, and magazine rounds from this step.
  if (Object.keys(back).length) {
    returnMaterials(ctx, actor, shipId, queue.stationId, back, craftedDefs);
  }

  // Move this step's material from reserved -> spent.
  const reserved = JSON.parse(queue.reservedJson) as Bill;
  const spent = JSON.parse(queue.spentJson) as Bill;
  for (const [id, qty] of Object.entries(step.materialBill)) {
    const taken = Math.min(qty, reserved[id] ?? 0);
    if (taken > 0) {
      addBill(reserved, { [id]: taken }, -1);
      addBill(spent, { [id]: taken });
    }
  }

  db.shipBuild.insert({
    id: shipBuildId(shipId, revision),
    shipId,
    blueprintSha256: built.blueprintSha256,
    stationId: queue.stationId || "field",
    characterId: actor.id,
    operationId: `${queue.operationId}:step:${queue.currentStep}`,
    commands: JSON.stringify(step.commands),
    parts: JSON.stringify({
      own: Object.fromEntries(
        Object.entries(step.materialBill).filter(([id]) => !!shipPart(id)),
      ),
      bought: [],
      back: Object.fromEntries(
        Object.entries(back).filter(([id]) => !!shipPart(id) || id in rounds),
      ),
    }),
    materialsRevision: queue.materialsRevision,
    credits: 0n,
    createdMicros: now,
  });

  const nextIndex = queue.currentStep + 1;
  const nextWorkUsed = queue.workSecondsUsed + step.workSeconds;
  if (nextIndex >= steps.length) {
    // Queue complete! Return any residual reserved material if non-empty.
    if (Object.keys(reserved).length)
      returnMaterials(
        ctx,
        actor,
        shipId,
        queue.stationId,
        reserved,
        craftedDefs,
      );
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }

  const nextStep = steps[nextIndex]!;
  const nextFinish = now + BigInt(nextStep.durationMicros);
  db.shipBuildQueue.shipId.update({
    ...queue,
    currentStep: nextIndex,
    stepStartedMicros: now,
    stepFinishesMicros: nextFinish,
    workSecondsUsed: nextWorkUsed,
    reservedJson: JSON.stringify(reserved),
    spentJson: JSON.stringify(spent),
    status: "active",
    statusReason: "",
    revision: queue.revision + 1n,
  });
  scheduleQueueWake(ctx, shipId, nextFinish);
}

/** Stops an active build queue and returns 100% of every material/part reserved for unbuilt steps. */
export function cancelShipBuildQueue(
  ctx: Context,
  args: { shipId: string; operationId: string },
) {
  const { db } = ctx;
  const actor = connectedActor(ctx);
  const { shipId } = args;
  const operationId = `ship-build-queue-cancel:${args.operationId}`;
  const request = JSON.stringify([shipId]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  const queue = db.shipBuildQueue.shipId.find(shipId);
  if (!queue) fail("No build queue is running on this ship");
  if (queue.characterId !== actor.id) fail("This is not your build queue");

  const reserved = JSON.parse(queue.reservedJson) as Bill;
  const craftedDefs = new Set<string>(
    JSON.parse(queue.craftedJson || "[]") as string[],
  );
  if (Object.keys(reserved).length) {
    returnMaterials(ctx, actor, shipId, queue.stationId, reserved, craftedDefs);
  }
  clearQueueWake(db, shipId);
  db.shipBuildQueue.shipId.delete(shipId);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: queue.stationId || "field",
    operationId,
    kind: "ship-build-queue-cancel",
    request,
    targetId: shipId,
    creditsDelta: 0n,
    resultingRevision: queue.revision,
  });
}

/** Actor-scoped filtered view: exposes only the active character's own ship build queues. */
export function ownShipBuildQueue(ctx: ReadContext): QueueViewRow[] {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const rows: QueueViewRow[] = [];
  for (const q of ctx.db.shipBuildQueue.by_character.filter(actor.id)) {
    const steps = JSON.parse(q.stepsJson) as BuildQueueStep[];
    const current = steps[q.currentStep];
    const next = steps[q.currentStep + 1];
    let remainingMicros = 0n;
    for (let i = q.currentStep + 1; i < steps.length; i++) {
      remainingMicros += BigInt(steps[i]!.durationMicros);
    }
    rows.push({
      shipId: q.shipId,
      stationId: q.stationId,
      droneTier: q.droneTier,
      droneCount: q.droneCount,
      currentStep: q.currentStep,
      totalSteps: steps.length,
      currentLabel: current?.label ?? "",
      nextLabel: next?.label ?? "",
      remainingSeconds: Number(remainingMicros / 1_000_000n),
      currentTargetJson: current?.targetLocal
        ? JSON.stringify(current.targetLocal)
        : "",
      stepStartedMicros: q.stepStartedMicros,
      stepFinishesMicros: q.stepFinishesMicros,
      workSecondsUsed: q.workSecondsUsed,
      status: q.status,
      statusReason: q.statusReason,
      revision: q.revision,
    });
  }
  return rows;
}
