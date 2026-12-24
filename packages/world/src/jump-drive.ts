/**
 * Server-authoritative jump drive for large ships (#248).
 *
 * The ship is its own gate: check, charge, open, go through (transit), arrive (exit),
 * cool down. Powered by the pure rules in `@sidereal/sim/jump-drive`.
 *
 * Authority guarantees:
 * - Tester-gated like jump gates (`stationTester`).
 * - Only size L and XL ships may carry or use a jump drive.
 * - Ship ownership grants NO piloting; only an alive, connected pilot occupying an
 *   operational control station (checked via `canConsumeConstructionPilot` for
 *   construction-flight ships) may start a jump.
 * - Fuel is deducted ONCE atomically on `departure_commit` (`opening -> transit`),
 *   never on cancel or interruption.
 * - Leaving the helm, losing power below 1,500 kW, docking, EVA outside, entering
 *   the 20 km exclusion zone, or taking a hit on the drive or a reactor stops the
 *   charge immediately; charge is lost, fuel is kept.
 * - Arrival relocates ship + every character aboard in one transaction to a free
 *   place a few kilometres off the chosen target.
 */
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  HOME_SYSTEM,
  NAMED_BODIES,
  STAR_SYSTEMS,
} from "@sidereal/content/star-systems";
import { isBackdrop } from "@sidereal/content/shared-system";
import { validateSpacePoint } from "@sidereal/sim/spatial-cells";
import {
  compilePrefabShipSystems,
  shipSystemsAvailability,
} from "@sidereal/sim/prefab-ship-systems";
import {
  powerDevices,
  stepPower,
  type PowerDevice,
} from "@sidereal/sim/ship-power";
import {
  JUMP_DRIVE_EXIT_SPEED_MPS,
  JUMP_DRIVE_EXCLUSION_RADIUS_M,
  JUMP_DRIVE_NOMINAL_POWER_KW,
  QUANTUM_FUEL_TANKS,
  chooseJumpArrivalPoint,
  evaluateJumpDriveStart,
  isJumpDriveActivePhase,
  isJumpDrivePhase,
  isJumpDrivePreCommitPhase,
  isJumpDriveSizeAllowed,
  isQuantumTankSize,
  stepJumpDriveSequence,
  virtualJumpDriveMassKg,
  type JumpArrivalObstacle,
  type JumpDrivePhase,
  type QuantumTankSize,
} from "@sidereal/sim/jump-drive";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { requireGame } from "./auth";
import { clearAim } from "./combat";
import {
  isDead,
  isShipDestroyed,
  prefabBindingOf,
  requireAlive,
} from "./combat-damage";
import { canConsumeConstructionPilot } from "./construction-pilot-authority";
import { isShipLockedInTransit } from "./gate-hold";
import { recordLifecycleEvent } from "./lifecycle";
import { visibleShipIds } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { saveShipMotion } from "./ship-place";
import { devicesOf } from "./ship-running";
import { dropJets } from "./shown-figures";
import { isRunningDark } from "./ship-running-dark";
import { persistedMountSlotsOf } from "./ship-mounts";
import {
  persistedServiceFeedthroughsOf,
  persistedServiceRoutesOf,
} from "./ship-service-routes";
import {
  isShipActivelyDocked,
  relocateShip,
  shipHeldBack,
} from "./transit-gate";
import type { shipJumpDrive } from "./jump-drive-tables";
export { visibleShipJumpDriveProjection } from "./jump-drive-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type DriveRow = Infer<typeof shipJumpDrive.rowType>;

/** Power network device ID injected into `stepShipPower` while charging or opening. */
export const JUMP_DRIVE_POWER_DEVICE_ID = "jump-drive";

const OPERATION_ID_RE = /^[A-Za-z0-9:._-]{1,96}$/;
const MAX_RECEIPTS_PER_ACTOR = 256;
const MAX_DRIVES_PER_TICK = 64;
const MAX_ACTUATOR_OUTPUTS_PER_SHIP = 256;
const DEFAULT_SHIP_RADIUS_M = 20;

const BODY_NAMES = new Map(NAMED_BODIES.map((b) => [b.id, b.name]));

function fail(message: string): never {
  throw new SenderError(message);
}

function encodeCanonicalRequest(payload: unknown): string {
  return JSON.stringify(payload, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
}

function requireValidOperationId(operationId: string): void {
  if (!OPERATION_ID_RE.test(operationId)) {
    fail(
      "Operation ID must be 1-96 characters of letters, digits, ':', '.', '_' or '-'",
    );
  }
}

function checkDriveReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  requestJson: string,
): { key: string; replay: boolean } {
  requireValidOperationId(operationId);
  const key = JSON.stringify([actorId, operationId]);
  const prior = ctx.db.shipJumpDriveReceipt?.key.find(key);
  if (prior) {
    if (prior.requestJson !== requestJson) {
      fail("Operation ID reused with a different jump drive request");
    }
    return { key, replay: true };
  }
  return { key, replay: false };
}

function writeDriveReceipt(
  ctx: Context,
  params: {
    key: string;
    actorId: string;
    requestJson: string;
    shipId: string;
    sequenceId: bigint;
    revision: bigint;
  },
): void {
  if (!ctx.db.shipJumpDriveReceipt) return;
  const existing = [
    ...ctx.db.shipJumpDriveReceipt.by_actor.filter(params.actorId),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (existing.length >= MAX_RECEIPTS_PER_ACTOR) {
    ctx.db.shipJumpDriveReceipt.key.delete(existing.shift()!.key);
  }
  ctx.db.shipJumpDriveReceipt.insert({
    ...params,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function safeRecordLifecycle(
  ctx: Context,
  ref: Parameters<typeof recordLifecycleEvent>[1],
  kind: Parameters<typeof recordLifecycleEvent>[2],
  cause: Parameters<typeof recordLifecycleEvent>[3],
  payload: Parameters<typeof recordLifecycleEvent>[4],
): void {
  if (
    !ctx.db.objectLifecycle ||
    !ctx.db.lifecycleEvent ||
    !ctx.db.lifecycleOutbox
  ) {
    return;
  }
  recordLifecycleEvent(ctx, ref, kind, cause, payload);
}

function isTester(
  db: Pick<ReadContext["db"], "stationTester">,
  owner: ReadContext["sender"],
): boolean {
  return !!db.stationTester?.owner.find(owner);
}

function shipSizeClassOf(
  db: Pick<Context["db"], "constructionInstance">,
  shipId: string,
): string | undefined {
  return shipPrefabBinding(db, shipId)?.doc.sizeClass;
}

function shipRadiusOf(
  db: Pick<Context["db"], "constructionInstance">,
  shipId: string,
): number {
  return shipPrefabBinding(db, shipId)?.eva.radiusM ?? DEFAULT_SHIP_RADIUS_M;
}

/** Authoritative ship mass (kg), including cargo/crew and the tester-fitted jump drive & fuel. */
export function shipJumpMassKg(
  db: Pick<
    ReadContext["db"],
    "constructionFlightCompiled" | "constructionInstance" | "shipJumpDrive"
  >,
  shipId: string,
  row?: Pick<DriveRow, "installed" | "tankSize" | "fuelL"> | null,
): number {
  const compiled = db.constructionFlightCompiled?.shipId?.find(shipId)?.massKg;
  const binding = shipPrefabBinding(db, shipId);
  const baseMass =
    typeof compiled === "number" && Number.isFinite(compiled) && compiled > 0
      ? compiled
      : 100_000;
  const drive = row ?? db.shipJumpDrive?.shipId?.find(shipId);
  const sizeClass = binding?.doc.sizeClass;
  if (
    !drive?.installed ||
    !isJumpDriveSizeAllowed(sizeClass) ||
    !isQuantumTankSize(drive.tankSize)
  ) {
    return baseMass;
  }
  // If the prefab itself already contains a warp-drive mount, do not double-count the drive mass.
  const hasNativeDrive = !!binding?.doc.mounts.some((m) =>
    m.component.startsWith("warp-drive."),
  );
  const extra = virtualJumpDriveMassKg(sizeClass, drive.tankSize, drive.fuelL);
  return hasNativeDrive
    ? baseMass +
        QUANTUM_FUEL_TANKS[drive.tankSize].emptyKg +
        Math.max(0, drive.fuelL) * 2
    : baseMass + extra;
}

function isDriveMountDamaged(
  db: Pick<Context["db"], "constructionInstance" | "shipComponentDamage">,
  shipId: string,
): boolean {
  const binding = shipPrefabBinding(db, shipId);
  if (!binding || !db.shipComponentDamage) return false;
  for (const mount of binding.doc.mounts) {
    if (!mount.component.startsWith("warp-drive.")) continue;
    const dmg = db.shipComponentDamage.id.find(`${shipId}|mount:${mount.id}`);
    if (dmg && (dmg.state === "destroyed" || dmg.hp <= 0)) return true;
  }
  return false;
}

function isShipInAnyGate(
  db: Pick<Context["db"], "transitGateState">,
  shipId: string,
): boolean {
  if (!db.transitGateState?.by_active_ship) return false;
  for (const { phase } of db.transitGateState.by_active_ship.filter(shipId)) {
    if (
      phase === "alignment" ||
      phase === "charging" ||
      phase === "opening" ||
      phase === "transit" ||
      phase === "exit"
    ) {
      return true;
    }
  }
  return false;
}

function isAuthorizedActivePilot(
  ctx: Context,
  actorId: string,
  shipId: string,
): boolean {
  const actor = ctx.db.character.id.find(actorId);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return false;
  if (actor.shipId !== shipId) return false;
  if (isDead(ctx, actorId)) return false;
  if (ctx.db.evaBody?.characterId?.find(actorId)) return false;
  if (ctx.db.stationVisitorAdmission?.characterId?.find(actorId)) return false;
  if (ctx.db.constructionStairWalk?.characterId?.find(actorId)) return false;
  if (ctx.db.constructionTraversal?.characterId?.find(actorId)) return false;

  const seat = ctx.db.station.shipId.find(shipId);
  if (!seat?.operational || seat.occupantId !== actorId) return false;

  const boundFlight = !!ctx.db.constructionFlightBinding?.shipId?.find(shipId);
  if (boundFlight) return canConsumeConstructionPilot(ctx, actorId);
  return true;
}

function pilotStillAtHelm(
  ctx: Context,
  pilotCharacterId: string,
  shipId: string,
): boolean {
  if (!pilotCharacterId) return false;
  const actor = ctx.db.character?.id?.find(pilotCharacterId);
  if (!actor?.connected || actor.shipId !== shipId) return false;
  if (isDead(ctx, pilotCharacterId)) return false;
  if (ctx.db.evaBody?.characterId?.find(pilotCharacterId)) return false;
  if (ctx.db.stationVisitorAdmission?.characterId?.find(pilotCharacterId))
    return false;
  const seat = ctx.db.station?.shipId?.find(shipId);
  return !!seat?.operational && seat.occupantId === pilotCharacterId;
}

function clearPilotAndShipInputs(
  ctx: Context,
  pilotCharacterId: string,
  shipId: string,
): void {
  const actorIds = new Set<string>();
  if (pilotCharacterId) actorIds.add(pilotCharacterId);
  const occupantId = ctx.db.station?.shipId?.find(shipId)?.occupantId;
  if (occupantId) actorIds.add(occupantId);

  for (const characterId of actorIds) {
    const command = ctx.db.input?.characterId?.find(characterId);
    if (
      command &&
      (command.throttle !== 0 ||
        command.turn !== 0 ||
        command.dx !== 0 ||
        command.dy !== 0 ||
        command.sprint)
    ) {
      ctx.db.input.characterId.update({
        ...command,
        throttle: 0,
        turn: 0,
        dx: 0,
        dy: 0,
        sprint: false,
      });
    }
    if (ctx.db.combatAim) clearAim(ctx, characterId);
  }

  if (ctx.db.actuatorOutput?.by_ship && shipId) {
    let count = 0;
    const toDelete: string[] = [];
    for (const out of ctx.db.actuatorOutput.by_ship.filter(shipId)) {
      if (++count > MAX_ACTUATOR_OUTPUTS_PER_SHIP) break;
      toDelete.push(out.id);
    }
    for (const id of toDelete) ctx.db.actuatorOutput.id.delete(id);
    dropJets(ctx.db, shipId);
  }
}

function lockShipVelocityDuringTransit(
  ctx: Context,
  shipId: string,
  pilotCharacterId: string,
): void {
  clearPilotAndShipInputs(ctx, pilotCharacterId, shipId);
  const motion = shipMotionOf(ctx.db, shipId);
  if (motion && (motion.vx !== 0 || motion.vy !== 0 || motion.omega !== 0)) {
    saveShipMotion(ctx.db, {
      ...motion,
      vx: 0,
      vy: 0,
      omega: 0,
      serverTick: motion.serverTick + 1n,
    });
  }
  const shipRow = ctx.db.ship?.id?.find(shipId);
  if (
    shipRow &&
    (shipRow.vx !== 0 || shipRow.vy !== 0 || shipRow.omega !== 0)
  ) {
    ctx.db.ship.id.update({
      ...shipRow,
      vx: 0,
      vy: 0,
      omega: 0,
    });
  }
}

/**
 * Returns the name of any station, jump gate, or planet/star/moon within 20 km
 * of `pos` in `systemId`, or `undefined` when clear.
 */
export function nearJumpExclusion(
  db: Pick<
    Context["db"],
    | "stationPlanHost"
    | "transitGateStructure"
    | "systemBody"
    | "bodyWorldMotion"
  >,
  systemId: string,
  pos: { readonly x: number; readonly y: number },
): string | undefined {
  for (const host of db.stationPlanHost?.by_system?.filter(systemId) ?? []) {
    if (host.stage === "off") continue;
    if (
      Math.hypot(host.x - pos.x, host.y - pos.y) < JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return host.name || "a station";
    }
  }
  for (const gate of db.transitGateStructure?.by_system?.filter(systemId) ??
    []) {
    if (gate.lifecycle === "disabled") continue;
    if (
      Math.hypot(gate.x - pos.x, gate.y - pos.y) < JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return gate.name || "a jump gate";
    }
  }
  for (const body of db.systemBody?.by_system?.filter(systemId) ?? []) {
    if (!isBackdrop(body.kind)) continue;
    const at = db.bodyWorldMotion?.bodyId?.find(body.id);
    if (!at) continue;
    if (
      Math.hypot(at.x - pos.x, at.y - pos.y) - body.radius <
      JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return BODY_NAMES.get(body.id) ?? body.authoredKey ?? "a planet";
    }
  }
  return undefined;
}

function arrivalObstaclesIn(
  db: Pick<
    Context["db"],
    | "shipWorldMotion"
    | "constructionInstance"
    | "stationPlanHost"
    | "transitGateStructure"
    | "systemBody"
    | "bodyWorldMotion"
    | "fieldAsteroid"
  >,
  systemId: string,
  selfShipId: string,
): JumpArrivalObstacle[] {
  const obstacles: JumpArrivalObstacle[] = [];
  for (const other of shipMotionsIn(db, systemId)) {
    if (other.shipId === selfShipId) continue;
    obstacles.push({
      x: other.x,
      y: other.y,
      clearanceM: shipRadiusOf(db, other.shipId) + 150,
    });
  }
  for (const host of db.stationPlanHost?.by_system?.filter(systemId) ?? []) {
    if (host.stage === "off") continue;
    obstacles.push({ x: host.x, y: host.y, clearanceM: 450 });
  }
  for (const gate of db.transitGateStructure?.by_system?.filter(systemId) ??
    []) {
    obstacles.push({ x: gate.x, y: gate.y, clearanceM: 450 });
  }
  for (const body of db.systemBody?.by_system?.filter(systemId) ?? []) {
    const at = db.bodyWorldMotion?.bodyId?.find(body.id);
    if (!at) continue;
    obstacles.push({ x: at.x, y: at.y, clearanceM: body.radius + 500 });
  }
  for (const rock of db.fieldAsteroid?.by_system?.filter(systemId) ?? []) {
    if (Math.abs(rock.height) >= rock.radius + 20) continue;
    obstacles.push({ x: rock.x, y: rock.y, clearanceM: rock.radius + 100 });
  }
  return obstacles;
}

// ------------------------------------------------------------------ power hook

/**
 * Dynamic power load for a ship whose jump drive is currently charging or opening.
 * Priority 3 with id `"jump-drive"` sorts after priority 0/1/2 essentials and before
 * `"mount:*"` shields (priority 3), engines (priority 4) and weapons (priority 5).
 */
export function shipJumpDriveDevice(
  ctx: Pick<Context, "db">,
  shipId: string,
): PowerDevice | undefined {
  const row = ctx.db.shipJumpDrive?.shipId?.find(shipId);
  if (!row?.installed || !isJumpDrivePreCommitPhase(row.phase)) {
    return undefined;
  }
  return {
    id: JUMP_DRIVE_POWER_DEVICE_ID,
    definition: JUMP_DRIVE_POWER_DEVICE_ID,
    alive: true,
    demandW: JUMP_DRIVE_NOMINAL_POWER_KW * 1000,
    idleW: 0,
    generationW: 0,
    capacityJ: 0,
    dischargeW: 0,
    chargeW: 0,
    priority: 3,
  };
}

/** Attaches `deviceId` to the ship's strongest power network island. */
export function joinPowerDevice<
  N extends { channel: string; members: readonly string[] },
>(networks: readonly N[], devices: readonly PowerDevice[], deviceId: string) {
  const watts = new Map(devices.map((d) => [d.id, d.generationW]));
  let best: N | undefined,
    most = -1;
  for (const net of networks) {
    if (net.channel !== "power") continue;
    const sum = net.members.reduce((n, id) => n + (watts.get(id) ?? 0), 0);
    if (sum > most) [best, most] = [net, sum];
  }
  return networks.map((net) => ({
    channel: net.channel as "power",
    members: net === best ? [...net.members, deviceId] : [...net.members],
  }));
}

/**
 * Returns the exact power (kW) available to `shipId`'s jump drive right now.
 * Uses the live `stepShipPower` supply when charging/opening, or runs a pure
 * read-only `stepPower` trial against the ship's current reactor/battery state.
 */
export function availableJumpDrivePowerKw(
  ctx: Pick<Context, "db">,
  shipId: string,
): number {
  const powerState = ctx.db.shipPowerState?.shipId?.find(shipId);
  if (powerState) {
    if (!powerState.corePowered) return 0;
    try {
      const supply = JSON.parse(powerState.supplyJson) as Record<
        string,
        number
      >;
      if (JUMP_DRIVE_POWER_DEVICE_ID in supply) {
        return (
          Math.max(0, Math.min(1, supply[JUMP_DRIVE_POWER_DEVICE_ID] ?? 0)) *
          JUMP_DRIVE_NOMINAL_POWER_KW
        );
      }
    } catch {
      /* fall through to trial solve */
    }
  }

  const instance = ctx.db.constructionInstance?.id?.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  const installed = ctx.db.shipPowerDevice ? devicesOf(ctx.db, shipId) : [];
  if (instance && binding && installed.length > 0) {
    const conditions = [
      ...(ctx.db.shipComponentDamage?.by_ship?.filter(shipId) ?? []),
    ].map((r) => ({ objectId: r.objectId, performance: r.performance }));
    const mountSlots = persistedMountSlotsOf(ctx.db, shipId);
    const serviceRoutes = persistedServiceRoutesOf(ctx.db, shipId);
    const serviceFeedthroughs = persistedServiceFeedthroughsOf(ctx.db, shipId);
    const topology =
      mountSlots.length > 0 ||
      serviceRoutes.length > 0 ||
      serviceFeedthroughs.length > 0
        ? { mountSlots, serviceRoutes, serviceFeedthroughs }
        : undefined;
    const compiled = compilePrefabShipSystems(
      binding.doc,
      binding.catalog,
      conditions,
      topology,
    );
    const fuel = shipSystemsAvailability(compiled, "combat");
    const devices = powerDevices(compiled.input, "combat").map((d) =>
      d.generationW > 0 && (fuel[d.id]?.fuel ?? 1) < 1
        ? { ...d, generationW: 0, demandW: 0, idleW: 0 }
        : d,
    );
    const isolated = new Set<string>();
    if (isRunningDark(ctx.db, shipId)) {
      const combat = new Set(
        compiled.input.catalog.components
          .filter((c) => c.weapon || c.id.startsWith("shield-"))
          .map((c) => c.id),
      );
      for (const p of compiled.input.components) {
        if (combat.has(p.componentId)) isolated.add(p.id);
      }
    }
    for (const sw of ctx.db.shipDeviceSwitch?.by_ship?.filter(shipId) ?? []) {
      if (!sw.enabled) {
        const device = installed.find((d) => d.id === sw.deviceId);
        if (device) isolated.add(device.mountId);
      }
    }
    for (const d of devices) {
      if (isolated.has(d.id)) d.generationW = d.demandW = d.idleW = 0;
    }
    const trialDevice: PowerDevice = {
      id: JUMP_DRIVE_POWER_DEVICE_ID,
      definition: JUMP_DRIVE_POWER_DEVICE_ID,
      alive: true,
      demandW: JUMP_DRIVE_NOMINAL_POWER_KW * 1000,
      idleW: 0,
      generationW: 0,
      capacityJ: 0,
      dischargeW: 0,
      chargeW: 0,
      priority: 3,
    };
    const trial = stepPower(
      [...devices, trialDevice],
      joinPowerDevice(
        compiled.report.networks,
        devices,
        JUMP_DRIVE_POWER_DEVICE_ID,
      ),
      installed.map((r) => ({
        id: r.mountId,
        uuid: r.id,
        energyJ: r.energyJ,
        running: r.running,
      })),
    );
    return (
      Math.max(0, Math.min(1, trial.supply[JUMP_DRIVE_POWER_DEVICE_ID] ?? 0)) *
      JUMP_DRIVE_NOMINAL_POWER_KW
    );
  }

  // Fallback for minimal test fixtures without full shipPowerDevice rows.
  if (powerState) {
    return Math.max(0, (powerState.generationW - powerState.demandW) / 1000);
  }
  return 0;
}

// ------------------------------------------------------------------ combat hook

/**
 * Interrupts an active pre-commit jump drive sequence (`charging` / `opening`) when
 * the drive or a reactor is hit. Charge is lost; quantum fuel is kept.
 */
export function interruptJumpDriveOnHit(
  ctx: Pick<Context, "db" | "timestamp">,
  shipId: string,
  reason: "reactor_hit" | "drive_hit",
): boolean {
  const row = ctx.db.shipJumpDrive?.shipId?.find(shipId);
  if (!row || !isJumpDrivePreCommitPhase(row.phase)) return false;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.shipJumpDrive.shipId.update({
    ...row,
    phase: "standby",
    phaseStartedAtMicros: now,
    phaseDurationMicros: 0n,
    lastSteppedMicros: now,
    activePilotCharacterId: "",
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableKw: 0,
    fuelPlannedL: 0,
    reasonCode: reason,
    revision: row.revision + 1n,
  });
  return true;
}

// ------------------------------------------------------------------ install / dev helper

export interface ConfigureShipJumpDriveInput {
  readonly shipId: string;
  readonly installed: boolean;
  readonly tankSize?: QuantumTankSize;
  readonly fuelL?: number;
}

/**
 * Shared server helper used by both `developerChange` (`do: "jump-drive"`) and
 * `operatorSetShipJumpDrive`. Enforces size L/XL and prevents changing a drive
 * while a jump is in progress.
 */
export function applyShipJumpDriveConfig(
  ctx: Context,
  input: ConfigureShipJumpDriveInput,
): { before: DriveRow | undefined; after: DriveRow | undefined } {
  const { db } = ctx;
  const ship = db.ship.id.find(input.shipId);
  if (!ship) fail("That ship is not there any more");
  const sizeClass = shipSizeClassOf(db, input.shipId);
  if (input.installed && !isJumpDriveSizeAllowed(sizeClass)) {
    fail("Only size L and XL ships can carry a jump drive");
  }
  const existing = db.shipJumpDrive.shipId.find(input.shipId);
  if (existing && isJumpDriveActivePhase(existing.phase)) {
    fail("Cannot change the jump drive while a jump is running");
  }
  if (!input.installed) {
    if (existing) db.shipJumpDrive.shipId.delete(input.shipId);
    return { before: existing ?? undefined, after: undefined };
  }
  const tankSize: QuantumTankSize =
    input.tankSize ??
    (existing && isQuantumTankSize(existing.tankSize)
      ? existing.tankSize
      : "large");
  const capacityL = QUANTUM_FUEL_TANKS[tankSize].capacityL;
  const rawFuel =
    input.fuelL !== undefined ? input.fuelL : (existing?.fuelL ?? capacityL);
  if (!Number.isFinite(rawFuel) || rawFuel < 0 || rawFuel > capacityL) {
    fail(`Quantum fuel must be between 0 and ${capacityL} l`);
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const next: DriveRow = {
    shipId: input.shipId,
    installed: true,
    tankSize,
    tankCapacityL: capacityL,
    fuelL: rawFuel,
    phase: existing?.phase === "cooldown" ? "cooldown" : "standby",
    phaseStartedAtMicros: existing?.phaseStartedAtMicros ?? now,
    phaseDurationMicros:
      existing?.phase === "cooldown" ? existing.phaseDurationMicros : 0n,
    lastSteppedMicros: now,
    cooldownUntilMicros: existing?.cooldownUntilMicros ?? 0n,
    sequenceId: existing?.sequenceId ?? 0n,
    activePilotCharacterId: "",
    originSystemId: "",
    targetSystemId: "",
    targetX: 0,
    targetY: 0,
    targetName: "",
    arrivalX: 0,
    arrivalY: 0,
    arrivalHeading: 0,
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableKw: 0,
    fuelPlannedL: 0,
    reasonCode: "",
    revision: (existing?.revision ?? 0n) + 1n,
  };
  if (existing) db.shipJumpDrive.shipId.update(next);
  else db.shipJumpDrive.insert(next);
  return { before: existing ?? undefined, after: next };
}

export interface OperatorSetShipJumpDriveArgs {
  operationId: string;
  shipId: string;
  installed: boolean;
  tankSize: string;
  fuelL: number;
}

/** Operator reducer for private-world setup: fit, refuel or remove a tester jump drive. */
export function operatorSetShipJumpDrive(
  ctx: Context,
  args: OperatorSetShipJumpDriveArgs,
): void {
  requireShipOperator(ctx);
  requireValidOperationId(args.operationId);
  const kind = "set-ship-jump-drive";
  const request = archiveJson(args);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request)) {
    return;
  }
  const tankSize =
    args.tankSize === ""
      ? undefined
      : isQuantumTankSize(args.tankSize)
        ? args.tankSize
        : fail("Tank size must be 'medium' or 'large'");
  const fuelL =
    Number.isFinite(args.fuelL) && args.fuelL >= 0 ? args.fuelL : undefined;
  const { after } = applyShipJumpDriveConfig(ctx, {
    shipId: args.shipId,
    installed: args.installed,
    tankSize,
    fuelL,
  });
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      shipId: args.shipId,
      installed: args.installed,
      tankSize: after?.tankSize ?? "",
      fuelL: after?.fuelL ?? 0,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ------------------------------------------------------------------ pilot reducers

export interface RequestShipJumpDriveArgs {
  operationId: string;
  shipId: string;
  targetSystemId: string;
  targetX: number;
  targetY: number;
  targetName: string;
}

function validateTargetSystemBounds(
  db: Pick<Context["db"], "worldSystem" | "systemMapDefinition">,
  originSystemId: string,
  targetSystemId: string,
  targetX: number,
  targetY: number,
): void {
  if (!db.worldSystem.id.find(targetSystemId)) {
    fail("Destination star system is not open");
  }
  try {
    validateSpacePoint({ x: targetX, y: targetY });
  } catch {
    fail("Invalid jump destination coordinates");
  }
  if (targetSystemId !== originSystemId) {
    const mapRow = db.systemMapDefinition?.id?.find(targetSystemId);
    if (mapRow) {
      try {
        const doc = JSON.parse(mapRow.documentJson) as {
          center?: { x: number; y: number };
          radius?: number;
          feather?: number;
        };
        if (
          doc.center &&
          typeof doc.radius === "number" &&
          Math.hypot(targetX - doc.center.x, targetY - doc.center.y) >
            doc.radius + (doc.feather ?? 0)
        ) {
          fail("Destination coordinates lie outside the chosen star system");
        }
      } catch (error) {
        if (error instanceof SenderError) throw error;
      }
    }
  }
}

function fallbackTargetName(targetSystemId: string, given: string): string {
  const clean = given.replace(/\s+/g, " ").trim().slice(0, 48);
  if (clean && !/[\u0000-\u001f\u007f<>]/.test(clean)) return clean;
  if (targetSystemId === HOME_SYSTEM) return "Bosona";
  return (
    STAR_SYSTEMS.find((s) => s.id === targetSystemId)?.name ?? "Destination"
  );
}

/** Admitted alive active pilot reducer: starts charging the ship's own jump drive. */
export function requestShipJumpDrive(
  ctx: Context,
  args: RequestShipJumpDriveArgs,
): void {
  requireGame(ctx);
  requireAlive(ctx);
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) {
    fail("Connected character required for jump drive");
  }
  if (!isTester(ctx.db, ctx.sender)) {
    fail("Jump drives are open to testers only");
  }

  const requestJson = encodeCanonicalRequest({
    op: "request-ship-jump-drive-v1",
    shipId: args.shipId,
    targetSystemId: args.targetSystemId,
    targetX: args.targetX,
    targetY: args.targetY,
    targetName: args.targetName,
  });
  const receipt = checkDriveReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
  );
  if (receipt.replay) return;

  if (!isAuthorizedActivePilot(ctx, actor.id, args.shipId)) {
    fail("Active occupied control station required to start the jump drive");
  }

  const motion = shipMotionOf(ctx.db, args.shipId);
  if (!motion) fail("Ship motion state not found");
  if (isShipDestroyed(ctx, args.shipId)) {
    fail("A destroyed ship cannot start its jump drive");
  }

  validateTargetSystemBounds(
    ctx.db,
    motion.systemId,
    args.targetSystemId,
    args.targetX,
    args.targetY,
  );

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const row = ctx.db.shipJumpDrive.shipId.find(args.shipId);
  const phase: JumpDrivePhase =
    row && isJumpDrivePhase(row.phase) ? row.phase : "standby";
  const sizeClass = shipSizeClassOf(ctx.db, args.shipId);
  const distanceM = Math.hypot(
    args.targetX - motion.x,
    args.targetY - motion.y,
  );
  const powerAvailableKw = availableJumpDrivePowerKw(ctx, args.shipId);
  const shipMassKg = shipJumpMassKg(ctx.db, args.shipId, row);
  const heldBackReason = shipHeldBack(ctx, args.shipId, {
    systemId: motion.systemId,
    destinationSystemId: args.targetSystemId,
  });
  const exclusionName = nearJumpExclusion(ctx.db, motion.systemId, motion);

  const decision = evaluateJumpDriveStart({
    sizeClass,
    installed: !!row?.installed,
    driveDamaged: isDriveMountDamaged(ctx.db, args.shipId),
    phase,
    nowMicros: now,
    cooldownUntilMicros: row?.cooldownUntilMicros ?? 0n,
    docked: isShipActivelyDocked(ctx.db, args.shipId),
    inGate:
      isShipLockedInTransit(ctx.db, args.shipId) ||
      isShipInAnyGate(ctx.db, args.shipId),
    heldBackReason,
    exclusionName,
    distanceM,
    powerAvailableKw,
    shipMassKg,
    fuelAvailableL: row?.fuelL ?? 0,
  });
  if (!decision.ok) {
    fail(decision.message);
  }

  const nextSeq = (row!.sequenceId ?? 0n) + 1n;
  const nextRevision = row!.revision + 1n;
  const targetName = fallbackTargetName(args.targetSystemId, args.targetName);
  const arrival = chooseJumpArrivalPoint(
    `${args.shipId}:${nextSeq}:${args.targetSystemId}:${Math.round(args.targetX)}:${Math.round(args.targetY)}`,
    motion,
    { x: args.targetX, y: args.targetY },
    arrivalObstaclesIn(ctx.db, args.targetSystemId, args.shipId),
    shipRadiusOf(ctx.db, args.shipId),
  );
  const durationMicros = BigInt(
    Math.max(1, Math.ceil(decision.chargeDurationS * 1_000_000)),
  );

  ctx.db.shipJumpDrive.shipId.update({
    ...row!,
    phase: "charging",
    phaseStartedAtMicros: now,
    phaseDurationMicros: durationMicros,
    lastSteppedMicros: now,
    sequenceId: nextSeq,
    activePilotCharacterId: actor.id,
    originSystemId: motion.systemId,
    targetSystemId: args.targetSystemId,
    targetX: args.targetX,
    targetY: args.targetY,
    targetName,
    arrivalX: arrival.x,
    arrivalY: arrival.y,
    arrivalHeading: arrival.heading,
    energyChargedMJ: 0,
    energyRequiredMJ: decision.energyRequiredMJ,
    powerAvailableKw,
    fuelPlannedL: decision.fuelRequiredL,
    reasonCode: "",
    revision: nextRevision,
  });

  writeDriveReceipt(ctx, {
    key: receipt.key,
    actorId: actor.id,
    requestJson,
    shipId: args.shipId,
    sequenceId: nextSeq,
    revision: nextRevision,
  });
  safeRecordLifecycle(
    ctx,
    {
      objectId: args.shipId,
      objectKind: "ship",
      frameId: motion.systemId,
      adoptAs: "active",
    },
    "object.updated",
    { causationId: `jump-drive:start:${args.operationId}`, actorId: actor.id },
    {
      event: "jump_drive.charging",
      sequenceId: nextSeq.toString(),
      targetSystemId: args.targetSystemId,
      fuelPlannedL: decision.fuelRequiredL,
    },
  );
}

export interface CancelShipJumpDriveArgs {
  operationId: string;
  shipId: string;
}

/** Cancels a pre-commit jump drive sequence (`charging` / `opening`). Fuel is NOT lost. */
export function cancelShipJumpDrive(
  ctx: Context,
  args: CancelShipJumpDriveArgs,
): void {
  requireGame(ctx);
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) {
    fail("Connected character required to cancel jump drive");
  }
  const requestJson = encodeCanonicalRequest({
    op: "cancel-ship-jump-drive-v1",
    shipId: args.shipId,
  });
  const receipt = checkDriveReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
  );
  if (receipt.replay) return;

  const row = ctx.db.shipJumpDrive.shipId.find(args.shipId);
  if (!row || !isJumpDrivePreCommitPhase(row.phase)) {
    fail("No jump drive charge is active to cancel");
  }
  if (
    row.activePilotCharacterId !== actor.id &&
    !isAuthorizedActivePilot(ctx, actor.id, args.shipId)
  ) {
    fail("Only the active pilot at the helm can cancel the jump drive");
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const nextRevision = row.revision + 1n;
  ctx.db.shipJumpDrive.shipId.update({
    ...row,
    phase: "standby",
    phaseStartedAtMicros: now,
    phaseDurationMicros: 0n,
    lastSteppedMicros: now,
    activePilotCharacterId: "",
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableKw: 0,
    fuelPlannedL: 0,
    reasonCode: "cancelled",
    revision: nextRevision,
  });

  writeDriveReceipt(ctx, {
    key: receipt.key,
    actorId: actor.id,
    requestJson,
    shipId: args.shipId,
    sequenceId: row.sequenceId,
    revision: nextRevision,
  });
}

// ------------------------------------------------------------------ world step

export function stepShipJumpDrives(ctx: Context): void {
  if (!ctx.db.shipJumpDrive) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const rows = [...ctx.db.shipJumpDrive.iter()]
    .filter((r) => r.phase !== "standby")
    .sort((a, b) => (a.shipId < b.shipId ? -1 : a.shipId > b.shipId ? 1 : 0));

  let processed = 0;
  for (const row of rows) {
    if (++processed > MAX_DRIVES_PER_TICK) break;
    if (!ctx.db.ship.id.find(row.shipId)) {
      ctx.db.shipJumpDrive.shipId.delete(row.shipId);
      continue;
    }
    if (!isJumpDrivePhase(row.phase)) continue;
    const motion = shipMotionOf(ctx.db, row.shipId);
    const preCommit = isJumpDrivePreCommitPhase(row.phase);
    if (!motion && preCommit) {
      ctx.db.shipJumpDrive.shipId.update({
        ...row,
        phase: "standby",
        phaseStartedAtMicros: now,
        phaseDurationMicros: 0n,
        lastSteppedMicros: now,
        activePilotCharacterId: "",
        energyChargedMJ: 0,
        energyRequiredMJ: 0,
        powerAvailableKw: 0,
        fuelPlannedL: 0,
        reasonCode: "ship_missing",
        revision: row.revision + 1n,
      });
      continue;
    }

    const stepResult = stepJumpDriveSequence(
      {
        phase: row.phase,
        phaseStartedAtMicros: row.phaseStartedAtMicros,
        phaseDurationMicros: row.phaseDurationMicros,
        lastSteppedMicros: row.lastSteppedMicros,
        cooldownUntilMicros: row.cooldownUntilMicros,
        energyChargedMJ: row.energyChargedMJ,
        energyRequiredMJ: row.energyRequiredMJ,
        powerAvailableKw: row.powerAvailableKw,
        fuelPlannedL: row.fuelPlannedL,
        fuelAvailableL: row.fuelL,
        sequenceId: row.sequenceId,
        reasonCode: row.reasonCode,
      },
      preCommit
        ? {
            nowMicros: now,
            pilotAtHelm: pilotStillAtHelm(
              ctx,
              row.activePilotCharacterId,
              row.shipId,
            ),
            docked: isShipActivelyDocked(ctx.db, row.shipId),
            inGate: isShipInAnyGate(ctx.db, row.shipId),
            heldBackReason: !ctx.db.worldSystem.id.find(row.targetSystemId)
              ? "Destination star system closed"
              : shipHeldBack(ctx, row.shipId, {
                  systemId: motion!.systemId,
                  destinationSystemId: row.targetSystemId,
                }),
            exclusionName: nearJumpExclusion(ctx.db, motion!.systemId, motion!),
            driveDamaged:
              isShipDestroyed(ctx, row.shipId) ||
              isDriveMountDamaged(ctx.db, row.shipId),
            powerAvailableKw: availableJumpDrivePowerKw(ctx, row.shipId),
          }
        : {
            nowMicros: now,
            pilotAtHelm: true,
            docked: false,
            inGate: false,
            driveDamaged: false,
            powerAvailableKw: JUMP_DRIVE_NOMINAL_POWER_KW,
          },
    );

    const next = stepResult.state;
    const phaseChanged = next.phase !== row.phase;
    const chargedChanged =
      Math.abs(next.energyChargedMJ - row.energyChargedMJ) > 1e-6;
    const fuelChanged = Math.abs(next.fuelAvailableL - row.fuelL) > 1e-6;

    for (const event of stepResult.events) {
      switch (event.kind) {
        case "aborted":
          clearPilotAndShipInputs(ctx, row.activePilotCharacterId, row.shipId);
          safeRecordLifecycle(
            ctx,
            {
              objectId: row.shipId,
              objectKind: "ship",
              frameId: motion?.systemId ?? row.originSystemId,
              adoptAs: "active",
            },
            "object.updated",
            { causationId: `jump-drive:abort:${row.shipId}:${row.sequenceId}` },
            { event: "jump_drive.aborted", reason: event.reason },
          );
          break;
        case "departure_commit":
          lockShipVelocityDuringTransit(
            ctx,
            row.shipId,
            row.activePilotCharacterId,
          );
          safeRecordLifecycle(
            ctx,
            {
              objectId: row.shipId,
              objectKind: "ship",
              frameId: row.originSystemId,
              adoptAs: "active",
            },
            "object.updated",
            {
              causationId: `jump-drive:depart:${row.shipId}:${row.sequenceId}`,
              ...(row.activePilotCharacterId
                ? { actorId: row.activePilotCharacterId }
                : {}),
            },
            {
              event: "jump_drive.departure_commit",
              sequenceId: row.sequenceId.toString(),
              originSystemId: row.originSystemId,
              targetSystemId: row.targetSystemId,
              fuelConsumedL: event.fuelConsumedL,
            },
          );
          break;
        case "arrival_commit": {
          // Re-check arrival clearance in case a ship moved into the reserved spot during transit.
          const destSystemId = ctx.db.worldSystem.id.find(row.targetSystemId)
            ? row.targetSystemId
            : HOME_SYSTEM;
          const freeSpot = chooseJumpArrivalPoint(
            `${row.shipId}:${row.sequenceId}:arrive`,
            { x: row.arrivalX, y: row.arrivalY },
            { x: row.targetX, y: row.targetY },
            arrivalObstaclesIn(ctx.db, destSystemId, row.shipId),
            shipRadiusOf(ctx.db, row.shipId),
          );
          // Prefer precomputed spot if it is still clear; otherwise use fresh free spot.
          const obstacles = arrivalObstaclesIn(
            ctx.db,
            destSystemId,
            row.shipId,
          );
          const radius = shipRadiusOf(ctx.db, row.shipId);
          const precomputedClear =
            destSystemId === row.targetSystemId &&
            obstacles.every(
              (o) =>
                Math.hypot(row.arrivalX - o.x, row.arrivalY - o.y) >=
                o.clearanceM + radius,
            );
          const at = precomputedClear
            ? {
                x: row.arrivalX,
                y: row.arrivalY,
                heading: row.arrivalHeading,
              }
            : freeSpot;
          const aboardIds = relocateShip(
            ctx,
            row.shipId,
            destSystemId,
            at,
            JUMP_DRIVE_EXIT_SPEED_MPS,
          );
          clearPilotAndShipInputs(ctx, row.activePilotCharacterId, row.shipId);
          safeRecordLifecycle(
            ctx,
            {
              objectId: row.shipId,
              objectKind: "ship",
              frameId: destSystemId,
              adoptAs: "active",
            },
            "object.updated",
            {
              causationId: `jump-drive:arrive:${row.shipId}:${row.sequenceId}`,
              ...(row.activePilotCharacterId
                ? { actorId: row.activePilotCharacterId }
                : {}),
            },
            {
              event: "jump_drive.arrival_commit",
              sequenceId: row.sequenceId.toString(),
              originSystemId: row.originSystemId,
              targetSystemId: destSystemId,
              aboardCount: aboardIds.length,
            },
          );
          break;
        }
        case "sequence_completed":
          clearPilotAndShipInputs(ctx, row.activePilotCharacterId, row.shipId);
          break;
      }
    }

    if (
      phaseChanged ||
      chargedChanged ||
      fuelChanged ||
      stepResult.events.length > 0 ||
      next.lastSteppedMicros !== row.lastSteppedMicros
    ) {
      ctx.db.shipJumpDrive.shipId.update({
        ...row,
        fuelL: next.fuelAvailableL,
        phase: next.phase,
        phaseStartedAtMicros: next.phaseStartedAtMicros,
        phaseDurationMicros: next.phaseDurationMicros,
        lastSteppedMicros: next.lastSteppedMicros,
        cooldownUntilMicros: next.cooldownUntilMicros,
        activePilotCharacterId: isJumpDriveActivePhase(next.phase)
          ? row.activePilotCharacterId
          : "",
        energyChargedMJ: next.energyChargedMJ,
        energyRequiredMJ: next.energyRequiredMJ,
        powerAvailableKw: next.powerAvailableKw,
        fuelPlannedL: next.fuelPlannedL,
        reasonCode: next.reasonCode,
        revision: phaseChanged ? row.revision + 1n : row.revision,
      });
    }
  }
}

// ------------------------------------------------------------------ filtered view

/**
 * Tester-gated, actor-scoped view of large-ship jump drives.
 * Own ship (aboard or owner) receives full drive telemetry; nearby visible ships
 * receive only active jump cues (`charging` / `opening` / `transit` / `exit`) with
 * zero private pilot, fuel, target or cooldown disclosure.
 */
export function visibleShipJumpDrives(ctx: ReadContext) {
  if (!ctx.db.shipJumpDrive?.count() || !isTester(ctx.db, ctx.sender)) {
    return [];
  }
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const aboardShipId = actor?.shipId ?? "";
  const ids = new Set(visibleShipIds(ctx));
  if (aboardShipId) ids.add(aboardShipId);

  const out = [];
  for (const shipId of ids) {
    const row = ctx.db.shipJumpDrive.shipId.find(shipId);
    if (!row || !row.installed) continue;
    const ship = ctx.db.ship.id.find(shipId);
    const own =
      shipId === aboardShipId || (!!ship && ship.owner.isEqual(ctx.sender));
    if (!own && !isJumpDriveActivePhase(row.phase)) continue;
    out.push({
      shipId: row.shipId,
      own,
      installed: row.installed,
      tankSize: own ? row.tankSize : "",
      tankCapacityL: own ? row.tankCapacityL : 0,
      fuelL: own ? row.fuelL : 0,
      phase: row.phase,
      phaseStartedAtMicros: row.phaseStartedAtMicros,
      phaseDurationMicros: row.phaseDurationMicros,
      cooldownUntilMicros: own ? row.cooldownUntilMicros : 0n,
      sequenceId: row.sequenceId,
      targetSystemId: own ? row.targetSystemId : "",
      targetName: own ? row.targetName : "",
      energyChargedMJ: row.energyChargedMJ,
      energyRequiredMJ: row.energyRequiredMJ,
      powerAvailableKw: own ? row.powerAvailableKw : 0,
      fuelPlannedL: own ? row.fuelPlannedL : 0,
      shipMassKg: own ? shipJumpMassKg(ctx.db, shipId, row) : 0,
      reasonCode: own ? row.reasonCode : "",
      revision: row.revision,
    });
  }
  return out;
}
