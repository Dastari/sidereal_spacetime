/**
 * Server-authoritative jump drive for large ships (#248).
 *
 * The ship is its own gate: check, charge, open, go through (transit), arrive (exit),
 * cool down. Powered by the pure rules in `@sidereal/sim/jump-drive`.
 *
 * Authority guarantees:
 * - Any pilot may use a drive that is part of the ship (#1203); fitting one without parts is a tool
 *   for testers and developers.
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
import {
  isJumpDrivePart,
  isQuantumTankPart,
} from "@sidereal/content/jump-parts";
import { planRectsOverlap } from "@sidereal/content/ship-prefab";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import {
  jumpDriveDeckObstacles,
  jumpDriveFootprints,
  pointBlockedByJumpDriveObstacles,
} from "@sidereal/sim/jump-drive-place";
import { validateSpacePoint } from "@sidereal/sim/spatial-cells";
import {
  JUMP_DRIVE_EXIT_SPEED_MPS,
  JUMP_DRIVE_EXCLUSION_RADIUS_M,
  JUMP_DRIVE_MIN_POWER_KW,
  JUMP_DRIVE_NOMINAL_POWER_KW,
  QUANTUM_FUEL_KG_PER_L,
  QUANTUM_FUEL_TANKS,
  chooseJumpArrivalPoint,
  evaluateJumpDriveStart,
  isJumpArrivalClear,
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
import { ABILITY_RULES } from "@sidereal/content/progression";
import { requireMovable } from "./own-station";
import type world from "./index";
import { PARTING_SHOT, chosen } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { rockInCircle } from "./asteroid-fields";
import { requireGame } from "./auth";
import { clearAim } from "./combat";
import { isDead, isShipDestroyed, requireAlive } from "./combat-damage";
import { canConsumeConstructionPilot } from "./construction-pilot-authority";
import { isShipLockedInTransit } from "./gate-hold";
import { isQuantumTankDestroyed } from "./jump-drive-parts";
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
import { leaveWake } from "./ship-wake";
import { STEP_MICROS } from "./world-clock";
import { availableJumpDrivePowerKw, prefabPowerStatus } from "./ship-power";
import { wakeShipPower } from "./ship-rest";
import { dropJets } from "./shown-figures";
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

const OPERATION_ID_RE = /^[A-Za-z0-9:._-]{1,96}$/;
const MAX_RECEIPTS_PER_ACTOR = 256;
const MAX_DRIVES_PER_TICK = 64;
const MAX_ACTUATOR_OUTPUTS_PER_SHIP = 256;
const DEFAULT_SHIP_RADIUS_M = 20;
const CREW_RADIUS_M = 0.3;

function deckZeroIdOf(
  instance: { documentJson: string; spawnDeckId?: string } | null | undefined,
): string | undefined {
  if (!instance) return undefined;
  try {
    const parsed = JSON.parse(instance.documentJson) as {
      layout?: { decks?: readonly { id: string; order: number }[] };
    };
    const deck0 = parsed.layout?.decks?.find((d) => d.order === 0)?.id;
    if (deck0) return deck0;
  } catch {
    // Fall back to spawnDeckId below.
  }
  return instance.spawnDeckId || undefined;
}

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
  const prior = ctx.db.shipJumpDriveReceipt.key.find(key);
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

function shipSizeClassOf(
  db: Pick<Context["db"], "constructionInstance">,
  shipId: string,
): string | undefined {
  return shipPrefabBinding(db, shipId)?.doc.sizeClass;
}

/** So much space stays between the hulls of a convoy when it comes out. One ship is out a moment
 * before the other and flies on, so the last look before that asks for less. */
export const CONVOY_GAP_M = 40;
export function shipRadiusOf(
  db: Pick<Context["db"], "constructionInstance">,
  shipId: string,
): number {
  return shipPrefabBinding(db, shipId)?.eva.radiusM ?? DEFAULT_SHIP_RADIUS_M;
}

/**
 * Authoritative ship mass (kg), including cargo/crew and the tester-fitted jump
 * drive & fuel. Returns `undefined` if flight mass has not been compiled yet
 * (never invents a fallback mass).
 */
export function shipJumpMassKg(
  db: Pick<
    ReadContext["db"],
    "constructionFlightCompiled" | "constructionInstance" | "shipJumpDrive"
  >,
  shipId: string,
  row?: Pick<DriveRow, "installed" | "tankSize" | "fuelL"> | null,
): number | undefined {
  const compiled = db.constructionFlightCompiled.shipId.find(shipId)?.massKg;
  if (
    typeof compiled !== "number" ||
    !Number.isFinite(compiled) ||
    compiled <= 0
  ) {
    return undefined;
  }
  const binding = shipPrefabBinding(db, shipId);
  const drive = row ?? db.shipJumpDrive.shipId.find(shipId);
  const sizeClass = binding?.doc.sizeClass;
  if (
    !drive?.installed ||
    !isJumpDriveSizeAllowed(sizeClass) ||
    !isQuantumTankSize(drive.tankSize)
  ) {
    return compiled;
  }
  // A drive of the plan is weighed with the ship, and so is its tank: only the fuel is not.
  return binding?.doc.mounts.some((m) => isJumpDrivePart(m.component))
    ? compiled + Math.max(0, drive.fuelL) * QUANTUM_FUEL_KG_PER_L
    : compiled + virtualJumpDriveMassKg(sizeClass, drive.tankSize, drive.fuelL);
}

function isDriveMountDamaged(
  db: Pick<Context["db"], "constructionInstance" | "shipComponentDamage">,
  shipId: string,
): boolean {
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) return false;
  for (const mount of binding.doc.mounts) {
    if (!isJumpDrivePart(mount.component)) continue;
    const dmg = db.shipComponentDamage.id.find(`${shipId}|mount:${mount.id}`);
    if (dmg && (dmg.state === "destroyed" || dmg.hp <= 0)) return true;
  }
  return false;
}

export function isShipInAnyGate(
  db: Pick<Context["db"], "transitGateState">,
  shipId: string,
): boolean {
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

/** Whether this character flies the ship now. That the sender is that character, reducers check. */
function isAuthorizedActivePilot(
  ctx: Context,
  actorId: string,
  shipId: string,
): boolean {
  const actor = ctx.db.character.id.find(actorId);
  if (!actor?.connected) return false;
  if (actor.shipId !== shipId) return false;
  if (isDead(ctx, actorId)) return false;
  if (ctx.db.evaBody.characterId.find(actorId)) return false;
  if (ctx.db.stationVisitorAdmission.characterId.find(actorId)) return false;
  if (ctx.db.constructionStairWalk.characterId.find(actorId)) return false;
  if (ctx.db.constructionTraversal.characterId.find(actorId)) return false;

  const seat = ctx.db.station.shipId.find(shipId);
  if (!seat?.operational || seat.occupantId !== actorId) return false;

  const boundFlight = !!ctx.db.constructionFlightBinding.shipId.find(shipId);
  if (!boundFlight) return true;
  // The pilot of another ship in a convoy did not send this: the world asks for them, like at a step.
  const { databaseIdentity } = ctx;
  return canConsumeConstructionPilot(
    actor.owner.isEqual(ctx.sender)
      ? ctx
      : { ...ctx, databaseIdentity, sender: databaseIdentity },
    actorId,
    // On a busy server the power of the ship may be a moment old. Every step of the charge reads it
    // again, so that is no reason to say that nobody is at the helm.
    { shipId, corePowered: prefabPowerStatus(ctx, shipId) !== "unpowered" },
  );
}

function pilotStillAtHelm(
  ctx: Context,
  pilotCharacterId: string,
  shipId: string,
): boolean {
  if (!pilotCharacterId) return false;
  const actor = ctx.db.character.id.find(pilotCharacterId);
  if (!actor?.connected || actor.shipId !== shipId) return false;
  if (isDead(ctx, pilotCharacterId)) return false;
  if (ctx.db.evaBody.characterId.find(pilotCharacterId)) return false;
  if (ctx.db.stationVisitorAdmission.characterId.find(pilotCharacterId))
    return false;
  const seat = ctx.db.station.shipId.find(shipId);
  return !!seat?.operational && seat.occupantId === pilotCharacterId;
}

function clearPilotAndShipInputs(
  ctx: Context,
  pilotCharacterId: string,
  shipId: string,
): void {
  const actorIds = new Set<string>();
  if (pilotCharacterId) actorIds.add(pilotCharacterId);
  const occupantId = ctx.db.station.shipId.find(shipId)?.occupantId;
  if (occupantId) actorIds.add(occupantId);

  for (const characterId of actorIds) {
    const command = ctx.db.input.characterId.find(characterId);
    // Whoever stood up and walks about in the ship on the way keeps walking.
    const seated = characterId === occupantId;
    if (
      command &&
      (command.throttle !== 0 ||
        command.turn !== 0 ||
        (seated && (command.dx !== 0 || command.dy !== 0 || command.sprint)))
    ) {
      ctx.db.input.characterId.update({
        ...command,
        throttle: 0,
        turn: 0,
        ...(seated && { dx: 0, dy: 0, sprint: false }),
      });
    }
    if (!seated) continue;
    clearAim(ctx, characterId);
  }

  if (shipId) {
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
  const shipRow = ctx.db.ship.id.find(shipId);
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
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stage === "off") continue;
    if (
      Math.hypot(host.x - pos.x, host.y - pos.y) < JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return host.stage === "found"
        ? "something without a name"
        : host.name || "a station";
    }
  }
  for (const gate of db.transitGateStructure.by_system.filter(systemId)) {
    if (gate.lifecycle === "disabled") continue;
    if (
      Math.hypot(gate.x - pos.x, gate.y - pos.y) < JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return gate.name || "a jump gate";
    }
  }
  for (const body of db.systemBody.by_system.filter(systemId)) {
    if (!isBackdrop(body.kind)) continue;
    const at = db.bodyWorldMotion.bodyId.find(body.id);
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
  /** The ships of its convoy come out beside it: they only must not touch. */
  convoy: readonly string[] = [],
): JumpArrivalObstacle[] {
  const obstacles: JumpArrivalObstacle[] = [];
  for (const other of shipMotionsIn(db, systemId)) {
    if (other.shipId === selfShipId) continue;
    obstacles.push({
      x: other.x,
      y: other.y,
      clearanceM:
        shipRadiusOf(db, other.shipId) +
        (convoy.includes(other.shipId) ? CONVOY_GAP_M / 8 : 150),
    });
  }
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stage === "off") continue;
    obstacles.push({ x: host.x, y: host.y, clearanceM: 450 });
  }
  for (const gate of db.transitGateStructure.by_system.filter(systemId)) {
    obstacles.push({ x: gate.x, y: gate.y, clearanceM: 450 });
  }
  for (const body of db.systemBody.by_system.filter(systemId)) {
    const at = db.bodyWorldMotion.bodyId.find(body.id);
    if (!at) continue;
    obstacles.push({ x: at.x, y: at.y, clearanceM: body.radius + 500 });
  }
  for (const rock of db.fieldAsteroid.by_system.filter(systemId)) {
    if (Math.abs(rock.height) >= rock.radius + 20) continue;
    obstacles.push({ x: rock.x, y: rock.y, clearanceM: rock.radius + 100 });
  }
  return obstacles;
}

/** No rock of an asteroid field within 100 m of the ship. */
const freeOfRocks =
  (db: Context["db"], systemId: string, shipRadiusM: number) =>
  (at: { x: number; y: number }) =>
    !rockInCircle(db, systemId, at, shipRadiusM + 100, undefined, 12);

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
  const plan = shipPrefabBinding(db, input.shipId)?.doc.mounts,
    planTank = plan?.find((m) => isQuantumTankPart(m.component));
  if (plan?.some((m) => isJumpDrivePart(m.component)) || planTank) {
    // Parts of the plan are changed in the ship builder. Only the fuel is free here.
    if (!input.installed || !existing || !planTank)
      fail(
        "This jump drive is part of the ship. Change it in the ship builder",
      );
    const fuelL = input.fuelL ?? existing.fuelL;
    if (!(fuelL >= 0 && fuelL <= existing.tankCapacityL))
      fail(`Quantum fuel must be between 0 and ${existing.tankCapacityL} l`);
    const after = { ...existing, fuelL, revision: existing.revision + 1n };
    if (fuelL !== existing.fuelL) db.shipJumpDrive.shipId.update(after);
    return { before: existing, after };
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
  const binding = shipPrefabBinding(db, input.shipId);
  const footprints = binding
    ? jumpDriveFootprints(binding.doc, binding.catalog, tankSize)
    : undefined;
  if (!footprints) {
    fail("No free place for a jump drive on this ship");
  }
  if (!footprints.tank) {
    fail("No free place for a quantum fuel tank on this ship");
  }
  const obstacles = jumpDriveDeckObstacles(
    binding!.doc,
    binding!.catalog,
    tankSize,
    0,
  );
  const deck0Id = deckZeroIdOf(db.constructionInstance.id.find(input.shipId));
  for (const crate of db.shipCargoContainer.by_ship.filter(input.shipId)) {
    if (deck0Id && crate.deckId !== deck0Id) continue;
    const spec = cargoContainerSpec(crate.sizeClass);
    const size = spec && cargoFootprintForRotation(spec, crate.quarterTurns);
    if (!size) continue;
    const crateRect: readonly [number, number, number, number] = [
      crate.x,
      crate.y,
      crate.x + size.width,
      crate.y + size.height,
    ];
    if (
      (!footprints.hasNativeDrive &&
        planRectsOverlap(crateRect, footprints.drive)) ||
      (footprints.tank && planRectsOverlap(crateRect, footprints.tank))
    ) {
      fail("Move loose crates clear of the jump drive space first");
    }
  }
  for (const member of db.character.by_ship.filter(input.shipId)) {
    if (db.evaBody.characterId.find(member.id)) continue;
    if (db.stationVisitorAdmission.characterId.find(member.id)) continue;
    const loc = db.constructionLocation.characterId.find(member.id);
    if (!loc || loc.instanceId !== input.shipId) continue;
    if (deck0Id && loc.deckId !== deck0Id) continue;
    if (
      pointBlockedByJumpDriveObstacles(
        [member.localX, member.localY],
        CREW_RADIUS_M,
        obstacles,
      )
    ) {
      fail("Move clear of the jump drive space before fitting it");
    }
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
    guns: false,
  };
  if (existing) db.shipJumpDrive.shipId.update(next);
  else db.shipJumpDrive.insert(next);
  wakeShipPower(db, input.shipId);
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
    const mapRow = db.systemMapDefinition.id.find(targetSystemId);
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
): boolean {
  requireGame(ctx);
  requireAlive(ctx);
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) {
    fail("Connected character required for jump drive");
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
  if (receipt.replay) return false;
  const { sequenceId, revision } = startShipJump(ctx, actor, args);
  writeDriveReceipt(ctx, {
    key: receipt.key,
    actorId: actor.id,
    requestJson,
    shipId: args.shipId,
    sequenceId,
    revision,
  });
  return true;
}

/** Start the drive of a ship for its pilot, when all its own rules allow it. `beside`: the place
 * in a convoy where it should come out, if that is free. */
export function startShipJump(
  ctx: Context,
  actor: { id: string },
  args: RequestShipJumpDriveArgs,
  beside?: { x: number; y: number; heading: number },
) {
  if (!isAuthorizedActivePilot(ctx, actor.id, args.shipId)) {
    fail("Active occupied control station required to start the jump drive");
  }
  requireMovable(ctx.db, args.shipId);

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
  const shipMassKg = shipJumpMassKg(ctx.db, args.shipId, row);
  if (shipMassKg === undefined) {
    fail("Ship mass is not compiled yet. Wait a moment and try again");
  }
  const distanceM = Math.hypot(
    args.targetX - motion.x,
    args.targetY - motion.y,
  );
  const guns = chosen(ctx.db, actor.id, PARTING_SHOT);
  const powerAvailableKw = availableJumpDrivePowerKw(ctx, args.shipId, guns);
  if (
    guns &&
    powerAvailableKw < JUMP_DRIVE_MIN_POWER_KW &&
    availableJumpDrivePowerKw(ctx, args.shipId, false) >=
      JUMP_DRIVE_MIN_POWER_KW
  )
    fail("Too little power for the jump and the guns. Switch Parting Shot off");
  const heldBackReason = shipHeldBack(ctx, args.shipId, {
    systemId: motion.systemId,
    destinationSystemId: args.targetSystemId,
  });
  const exclusionName = nearJumpExclusion(ctx.db, motion.systemId, motion);

  const decision = evaluateJumpDriveStart({
    sizeClass,
    installed: !!row?.installed,
    driveDamaged: isDriveMountDamaged(ctx.db, args.shipId),
    ...(!isQuantumTankSize(row?.tankSize ?? "")
      ? { tank: "none" as const }
      : isQuantumTankDestroyed(ctx.db, args.shipId)
        ? { tank: "destroyed" as const }
        : {}),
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
  const radius = shipRadiusOf(ctx.db, args.shipId);
  const obstacles = arrivalObstaclesIn(
      ctx.db,
      args.targetSystemId,
      args.shipId,
    ),
    isFree = freeOfRocks(ctx.db, args.targetSystemId, radius);
  const arrival =
    beside && isJumpArrivalClear(beside, obstacles, radius) && isFree(beside)
      ? beside
      : chooseJumpArrivalPoint(
          `${args.shipId}:${nextSeq}:${args.targetSystemId}:${Math.round(args.targetX)}:${Math.round(args.targetY)}`,
          motion,
          { x: args.targetX, y: args.targetY },
          obstacles,
          radius,
          isFree,
        );
  if (!arrival) {
    fail("No free arrival space near that destination");
  }
  const longer = guns ? ABILITY_RULES.partingTime : 1;
  const durationMicros = BigInt(
    Math.max(1, Math.ceil(decision.chargeDurationS * longer * 1_000_000)),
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
    energyRequiredMJ: decision.energyRequiredMJ * longer,
    powerAvailableKw,
    fuelPlannedL: decision.fuelRequiredL,
    reasonCode: "",
    revision: nextRevision,
    guns,
  });
  wakeShipPower(ctx.db, args.shipId);

  recordLifecycleEvent(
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
  return { sequenceId: nextSeq, revision: nextRevision };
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
  wakeShipPower(ctx.db, args.shipId);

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

export function stepShipJumpDrives(
  ctx: Context,
  /** How long other ships of its convoy still load. A ready ship waits for them. */
  waitsMicros: (shipId: string) => bigint = () => 0n,
  convoyOf: (shipId: string) => readonly string[] = () => [],
): void {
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
    // Cooldown only writes once when its timer finishes.
    if (row.phase === "cooldown" && now < row.cooldownUntilMicros) continue;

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

    // Right before departure commit, verify a free arrival spot still exists.
    let arrivalX = row.arrivalX;
    let arrivalY = row.arrivalY;
    let arrivalHeading = row.arrivalHeading;
    let arrivalBlockedReason: string | undefined;
    if (
      row.phase === "opening" &&
      now >= row.phaseStartedAtMicros + row.phaseDurationMicros &&
      ctx.db.worldSystem.id.find(row.targetSystemId)
    ) {
      const obstacles = arrivalObstaclesIn(
        ctx.db,
        row.targetSystemId,
        row.shipId,
        convoyOf(row.shipId),
      );
      const radius = shipRadiusOf(ctx.db, row.shipId),
        isFree = freeOfRocks(ctx.db, row.targetSystemId, radius),
        planned = { x: arrivalX, y: arrivalY };
      if (!isJumpArrivalClear(planned, obstacles, radius) || !isFree(planned)) {
        const alt = chooseJumpArrivalPoint(
          `${row.shipId}:${row.sequenceId}:precommit`,
          motion!,
          { x: row.targetX, y: row.targetY },
          obstacles,
          radius,
          isFree,
        );
        if (!alt) {
          arrivalBlockedReason = "No free arrival space near that destination";
        } else {
          arrivalX = alt.x;
          arrivalY = alt.y;
          arrivalHeading = alt.heading;
        }
      }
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
            heldBackReason:
              arrivalBlockedReason ??
              (!ctx.db.worldSystem.id.find(row.targetSystemId)
                ? "Destination star system closed"
                : shipHeldBack(ctx, row.shipId, {
                    systemId: motion!.systemId,
                    destinationSystemId: row.targetSystemId,
                  })),
            exclusionName: nearJumpExclusion(ctx.db, motion!.systemId, motion!),
            driveDamaged:
              isShipDestroyed(ctx, row.shipId) ||
              isDriveMountDamaged(ctx.db, row.shipId),
            powerAvailableKw: availableJumpDrivePowerKw(ctx, row.shipId),
            waitsMicros:
              row.phase === "charging" ? waitsMicros(row.shipId) : 0n,
            distanceM: Math.hypot(
              row.targetX - motion!.x,
              row.targetY - motion!.y,
            ),
          }
        : {
            nowMicros: now,
            pilotAtHelm: true,
            docked: false,
            inGate: false,
            driveDamaged: false,
            powerAvailableKw: JUMP_DRIVE_NOMINAL_POWER_KW,
            distanceM: 0,
          },
    );

    const next = stepResult.state;
    // On the way nothing about the ship changes. Once a second its place is confirmed, so that somebody
    // who reloads the page learns the time of the server and sees the right moment of the jump.
    if (row.phase === "transit" && next.phase === "transit" && motion) {
      const tick = now / STEP_MICROS;
      if (tick - motion.serverTick >= 20n)
        saveShipMotion(ctx.db, { ...motion, serverTick: tick });
    }
    const phaseChanged = next.phase !== row.phase;
    const chargedChanged =
      Math.abs(next.energyChargedMJ - row.energyChargedMJ) > 1e-6;
    const fuelChanged = Math.abs(next.fuelAvailableL - row.fuelL) > 1e-6;
    const arrivalChanged =
      arrivalX !== row.arrivalX ||
      arrivalY !== row.arrivalY ||
      arrivalHeading !== row.arrivalHeading;

    for (const event of stepResult.events) {
      switch (event.kind) {
        case "aborted":
          clearPilotAndShipInputs(ctx, row.activePilotCharacterId, row.shipId);
          recordLifecycleEvent(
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
          if (motion)
            leaveWake(ctx, {
              shipId: row.shipId,
              pilotId: row.activePilotCharacterId,
              from: motion,
              to:
                row.targetSystemId === motion.systemId
                  ? { x: row.targetX, y: row.targetY }
                  : undefined,
            });
          recordLifecycleEvent(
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
          // Check planned spot first against obstacles (computed once); search only if needed.
          const destSystemId = ctx.db.worldSystem.id.find(row.targetSystemId)
            ? row.targetSystemId
            : HOME_SYSTEM;
          const planned = {
            x: arrivalX,
            y: arrivalY,
            heading: arrivalHeading,
          };
          const obstacles = arrivalObstaclesIn(
            ctx.db,
            destSystemId,
            row.shipId,
            convoyOf(row.shipId),
          );
          const radius = shipRadiusOf(ctx.db, row.shipId),
            isFree = freeOfRocks(ctx.db, destSystemId, radius);
          const plannedClear =
            destSystemId === row.targetSystemId &&
            isJumpArrivalClear(planned, obstacles, radius) &&
            isFree(planned);
          // Keep the first checked planned spot as last resort if every ring is blocked.
          const at = plannedClear
            ? planned
            : (chooseJumpArrivalPoint(
                `${row.shipId}:${row.sequenceId}:arrive`,
                planned,
                { x: row.targetX, y: row.targetY },
                obstacles,
                radius,
                isFree,
              ) ?? planned);
          const aboardIds = relocateShip(
            ctx,
            row.shipId,
            destSystemId,
            at,
            JUMP_DRIVE_EXIT_SPEED_MPS,
          );
          clearPilotAndShipInputs(ctx, row.activePilotCharacterId, row.shipId);
          recordLifecycleEvent(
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
      arrivalChanged ||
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
        arrivalX,
        arrivalY,
        arrivalHeading,
        energyChargedMJ: next.energyChargedMJ,
        energyRequiredMJ: next.energyRequiredMJ,
        powerAvailableKw: next.powerAvailableKw,
        fuelPlannedL: next.fuelPlannedL,
        reasonCode: next.reasonCode,
        revision: phaseChanged ? row.revision + 1n : row.revision,
      });
      if (phaseChanged) wakeShipPower(ctx.db, row.shipId);
    }
  }
}

// ------------------------------------------------------------------ filtered view

/**
 * Actor-scoped view of large-ship jump drives.
 * Own ship (aboard or owner) receives full drive telemetry; nearby visible ships
 * receive only active jump cues (`charging` / `opening` / `transit` / `exit`) with
 * zero private pilot, fuel, target or cooldown disclosure.
 */
export function visibleShipJumpDrives(ctx: ReadContext) {
  if (!ctx.db.shipJumpDrive.count()) return [];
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
      // Before a charge: what the drive would get, so that the pilot knows what is missing (#1208).
      powerAvailableKw: !own
        ? 0
        : isJumpDriveActivePhase(row.phase)
          ? row.powerAvailableKw
          : shipId === aboardShipId
            ? Math.floor(availableJumpDrivePowerKw(ctx, shipId) / 10) * 10
            : 0,
      fuelPlannedL: own ? row.fuelPlannedL : 0,
      shipMassKg: own ? (shipJumpMassKg(ctx.db, shipId, row) ?? 0) : 0,
      reasonCode: own ? row.reasonCode : "",
      revision: row.revision,
    });
  }
  return out;
}
