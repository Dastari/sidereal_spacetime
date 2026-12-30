import {
  advanceIntake,
  beginDroneReturn,
  dropIntake,
  inspectDroneIntake,
  releaseIntake,
  startIntake,
  stepDroneReturn,
  routePile,
  unavailable,
  intakePosition,
} from "./salvage-intake";
import {
  recordSalvageAbortReceipt,
  recordSalvageTransferReceipt,
} from "./salvage-receipt";
import { recheckFreight } from "./derelict-salvage";
import { noteShipMining } from "./mining";
import { mayAboard } from "./ship-crew-access";
/**
 * Ship drone bays collecting scrap and wreck piles in space (#1034).
 *
 * One row per active job in `ship_salvage_drone` — zero writes while flying
 * and zero work for ships without a job. Goods move exclusively through
 * `collectPile`, sharing every room, weight, UUID and audit rule with hand
 * looting and ship tractor beams.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { hullSurfaceAt, shipToWorld, type P2 } from "@sidereal/sim/eva";
import { inChamber, inDoorway } from "@sidereal/sim/ship-logic-model";
import {
  distance,
  DRONE_CENTER_CARRY_H,
  droneDropHeight,
  dronePathFromLoad,
  pullPosition,
  type PullPath,
} from "@sidereal/sim/salvage-route";
import {
  droneSpecFor,
  isDroneQuality,
  type DroneQuality,
  type DroneSpec,
} from "@sidereal/sim/drone-rules";
import {
  rayHitsSalvageDrone,
  SALVAGE_DRONE_ENEMY_RADIUS_M,
  SALVAGE_DRONE_HOLD_MARGIN,
  salvageDroneBaySlotAt,
  salvageDroneBays,
  salvageDronePosition,
  salvageDroneSchedule,
} from "@sidereal/sim/salvage-drone";
import { choosePickupDrone, SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { canReadGame } from "./auth";
import { canAccessShipCargo } from "./cargo-containers";
import { isShipDestroyed } from "./combat-damage";
import { hullBetween } from "./eva";
import { scannerDisposition } from "./faction-relations";
import {
  collectPileDetailed,
  deleteEmptySalvageContainer,
  holdRefusal,
} from "./salvage";
import { spaceObserver, visibleShipIds } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import { mountWithoutPower, pilot } from "./ship-mount-activation";
import { isShipLockedInTransit } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const ITEMS_PER_STEP = 24;

const fail = (message: string): never => {
  throw new SenderError(message);
};

type BayDrone = {
  slot?: number;
  phase?: string;
  quality?: string;
  itemLevel?: number;
};

/** Read the rolled drone in each cradle once per order. An unrolled slot has
 * the baseline salvage capability, never a copy of a neighbour's upgrades. */
function bayDrones(ctx: Context, shipId: string, mountId: string) {
  const slots = new Map<number, BayDrone>();
  for (const row of ctx.db.shipRepairBay?.by_ship.filter(shipId) ?? []) {
    if (row.mountId !== mountId && row.mountId !== `mount:${mountId}`) continue;
    try {
      const state = JSON.parse(row.stateJson) as {
        bay?: { drones?: readonly BayDrone[] };
      };
      state.bay?.drones?.forEach((d, i) => slots.set(d.slot ?? i, d));
    } catch {
      // Legacy snapshots without rolled drone metadata use baseline capability.
    }
    break;
  }
  return slots;
}

function droneSpec(d?: BayDrone): DroneSpec {
  const q: DroneQuality =
    d?.quality && isDroneQuality(d.quality) && d.quality !== "station"
      ? d.quality
      : "common";
  return droneSpecFor(q, d?.itemLevel ?? 1);
}

function salvageDroneSpecFor(
  ctx: Context,
  shipId: string,
  mountId: string,
  slot: number,
) {
  return droneSpec(bayDrones(ctx, shipId, mountId).get(slot));
}

/** Why this drone bay cannot operate right now, if it cannot. */
function idleBay(ctx: Context, shipId: string, mountId: string) {
  if (
    ctx.db.shipComponentDamage.id.find(`${shipId}|mount:${mountId}`)?.state ===
    "destroyed"
  )
    return "The drone bay is destroyed";
  return mountWithoutPower(ctx, shipId, mountId, "drone bay");
}

/** True when a hostile ship is within threat radius of the ship or the pile. */
export function enemyNearSalvage(
  ctx: Context,
  shipId: string,
  characterId: string,
  pose: { systemId: string; x: number; y: number },
  pile: { x: number; y: number },
  now: bigint,
): boolean {
  const defense = ctx.db.shipDefense?.shipId.find(shipId);
  for (const other of shipMotionsIn(ctx.db, pose.systemId)) {
    if (
      other.shipId === shipId ||
      isShipDestroyed(ctx, other.shipId) ||
      isShipLockedInTransit(ctx.db, other.shipId)
    )
      continue;
    const nearShip =
      Math.hypot(other.x - pose.x, other.y - pose.y) <=
      SALVAGE_DRONE_ENEMY_RADIUS_M;
    const nearPile =
      Math.hypot(other.x - pile.x, other.y - pile.y) <=
      SALVAGE_DRONE_ENEMY_RADIUS_M;
    if (!nearShip && !nearPile) continue;
    const attackedUs =
      defense?.attacker === other.shipId && defense.untilMicros > now;
    const otherDefense = ctx.db.shipDefense?.shipId.find(other.shipId);
    const weAttacked =
      otherDefense?.attacker === shipId && otherDefense.untilMicros > now;
    if (
      attackedUs ||
      weAttacked ||
      scannerDisposition(ctx, characterId, other.shipId, attackedUs).hostile
    )
      return true;
  }
  return false;
}

/** Dispatch a drone from an installed, powered drone bay to collect a pile. */
export function collectSalvageByDrone(
  ctx: Context,
  { shipId, salvageId }: { shipId: string; salvageId: string },
) {
  const actor = pilot(ctx, shipId, "cargo"),
    now = ctx.timestamp.microsSinceUnixEpoch,
    pile = ctx.db.salvageContainer.id.find(salvageId);
  if (!canAccessShipCargo(ctx, shipId, actor, now))
    fail("You may not use the hold of this ship");
  if (!pile) return fail("It is no longer there");
  assignSalvageDrone(ctx, shipId, actor, pile);
}

export function assignSalvageDrone(
  ctx: Context,
  shipId: string,
  actor: ReturnType<typeof pilot>,
  pile: NonNullable<
    ReturnType<Context["db"]["salvageContainer"]["id"]["find"]>
  >,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    salvageId = pile.id,
    drones = ctx.db.shipSalvageDrone,
    binding = shipPrefabBinding(ctx.db, shipId),
    pose = shipMotionOf(ctx.db, shipId);
  if (
    !binding ||
    !pose ||
    pile.shipId ||
    pile.expiresMicros <= now ||
    pile.systemId !== pose.systemId
  )
    return fail("It is no longer there");
  if (pile.kind === "hatch_freight" && !routePile(salvageId))
    fail("Derelict freight requires cargo door routing");
  if (routePile(salvageId) && unavailable(ctx, shipId))
    fail("Undock before collecting salvage");
  const heldDrone = drones.salvageId.find(salvageId);
  if (heldDrone?.shipId === shipId) return;
  if (
    heldDrone ||
    ctx.db.salvageIntake?.salvageId.find(salvageId) ||
    ctx.db.shipSalvageBeam.salvageId.find(salvageId) ||
    ctx.db.tractorBeamLink.by_target
      .filter(["salvage_container", salvageId])
      [Symbol.iterator]()
      .next().value?.active
  )
    fail("Another collector has it");
  const bays = salvageDroneBays(binding.doc, binding.catalog);
  if (!bays.length) fail("This ship has no drone bay");
  const refusal = holdRefusal(ctx, pile, shipId);
  if (refusal) fail(refusal);
  if (enemyNearSalvage(ctx, shipId, actor.id, pose, pile, now))
    fail("Enemy near");

  // Assigned repair steps use the complete available onboard fleet. Auto repair
  // retains individual slot claims until the returning drone is back in its cradle.
  const queue = ctx.db.shipBuildQueue?.shipId.find(shipId);
  const usingFleet =
    queue?.status === "active" &&
    queue.droneCount > 0 &&
    queue.droneTier !== "station";
  const activeByMount = new Map<string, Set<number>>();
  for (const row of ctx.db.shipRepairBay?.by_ship.filter(shipId) ?? []) {
    const mount = row.mountId.replace(/^mount:/, "");
    const used = new Set<number>();
    const state = JSON.parse(row.stateJson || "{}") as {
      bay?: { drones?: { slot?: number; phase?: string }[] };
    };
    state.bay?.drones?.forEach((d, i) => {
      if ((usingFleet && row.enabled) || (d.phase && d.phase !== "docked"))
        used.add(d.slot ?? i);
    });
    activeByMount.set(mount, used);
  }
  for (const job of drones.by_ship.filter(shipId)) {
    let used = activeByMount.get(job.mountId);
    if (!used) activeByMount.set(job.mountId, (used = new Set()));
    used.add(job.slot);
  }

  const available: (ReturnType<typeof salvageDroneSchedule> & {
    mountId: string;
    slot: number;
    fromX: number;
    fromY: number;
    loadItems: number;
  })[] = [];
  let why = "Too far away";
  for (const bay of bays) {
    const [fromX, fromY] = shipToWorld(pose, bay.at),
      apart = Math.hypot(pile.x - fromX, pile.y - fromY);
    if (apart > bay.rangeM) continue;
    const no = idleBay(ctx, shipId, bay.mountId);
    if (no) {
      why = no;
      continue;
    }
    const used = activeByMount.get(bay.mountId);
    const rolled = bayDrones(ctx, shipId, bay.mountId);
    let checkedPath = false;
    why = "All drones are busy";
    for (let slot = 0; slot < bay.slots; slot++) {
      const d = rolled.get(slot);
      if (used?.has(slot) || (d?.phase && d.phase !== "docked")) continue;
      if (
        !checkedPath &&
        hullBetween(ctx, pose.systemId, { x: fromX, y: fromY }, pile, shipId)
      ) {
        why = "A hull is in the way";
        break;
      }
      checkedPath = true;
      const spec = droneSpec(d);
      const launch = shipToWorld(pose, salvageDroneBaySlotAt(bay, slot));
      available.push({
        mountId: bay.mountId,
        slot,
        fromX: launch[0],
        fromY: launch[1],
        ...salvageDroneSchedule(now, apart, spec),
        loadItems: spec.carryItems,
      });
    }
  }
  if (!available.length) return fail(why);
  // Loose freight is one load regardless of the contents of the crate.
  let stacks = 0;
  if (available.length > 1 && !salvageId.startsWith("load:")) {
    for (const item of ctx.db.inventoryItem.by_container.filter(
      pile.containerId,
    )) {
      if (!item.characterId && !item.equipmentSlot) stacks++;
      if (stacks >= SALVAGE_LIMITS.maxItemsPerSalvage) break;
    }
  }
  const chosen = choosePickupDrone(available, stacks)!;
  drones.insert({
    salvageId,
    shipId,
    characterId: actor.id,
    systemId: pose.systemId,
    targetX: pile.x,
    targetY: pile.y,
    ...chosen,
    returnPath: "",
    returnStartMicros: 0n,
    returnEndMicros: 0n,
    returnDoorId: "",
    returnRevision: 0n,
    continueAfterReturn: false,
  });
}

/**
 * Find the closest active salvage drone of another ship intersected by a weapon
 * ray in space, without mutating state (caller deletes on shot commit).
 */
export function findHitShipSalvageDrone(
  ctx: Context,
  systemId: string,
  origin: P2,
  worldHeading: number,
  maxDistanceM: number,
  attackerShipId: string,
): { salvageId: string; x: number; y: number; distanceM: number } | undefined {
  const drones = ctx.db.shipSalvageDrone;
  if (!drones) return undefined;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let best:
    { salvageId: string; x: number; y: number; distanceM: number } | undefined;
  for (const job of drones.by_system.filter(systemId)) {
    if (job.shipId === attackerShipId) continue;
    const pose = shipMotionOf(ctx.db, job.shipId),
      binding = shipPrefabBinding(ctx.db, job.shipId),
      bay =
        binding &&
        salvageDroneBays(binding.doc, binding.catalog).find(
          (b) => b.mountId === job.mountId,
        ),
      bayWorld: P2 =
        pose && bay
          ? shipToWorld(pose, salvageDroneBaySlotAt(bay, job.slot))
          : [job.fromX, job.fromY];
    let at: { x: number; y: number };
    if (job.returnPath && pose) {
      const rp = JSON.parse(job.returnPath) as PullPath;
      if (rp.phase === "exit_hold") continue;
      const localAt = pullPosition(
        rp.points,
        Number(now - job.returnStartMicros) / 1e6,
      );
      if (
        rp.phase === "exit" &&
        binding &&
        hullSurfaceAt(binding.eva, localAt) !== undefined
      )
        continue;
      const [wx, wy] = shipToWorld(pose, localAt);
      at = { x: wx, y: wy };
    } else {
      const route = ctx.db.salvageIntake?.salvageId.find(job.salvageId);
      if (route && pose && binding) {
        const rp = JSON.parse(route.path) as PullPath;
        const localAt = pullPosition(
          rp.points,
          Number(now - route.startMicros) / 1e6,
        );
        if (
          rp.phase === "inside" &&
          hullSurfaceAt(binding.eva, localAt) !== undefined
        )
          continue;
      }
      const pos = route && pose && intakePosition(route, pose, now);
      at = pos
        ? { x: pos[0], y: pos[1] }
        : salvageDronePosition(job, bayWorld, now);
    }
    const hitDist = rayHitsSalvageDrone(
      origin,
      worldHeading,
      best ? Math.min(maxDistanceM, best.distanceM) : maxDistanceM,
      [at.x, at.y],
    );
    if (hitDist !== undefined)
      best = { salvageId: job.salvageId, x: at.x, y: at.y, distanceM: hitDist };
  }
  return best;
}

function isDroneReleasedIntake(
  route: { transfer?: string } | null | undefined,
): boolean {
  if (!route?.transfer) return false;
  try {
    return !!(JSON.parse(route.transfer) as { droneReleased?: boolean })
      .droneReleased;
  } catch {
    return false;
  }
}

/**
 * Authoritative combat destruction handler for a hit salvage drone (#3174).
 *
 * Removes the destroyed `shipSalvageDrone` row. When the drone was already
 * returning empty or its load was already handed off/staged aboard the ship
 * (`returnPath`, `transfer.droneReleased`, staged `floor:<id>` intake, or
 * `salvageContainer` already aboard/emptied), preserves the staged load and
 * emits no failure receipt. For genuine mid-flight loss before cargo handoff,
 * releases any active intake so the source salvage stays recoverable and emits
 * a single private abort receipt to the collecting ship when the load remains
 * in space.
 */
export function destroyHitShipSalvageDrone(
  ctx: Context,
  salvageId: string,
): boolean {
  const drones = ctx.db.shipSalvageDrone;
  const job = drones?.salvageId.find(salvageId);
  if (!job) return false;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const route = ctx.db.salvageIntake?.salvageId.find(salvageId);
  const floorRoute = ctx.db.salvageIntake?.salvageId.find(`floor:${salvageId}`);
  const pileBefore = ctx.db.salvageContainer.id.find(salvageId);
  const returningEmpty = Boolean((job as { returnPath?: string }).returnPath);
  const alreadyHandedOff =
    returningEmpty ||
    isDroneReleasedIntake(route) ||
    Boolean(floorRoute) ||
    !pileBefore ||
    Boolean(pileBefore.shipId);

  drones.salvageId.delete(salvageId);

  if (alreadyHandedOff) return true;

  const sourceName = pileBefore.sourceName;
  releaseIntake(ctx, salvageId);

  // If releaseIntake safely staged the parcel inside the open cargo bay/door
  // (`pile.shipId` now set or `floor:<id>` created), cargo was handed off
  // aboard rather than lost in space — never emit a false failure receipt.
  const pileAfter = ctx.db.salvageContainer.id.find(salvageId);
  const finishedInside =
    Boolean(ctx.db.salvageIntake?.salvageId.find(`floor:${salvageId}`)) ||
    !pileAfter ||
    Boolean(pileAfter.shipId);
  if (finishedInside) return true;

  recordSalvageAbortReceipt(ctx, {
    shipId: job.shipId,
    salvageId,
    method: "drone",
    sourceName,
    reason: "Salvage drone destroyed in combat",
    now,
  });
  return true;
}

/** Advance remote non-floor drone loads dropped inside the bay/lock before drone exit. */
function stepReleasedDroneIntakes(ctx: Context, left: number): number {
  const intakes = ctx.db.salvageIntake;
  if (!intakes) return left;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const route of [...intakes.iter()]) {
    if (route.salvageId.startsWith("floor:") || !route.transfer) continue;
    const transfer = JSON.parse(route.transfer) as {
      droneReleased?: boolean;
      tripCap?: number;
    };
    if (!transfer.droneReleased) continue;
    const { salvageId, shipId } = route;
    const binding = shipPrefabBinding(ctx.db, shipId);
    const pose = shipMotionOf(ctx.db, shipId);
    const original = ctx.db.salvageContainer.id.find(salvageId);
    const pile =
      original?.kind === "hatch_freight"
        ? recheckFreight(
            ctx,
            shipId,
            ctx.db.character.id.find(route.characterId) ?? undefined,
            original,
          )
        : original;
    if (
      !binding ||
      !pose ||
      !pile ||
      pile.shipId ||
      pile.expiresMicros <= now ||
      pile.systemId !== pose.systemId
    ) {
      releaseIntake(ctx, salvageId, true);
      continue;
    }
    const result = advanceIntake(ctx, route, binding, pose);
    if (result === "drop") {
      noteShipMining(
        ctx,
        shipId,
        route.notice || "Drone lost the path to the hold",
        now,
      );
      releaseIntake(ctx, salvageId, true);
      continue;
    }
    if (left <= 0) continue;
    let crateId: string | undefined;
    if (typeof result === "object") crateId = result.crateId;
    else if (result !== "ready") continue;
    const tripCap = Math.min(left, Math.max(1, transfer.tripCap ?? 1));
    dropIntake(ctx, salvageId);
    const delivery = collectPileDetailed(
      ctx,
      salvageId,
      shipId,
      {
        causationId: `ship-drone:${salvageId}`,
        actorId: route.characterId,
      },
      tripCap,
      crateId,
    );
    left -= delivery.moved;
    deleteEmptySalvageContainer(ctx, salvageId);
    recordSalvageTransferReceipt(ctx, {
      shipId,
      salvageId,
      method: "drone",
      sourceName: pile.sourceName,
      delivery,
      continuing:
        !!ctx.db.shipSalvageDrone.salvageId.find(salvageId)
          ?.continueAfterReturn,
      now,
    });
  }
  return left;
}

/** Each world step: abort broken jobs and unload returned drones. Zero work when empty. */
export function stepShipSalvageDrones(ctx: Context) {
  const drones = ctx.db.shipSalvageDrone;
  if (!drones) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let left = stepReleasedDroneIntakes(ctx, ITEMS_PER_STEP);
  for (const job of [...drones.iter()]) {
    const { salvageId, shipId, mountId } = job,
      end = (early = false) => {
        if (early) releaseIntake(ctx, salvageId);
        else dropIntake(ctx, salvageId);
        drones.salvageId.delete(salvageId);
      };
    const binding = shipPrefabBinding(ctx.db, shipId),
      pose = shipMotionOf(ctx.db, shipId),
      bay =
        binding &&
        salvageDroneBays(binding.doc, binding.catalog).find(
          (b) => b.mountId === mountId,
        );

    const slotAt = bay ? salvageDroneBaySlotAt(bay, job.slot) : undefined;

    // Empty drone returning out through the open cargo door and over the hull to its bay.
    if (job.returnPath) {
      if (!binding || !pose || !bay || !slotAt) {
        drones.salvageId.delete(salvageId);
        continue;
      }
      const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
      const status = stepDroneReturn(
        ctx,
        job,
        binding,
        slotAt,
        spec.speedMs,
        bay.bayH,
        bay.anchorZM,
      );
      if (status === "wait") continue;
      if (status === "drop") {
        drones.salvageId.delete(salvageId);
        continue;
      }
      // If this multi-trip drone's dropped load is still finishing lock pressurisation/stow,
      // wait at bay before launching the next trip.
      const pendingIntake = ctx.db.salvageIntake?.salvageId.find(salvageId);
      if (job.continueAfterReturn && pendingIntake) continue;
      // Drone has physically docked back in its bay: launch next trip only if still
      // eligible and authorized, otherwise free the bay slot (leaving any released airlock intake intact).
      const operator = ctx.db.character.id.find(job.characterId);
      const rest = ctx.db.salvageContainer.id.find(salvageId);
      const [bx, by] = shipToWorld(pose, bay.at);
      const [launchX, launchY] = shipToWorld(pose, slotAt);
      const apart = rest ? Math.hypot(rest.x - bx, rest.y - by) : Infinity;
      if (
        !job.continueAfterReturn ||
        !operator?.connected ||
        operator.shipId !== shipId ||
        !mayAboard(
          { db: ctx.db, sender: operator.owner },
          operator.id,
          shipId,
          "cargo",
          now,
        ) ||
        !rest ||
        rest.shipId ||
        rest.expiresMicros <= now ||
        rest.systemId !== pose.systemId ||
        apart > bay.rangeM ||
        idleBay(ctx, shipId, mountId) ||
        holdRefusal(ctx, rest, shipId) ||
        enemyNearSalvage(ctx, shipId, job.characterId, pose, rest, now) ||
        hullBetween(ctx, pose.systemId, { x: bx, y: by }, rest, shipId)
      ) {
        drones.salvageId.delete(salvageId);
        continue;
      }
      const schedule = salvageDroneSchedule(now, apart, spec);
      drones.salvageId.update({
        ...job,
        fromX: launchX,
        fromY: launchY,
        targetX: rest.x,
        targetY: rest.y,
        loadItems: spec.carryItems,
        ...schedule,
        returnPath: "",
        returnStartMicros: 0n,
        returnEndMicros: 0n,
        returnDoorId: "",
        returnRevision: 0n,
        continueAfterReturn: false,
      });
      continue;
    }

    const operator = ctx.db.character.id.find(job.characterId);
    const route = ctx.db.salvageIntake?.salvageId.find(salvageId);
    const abortOrReturn = () => {
      const bayDestroyed =
        ctx.db.shipComponentDamage.id.find(`${shipId}|mount:${mountId}`)
          ?.state === "destroyed";
      if (
        route &&
        binding &&
        pose &&
        bay &&
        slotAt &&
        binding.revision === route.revision &&
        !unavailable(ctx, shipId, binding) &&
        !bayDestroyed
      ) {
        const info = inspectDroneIntake(ctx, route, binding, now);
        const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
        releaseIntake(ctx, salvageId);
        if (info.insideChamber && info.doorId) {
          beginDroneReturn(
            ctx,
            job,
            binding,
            slotAt,
            info.doorId,
            info.localAt,
            droneDropHeight(info.loadH, info.doorId),
            spec.speedMs,
            false,
            false,
            bay.bayH,
            bay.anchorZM,
          );
          return;
        }
        if (
          distance(info.localAt, bay.at) <=
          bay.rangeM * SALVAGE_DRONE_HOLD_MARGIN
        ) {
          beginDroneReturn(
            ctx,
            job,
            binding,
            slotAt,
            "",
            info.localAt,
            DRONE_CENTER_CARRY_H,
            spec.speedMs,
            false,
            true,
            bay.bayH,
            bay.anchorZM,
          );
          return;
        }
      }
      end(true);
    };
    const original = ctx.db.salvageContainer.id.find(salvageId);
    const attached = original?.kind === "hatch_freight";
    const pile = attached
      ? recheckFreight(ctx, shipId, operator ?? undefined, original)
      : original;
    if (
      attached &&
      (!pile ||
        !routePile(salvageId) ||
        !pose ||
        !operator ||
        holdRefusal(ctx, pile, shipId) ||
        enemyNearSalvage(ctx, shipId, operator.id, pose, pile, now))
    ) {
      noteShipMining(
        ctx,
        shipId,
        "Derelict salvage cancelled — target or hold unavailable",
        now,
      );
      abortOrReturn();
      continue;
    }
    const shipDestroyed = isShipDestroyed(ctx, shipId);
    const operatorAuthorized =
      !!operator?.connected &&
      operator.shipId === shipId &&
      mayAboard(
        { db: ctx.db, sender: operator.owner },
        operator.id,
        shipId,
        "cargo",
        now,
      );
    if (
      !operatorAuthorized ||
      !pose ||
      !pile ||
      pile.shipId ||
      pile.expiresMicros <= now ||
      !bay ||
      pile.systemId !== pose.systemId ||
      (routePile(salvageId)
        ? unavailable(ctx, shipId)
        : shipDestroyed || isShipLockedInTransit(ctx.db, shipId))
    ) {
      if (!shipDestroyed) {
        const reason =
          !pile ||
          pile.shipId ||
          pile.expiresMicros <= now ||
          (pose && pile.systemId !== pose.systemId)
            ? "Salvage no longer in space"
            : !operator?.connected || operator.shipId !== shipId
              ? "Operator left the ship"
              : !operatorAuthorized
                ? "Cargo access lost"
                : !bay
                  ? "This ship has no drone bay"
                  : "Ship unavailable for salvage";
        recordSalvageAbortReceipt(ctx, {
          shipId,
          salvageId,
          method: "drone",
          sourceName: pile?.sourceName ?? "Salvage",
          reason,
          now,
        });
      }
      abortOrReturn();
      continue;
    }
    const [bx, by] = shipToWorld(pose, bay.at);
    const apart = Math.hypot(pile.x - bx, pile.y - by);
    const bayProblem = idleBay(ctx, shipId, mountId);
    const blocked =
      attached &&
      hullBetween(ctx, pose.systemId, { x: bx, y: by }, pile, shipId);
    if (
      blocked ||
      apart > bay.rangeM * (attached ? 1 : SALVAGE_DRONE_HOLD_MARGIN) ||
      bayProblem
    ) {
      recordSalvageAbortReceipt(ctx, {
        shipId,
        salvageId,
        method: "drone",
        sourceName: pile.sourceName,
        reason: blocked
          ? "A hull is in the way"
          : (bayProblem ?? "Moved out of drone bay range"),
        now,
      });
      abortOrReturn();
      continue;
    }
    if (job.departMicros > now) continue;
    let crateId: string | undefined;
    let dropInfo:
      | { localAt: P2; loadH: number; insideChamber: boolean; doorId: string }
      | undefined;
    if (route) {
      const result = advanceIntake(ctx, route, binding!, pose);
      if (result === "released") {
        const info = inspectDroneIntake(ctx, route, binding!, now);
        const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
        const itemCount = [
          ...ctx.db.inventoryItem.by_container.filter(pile.containerId),
        ].filter((i) => !i.characterId).length;
        const canContinue =
          !salvageId.startsWith("load:") &&
          itemCount > Math.max(1, job.loadItems);
        beginDroneReturn(
          ctx,
          job,
          binding!,
          slotAt!,
          info.doorId,
          info.localAt,
          droneDropHeight(info.loadH, info.doorId),
          spec.speedMs,
          canContinue,
          !info.insideChamber || !info.doorId,
          bay.bayH,
          bay.anchorZM,
        );
        continue;
      }
      if (result === "landed") {
        const info = inspectDroneIntake(ctx, route, binding!, now);
        const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
        dropIntake(ctx, salvageId);
        beginDroneReturn(
          ctx,
          job,
          binding!,
          slotAt!,
          info.doorId,
          info.localAt,
          droneDropHeight(info.loadH, info.doorId),
          spec.speedMs,
          false,
          !info.insideChamber || !info.doorId,
          bay.bayH,
          bay.anchorZM,
        );
        continue;
      }
      if (result === "drop") {
        recordSalvageAbortReceipt(ctx, {
          shipId,
          salvageId,
          method: "drone",
          sourceName: pile.sourceName,
          reason: route.notice || "Drone lost the path to the hold",
          now,
        });
        abortOrReturn();
        continue;
      }
      if (left <= 0) continue;
      if (typeof result === "object") crateId = result.crateId;
      else if (result !== "ready") continue;
      dropInfo = inspectDroneIntake(ctx, route, binding!, now);
      dropIntake(ctx, salvageId);
    } else if (routePile(salvageId)) {
      const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
      const result = startIntake(
        ctx,
        job,
        binding!,
        pose,
        pile,
        bay.at,
        spec.speedMs,
        job.slot,
      );
      if (typeof result === "string") {
        recordSalvageAbortReceipt(ctx, {
          shipId,
          salvageId,
          method: "drone",
          sourceName: pile.sourceName,
          reason: result,
          now,
        });
        end();
      }
      continue;
    } else if (job.returnMicros > now || left <= 0) continue;

    const sourceName = pile.sourceName;
    const tripCap = Math.min(left, Math.max(1, job.loadItems));
    const delivery = collectPileDetailed(
      ctx,
      salvageId,
      shipId,
      {
        causationId: `ship-drone:${salvageId}`,
        actorId: job.characterId,
      },
      tripCap,
      crateId,
    );
    left -= delivery.moved;
    deleteEmptySalvageContainer(ctx, salvageId);

    const remaining = ctx.db.salvageContainer.id.find(salvageId);
    const rest =
      attached && remaining
        ? recheckFreight(ctx, shipId, operator, remaining)
        : remaining;
    if (attached)
      noteShipMining(
        ctx,
        shipId,
        delivery.moved
          ? "Derelict freight delivered"
          : "No room for derelict freight",
        now,
      );

    const stopReason = !rest
      ? undefined
      : delivery.moved === 0
        ? (holdRefusal(ctx, rest, shipId) ?? "Could not store salvage")
        : apart > bay.rangeM
          ? "Moved out of drone bay range"
          : (holdRefusal(ctx, rest, shipId) ??
            (enemyNearSalvage(ctx, shipId, job.characterId, pose, rest, now)
              ? "Enemy near"
              : hullBetween(ctx, pose.systemId, { x: bx, y: by }, rest, shipId)
                ? "A hull is in the way"
                : undefined));
    const canContinue = !!rest && !stopReason;
    recordSalvageTransferReceipt(ctx, {
      shipId,
      salvageId,
      method: "drone",
      sourceName,
      delivery,
      continuing: canContinue,
      stopReason,
      now,
    });
    if (dropInfo) {
      const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
      beginDroneReturn(
        ctx,
        job,
        binding!,
        slotAt!,
        dropInfo.doorId,
        dropInfo.localAt,
        droneDropHeight(dropInfo.loadH, dropInfo.doorId),
        spec.speedMs,
        canContinue,
        !dropInfo.insideChamber || !dropInfo.doorId,
        bay.bayH,
        bay.anchorZM,
      );
      continue;
    }

    if (!canContinue) {
      end();
      continue;
    }
    // Legacy route-off path: start the next trip directly.
    const spec = salvageDroneSpecFor(ctx, shipId, mountId, job.slot);
    const schedule = salvageDroneSchedule(now, apart, spec);
    const [launchX, launchY] = shipToWorld(pose, slotAt!);
    drones.salvageId.update({
      ...job,
      fromX: launchX,
      fromY: launchY,
      targetX: rest!.x,
      targetY: rest!.y,
      loadItems: spec.carryItems,
      ...schedule,
    });
  }
}

/** How far from the pile the flight of a drone begins for those who do not see its ship. */
const UNKNOWN_START_M = 200;
type Flight = Pick<
  NonNullable<
    ReturnType<ReadContext["db"]["shipSalvageDrone"]["salvageId"]["find"]>
  >,
  | "fromX"
  | "fromY"
  | "targetX"
  | "targetY"
  | "startMicros"
  | "arriveMicros"
  | "departMicros"
  | "returnMicros"
>;
/** The last part of the way, at the same speed. It depends on nobody's place, so the row stays the
 * same while they fly, and it does not tell how far away the ship is (#1786). */
function lastPart(row: Flight): Flight {
  const dx = row.fromX - row.targetX,
    dy = row.fromY - row.targetY,
    metres = Math.hypot(dx, dy),
    part = metres ? Math.min(UNKNOWN_START_M / metres, 0.5) : 1,
    some = (span: bigint) => BigInt(Math.round(Number(span) * part));
  return {
    fromX: row.targetX + dx * part,
    fromY: row.targetY + dy * part,
    targetX: row.targetX,
    targetY: row.targetY,
    startMicros: row.arriveMicros - some(row.arriveMicros - row.startMicros),
    arriveMicros: row.arriveMicros,
    departMicros: row.departMicros,
    returnMicros: row.departMicros + some(row.returnMicros - row.departMicros),
  };
}
/** Public filtered view: active salvage drones in the observer's nearby space. */
export function visibleShipSalvageDrones(ctx: ReadContext) {
  if (!canReadGame(ctx) || !ctx.db.shipSalvageDrone || !ctx.db.worldAdmission)
    return [];
  const origin = spaceObserver(ctx);
  if (!origin) return [];
  const actor = ctx.db.character.id.find(origin.admitted.characterId);
  const out = [];
  let ships: ReadonlySet<string> | undefined;
  for (const row of ctx.db.shipSalvageDrone.by_system.filter(
    origin.admitted.systemId,
  )) {
    const known = (ships ??= new Set(visibleShipIds(ctx))).has(row.shipId);
    if (row.returnPath) {
      // Returning empty drone is at its ship; observers who cannot see the ship do not see it.
      if (!known) continue;
    } else {
      const nearTarget =
        withinSpaceDiscovery(origin.point, {
          x: row.targetX,
          y: row.targetY,
        }) && origin.sees({ x: row.targetX, y: row.targetY });
      const nearOrigin =
        withinSpaceDiscovery(origin.point, { x: row.fromX, y: row.fromY }) &&
        origin.sees({ x: row.fromX, y: row.fromY });
      if (!nearTarget && !nearOrigin) continue;
      // The ship has left since: what its drone fetches is nowhere near.
      if (!known && !nearTarget) continue;
    }
    const flight = known ? row : lastPart(row);
    let routePath = "";
    let routeStartMicros = 0n;
    if (known) {
      const canSeeInside =
        !!actor &&
        (!!ctx.db.ship.id.find(row.shipId)?.owner.isEqual(actor.owner) ||
          (actor.shipId === row.shipId &&
            mayAboard(
              { db: ctx.db, sender: actor.owner },
              actor.id,
              row.shipId,
              "cargo",
            )));
      if (row.returnPath) {
        const parsed = JSON.parse(row.returnPath) as PullPath;
        if (!canSeeInside && parsed.doorId) {
          if (parsed.phase === "exit_hold") {
            const binding = shipPrefabBinding(ctx.db, row.shipId);
            const entry = binding?.eva.entries.find(
              (e) => e.id === parsed.doorId,
            );
            if (entry) {
              parsed.points = [
                {
                  x: entry.inside[0],
                  y: entry.inside[1],
                  h: parsed.points[0]?.h ?? DRONE_CENTER_CARRY_H,
                  s: 0,
                },
              ];
            }
          } else if (parsed.phase === "exit" && parsed.points.length > 3) {
            // Preserve doorway emergence points [entry.inside, entry.hatch, front] with exact server timings.
            parsed.points = parsed.points.slice(-3);
          }
        }
        routePath = JSON.stringify(parsed);
        routeStartMicros = row.returnStartMicros;
      } else {
        const route = ctx.db.salvageIntake?.salvageId.find(row.salvageId);
        if (route) {
          const loadPath = JSON.parse(route.path) as PullPath;
          const transfer = route.transfer
            ? (JSON.parse(route.transfer) as {
                delivering?: boolean;
                floor?: unknown;
              })
            : undefined;
          let holdAt: P2 | undefined;
          if (transfer?.delivering && !transfer.floor && route.doorId) {
            const binding = shipPrefabBinding(ctx.db, row.shipId);
            const entry = binding?.eva.entries.find(
              (e) => e.id === route.doorId,
            );
            const chamber =
              entry &&
              binding?.logic?.chambers.find((c) => c.room === entry.room);
            const door = binding?.logic?.doors.find(
              (d) => d.doorId === route.doorId,
            );
            const inBay =
              chamber &&
              loadPath.points.find(
                (p) =>
                  inChamber(chamber, [p.x, p.y]) &&
                  (!door || !inDoorway(door, [p.x, p.y], 0.25)),
              );
            holdAt = inBay
              ? [inBay.x, inBay.y]
              : entry
                ? entry.inside
                : undefined;
          }
          const dronePath = dronePathFromLoad(
            loadPath,
            row.slot,
            row.salvageId,
            holdAt,
          );
          if (!canSeeInside && dronePath.phase === "inside") {
            dronePath.points = dronePath.points.slice(0, route.doorId ? 3 : 1);
          }
          routePath = JSON.stringify(dronePath);
          routeStartMicros = route.startMicros;
        }
      }
    }
    out.push({
      salvageId: row.salvageId,
      shipId: known ? row.shipId : "",
      mountId: known ? row.mountId : "",
      slot: known ? row.slot : 0,
      systemId: row.systemId,
      fromX: flight.fromX,
      fromY: flight.fromY,
      targetX: flight.targetX,
      targetY: flight.targetY,
      startMicros: flight.startMicros,
      arriveMicros: flight.arriveMicros,
      departMicros: flight.departMicros,
      returnMicros: flight.returnMicros,
      routePath,
      routeStartMicros,
    });
  }
  return out;
}
