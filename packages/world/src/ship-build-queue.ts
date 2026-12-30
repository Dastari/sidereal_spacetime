import { HAND_REPAIR_ENDS } from "@sidereal/sim/hand-repair";
import {
  surfaceWork,
  surfaceSteps,
  finishSurface,
  deductBrokenGlass,
} from "./surface-damage";
import { atStationBuilder } from "./station-builder";
import { isOwnStation, ownStationsOf } from "./own-station";
import { REPAIRS } from "@sidereal/content/industry-core";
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
import { BAY_WITHOUT_POWER } from "@sidereal/sim/power-help";
import { SHOP_TERMS, SHOP_PURSE } from "@sidereal/content/shop-economy";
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
import { cargoStackLimit, INVENTORY_LIMITS } from "@sidereal/sim/inventory";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { missingMaterialGuidance } from "@sidereal/content/item-sources";
import {
  prefabOrigin,
  readShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { isPrefabConstruction } from "@sidereal/sim/prefab-construction";
import {
  addBill,
  partMaterials,
  SHIP_MATERIAL_PRICE,
  SHIP_MATERIALS_REVISION,
} from "@sidereal/content/ship-materials";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import { planDeckOf } from "@sidereal/sim/grid-storage";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import { shipLeftovers } from "@sidereal/sim/ship-build-contents";
import {
  buildDroneSpecFor,
  breakUpLargeParts,
  buildOrderMaterials,
  pieceMaterialBill,
  buildQueueSteps,
  repairQueueSteps,
  timeRepairSteps,
  timeStep,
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
import { fighterModuleWords } from "@sidereal/sim/fighter-modules";
import {
  SHIP_BUILD_SHOP_ID,
  type MaterialSourceBreakdown,
} from "@sidereal/sim/ship-build-quote";
import {
  crateInTheWay,
  crateInTheWork,
  type CrateAboard,
} from "@sidereal/sim/ship-crates-aboard";
import {
  changesNothing,
  shipOrder,
  type ShipOrder,
} from "@sidereal/sim/ship-order";
import {
  isVoxelBreached,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";
import { repairOffer, replacementOf } from "@sidereal/sim/ship-repair-offer";
import { shelfNow, tradedShelves } from "@sidereal/sim/station-economy";
import { CREDITS } from "@sidereal/content/currencies";
import {
  editVessel,
  PLAYER_PROFILE,
  vesselPieceName,
  vesselPieces,
} from "@sidereal/sim/vessel-edit";
import { shipRoomStamp } from "@sidereal/content/ship-room-stamps";
import { activeCharacterFor } from "./active-character";
import { touchShipAtmosphere } from "./airlock-field";
import {
  connectedActor,
  standingCrates,
  nestedMassOfItem,
} from "./cargo-containers";
import { invalidateShipVoxelBreaches } from "./compartment-pressure";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  addOrigins,
  lotsOf,
  noOrigins,
  readOrigins,
  takeLot,
  type Origins,
} from "./goods-origin";
import { freePartBoxes, fitPartBoxes } from "./boxed-part";
import { keptSource } from "./stack-marks";
import { gridStorageOf, otherStorageOf, whereNotOnGrid } from "./grid-storage";
import { isShipLockedInTransit } from "./gate-hold";
import { wakeShip, wakeShipPower } from "./ship-rest";
import { commitPin, itemDefinitions } from "./item-definitions";
import { payFitted } from "./progression";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { repairMount } from "./ship-mount-repair";
import {
  forgetShed,
  hullPiece,
  noteHullRepair,
  noteMountRepair,
  pieceShed,
} from "./scrap";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import {
  contentsOf,
  checkedRefitDesign,
  matchStorage,
  moveStorage,
  madeAboard,
  nextRevision,
  rebuild,
  settleGuns,
  settleStorage,
  shipInBerth,
} from "./ship-build";
import { keptWithShip, ownersPart, takeKept } from "./ship-kept-material";
import type {
  ownRepairOfferProjection,
  ownStationRepairOfferProjection,
  ownStationRepairReportProjection,
  ownShipBuildQueueProjection,
  shipBuildWake,
} from "./ship-build-tables";
import { shipBuildId } from "./ship-feature-qualification";
import { shipMotionOf } from "./ship-motion";
import {
  archiveJson,
  isShipOperator,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { pourInto, shipStoresOf, type ShipStores } from "./ship-power";
import { devicesOf } from "./ship-running";
import { pilot } from "./ship-mount-activation";
import { droneController } from "./derelict-salvage";
import { enemyNearSalvage } from "./ship-salvage-drone";
import { berthClaimOf } from "./station-berths";
import { freightRow, keepFreight, takeFreight } from "./station-freight";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { requireOpen, servedAt } from "./station-shops";
import { shopPlace } from "./station-shop-place";
import { stationPlace } from "./station-visit";
import { noteShipWounds } from "./ship-wounds";
import { wakeNewShip } from "./ship-build-new";
import { shipPrefabBinding } from "./ship-logic";
import {
  moveStock,
  setUpShelves,
  shelfRow,
  shopPurse,
} from "./station-economy";
import { changeMoney, moneyOf } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type Actor = ReturnType<typeof connectedActor>;
type WakeRow = Infer<typeof shipBuildWake.rowType>;
type QueueViewRow = Infer<typeof ownShipBuildQueueProjection>;

export const SHIP_BUILD_POLICY_ID = "global";
const COMMON = "common";
export const RETRY_NO_POWER_MICROS = 15_000_000n;
const COMBAT_PAUSE_MICROS = 15_000_000n;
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

export function scheduleQueueWake(ctx: Context, shipId: string, at: bigint) {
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

export function clearQueueWake(db: Db, shipId: string) {
  const old = db.shipBuildWake.shipId.find(shipId);
  if (old) db.shipBuildWake.scheduledId.delete(old.scheduledId);
}

// ------------------------------------------------------------------ drones & power

interface StoredBayDrone {
  readonly slot?: number;
  readonly phase?: string;
  readonly quality?: string;
  readonly itemLevel?: number;
}
interface DroneBayState {
  bay?: { activeKw?: number; drones?: readonly StoredBayDrone[] };
}

/** Resolves loaded drones in enabled, powered drone bays aboard a ship with their RPG quality/level. */
export function shipBayDrones(
  ctx: Pick<ReadContext, "db">,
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
  const away = new Set(
    [...(ctx.db.shipSalvageDrone?.by_ship.filter(shipId) ?? [])].map(
      (job) => job.mountId.replace(/^mount:/, "") + ":" + job.slot,
    ),
  );
  let enabledBays = 0;
  const fleet: DroneSpec[] = [];
  let activeKw = 0;
  for (const row of bays) {
    if (!row.enabled) continue;
    const dev = ctx.db.shipPowerDevice.id.find(row.deviceId);
    if (
      !dev ||
      dev.shipId !== shipId ||
      dev.mountId !== row.mountId ||
      !dev.definition.includes("/drone-bay.") ||
      ctx.db.shipDeviceSwitch.deviceId.find(dev.id)?.enabled === false ||
      ctx.db.shipComponentDamage.id.find(shipId + "|" + dev.mountId)?.state ===
        "destroyed"
    )
      continue;
    enabledBays++;
    const state = JSON.parse(row.stateJson) as DroneBayState;
    const drones = state.bay?.drones ?? [];
    for (const [index, d] of drones.entries()) {
      if (
        away.has(row.mountId.replace(/^mount:/, "") + ":" + (d.slot ?? index))
      )
        continue;
      if (d.phase && d.phase !== "docked") continue;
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
      problem: BAY_WITHOUT_POWER,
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
      problem: BAY_WITHOUT_POWER,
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
      problem: BAY_WITHOUT_POWER,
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
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  docked: boolean,
  allowHandWork = false,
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
    if (allowHandWork && bay.problem && isOwnStation(ctx.db, shipId)) {
      // A zero drone count records manual work. Use the rate of one basic worker.
      return {
        source: "station",
        tier: STATION_BUILD_DRONES.tier,
        quality: STATION_BUILD_DRONES.quality,
        itemLevel: STATION_BUILD_DRONES.itemLevel,
        count: 0,
        fleet: stationLenderFleet().slice(0, 1),
      };
    }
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

type MaterialContext = Pick<ReadContext, "db" | "sender"> &
  Partial<Parameters<typeof shopPlace>[0]>;
/** A pack is within reach of the drones of a ship its owner is aboard, or of the station they are on. */
function packInReach(
  ctx: MaterialContext,
  actorId: string,
  shipId: string,
  stationId: string,
) {
  const actor = ctx.db.character.id.find(actorId);
  if (!actor) return false;
  if (actor.shipId === shipId) return true;
  return (
    !!stationId &&
    (stationPlace(ctx, actor) ?? shopPlace(ctx, actor))?.stationId === stationId
  );
}
/** Where the drones take material from aboard: the cargo grid of the ship (#1241), and what the
 * player carries there. */
function sourceContainers(
  ctx: MaterialContext,
  actorId: string,
  shipId: string,
  stationId: string,
  includeParts = false,
  aboardOnly = false,
): { id: string; isShip: boolean; boxed?: boolean }[] {
  const { db } = ctx;
  const seen = new Set<string>();
  const out: { id: string; isShip: boolean; boxed?: boolean }[] = [];
  const push = (id: string, isShip: boolean) => {
    if (seen.has(id)) return;
    const c = db.inventoryContainer.id.find(id);
    if (!c || c.kind !== "grid") return;
    seen.add(id);
    out.push({ id, isShip });
  };
  // Ship computer orders never borrow from a berth, a neighbouring ship or a pack.
  if (aboardOnly) {
    for (const { container } of gridStorageOf(db, shipId))
      if (!container.characterId) push(container.id, true);
    return out;
  }
  // 1. Containers on the cargo grid
  // A new hull has no cargo grid. At home the source is the station,
  // including its owner's docked ships, never the inventory of a visitor.
  if (stationId && isOwnStation(db, stationId)) {
    if (db.ownStation.shipId.find(stationId)?.characterId !== actorId)
      return [];
    shipId = stationId;
  }
  for (const { container } of gridStorageOf(db, shipId))
    push(container.id, true);
  if (isOwnStation(db, shipId)) {
    if (includeParts)
      for (const { crate } of freePartBoxes(db, shipId))
        out.push({ id: crate.id, isShip: true, boxed: true });
    // The station is always A in a station docking link. Passes never grant a claim on guest freight.
    for (const link of db.shipDockingLink.by_ship_a.filter(shipId)) {
      const access = db.gameShipAccess.shipId.find(link.shipBId);
      if (
        link.state !== "docked" ||
        access?.characterId !== actorId ||
        access.lifecycle !== "active"
      )
        continue;
      for (const { container } of gridStorageOf(db, link.shipBId))
        push(container.id, true);
    }
    return out;
  }
  // 2. Player's personal inventory (pockets + equipped bags)
  if (!packInReach(ctx, actorId, shipId, stationId)) return out;
  for (const c of db.inventoryContainer.by_character.filter(actorId))
    push(c.id, false);
  return out;
}

/** Per-source quantities across station storage, the cargo grid of the ship, and personal
 * inventory. `elsewhere` lies aboard where no drone takes it, so it does not count. */
export function availableMaterialSources(
  ctx: MaterialContext,
  actorId: string,
  shipId: string,
  stationId: string,
): Record<string, MaterialSourceBreakdown> {
  const out: Record<
    string,
    {
      station: number;
      crates: number;
      inventory: number;
      elsewhere?: number;
      elsewhereAt?: string;
    }
  > = {};
  const add = (
    id: string,
    bucket: "station" | "crates" | "inventory",
    qty: number,
  ) => {
    if (qty <= 0) return;
    const row = (out[id] ??= { station: 0, crates: 0, inventory: 0 });
    row[bucket] += qty;
  };
  for (const [id, n] of Object.entries(keptWithShip(ctx, shipId)))
    add(id, "station", n);
  if (stationId && !isOwnStation(ctx.db, stationId)) {
    for (const row of ctx.db.stationFreight.by_character.filter(actorId)) {
      if (
        row.stationId === stationId &&
        row.quality === COMMON &&
        (row.grade ?? 1) === 1
      )
        add(row.definitionId, "station", row.quantity);
    }
  }
  const seen = new Set<string>();
  const scan = (
    containerId: string,
    count: (definitionId: string, quantity: number) => void,
  ) => {
    if (seen.has(containerId)) return;
    const c = ctx.db.inventoryContainer.id.find(containerId);
    if (!c || c.kind !== "grid") return;
    seen.add(containerId);
    for (const item of ctx.db.inventoryItem.by_container.filter(containerId)) {
      if (item.equipmentSlot || (item.grade ?? 1) !== 1) continue;
      if ([...ctx.db.inventoryContainer.by_parent_item.filter(item.id)].length)
        continue;
      count(item.definitionId, item.quantity ?? 1);
    }
  };
  for (const { id: containerId, isShip } of sourceContainers(
    ctx,
    actorId,
    shipId,
    stationId,
    true,
  ))
    scan(containerId, (id, n) => add(id, isShip ? "crates" : "inventory", n));
  for (const container of otherStorageOf(ctx.db, shipId))
    scan(container.id, (id, n) => {
      const row = (out[id] ??= { station: 0, crates: 0, inventory: 0 });
      row.elsewhere = (row.elsewhere ?? 0) + n;
      row.elsewhereAt ??= whereNotOnGrid(ctx.db, shipId, container);
    });

  return out;
}

export function availableMaterials(
  ctx: MaterialContext,
  actorId: string,
  shipId: string,
  stationId: string,
  aboardOnly = false,
): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (id: string, qty: number) => {
    if (qty > 0) counts.set(id, (counts.get(id) ?? 0) + qty);
  };
  if (!aboardOnly)
    for (const [id, n] of Object.entries(keptWithShip(ctx, shipId))) add(id, n);
  // Station storage counts while docked.
  if (!aboardOnly && stationId && !isOwnStation(ctx.db, stationId)) {
    for (const row of ctx.db.stationFreight.by_character.filter(actorId)) {
      if (
        row.stationId === stationId &&
        row.quality === COMMON &&
        (row.grade ?? 1) === 1
      )
        add(row.definitionId, row.quantity);
    }
  }
  for (const { id } of sourceContainers(
    ctx,
    actorId,
    shipId,
    stationId,
    true,
    aboardOnly,
  )) {
    for (const item of ctx.db.inventoryItem.by_container.filter(id)) {
      if (aboardOnly && item.characterId) continue;
      if (item.equipmentSlot || (item.grade ?? 1) !== 1) continue;
      if ([...ctx.db.inventoryContainer.by_parent_item.filter(item.id)].length)
        continue;
      add(item.definitionId, item.quantity ?? 1);
    }
  }
  return counts;
}

function touchCargo(ctx: Context, shipId: string, touched: Set<string>) {
  const ships = new Set<string>();
  for (const cid of touched) {
    bumpShipContainerRevision(ctx, cid);
    ships.add(ctx.db.shipCargoContainer.id.find(cid)?.shipId ?? shipId);
  }
  for (const id of ships) markShipFlightDirty(ctx, id);
}

export function bumpShipContainerRevision(ctx: Context, containerId: string) {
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

/** Atomically deducts as much of `bill` as is currently available across station freight,
 * ship hold, crates aboard, and inventory. Returns reserved quantities, their origins, and shortfall. */
export function reserveAvailableMaterials(
  ctx: Context,
  actor: Actor,
  shipId: string,
  stationId: string,
  bill: Readonly<Bill>,
  /** Not for what is paid back whole to the owner: that would set free what stays with the ship. */
  useKept = true,
  reserveBoxes = false,
  aboardOnly = false,
): {
  reserved: Bill;
  missing: { definitionId: string; quantity: number }[];
  origins: Origins;
} {
  const containers = sourceContainers(
    ctx,
    actor.id,
    shipId,
    stationId,
    reserveBoxes,
    aboardOnly,
  );
  const touchedShip = new Set<string>();
  const origins = noOrigins();
  const reserved: Bill = {};
  const missing: { definitionId: string; quantity: number }[] = [];
  let touchedPersonal = false;
  const kept = useKept && !aboardOnly ? takeKept(ctx, shipId, bill) : {};

  for (const [definitionId, needed] of Object.entries(bill)) {
    let took = kept[definitionId] ?? 0;
    let left = needed - took;
    if (needed <= 0) continue;
    // 1. Station storage while docked
    if (!aboardOnly && stationId && !isOwnStation(ctx.db, stationId)) {
      const f = freightRow(ctx, actor.id, stationId, definitionId, COMMON);
      if (f && f.quantity > 0) {
        const take = Math.min(left, f.quantity);
        const crafted = takeFreight(ctx, f, take);
        addBill(origins.crafted, { [definitionId]: crafted });
        addBill(origins.shop, { [definitionId]: take - crafted });
        left -= take;
        took += take;
      }
    }
    // 2. Ship hold, crates aboard, personal inventory
    for (const { id: containerId, isShip, boxed } of containers) {
      if (left <= 0) break;
      const items = [...ctx.db.inventoryItem.by_container.filter(containerId)]
        .filter(
          (i) =>
            (!aboardOnly || !i.characterId) &&
            i.definitionId === definitionId &&
            (i.grade ?? 1) === 1 &&
            !i.equipmentSlot &&
            ![...ctx.db.inventoryContainer.by_parent_item.filter(i.id)].length,
        )
        // Bought units first, as at the Freight exchange: the player's own work is worth more to them.
        .sort(
          (a, b) =>
            Number(isCraftedItem(ctx.db, a.id)) -
              Number(isCraftedItem(ctx.db, b.id)) || (a.id < b.id ? -1 : 1),
        );
      for (const item of items) {
        if (left <= 0) break;
        const have = item.quantity ?? 1;
        const take = Math.min(left, have);
        if (isCraftedItem(ctx.db, item.id))
          addBill(origins.crafted, { [definitionId]: take });
        else if (
          ctx.db.inventoryItemPin.itemId.find(item.id)?.source ===
          SHOP_ITEM_SOURCE
        )
          addBill(origins.shop, { [definitionId]: take });
        if (boxed) {
          if (take !== 1 || have !== 1 || !isCraftedItem(ctx.db, item.id))
            fail("Invalid boxed part");
          const definitions = itemDefinitions(ctx);
          (origins.boxes ??= []).push({
            source: CRAFTED_ITEM_SOURCE,
            massKg: definitions.item(item).massKg,
            itemRevision: definitions.pin(item).itemRevision.toString(),
            containerId,
            itemId: item.id,
            definitionId,
          });
        } else if (take < have) {
          ctx.db.inventoryItem.id.update({ ...item, quantity: have - take });
        } else {
          ctx.db.inventoryItem.id.delete(item.id);
          ctx.db.inventoryItemMembership.itemId.delete(item.id);
          ctx.db.inventoryItemPin.itemId.delete(item.id);
        }
        left -= take;
        took += take;
        if (boxed) continue;
        if (isShip) touchedShip.add(containerId);
        else touchedPersonal = true;
      }
    }
    if (took > 0) reserved[definitionId] = took;
    if (left > 0) missing.push({ definitionId, quantity: left });
  }

  touchCargo(ctx, shipId, touchedShip);
  if (touchedPersonal) {
    const st = ctx.db.inventoryState.characterId.find(actor.id);
    if (st)
      ctx.db.inventoryState.characterId.update({
        ...st,
        revision: st.revision + 1n,
      });
  }
  missing.sort((a, b) => (a.definitionId < b.definitionId ? -1 : 1));
  return { reserved, missing, origins };
}

/** Takes all of `bill` or refuses. Returns the origins of it. */
export function takeMaterials(
  ctx: Context,
  actor: Actor,
  shipId: string,
  stationId: string,
  bill: Readonly<Bill>,
): Origins {
  const { missing, origins } = reserveAvailableMaterials(
    ctx,
    actor,
    shipId,
    stationId,
    bill,
    false,
  );
  if (missing.length) fail(missingMaterialGuidance(missing, "You still need"));
  return origins;
}

/** Ship-local [x, y, z] pickup point for drones (the cargo grid aboard, or berth edge when docked). */
export function supplyOriginLocal(
  db: Db,
  shipId: string,
  design: ShipPrefabDocumentV1,
  floorM: number,
  docked: boolean,
): readonly [number, number, number] {
  const [source] = docked ? [] : gridStorageOf(db, shipId);
  if (source)
    return [source.container.localX, source.container.localY, floorM + 1.8];
  const [ox, oy] = prefabOrigin(design);
  const hullTiles =
    design.volumes.find((v) => v.kind === "hull" && v.deck === 0)?.tiles ?? [];
  if (docked) {
    const minY = hullTiles.reduce((m, t) => Math.min(m, t.y), oy);
    const midX = hullTiles.length
      ? hullTiles.reduce((s, t) => s + t.x + 0.5, 0) / hullTiles.length
      : ox;
    return [oy - (minY - 3.5), midX - ox, floorM + 2.6];
  }
  const cargoRoom = design.rooms.find(
    (r) => (r.deck ?? 0) === 0 && r.type === "cargo",
  );
  if (cargoRoom) {
    const cx = (cargoRoom.rect[0] + cargoRoom.rect[2]) / 2;
    const cy = (cargoRoom.rect[1] + cargoRoom.rect[3]) / 2;
    return [oy - cy, cx - ox, floorM + 2.1];
  }
  return [0, 0, floorM + 2.1];
}

/** Remaining material bill still needed by unbuilt steps (`currentStep..end`). */
function remainingStepsNeed(
  steps: readonly BuildQueueStep[],
  fromStep: number,
): Bill {
  const used: Bill = {},
    most: Bill = {};
  for (let i = fromStep; i < steps.length; i++) {
    const { materialBill, keepBill = {} } = steps[i]!;
    addBill(used, materialBill);
    for (const id of Object.keys(materialBill))
      most[id] = Math.max(most[id] ?? 0, used[id] ?? 0);
    // From here on the drones have this themselves.
    for (const [id, n] of Object.entries(keepBill))
      used[id] = (used[id] ?? 0) - n;
  }
  return Object.fromEntries(Object.entries(most).filter(([, n]) => n > 0));
}

/**
 * Applies the #981 scrap rule to pieces removed during a build step:
 * - Undamaged pieces return 100% of their part or material.
 * - Damaged components return remaining intact material minus shed scrap (never a pristine part).
 * - Damaged hull tiles deduct shed scrap (`pieceShed`) and clear removed damage rows.
 */
function applyDamagedScrapRule(
  ctx: Context,
  shipId: string,
  design: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  order: ShipOrder,
  step: BuildQueueStep,
  catalog: PrefabComponentCatalog,
  back: Bill,
) {
  const { db } = ctx;
  deductBrokenGlass(db, shipId, design, after, catalog, back);
  for (const piece of order.comesOut) {
    if (piece.kind === "furniture") continue;
    const pieceKey = `mount:${piece.id}`;
    const dmg = db.shipComponentDamage.id.find(`${shipId}|${pieceKey}`);
    const shed = pieceShed(db, shipId, pieceKey);
    const hasShed = Object.keys(shed).length > 0;
    if (!dmg && !hasShed) continue;

    // Damaged component cannot come back as an intact finished part.
    const itemId = shipPartItemId(piece.what);
    if ((back[itemId] ?? 0) > 0) {
      addBill(back, { [itemId]: 1 }, -1);
    } else {
      // Remove any full raw material bill previously added for this piece.
      const fullMat = partMaterials(
        piece.what,
        catalog.get(piece.what)?.massKg ?? 0,
      );
      for (const [id, n] of Object.entries(fullMat)) {
        const sub = Math.min(n, back[id] ?? 0);
        if (sub > 0) addBill(back, { [id]: sub }, -1);
      }
    }
    const intactRatio = dmg
      ? dmg.state === "destroyed" || dmg.maxHp <= 0
        ? 0
        : Math.max(0, Math.min(1, dmg.hp / dmg.maxHp))
      : 1;
    if (intactRatio > 0) {
      const fullMat = partMaterials(
        piece.what,
        catalog.get(piece.what)?.massKg ?? 0,
      );
      for (const [id, n] of Object.entries(fullMat)) {
        const intact = Math.floor(n * intactRatio);
        const net = Math.max(0, intact - (shed[id] ?? 0));
        if (net > 0) addBill(back, { [id]: net });
      }
    }
    if (dmg) {
      db.shipComponentDamage.id.delete(dmg.id);
      noteShipWounds(ctx, shipId);
    }
    if (hasShed) forgetShed(db, shipId, pieceKey);
  }

  // Deduct shed hull scrap on removed hull tiles and drop removed voxel damage rows.
  const removedCells = new Set<string>();
  for (const cmd of step.commands) {
    if (cmd.do === "hull-remove") {
      const pieceKey = `hull:${cmd.cell[0]},${cmd.cell[1]}`;
      removedCells.add(pieceKey);
      const shed = pieceShed(db, shipId, pieceKey);
      for (const [id, n] of Object.entries(shed)) {
        const sub = Math.min(n, back[id] ?? 0);
        if (sub > 0) addBill(back, { [id]: sub }, -1);
      }
      if (Object.keys(shed).length) forgetShed(db, shipId, pieceKey);
    }
  }
  if (removedCells.size) {
    for (const v of [...db.shipVoxelDamage.by_ship.filter(shipId)]) {
      const [cx, cy] = voxelToMetresCenter(v);
      if (removedCells.has(hullPiece(design, [cx, cy]))) {
        db.shipVoxelDamage.id.delete(v.id);
      }
    }
    invalidateShipVoxelBreaches(shipId);
  }
  noteShipWounds(ctx, shipId);
}

/** What the drones fitted in this step, for the experience. */
export const fittedIn = (
  step: BuildQueueStep,
  catalog: PrefabComponentCatalog,
) =>
  step.commands.flatMap((c) =>
    c.do === "place" || c.do === "replace"
      ? [{ what: c.what, name: vesselPieceName(c.what, catalog) }]
      : c.do === "hull-add"
        ? [{ what: `hull:${c.shape ?? "square"}`, name: "hull tile" }]
        : c.do === "module"
          ? [{ what: `module:${c.slot}`, name: fighterModuleWords(c) }]
          : c.do === "room-stamp"
            ? [
                {
                  what: `room:${c.stamp}`,
                  name: shipRoomStamp(c.stamp)?.name ?? "room",
                },
              ]
            : [],
  );

export type QueueRow = NonNullable<
  ReturnType<Db["shipBuildQueue"]["shipId"]["find"]>
>;

/**
 * The crates on the main deck. Asked before anything is written, because a step that fails while the
 * ship is rebuilt would leave the queue without its next wake.
 */
export const cratesAboard = (db: Db, shipId: string): CrateAboard[] =>
  standingCrates({ db }, shipId).flatMap((crate) => {
    const spec = cargoContainerSpec(crate.sizeClass),
      size = spec && cargoFootprintForRotation(spec, crate.quarterTurns),
      elevation = db.constructionDeck.id.find(crate.deckId)?.elevation,
      { label, x, y } = crate;
    return size && planDeckOf(elevation) === 0
      ? [{ label, rect: [x, y, x + size.width, y + size.height] as const }]
      : [];
  });

const HAND_WORK_REASON = "Return aboard to continue building by hand.";

/** Freeze hand work on the last disconnect, even if its owner returns before the next wake. */
export function pauseHandWork(
  ctx: Context,
  actor: { id: string; shipId: string },
) {
  if (!actor.shipId) return;
  const work = ctx.db.shipBuildQueue.shipId.find(actor.shipId);
  if (
    work?.characterId === actor.id &&
    work.droneCount === 0 &&
    work.status === "active"
  )
    pauseQueue(
      ctx,
      work,
      "paused_occupied",
      HAND_WORK_REASON,
      ctx.timestamp.microsSinceUnixEpoch,
    );
}

/** Pauses a build queue while preserving exact remaining time on the current piece. */
export function pauseQueue(
  ctx: Context,
  queue: QueueRow,
  status: string,
  reason: string,
  now: bigint,
) {
  const remaining =
    queue.status === "active"
      ? queue.stepFinishesMicros > now
        ? queue.stepFinishesMicros - now
        : 1_000_000n
      : queue.stepFinishesMicros > queue.stepStartedMicros
        ? queue.stepFinishesMicros - queue.stepStartedMicros
        : 1_000_000n;
  ctx.db.shipBuildQueue.shipId.update({
    ...queue,
    stepStartedMicros: now,
    stepFinishesMicros: now + remaining,
    status,
    statusReason: reason,
    revision: queue.revision + 1n,
  });
  scheduleQueueWake(ctx, queue.shipId, now + RETRY_NO_POWER_MICROS);
}

/** Resumes a paused queue from its preserved remaining time on the current piece. */
export function resumeQueue(ctx: Context, queue: QueueRow, now: bigint) {
  const remaining =
    queue.stepFinishesMicros > queue.stepStartedMicros
      ? queue.stepFinishesMicros - queue.stepStartedMicros
      : 1_000_000n;
  const finish = now + remaining;
  ctx.db.shipBuildQueue.shipId.update({
    ...queue,
    stepStartedMicros: now,
    stepFinishesMicros: finish,
    status: "active",
    statusReason: "",
    revision: queue.revision + 1n,
  });
  scheduleQueueWake(ctx, queue.shipId, finish);
}

/** True when the ship took fresh hull or component fire after `sinceMicros` within the combat pause window. */
function tookRecentWeaponFire(
  db: Db,
  shipId: string,
  sinceMicros: bigint,
  now: bigint,
): boolean {
  const check = (updatedMicros: bigint) =>
    updatedMicros > sinceMicros &&
    updatedMicros <= now &&
    now - updatedMicros < COMBAT_PAUSE_MICROS;
  for (const row of db.shipComponentDamage?.by_ship.filter(shipId) ?? []) {
    if (check(BigInt(row.updatedMicros))) return true;
  }
  for (const row of db.shipVoxelDamage?.by_ship.filter(shipId) ?? []) {
    if (check(BigInt(row.updatedMicros))) return true;
  }
  return false;
}

const stationName = (db: ReadContext["db"], id: string) =>
  db.stationPlanHost.stationId.find(id)?.name ?? "the station";

/** Checks environmental / combat / berth / power blockers without throwing. */
function queueBlocker(
  ctx: Context,
  queue: QueueRow,
  actor: Actor,
  now: bigint,
  isRepairQueue = false,
): { status: string; reason: string } | undefined {
  const { db } = ctx;
  const { shipId } = queue;
  if (isShipLockedInTransit(db, shipId)) {
    return {
      status: "paused_undocked",
      reason: isRepairQueue
        ? "Ship is in transit. Repairs resume after arrival."
        : "Ship is in transit. Building resumes after arrival.",
    };
  }
  const defense = db.shipDefense?.shipId.find(shipId);
  if (
    (defense && defense.untilMicros > now) ||
    tookRecentWeaponFire(db, shipId, queue.createdMicros, now)
  ) {
    return {
      status: "paused_combat",
      reason: "Ship is under fire. Drones paused until it is safe.",
    };
  }
  const pose = shipMotionOf(db, shipId);
  if (
    pose &&
    !queue.stationId &&
    enemyNearSalvage(ctx, shipId, actor.id, pose, pose, now)
  ) {
    return {
      status: "paused_combat",
      reason: "Hostile ship nearby. Drones paused until it is safe.",
    };
  }
  if (queue.stationId) {
    if (isRepairQueue && queue.droneTier !== "station") {
      const fleet = shipBayDrones(ctx, shipId);
      if (fleet.problem || fleet.count < queue.droneCount)
        return {
          status: "paused_no_power",
          reason: fleet.problem ?? "Waiting for drones to return",
        };
    }
    const claim = berthClaimOf(db, shipId);
    const dockedHere =
      claim?.phase === "docked" && claim.stationId === queue.stationId;
    if (!dockedHere && shipBayDrones(ctx, shipId).problem) {
      const place = stationName(db, queue.stationId),
        work = isRepairQueue ? "repair" : "work";
      return {
        status: "paused_undocked",
        // At another station the drones there cannot begin before this is stopped (#1626).
        reason:
          claim?.phase === "docked"
            ? `This ${work} goes on at ${place}. Stop it to begin one here.`
            : `This ${work} goes on at ${place}. Dock there, or power a drone bay on board.`,
      };
    }
    if (
      !isRepairQueue &&
      dockedHere &&
      ([...db.character.by_ship.filter(shipId)].length ||
        db.station.shipId.find(shipId)?.occupantId)
    ) {
      return {
        status: "paused_occupied",
        reason: "Step off the ship so station drones can continue.",
      };
    }
  } else {
    if (!isRepairQueue && db.station.shipId.find(shipId)?.occupantId) {
      return {
        status: "paused_occupied",
        reason: "Leave the helm so drones can continue.",
      };
    }
    if (!isRepairQueue && queue.droneCount === 0 && isOwnStation(db, shipId))
      return atStationBuilder(db, actor.id, shipId)
        ? undefined
        : {
            status: "paused_occupied",
            reason: HAND_WORK_REASON,
          };
    const bay = shipBayDrones(ctx, shipId);
    if (bay.problem || bay.count < queue.droneCount) {
      return {
        status: "paused_no_power",
        reason: bay.problem ?? "Waiting for drones to return",
      };
    }
  }
  return undefined;
}

export type PlannedReturnOp =
  | {
      kind: "merge";
      containerId: string;
      isShip: boolean;
      itemId: string;
      definitionId: string;
      add: number;
      source?: string;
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
      /** For its pin, if these were made or bought. */
      source?: string;
    };

/** Only made and bought goods have one, of the kinds where that counts. */
const originMark = (definitionId: string, source = "") => {
  const kept = keptSource(definitionId, source);
  return kept === CRAFTED_ITEM_SOURCE || kept === SHOP_ITEM_SOURCE ? kept : "";
};
/** Dry-run planner for returning a full bill to ship hold/crates/inventory without overlap or overflow. */
export function planContainerReturn(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  containers: readonly {
    id: string;
    isShip: boolean;
    /** An empty crate in a dry run, before its placement and UUID exist. */
    emptyGrid?: { width: number; height: number; maxMassKg: number };
    /** Existing cargo, with the grid dimensions an upgrade will restore. */
    restoredGrid?: { width: number; height: number; maxMassKg: number };
  }[],
  bill: Readonly<Bill>,
  /** The stacks it may join. */
  joins: (itemId: string) => boolean = () => true,
  /** With these, made, bought and other goods stay apart as they do everywhere else (#2287). */
  origins?: Readonly<Origins>,
):
  | { ok: true; ops: PlannedReturnOp[] }
  | { ok: false; definitionId: string; missing: number; reason: string } {
  const sim = containers.map(({ id, isShip, emptyGrid, restoredGrid }) => {
    const c =
      emptyGrid ?? restoredGrid ?? ctx.db.inventoryContainer.id.find(id)!;
    const crate =
      isShip && !emptyGrid && ctx.db.shipCargoContainer?.id.find(id);
    const cargo =
      !!emptyGrid ||
      (!!crate && cargoContainerSpec(crate.sizeClass)?.freightKind === "dry");
    const rawItems = emptyGrid
      ? []
      : [...ctx.db.inventoryItem.by_container.filter(id)];
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const stacks: {
      id: string;
      definitionId: string;
      quantity: number;
      origin: string;
    }[] = [];
    let usedMassKg = 0;
    for (const item of rawItems) {
      const d = defs.find(item);
      const w = d ? (item.rotated ? d.height : d.width) : 1;
      const h = d ? (item.rotated ? d.width : d.height) : 1;
      boxes.push({ x: item.x, y: item.y, w, h });
      const qty = item.quantity ?? 1;
      usedMassKg += (d?.massKg ?? 0) * qty;
      if (cargo && (d?.storage || d?.reservoir))
        usedMassKg += nestedMassOfItem(ctx, defs, item.id);
      if (!item.equipmentSlot && (item.grade ?? 1) === 1 && joins(item.id)) {
        stacks.push({
          id: item.id,
          definitionId: item.definitionId,
          quantity: qty,
          origin: originMark(
            item.definitionId,
            ctx.db.inventoryItemPin?.itemId.find(item.id)?.source,
          ),
        });
      }
    }
    return {
      id,
      isShip,
      cargo,
      itemCount:
        cargo && !emptyGrid && ctx.db.inventoryItemMembership?.by_root
          ? Math.max(
              rawItems.length,
              [...ctx.db.inventoryItemMembership.by_root.filter(id)].length,
            )
          : rawItems.length,
      width: c.width,
      height: c.height,
      maxMassKg: c.maxMassKg > 0 ? c.maxMassKg : Infinity,
      usedMassKg,
      boxes,
      stacks,
    };
  });

  const ops: PlannedReturnOp[] = [];
  const lots = Object.entries(bill).flatMap(([definitionId, quantity]) =>
    (origins
      ? lotsOf(definitionId, quantity, origins)
      : [{ quantity, source: undefined }]
    ).map((lot) => ({ ...lot, definitionId })),
  );
  for (const { definitionId, source, quantity: total } of lots) {
    let left = total;
    if (left <= 0) continue;
    const def = defs.preview(definitionId);
    const unitMass = def.massKg ?? 0;
    const massCapFor = (c: (typeof sim)[number], want: number) => {
      if (unitMass <= 0 || !Number.isFinite(c.maxMassKg)) return want;
      const roomKg = Math.max(0, c.maxMassKg - c.usedMassKg + 1e-9);
      return Math.min(want, Math.floor(roomKg / unitMass));
    };

    // 1. Stack onto existing stacks first.
    for (const c of sim) {
      if (left <= 0) break;
      const maxStack = c.cargo ? cargoStackLimit(def) : (def.maxStack ?? 1);
      for (const stack of c.stacks) {
        if (left <= 0) break;
        if (
          stack.definitionId !== definitionId ||
          stack.quantity >= maxStack ||
          (origins && stack.origin !== originMark(definitionId, source))
        )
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
          source,
        });
        left -= add;
      }
    }

    // 2. Place remaining units as new stacks in genuinely free grid slots.
    for (const c of sim) {
      if (left <= 0) break;
      const maxStack = c.cargo ? cargoStackLimit(def) : (def.maxStack ?? 1);
      while (left > 0 && c.itemCount < INVENTORY_LIMITS.items) {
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
        c.itemCount++;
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
          source,
        });
        left -= units;
      }
    }

    if (left > 0) {
      return {
        ok: false,
        definitionId,
        missing: left,
        reason: `Make room for ${left} ${itemLabel(definitionId).toLowerCase()}${left === 1 ? "" : "s"} on the ship or in your pack first`,
      };
    }
  }
  return { ok: true, ops };
}

/** Returns materials/parts to station Freight exchange (when docked) or ship hold/crates/inventory.
 * Every unit keeps its origin (#1081, #2287). Refuses cleanly if containers away from a station lack room. */
export function returnMaterials(
  ctx: Context,
  actor: Actor,
  shipId: string,
  stationId: string,
  bill: Readonly<Bill>,
  origins: Readonly<Origins>,
) {
  if (stationId && isOwnStation(ctx.db, stationId)) {
    shipId = stationId;
    stationId = "";
  }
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
          origins.crafted[definitionId],
        );
    }
    return;
  }
  const defs = itemDefinitions(ctx);
  const containers = sourceContainers(ctx, actor.id, shipId, "");
  const plan = planContainerReturn(
    ctx,
    defs,
    containers,
    bill,
    undefined,
    origins,
  );
  if (!plan.ok) fail(plan.reason);
  putGoods(ctx, actor, shipId, plan.ops);
}

/** As much of a bill as goes into the containers on the cargo grid. */
export function gridRoomFor(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  bill: Readonly<Bill>,
  joins?: (itemId: string) => boolean,
) {
  const containers = gridStorageOf(ctx.db, shipId).map(({ container }) => ({
      id: container.id,
      isShip: true,
    })),
    fits = { ...bill };
  for (;;) {
    const plan = planContainerReturn(
      ctx,
      itemDefinitions(ctx),
      containers,
      fits,
      joins,
    );
    if (plan.ok) return { fits, ops: plan.ops };
    fits[plan.definitionId]! -= plan.missing;
  }
}

/** Writes what `planContainerReturn` found. */
export function putGoods(
  ctx: Context,
  actor: Actor,
  shipId: string,
  ops: readonly PlannedReturnOp[],
  /** On the pin of what the plan knows no origin of. */
  source = "created",
) {
  const defs = itemDefinitions(ctx);
  const touchedShip = new Set<string>();
  let touchedPersonal = false;
  for (const op of ops) {
    if (op.kind === "merge") {
      const item = ctx.db.inventoryItem.id.find(op.itemId)!;
      ctx.db.inventoryItem.id.update({
        ...item,
        quantity: (item.quantity ?? 1) + op.add,
      });
      // Of kinds that are not kept apart, one made unit makes the stack a made one.
      if (op.source === CRAFTED_ITEM_SOURCE) {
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
        grade: 1,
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
      commitPin(ctx, defs, itemId, op.source ?? source);
    }
    if (op.isShip) touchedShip.add(op.containerId);
    else touchedPersonal = true;
  }

  touchCargo(ctx, shipId, touchedShip);
  if (touchedPersonal) {
    const st = ctx.db.inventoryState.characterId.find(actor.id);
    if (st)
      ctx.db.inventoryState.characterId.update({
        ...st,
        revision: st.revision + 1n,
      });
  }
}

/** Everything an order still has, with the origins. A new ship is no ship until it is finished, so what
 * is built of it belongs to that as well. */
export function goodsOfQueue(
  queue: Pick<
    QueueRow,
    "reservedJson" | "spentJson" | "craftedJson" | "newShipJson"
  >,
) {
  const all: Bill = JSON.parse(queue.reservedJson);
  if (queue.newShipJson) addBill(all, JSON.parse(queue.spentJson));
  return { all, origins: readOrigins(queue.craftedJson, all) };
}

interface BoughtGoods {
  shopId: string;
  definitionId: string;
  quantity: number;
  /** Paid for all of them, with parts of a credit. */
  credits: number;
}
/** What a station sold for a repair and nobody used goes back to its shelf, for what was paid (#1441).
 * Handed out as goods it would be a cheap way to buy where the counter asks more. The material of the
 * owner went in first, so what is left is what they bought. Takes it out of `left` and `origins`. */
function returnBought(
  ctx: Context,
  actor: Actor,
  queue: Pick<QueueRow, "shipId" | "stationId" | "operationId" | "boughtJson">,
  left: Bill,
  origins: Origins,
) {
  const host =
    queue.boughtJson && ctx.db.stationPlanHost.stationId.find(queue.stationId);
  if (!host) return 0n;
  let credits = 0;
  const shelves = tradedShelves(host.planId),
    moves = (JSON.parse(queue.boughtJson) as BoughtGoods[]).flatMap((line) => {
      const shelf = shelves.find(
          ({ shop, offer }) =>
            shop.id === line.shopId &&
            offer.definitionId === line.definitionId &&
            offer.quality === COMMON,
        ),
        change = Math.min(line.quantity, left[line.definitionId] ?? 0);
      if (!shelf || !change) return [];
      takeLot(left, origins, { [line.definitionId]: change });
      credits += (line.credits * change) / line.quantity;
      const { shop, offer } = shelf;
      return [{ shop, offer, ware: offer, change }];
    });
  if (!moves.length) return 0n;
  const back = BigInt(Math.floor(credits + 1e-6)),
    purse = shopPurse(ctx, queue.stationId, ctx.timestamp.microsSinceUnixEpoch),
    // The shops kept only this part of it.
    share = BigInt(Math.floor(Number(back) * SHOP_PURSE.spentShare));
  moveStock(ctx, queue.stationId, {
    kind: "ship-repair-stopped",
    actorId: actor.id,
    ref: queue.operationId,
    moves,
    paid: share < purse ? share : purse,
  });
  if (back)
    changeMoney(ctx, actor, {
      currency: CREDITS,
      delta: back,
      reason: "ship-repair-stopped",
      operationId: `${queue.operationId}:back`,
      ref: queue.shipId,
    });
  return back;
}

/** As `returnMaterials`, less what stays with a further free ship (#988). */
export function giveBack(
  ctx: Context,
  actor: Actor,
  shipId: string,
  stationId: string,
  bill: Readonly<Bill>,
  /** Of the whole bill. */
  origins: Readonly<Origins>,
  /** Set aside for the steps that come after this. */
  reserved: Readonly<Bill>,
) {
  const own = ownersPart(ctx, shipId, bill, reserved);
  // These parts never left the grid. Do not also refund their materials.
  for (const { definitionId } of origins.boxes ?? [])
    if (own[definitionId]) addBill(own, { [definitionId]: 1 }, -1);
  if (Object.keys(own).length)
    returnMaterials(
      ctx,
      actor,
      shipId,
      stationId,
      stationId ? own : breakUpLargeParts({ ...own }),
      origins,
    );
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
  const home = isOwnStation(db, args.shipId);
  if (!home && shipBuildMode(db) !== "queue")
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

  if (home && !atStationBuilder(db, actor.id, shipId)) {
    const label =
      ownStationsOf(db, actor.id).length > 1
        ? (db.ship.id.find(shipId)?.name ?? "that station")
        : "your station";
    fail(`Go aboard ${label} to build`);
  }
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
    const bay = buildDronesForShip(ctx, shipId, false, home);
    if (bay.problem) fail(bay.problem);
    droneTier = bay.tier;
    droneLevel = bay.itemLevel;
    droneCount = bay.count;
    droneFleet = bay.fleet;
  }

  const berthed = shipInBerth(ctx, actor, dockedStationId, shipId, {
    requireStation: !!dockedStationId,
    allowDamage: true,
  });
  const { design, catalog, instance } = berthed;
  if (instance.revision !== args.expectedInstanceRevision)
    fail("Your ship has changed since. Open it again");

  const plannedRev = nextRevision(instance, request);
  const { commands, after } = checkedRefitDesign(
    ctx,
    actor,
    berthed,
    args.commandsJson,
    plannedRev,
  );
  const order = shipOrder(design, after, catalog);
  if (changesNothing(order, design, after)) fail("Nothing would change");
  // Check storage compatibility up front before taking any materials.
  matchStorage(ctx, berthed, after);

  const available = availableMaterials(ctx, actor.id, shipId, dockedStationId);
  const { required } = buildOrderMaterials(
    order,
    catalog,
    (id) => available.get(id) ?? 0,
  );

  const drone = buildDroneSpecFor(droneTier, droneLevel);
  const [ox, oy] = prefabOrigin(design);
  const floorM =
    db.constructionDeck.id.find(instance.spawnDeckId)?.elevation ?? 0;
  const originLocal = supplyOriginLocal(
    db,
    shipId,
    design,
    floorM,
    !!dockedStationId,
  );
  const steps = buildQueueSteps(
    design,
    after,
    commands,
    catalog,
    drone,
    Math.max(1, droneCount),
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
          originLocal,
          droneLevel,
        }
      : { ...s, originLocal, droneLevel },
  );
  if (!steps.length) fail("Nothing would change");
  // Not only in the finished ship: a room that comes out takes its floor along first.
  const inTheWay = crateInTheWork(
    cratesAboard(db, shipId),
    design,
    steps,
    catalog,
  );
  if (inTheWay) fail(inTheWay);

  // Atomically reserve everything available now across hold, crates, inventory, and station stock.
  // If anything is missing, drones wait cleanly in `paused_missing_material` with plain-words guidance.
  const { reserved, missing, origins } = reserveAvailableMaterials(
    ctx,
    actor,
    shipId,
    dockedStationId,
    required,
    true,
    home,
  );

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const firstEnd = now + BigInt(steps[0]!.durationMicros);
  const waitingForMaterial = missing.length > 0;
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
    reservedJson: JSON.stringify(reserved),
    spentJson: JSON.stringify({}),
    craftedJson: JSON.stringify(origins),
    status: waitingForMaterial ? "paused_missing_material" : "active",
    statusReason: waitingForMaterial ? missingMaterialGuidance(missing) : "",
    materialsRevision: SHIP_MATERIALS_REVISION,
    createdMicros: now,
    revision: 1n,
    heldJson: "",
    newShipJson: "",
    boughtJson: "",
  });
  scheduleQueueWake(
    ctx,
    shipId,
    waitingForMaterial ? now + RETRY_NO_POWER_MICROS : firstEnd,
  );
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

export interface StartShipRepairQueueArgs {
  shipId: string;
  operationId: string;
}
type DamagedShip = {
  design: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
};
type Fleet = Omit<ReturnType<typeof buildDronesForShip>, "source" | "problem">;

/** The work that the damage of a ship makes now, for these drones. */
function repairWork(
  { db }: Pick<ReadContext, "db">,
  shipId: string,
  { design, catalog }: DamagedShip,
  { tier, itemLevel, count, fleet }: Fleet,
  available: ReadonlyMap<string, number>,
  selected?: ReadonlySet<string>,
) {
  const voxels = [...db.shipVoxelDamage.by_ship.filter(shipId)].filter(
      (row) => !selected || (selected.has(row.id) && row.integrity < 1),
    ),
    components = [...db.shipComponentDamage.by_ship.filter(shipId)].filter(
      (row) =>
        (!selected ||
          (selected.has(row.id) &&
            row.hp < row.maxHp &&
            row.state !== "detached" &&
            design.mounts.some(
              (m) =>
                m.attach !== "interior" &&
                "mount:" + m.id === row.objectId &&
                m.component === row.componentId,
            ))) &&
        // Item-backed sockets take the actual item through socketShipComponent.
        (row.state !== "detached" ||
          !db.shipMountSlot?.key?.find(
            mountSlotKey(shipId, row.objectId.slice(6)),
          )),
    ),
    drone = buildDroneSpecFor(tier, itemLevel);
  const { steps } = repairQueueSteps(
    design,
    { voxels, components },
    catalog,
    drone,
    count,
    { fleet, availableOf: (id) => available.get(id) ?? 0 },
    REPAIRS,
  );
  const extra = selected ? [] : surfaceSteps(db, shipId, prefabOrigin(design));
  const work = extra.length
    ? timeRepairSteps([...steps, ...extra], catalog, drone, count, fleet)
    : steps;
  const broken = new Set([
    ...voxels.filter((v) => isVoxelBreached(v.integrity)).map((v) => v.id),
    ...components.filter((c) => c.hp <= 0).map((c) => c.id),
  ]);
  return {
    steps: work,
    /** Open to space, or a part that does nothing any more. */
    broken: ({ repair }: BuildQueueStep) =>
      repair?.kind === "surface"
        ? repair.broken
        : repair?.kind === "hull"
          ? repair.voxelIds.some((id) => broken.has(id))
          : !!repair && broken.has(repair.damageId),
    /** How long only this part of the work takes, with the goods chosen for it. */
    timed: (chosen: readonly BuildQueueStep[]) =>
      timeRepairSteps(chosen, catalog, drone, count, fleet),
  };
}

/** Everything that must hold before drones start to mend a ship, at a berth or in space. */
function prepareRepair(
  ctx: Context,
  actor: Actor,
  shipId: string,
  selected?: ReadonlySet<string>,
  paidService = false,
) {
  const { db } = ctx;
  if (db.shipBuildQueue.shipId.find(shipId))
    fail("A drone build or repair queue is already running on this ship");

  const ship = db.ship.id.find(shipId);
  const access = db.gameShipAccess.shipId.find(shipId);
  const instance = db.constructionInstance.id.find(shipId);
  if (
    !ship?.owner.isEqual(actor.owner) ||
    access?.characterId !== actor.id ||
    access.lifecycle !== "active" ||
    !instance
  )
    fail("This is not your ship");
  if (isShipLockedInTransit(db, shipId))
    fail("Ship is in transit. Repairs can start after arrival.");

  const rawDoc = JSON.parse(instance.documentJson) as unknown;
  if (!isPrefabConstruction(rawDoc))
    fail("This ship cannot be repaired by drones");
  const design = readShipPrefab(rawDoc.prefab.document);
  const catalog = prefabComponentCatalogFor(rawDoc.prefab.catalog);

  const claim = berthClaimOf(db, shipId);
  const stationId =
    !selected && claim?.phase === "docked" ? claim.stationId : "";
  const drones = buildDronesForShip(ctx, shipId, !!stationId);
  if (drones.problem) fail(drones.problem);
  const available = availableMaterials(
    ctx,
    actor.id,
    shipId,
    stationId,
    !paidService,
  );
  const work = repairWork(
    ctx,
    shipId,
    { design, catalog },
    drones,
    available,
    selected,
  );
  if (!work.steps.length) fail("This ship has no damage to repair");
  return { instance, design, stationId, drones, available, ...work };
}

/** Puts the work into the queue; the drones take off at once unless something is missing. */
function queueRepair(
  ctx: Context,
  actor: Actor,
  shipId: string,
  operationId: string,
  {
    instance,
    design,
    stationId,
    drones,
    steps: work,
    reserved,
    origins,
    missing = [],
    bought = [],
  }: Omit<
    ReturnType<typeof prepareRepair>,
    "available" | "broken" | "timed"
  > & {
    reserved: Bill;
    origins: Origins;
    missing?: { definitionId: string; quantity: number }[];
    bought?: BoughtGoods[];
  },
) {
  const { db } = ctx;
  const [ox, oy] = prefabOrigin(design);
  const floorM =
    db.constructionDeck.id.find(instance.spawnDeckId)?.elevation ?? 0;
  const originLocal = supplyOriginLocal(
    db,
    shipId,
    design,
    floorM,
    !!stationId,
  );
  const steps = work.map((s) =>
    s.targetPlanAt
      ? {
          ...s,
          targetLocal: [
            oy - s.targetPlanAt[1],
            s.targetPlanAt[0] - ox,
            floorM + (s.targetExterior ? 2.9 : 2.35),
          ] as readonly [number, number, number],
          originLocal,
          droneLevel: drones.itemLevel,
        }
      : { ...s, originLocal, droneLevel: drones.itemLevel },
  );

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const firstEnd = now + BigInt(steps[0]!.durationMicros);
  const defense = db.shipDefense?.shipId.find(shipId);
  const pose = shipMotionOf(db, shipId);
  const underFire =
    !!(defense && defense.untilMicros > now) ||
    Boolean(
      pose &&
      !stationId &&
      enemyNearSalvage(ctx, shipId, actor.id, pose, pose, now),
    );
  const waitingForMaterial = missing.length > 0;
  const initialStatus = underFire
    ? "paused_combat"
    : waitingForMaterial
      ? "paused_missing_material"
      : "active";
  const initialReason = underFire
    ? "Ship is under fire. Drones paused until it is safe."
    : waitingForMaterial
      ? missingMaterialGuidance(missing)
      : "";

  db.shipBuildQueue.insert({
    shipId,
    characterId: actor.id,
    stationId,
    operationId,
    droneTier: drones.tier,
    droneCount: drones.count,
    targetDocumentJson: instance.documentJson,
    stepsJson: JSON.stringify(steps),
    currentStep: 0,
    stepStartedMicros: now,
    stepFinishesMicros: firstEnd,
    workSecondsUsed: 0,
    reservedJson: JSON.stringify(reserved),
    spentJson: JSON.stringify({}),
    craftedJson: JSON.stringify(origins),
    status: initialStatus,
    statusReason: initialReason,
    materialsRevision: SHIP_MATERIALS_REVISION,
    createdMicros: now,
    revision: 1n,
    heldJson: "",
    newShipJson: "",
    boughtJson: bought.length ? JSON.stringify(bought) : "",
  });
  scheduleQueueWake(
    ctx,
    shipId,
    initialStatus === "active" ? firstEnd : now + RETRY_NO_POWER_MICROS,
  );
  wakeShip(ctx.db, shipId);
}

/**
 * Starts a unified drone repair queue on `ship_build_queue` for all damaged/destroyed hull
 * sections (`shipVoxelDamage`) and damaged/destroyed machines (`shipComponentDamage`).
 * Works both docked (station lender drones or faster onboard bay) and in space (powered onboard
 * drone bay), pulling materials exclusively from the ship’s cargo grid,
 * pausing cleanly when under fire (`paused_combat`), and rendering through `createRepairDroneView`.
 */
export function startShipRepairQueue(
  ctx: Context,
  args: StartShipRepairQueueArgs,
) {
  const actor = connectedActor(ctx);
  return startRepairs(ctx, actor, args);
}

/** The ship computer assigns the fleet and computes the bill from the selected damage only. */
export function orderDroneRepairs(
  ctx: Context,
  args: StartShipRepairQueueArgs & { damageIds: string[] },
) {
  if (
    !args.damageIds.length ||
    args.damageIds.length > 1024 ||
    args.damageIds.some((id) => !id || id.length > 256)
  )
    fail("Invalid damage selection");
  const actor = pilot(ctx, args.shipId, "cargo");
  if (
    !ctx.connectionId ||
    ctx.db.inputControl.characterId.find(actor.id)?.connectionId !==
      ctx.connectionId.toHexString() ||
    !droneController(ctx, args.shipId, actor)
  )
    fail("Current control of a powered ship required");
  return startRepairs(ctx, actor, args, new Set(args.damageIds));
}

function startRepairs(
  ctx: Context,
  actor: Actor,
  args: StartShipRepairQueueArgs,
  selected?: ReadonlySet<string>,
) {
  const { shipId } = args;
  const request = JSON.stringify([
    shipId,
    "repair",
    ...(selected ? [[...selected].sort()] : []),
  ]);
  const operationId =
    (selected ? "selected-repair:" : "ship-repair-queue:") + args.operationId;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  const plan = prepareRepair(ctx, actor, shipId, selected);
  const material = reserveAvailableMaterials(
    ctx,
    actor,
    shipId,
    plan.stationId,
    remainingStepsNeed(plan.steps, 0),
    true,
    isOwnStation(ctx.db, shipId),
    true,
  );
  queueRepair(ctx, actor, shipId, operationId, { ...plan, ...material });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: plan.stationId || "field",
    operationId,
    kind: "ship-repair-queue-start",
    request,
    targetId: shipId,
    creditsDelta: 0n,
    resultingRevision: plan.instance.revision,
  });
}

/** What the shops of a station have for this work. */
const materialShelves = (
  ctx: Pick<ReadContext, "db">,
  { stationId, planId }: { stationId: string; planId: string },
  steps: readonly BuildQueueStep[],
  /** Only basics fill up with time, and no material is one. */
  now = 0n,
) => {
  const parts = new Set(steps.map(replacementOf));
  return tradedShelves(planId).flatMap((shelf) =>
    (shelf.offer.definitionId in SHIP_MATERIAL_PRICE ||
      parts.has(shelf.offer.definitionId)) &&
    shelf.offer.quality === COMMON &&
    !shelf.shop.faction
      ? [
          {
            shelf,
            quantity: shelfNow(
              shelfRow(ctx, stationId, shelf.shop.id, shelf.offer),
              shelf,
              now,
              SHOP_TERMS,
            ).quantity,
          },
        ]
      : [],
  );
};

/** The station mends the ship for credits (#1442): own material first, the rest off its shelves. */
export function buyShipRepair(
  ctx: Context,
  args: {
    shipId: string;
    stationId: string;
    /** What the owner saw. They never pay more. */
    mostCredits: number;
    operationId: string;
  },
) {
  const actor = connectedActor(ctx);
  const { shipId, stationId, mostCredits } = args;
  const request = JSON.stringify([shipId, stationId, mostCredits]);
  const operationId = `ship-repair-buy:${args.operationId}`;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  const plan = prepareRepair(ctx, actor, shipId, undefined, true);
  const host = ctx.db.stationPlanHost.stationId.find(stationId);
  if (!host || plan.stationId !== stationId)
    fail("Dock at the station to have the ship repaired there");
  if (!ctx.db.stationEconomy.stationId.find(stationId))
    setUpShelves(ctx, stationId, host.planId);
  const offer = repairOffer(plan.steps, {
    broken: plan.broken,
    own: Object.fromEntries(plan.available),
    shelves: materialShelves(
      ctx,
      host,
      plan.steps,
      ctx.timestamp.microsSinceUnixEpoch,
    ),
    credits: Number(moneyOf(ctx.db, actor.id, CREDITS).balance),
  });
  if (!offer.steps.length)
    fail(
      offer.poor
        ? "You do not have enough credits for this"
        : "The station does not have the material for this now",
    );
  if (offer.credits > mostCredits)
    fail("The price has changed. Look at it again");

  const credits = BigInt(offer.credits);
  const { reserved, origins } = reserveAvailableMaterials(
    ctx,
    actor,
    shipId,
    stationId,
    offer.required,
  );
  if (credits)
    changeMoney(ctx, actor, {
      currency: CREDITS,
      delta: -credits,
      reason: "ship-repair",
      operationId,
      ref: shipId,
    });
  if (offer.bought.length)
    moveStock(ctx, stationId, {
      kind: "ship-repair",
      actorId: actor.id,
      ref: receipt.id,
      moves: offer.bought.map(({ shelf: { shop, offer: ware }, quantity }) => ({
        ...{ shop, ware, offer: ware },
        change: -quantity,
      })),
      spent: credits,
    });
  for (const { shelf, quantity } of offer.bought)
    for (const goods of [reserved, origins.shop])
      addBill(goods, { [shelf.offer.definitionId]: quantity });
  queueRepair(ctx, actor, shipId, operationId, {
    ...plan,
    steps: plan.timed(offer.steps),
    reserved,
    origins,
    bought: offer.bought.map(({ shelf, quantity, credits }) => ({
      shopId: shelf.shop.id,
      definitionId: shelf.offer.definitionId,
      quantity,
      credits,
    })),
  });
  const jobs = ctx.db.stationRepairJob;
  const job = {
    shipId,
    characterId: actor.id,
    operationId,
    requested: plan.steps.length,
    ordered: offer.steps.length,
    repaired: 0,
    charged: offer.credits,
    refunded: 0,
    outcome: "working",
    endedMicros: 0n,
  };
  if (jobs.shipId.find(shipId)) jobs.shipId.update(job);
  else jobs.insert(job);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "ship-repair-buy",
    request,
    targetId: shipId,
    creditsDelta: -credits,
    resultingRevision: plan.instance.revision,
  });
}

/** Only committed, applied steps count. A changed target may have been skipped.
 * The original queue survives an upgrade even if it has no corresponding job. */
function noteStationRepair(
  ctx: Context,
  queue: QueueRow,
  repaired: boolean,
  end?: { stopped: boolean; refund: bigint },
) {
  if (!queue.operationId.startsWith("ship-repair-buy:")) return;
  const jobs = ctx.db.stationRepairJob.shipId,
    job = jobs.find(queue.shipId);
  if (
    !job ||
    job.characterId !== queue.characterId ||
    job.operationId !== queue.operationId ||
    job.outcome !== "working"
  )
    return;
  const done = job.repaired + Number(repaired);
  jobs.update({
    ...job,
    repaired: done,
    outcome: !end
      ? "working"
      : end.stopped
        ? "stopped"
        : done === job.requested
          ? "complete"
          : "partial",
    refunded: Number(end?.refund ?? 0n),
    endedMicros: end ? ctx.timestamp.microsSinceUnixEpoch : 0n,
  });
}

export function ownStationRepairReport(
  ctx: ReadContext,
): Infer<typeof ownStationRepairReportProjection>[] {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected) return [];
  return [...db.stationRepairJob.by_character.filter(actor.id)].flatMap(
    (job) => {
      const access = db.gameShipAccess.shipId.find(job.shipId);
      if (
        job.outcome === "working" ||
        access?.characterId !== actor.id ||
        !access.owner.isEqual(actor.owner)
      )
        return [];
      const {
        shipId,
        requested,
        ordered,
        repaired,
        charged,
        refunded,
        outcome,
        endedMicros,
      } = job;
      return [
        {
          shipId,
          requested,
          ordered,
          repaired,
          charged,
          refunded,
          outcome,
          endedMicros,
        },
      ];
    },
  );
}

type DetailedOffer = Infer<typeof ownStationRepairOfferProjection>;
/** Group identical exclusions without exposing damage IDs, locations or inventory. */
function exclusions(
  offer: ReturnType<typeof repairOffer>,
): DetailedOffer["excluded"] {
  const groups = new Map<string, DetailedOffer["excluded"][number]>();
  for (const { step, missing } of offer.excluded) {
    const name =
      step.repair?.kind === "component"
        ? step.label.replace(/^(Repair|Replace) /, "")
        : step.repair?.kind === "hull"
          ? "Hull"
          : step.label === "Replace glass"
            ? "Glass"
            : "Surface";
    const key = JSON.stringify([name, missing]);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { name, missing, count: 1 });
  }
  // Show named equipment ahead of grouped structural damage on compact screens.
  const structural = (name: string) =>
    Number(["Hull", "Glass", "Surface"].includes(name));
  return [...groups.values()].sort(
    (a, b) => structural(a.name) - structural(b.name),
  );
}

/** What a station asks for mending the ship its owner stands in, or, on foot at a station, each of
 * their ships at a berth (#2528). Nothing for a whole ship, away from a berth, or while drones are at
 * work on it. */
export function ownRepairOffer(
  ctx: ReadContext,
): Infer<typeof ownRepairOfferProjection>[] {
  return ownStationRepairOffer(ctx).map(
    ({ excluded: _excluded, ...row }) => row,
  );
}

export function ownStationRepairOffer(ctx: ReadContext): DetailedOffer[] {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected) return [];
  // On foot on a station its id stands there: then it is about their own ships at a berth.
  if (db.gameShipAccess.shipId.find(actor.shipId))
    return repairOfferFor(ctx, actor, actor.shipId);
  return [...db.gameShipAccess.by_owner.filter(actor.owner)].flatMap(
    ({ shipId }) => repairOfferFor(ctx, actor, shipId),
  );
}
function repairOfferFor(
  ctx: ReadContext,
  actor: Pick<Actor, "id" | "owner">,
  shipId: string,
): DetailedOffer[] {
  const { db } = ctx,
    access = db.gameShipAccess.shipId.find(shipId),
    claim = berthClaimOf(db, shipId),
    host =
      claim?.phase === "docked"
        ? db.stationPlanHost.stationId.find(claim.stationId)
        : undefined;
  if (
    !host ||
    !db.stationEconomy.stationId.find(host.stationId) ||
    access?.characterId !== actor.id ||
    !access.owner.isEqual(actor.owner) ||
    db.shipBuildQueue.shipId.find(shipId)
  )
    return [];
  if (
    [...(db.surfaceDamage?.by_ship.filter(shipId) ?? [])].length +
      [...db.shipVoxelDamage.by_ship.filter(shipId)].length +
      [...db.shipComponentDamage.by_ship.filter(shipId)].length ===
    0
  )
    return [];
  const ship = shipPrefabBinding(db, shipId);
  if (!ship) return [];
  const available = availableMaterials(ctx, actor.id, shipId, host.stationId);
  const { steps, broken, timed } = repairWork(
    ctx,
    shipId,
    { design: ship.doc, catalog: ship.catalog },
    // Those that will do it, so that the time is the real one (#1469).
    buildDronesForShip(ctx, shipId, true),
    available,
  );
  if (!steps.length) return [];
  const terms = {
      broken,
      own: Object.fromEntries(available),
      shelves: materialShelves(ctx, host, steps),
    },
    all = repairOffer(steps, { ...terms, credits: Infinity }),
    now = repairOffer(steps, {
      ...terms,
      credits: Number(moneyOf(db, actor.id, CREDITS).balance),
    });
  const goods: Bill = {};
  for (const { shelf, quantity } of now.bought)
    addBill(goods, { [shelf.offer.definitionId]: quantity });
  return [
    {
      shipId,
      stationId: host.stationId,
      stationName: host.name,
      repairs: steps.length,
      possible: all.steps.length,
      possibleCredits: all.credits,
      affordable: now.steps.length,
      credits: now.credits,
      seconds: Math.ceil(
        timed(now.steps).reduce((sum, s) => sum + Number(s.durationMicros), 0) /
          1e6,
      ),
      goodsJson: JSON.stringify(goods),
      shortJson: JSON.stringify(all.short),
      excluded: exclusions(now),
    },
  ];
}

/** The machines that a step puts in and that also exist finished: a lost one that is replaced, or new
 * ones and nothing else beside them. */
function machinesOf(db: Db, { commands, repair }: BuildQueueStep): string[] {
  const isPart = (what: string) => !!shipPart(shipPartItemId(what));
  if (repair) {
    if (repair.kind !== "component" || !isPart(repair.componentId)) return [];
    const row = db.shipComponentDamage.id.find(repair.damageId);
    return row && (row.hp <= 0 || row.state === "destroyed")
      ? [repair.componentId]
      : [];
  }
  const fitted = commands.flatMap((c) =>
    (c.do === "place" || c.do === "replace") && isPart(c.what) ? [c.what] : [],
  );
  return fitted.length === commands.length ? fitted : [];
}

/**
 * Checks whether all remaining material is set aside. While something is missing it accepts newly
 * acquired finished ship parts (`part.<id>`) in place of raw component bills and tops up from all
 * sources; the drones go on as soon as everything is on hand. True when that was all for this wake.
 */
export function waitForMaterial(
  ctx: Context,
  queue: QueueRow,
  actor: Actor,
  steps: BuildQueueStep[],
  liveStationId: string,
  catalogOf: () => PrefabComponentCatalog | undefined,
): boolean {
  const { shipId } = queue,
    now = ctx.timestamp.microsSinceUnixEpoch;
  let activeQueue = queue;
  const reserved = JSON.parse(activeQueue.reservedJson) as Bill;
  const { all, origins } = goodsOfQueue(queue);
  let neededRemaining = remainingStepsNeed(steps, activeQueue.currentStep);
  const hasShortfall = () =>
    Object.entries(neededRemaining).some(
      ([id, qty]) => qty > (reserved[id] ?? 0),
    );
  if (!hasShortfall()) return false;
  // What is stopped goes back to the station of the order, so nothing joins it from anywhere else.
  if (queue.stationId && liveStationId !== queue.stationId) {
    const missing = Object.entries(neededRemaining).flatMap(
      ([definitionId, needed]) => {
        const quantity = needed - (reserved[definitionId] ?? 0);
        return quantity > 0 ? [{ definitionId, quantity }] : [];
      },
    );
    pauseQueue(
      ctx,
      queue,
      "paused_missing_material",
      `Dock at ${stationName(ctx.db, queue.stationId)} to go on. ${missingMaterialGuidance(missing)}`,
      now,
    );
    return true;
  }
  {
    const aboardOnly =
      !!steps[0]?.repair && !queue.operationId.startsWith("ship-repair-buy:");
    if (aboardOnly && !queue.stationId) liveStationId = "";
    const availNow = availableMaterials(
      ctx,
      actor.id,
      shipId,
      liveStationId,
      aboardOnly,
    );
    const claimedParts = new Map<string, number>();
    let stepsChanged = false;
    const wakeCatalog = catalogOf();
    if (!wakeCatalog) return true;
    for (let i = activeQueue.currentStep; i < steps.length; i++) {
      const s = steps[i]!;
      const fitted = machinesOf(ctx.db, s);
      if (!fitted.length) continue;
      const placedParts: Record<string, number> = {};
      for (const what of fitted)
        addBill(placedParts, { [shipPartItemId(what)]: 1 });
      // Skip if this step already targets the finished part item(s).
      const alreadyPartBill = Object.entries(placedParts).every(
        ([itemId, count]) => (s.materialBill[itemId] ?? 0) >= count,
      );
      if (alreadyPartBill) continue;
      const canUseFinishedParts = Object.entries(placedParts).every(
        ([itemId, count]) =>
          (availNow.get(itemId) ?? 0) - (claimedParts.get(itemId) ?? 0) >=
          count,
      );
      if (!canUseFinishedParts) continue;
      for (const [itemId, count] of Object.entries(placedParts)) {
        claimedParts.set(itemId, (claimedParts.get(itemId) ?? 0) + count);
      }
      // Its own material is not needed any more; that of the mount under a gun still is.
      const bill: Bill = { ...s.materialBill };
      for (const what of fitted)
        for (const [id, qty] of Object.entries(
          pieceMaterialBill("part", what, wakeCatalog),
        )) {
          const rest = (bill[id] ?? 0) - qty;
          if (rest > 0) bill[id] = rest;
          else delete bill[id];
        }
      addBill(bill, placedParts);
      // A finished machine is a few loads, so this step is done sooner (#1469).
      const { tier, itemLevel, count, fleet } = buildDronesForShip(
        ctx,
        isOwnStation(ctx.db, liveStationId) ? liveStationId : shipId,
        !!liveStationId && !isOwnStation(ctx.db, liveStationId),
      );
      steps[i] = timeStep(
        { ...s, materialBill: bill },
        wakeCatalog,
        buildDroneSpecFor(tier, itemLevel),
        count,
        steps
          .slice(queue.currentStep, i)
          .reduce(
            (sum, { workSeconds }) => sum + workSeconds,
            queue.workSecondsUsed,
          ),
        fleet,
      );
      stepsChanged = true;
      if (i === queue.currentStep) {
        const left =
            queue.stepFinishesMicros -
            (queue.status === "active" ? now : queue.stepStartedMicros),
          whole = BigInt(steps[i]!.durationMicros);
        activeQueue = {
          ...activeQueue,
          stepStartedMicros: now,
          stepFinishesMicros: now + (left < whole ? left : whole),
        };
      }
    }
    if (stepsChanged) {
      neededRemaining = remainingStepsNeed(steps, activeQueue.currentStep);
      const surplus: Bill = {};
      for (const [id, have] of Object.entries(reserved)) {
        const excess = have - (neededRemaining[id] ?? 0);
        if (excess > 0) {
          surplus[id] = excess;
          const keep = have - excess;
          if (keep > 0) reserved[id] = keep;
          else delete reserved[id];
        }
      }
      if (Object.keys(surplus).length) {
        giveBack(
          ctx,
          actor,
          shipId,
          liveStationId,
          surplus,
          takeLot(all, origins, surplus),
          reserved,
        );
      }
      activeQueue = {
        ...activeQueue,
        stepsJson: JSON.stringify(steps),
        reservedJson: JSON.stringify(reserved),
        craftedJson: JSON.stringify(origins),
      };
    }
    const shortfall: Bill = {};
    for (const [id, qty] of Object.entries(neededRemaining)) {
      const miss = qty - (reserved[id] ?? 0);
      if (miss > 0) shortfall[id] = miss;
    }
    const topUp = reserveAvailableMaterials(
      ctx,
      actor,
      shipId,
      liveStationId,
      shortfall,
      true,
      isOwnStation(ctx.db, shipId) || isOwnStation(ctx.db, liveStationId),
      aboardOnly,
    );
    addBill(reserved, topUp.reserved);
    addOrigins(origins, topUp.origins);
    activeQueue = {
      ...activeQueue,
      reservedJson: JSON.stringify(reserved),
      craftedJson: JSON.stringify(origins),
    };
    if (topUp.missing.length) {
      pauseQueue(
        ctx,
        activeQueue,
        "paused_missing_material",
        missingMaterialGuidance(topUp.missing),
        now,
      );
      return true;
    }
    // All missing material is now reserved! Resume from preserved step time.
    resumeQueue(ctx, activeQueue, now);
    return true;
  }
}

/** Scheduled reducer: executes ONE finished piece per wake, continuing offline and across restarts.
 * Cleanly pauses & resumes on undock, combat, missing material, lost power, or full hold. */
export function wakeShipBuildQueue(ctx: Context, args: { wake: WakeRow }) {
  const { db } = ctx;
  const { shipId } = args.wake;
  const queue = db.shipBuildQueue.shipId.find(shipId);
  if (!queue) return;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (queue.operationId.startsWith("station-core:")) {
    if (now < queue.stepFinishesMicros)
      scheduleQueueWake(ctx, shipId, queue.stepFinishesMicros);
    else {
      clearQueueWake(db, shipId);
      db.shipBuildQueue.shipId.delete(shipId);
    }
    return;
  }
  const actor = db.character.id.find(queue.characterId);
  if (!actor) {
    noteStationRepair(ctx, queue, false, { stopped: true, refund: 0n });
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }

  const steps = JSON.parse(queue.stepsJson) as BuildQueueStep[];
  const step = steps[queue.currentStep];
  if (!step) {
    noteStationRepair(ctx, queue, false, { stopped: true, refund: 0n });
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }
  if (queue.newShipJson) {
    wakeNewShip(ctx, queue, actor, steps);
    return;
  }
  const isRepairQueue = steps.every((s) => !!s.repair);
  if (
    queue.operationId.startsWith("selected-repair:") &&
    !droneController(ctx, shipId, actor)
  ) {
    pauseQueue(
      ctx,
      queue,
      "paused_no_power",
      "Restore computer power and control to continue",
      now,
    );
    return;
  }
  if (isRepairQueue) {
    const access = db.gameShipAccess.shipId.find(shipId);
    if (
      !db.ship.id.find(shipId)?.owner.isEqual(actor.owner) ||
      access?.characterId !== actor.id ||
      access.lifecycle !== "active"
    ) {
      pauseQueue(ctx, queue, "paused_occupied", "Repair access lost", now);
      return;
    }
  }

  // 1. Check undock, combat, occupied, or power blockers before advancing.
  const blocker = queueBlocker(ctx, queue, actor, now, isRepairQueue);
  if (blocker) {
    pauseQueue(ctx, queue, blocker.status, blocker.reason, now);
    return;
  }

  if (
    step.repair?.kind === "surface" &&
    step.repair.damageId.startsWith("pane:") &&
    surfaceWork(db, shipId, step.repair.damageId)?.blocked()
  ) {
    pauseQueue(ctx, queue, "paused_occupied", HAND_REPAIR_ENDS.blocked, now);
    return;
  }

  // 2. Everything for the steps that are left has to be set aside.
  const claimNow = berthClaimOf(db, shipId);
  if (
    waitForMaterial(
      ctx,
      queue,
      actor,
      steps,
      claimNow?.phase === "docked" ? claimNow.stationId : "",
      () => {
        const doc = JSON.parse(
          db.constructionInstance.id.find(shipId)?.documentJson ?? "{}",
        ) as unknown;
        return isPrefabConstruction(doc)
          ? prefabComponentCatalogFor(doc.prefab.catalog)
          : undefined;
      },
    )
  )
    return;
  const activeQueue = queue,
    reserved = JSON.parse(queue.reservedJson) as Bill,
    { origins } = goodsOfQueue(queue);

  // 3. If the queue was paused (undock, combat, power, room, occupied) and is now clear, resume
  //    from the exact remaining time on the current piece rather than snapping it finished.
  if (activeQueue.status !== "active") {
    resumeQueue(ctx, activeQueue, now);
    return;
  }

  if (now < activeQueue.stepFinishesMicros) {
    scheduleQueueWake(ctx, shipId, activeQueue.stepFinishesMicros);
    return;
  }

  // 4. Commit this single finished step onto the live ship (one write for this finished piece).
  const claim = berthClaimOf(db, shipId);
  const dockedNow =
    !!activeQueue.stationId &&
    claim?.phase === "docked" &&
    claim.stationId === activeQueue.stationId;
  const returnStationId = dockedNow ? activeQueue.stationId : "";

  if (step.repair) {
    let used = true,
      alreadyFixed = false;
    if (step.repair.kind === "surface")
      used = finishSurface(ctx, shipId, step.repair.damageId);
    else if (step.repair.kind === "hull") {
      let firstDeleted:
        | NonNullable<ReturnType<Db["shipVoxelDamage"]["id"]["find"]>>
        | undefined;
      for (const vid of step.repair.voxelIds) {
        const row = db.shipVoxelDamage.id.find(vid);
        if (!row) continue;
        firstDeleted ??= row;
        db.shipVoxelDamage.id.delete(vid);
      }
      alreadyFixed = !firstDeleted;
      if (firstDeleted) {
        noteHullRepair(ctx, shipId, firstDeleted, step.repair.kits);
        invalidateShipVoxelBreaches(shipId);
        touchShipAtmosphere(ctx, shipId);
        noteShipWounds(ctx, shipId);
        markShipSystemsDirty(ctx, shipId, "damage");
        wakeShipPower(db, shipId);
      }
    } else {
      const row = db.shipComponentDamage.id.find(step.repair.damageId);
      // A part can have been shot off after the repair quote. Return
      // unused supplies instead of turning an old patch into a new gun.
      const item = shipPartItemId(step.repair.componentId);
      if (!row || row.componentId !== step.repair.componentId) used = false;
      else if (row.state === "detached") {
        const whole = shipPart(item)
          ? step.materialBill[item] === 1 && (reserved[item] ?? 0) >= 1
          : step.repair.replacement;
        if (whole) {
          repairMount(ctx, row, Infinity, true);
          forgetShed(db, shipId, row.objectId);
        } else used = false;
      } else {
        repairMount(ctx, row);
        noteMountRepair(ctx, shipId, row.objectId, step.repair.kits);
      }
    }
    const spent = JSON.parse(activeQueue.spentJson) as Bill;
    for (const [id, qty] of Object.entries(
      used ? step.materialBill : ({} as Bill),
    )) {
      const taken = Math.min(qty, reserved[id] ?? 0);
      if (taken > 0) {
        const lot = takeLot(reserved, origins, { [id]: taken });
        fitPartBoxes(ctx, shipId, lot, {
          actorId: actor.id,
          causationId: activeQueue.operationId,
        });
        addBill(spent, { [id]: taken });
      }
    }
    const nextIndex = activeQueue.currentStep + 1;
    const nextWorkUsed = activeQueue.workSecondsUsed + step.workSeconds;
    if (nextIndex >= steps.length) {
      const refund = returnBought(ctx, actor, queue, reserved, origins);
      noteStationRepair(ctx, activeQueue, used && !alreadyFixed, {
        stopped: false,
        refund,
      });
      if (Object.keys(reserved).length)
        giveBack(ctx, actor, shipId, returnStationId, reserved, origins, {});
      clearQueueWake(db, shipId);
      db.shipBuildQueue.shipId.delete(shipId);
      return;
    }
    noteStationRepair(ctx, activeQueue, used && !alreadyFixed);
    const nextStep = steps[nextIndex]!;
    const nextFinish = now + BigInt(nextStep.durationMicros);
    db.shipBuildQueue.shipId.update({
      ...activeQueue,
      currentStep: nextIndex,
      stepStartedMicros: now,
      stepFinishesMicros: nextFinish,
      workSecondsUsed: nextWorkUsed,
      reservedJson: JSON.stringify(reserved),
      spentJson: JSON.stringify(spent),
      craftedJson: JSON.stringify(origins),
      status: "active",
      statusReason: "",
      revision: activeQueue.revision + 1n,
    });
    scheduleQueueWake(ctx, shipId, nextFinish);
    return;
  }

  let berthed: ReturnType<typeof shipInBerth>;
  try {
    berthed = shipInBerth(
      ctx,
      actor,
      dockedNow ? activeQueue.stationId : "",
      shipId,
      {
        requireStation: dockedNow,
        allowDamage: true,
      },
    );
  } catch (error) {
    pauseQueue(
      ctx,
      activeQueue,
      "paused_occupied",
      error instanceof Error ? error.message : "Build paused",
      now,
    );
    return;
  }
  const { design, catalog, instance } = berthed;
  const edit = editVessel(design, step.commands, {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (!edit.ok) {
    pauseQueue(
      ctx,
      activeQueue,
      "paused_no_power",
      edit.problems[0]?.text ?? "Build paused",
      now,
    );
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
  let storage: ReturnType<typeof matchStorage>;
  try {
    storage = matchStorage(ctx, berthed, after);
    const problem = crateInTheWay(
      cratesAboard(db, shipId),
      design,
      after,
      catalog,
    );
    if (problem) fail(problem);
  } catch (error) {
    if (!(error instanceof SenderError)) throw error;
    pauseQueue(ctx, activeQueue, "paused_no_room", error.message, now);
    return;
  }
  const back: Bill = { ...step.backBill };
  addBill(back, rounds);
  addBill(back, step.keepBill ?? {});
  // Apply #981 scrap rule to any damaged components or hull tiles removed in this step.
  applyDamagedScrapRule(ctx, shipId, design, after, order, step, catalog, back);
  // The rest stays with the drones for a later step. A damaged machine does not come back whole.
  const kept: Bill = {};
  for (const [id, n] of Object.entries(step.keepBill ?? {})) {
    const take = Math.min(n, back[id] ?? 0);
    if (take <= 0) continue;
    addBill(kept, { [id]: take });
    addBill(back, { [id]: take }, -1);
  }
  if (!returnStationId) breakUpLargeParts(back);
  // Nobody knows any more who made what the ship was built of. It counts as bought, as it does at the
  // Freight exchange: else sheets from the shop would pay experience after a while in a wall.
  const backOrigins: Origins = {
    crafted: madeAboard(rounds),
    shop: Object.fromEntries(
      Object.entries(back).filter(([id]) => !(id in rounds)),
    ),
  };

  if (!returnStationId && Object.keys(back).length) {
    const fit = planContainerReturn(
      ctx,
      itemDefinitions(ctx),
      sourceContainers(ctx, actor.id, shipId, ""),
      back,
      undefined,
      backOrigins,
    );
    if (!fit.ok) {
      pauseQueue(ctx, activeQueue, "paused_no_room", fit.reason, now);
      return;
    }
  }
  const revision = nextRevision(
    instance,
    `${activeQueue.operationId}:step:${activeQueue.currentStep}`,
  );

  moveStorage(ctx, berthed, storage);
  const had = shipStoresOf(db, shipId);
  const built = rebuild(ctx, actor, berthed, after, revision);
  settleStorage(ctx, berthed, storage);
  settleGuns(ctx, shipId, order, catalog);
  // The old tank comes out long before the new one is in: the drones keep the fuel until then.
  const has = shipStoresOf(db, shipId),
    carried: ShipStores = activeQueue.heldJson
      ? JSON.parse(activeQueue.heldJson)
      : { energyJ: 0, fuelL: 0 };
  const held = pourInto(ctx, shipId, {
    energyJ: carried.energyJ + Math.max(0, had.energyJ - has.energyJ),
    fuelL: carried.fuelL + Math.max(0, had.fuelL - has.fuelL),
  });

  // Move this step's material from reserved -> spent.
  const fittedBoxes: NonNullable<Origins["boxes"]> = [];
  const spent = JSON.parse(activeQueue.spentJson) as Bill;
  for (const [id, qty] of Object.entries(step.materialBill)) {
    const taken = Math.min(qty, reserved[id] ?? 0);
    if (taken > 0) {
      const lot = takeLot(reserved, origins, { [id]: taken });
      fitPartBoxes(ctx, shipId, lot, {
        actorId: actor.id,
        causationId: `${activeQueue.operationId}:step:${activeQueue.currentStep}`,
      });
      if (lot.boxes) fittedBoxes.push(...lot.boxes);
      addBill(spent, { [id]: taken });
    }
  }

  addBill(reserved, kept);

  // Return any removed parts, material, and magazine rounds from this step.
  giveBack(ctx, actor, shipId, returnStationId, back, backOrigins, reserved);

  db.shipBuild.insert({
    id: shipBuildId(shipId, revision),
    shipId,
    blueprintSha256: built.blueprintSha256,
    stationId: returnStationId || "field",
    characterId: actor.id,
    operationId: `${activeQueue.operationId}:step:${activeQueue.currentStep}`,
    commands: JSON.stringify(step.commands),
    parts: JSON.stringify({
      ...(fittedBoxes.length && { fittedBoxes }),
      own: Object.fromEntries(
        Object.entries(step.materialBill).filter(([id]) => !!shipPart(id)),
      ),
      bought: [],
      back: Object.fromEntries(
        Object.entries(back).filter(([id]) => !!shipPart(id) || id in rounds),
      ),
    }),
    materialsRevision: activeQueue.materialsRevision,
    credits: 0n,
    createdMicros: now,
  });

  // Whoever has left meanwhile gets the ship, but no experience.
  if (actor.connected && Object.keys(step.materialBill).length)
    payFitted(ctx, actor.id, fittedIn(step, catalog));

  const nextIndex = activeQueue.currentStep + 1;
  const nextWorkUsed = activeQueue.workSecondsUsed + step.workSeconds;
  if (nextIndex >= steps.length) {
    // Queue complete! Return any residual reserved material if non-empty.
    if (Object.keys(reserved).length)
      giveBack(ctx, actor, shipId, returnStationId, reserved, origins, {});
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }

  const nextStep = steps[nextIndex]!;
  const nextFinish = now + BigInt(nextStep.durationMicros);
  db.shipBuildQueue.shipId.update({
    ...activeQueue,
    currentStep: nextIndex,
    stepStartedMicros: now,
    stepFinishesMicros: nextFinish,
    workSecondsUsed: nextWorkUsed,
    reservedJson: JSON.stringify(reserved),
    spentJson: JSON.stringify(spent),
    craftedJson: JSON.stringify(origins),
    heldJson: JSON.stringify(held),
    status: "active",
    statusReason: "",
    revision: activeQueue.revision + 1n,
  });
  scheduleQueueWake(ctx, shipId, nextFinish);
}

/** Immediately checks and resumes a paused build queue (e.g. after bringing missing material). */
export function resumeShipBuildQueue(ctx: Context, args: { shipId: string }) {
  const actor = connectedActor(ctx);
  const queue = ctx.db.shipBuildQueue.shipId.find(args.shipId);
  if (!queue) fail("No build queue is running on this ship");
  if (queue.characterId !== actor.id) fail("This is not your build queue");
  if (queue.status === "active") return;
  wakeShipBuildQueue(ctx, {
    wake: {
      scheduledId: 0n,
      scheduledAt: ScheduleAt.time(ctx.timestamp.microsSinceUnixEpoch),
      shipId: args.shipId,
    },
  });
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

  if (queue.operationId.startsWith("station-core:"))
    fail("The anchored core is unfolding");
  // No ship stands there yet: what is built of it is taken to pieces again.
  const { all: reserved, origins } = goodsOfQueue(queue);
  if (queue.newShipJson && isOwnStation(db, queue.stationId)) {
    // Completed hull sections stay spent. Only unused stock is put back.
    const used = takeLot(reserved, origins, JSON.parse(queue.spentJson));
    fitPartBoxes(ctx, queue.stationId, used, {
      actorId: actor.id,
      causationId: operationId,
    });
  }
  const back = returnBought(ctx, actor, queue, reserved, origins);
  noteStationRepair(ctx, queue, false, { stopped: true, refund: back });
  if (Object.keys(reserved).length) {
    giveBack(ctx, actor, shipId, queue.stationId, reserved, origins, {});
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
    creditsDelta: back,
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
    const stepWithOrigin = current as
      | (BuildQueueStep & {
          originLocal?: readonly [number, number, number];
          droneLevel?: number;
        })
      | undefined;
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
      currentTargetJson: stepWithOrigin?.targetLocal
        ? JSON.stringify({
            target: stepWithOrigin.targetLocal,
            ...(q.operationId.startsWith("station-core:")
              ? { size: [14, 8, 3] }
              : {}),
            origin: stepWithOrigin.originLocal,
            units: stepWithOrigin.units,
            kind: stepWithOrigin.kind,
            droneLevel: stepWithOrigin.droneLevel ?? 1,
            durationMicros: stepWithOrigin.durationMicros,
            commands: stepWithOrigin.commands,
            ...(stepWithOrigin.repair &&
            stepWithOrigin.repair.kind !== "surface"
              ? {
                  repair:
                    stepWithOrigin.repair.kind === "hull"
                      ? { kind: "hull", cell: stepWithOrigin.repair.cell }
                      : {
                          kind: "component",
                          mountId: stepWithOrigin.repair.mountId,
                        },
                }
              : {}),
          })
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
