import { mayAboard } from "./ship-crew-access";
/**
 * Server-authoritative modular jump gates and linear accelerators (#248 Phase 2).
 *
 * Powered by the pure deterministic simulation contract in
 * `@sidereal/sim/transit-gate`. All base tables remain private
 * (`transit-gate-tables.ts`). Clients read transit gates strictly through
 * `visible_transit_gates` (scoped to the observer's admitted star system, with
 * zero private actor/pilot IDs exposed).
 *
 * Authority guarantees:
 * - Only the deployment operator may register/reconfigure gates or inject
 *   service faults/power loss/recovery.
 * - Ship ownership grants NO piloting or transit initiation; only an admitted,
 *   alive pilot occupying a valid operational control station (checked via
 *   `pilotHoldsHelm`) may request
 *   ship transit.
 * - Ship geometry, distance, heading alignment, and speed are computed strictly
 *   from server tables (`shipWorldMotion`, `shipPrefabBinding`, `ship`) — never
 *   client-authored transforms.
 * - Departure and arrival commits are atomic inside SpacetimeDB transactions:
 *   `arrival_commit` (including fail-safe mid-transit recovery) relocates
 *   `shipWorldMotion` and every aboard character's `worldAdmission.systemId`
 *   (owner + admitted passengers) in one transaction.
 */
import { arrivalDuration } from "./arrival-ready";
import { advanceArrival, endArrival } from "./arrival-flight";
import { wildArrival } from "./jump-arrival";
import { dropJets } from "./shown-figures";
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { systemTick } from "./world-clock";
import { saveShipMotion } from "./ship-place";
import { leaveWake } from "./ship-wake";
import { wakeShip } from "./ship-rest";
import { requireMovable } from "./own-station";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import {
  TRANSIT_STRUCTURE_LIMITS,
  cancelTransitSequence,
  createTransitGateState,
  evaluateShipTransitEligibility,
  injectTransitFault,
  injectTransitPowerLoss,
  isTransitGatePhase,
  isTransitStructureKind,
  recoverTransitGate,
  requestTransitSequence,
  stepTransitGate,
  validateTransitStructureSpec,
  type TransitGateEvent,
  type TransitGatePhase,
  type TransitGateState,
  type TransitGateStepEnv,
  type TransitPowerSupply,
  type TransitReasonCode,
  type TransitRouteDescriptor,
  type TransitShipDescriptor,
  type TransitStructureSpec,
} from "@sidereal/sim/transit-gate";
import { spatialCell, validateSpacePoint } from "@sidereal/sim/spatial-cells";
import {
  isShipOperator,
  requireShipOperator,
  type OperatorContext,
} from "./ship-operator";
import { requireGame } from "./auth";
import { isDead, isShipDestroyed, requireAlive } from "./combat-damage";
import { clearAim } from "./combat";
import { flightComputerOnline } from "./flight-computer";
import { pilotHoldsHelm } from "./pilot-intent-guard";
import { shipsActivelyDocked } from "./eva-docking";
import { isShipLockedInTransit } from "./gate-hold";
export { isShipLockedInTransit };
import { shipPrefabBinding } from "./ship-logic";
import { changeMoney, moneyOf } from "./wallet";
import { isShipClamped } from "./station-berths";
import { recordLifecycleEvent } from "./lifecycle";
import type {
  transitGateState,
  transitGateStructure,
} from "./transit-gate-tables";
import { everyShipIn, shipMotionOf, shipMotionsIn } from "./ship-motion";
import { CREDITS } from "@sidereal/content/currencies";
import { gateLook, type GateLook } from "@sidereal/content/jump-gates";
import { SHARED_SYSTEM_MAX_TOTAL_SHIPS } from "@sidereal/content/shared-system";
import {
  gateFare,
  gateSizeAdvice,
  gateDurations,
  gateAdvice,
  gateBeside,
  gateLane,
  gateLaneOf,
  gateParts,
  gateFlightMicros,
  gatePull,
  gateThrow,
  gateWayOut,
  inGateRun,
  type GateObstacle,
} from "@sidereal/sim/jump-gate";
import { visibleShipIds } from "./shared-world-views";
import { stationKnownTo, writeStation } from "./station-plan-host";
import { updateShipWorldPose } from "./eva-docking";
export { visibleTransitGateProjection } from "./transit-gate-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type StructureRow = Infer<typeof transitGateStructure.rowType>;
type StateRow = Infer<typeof transitGateState.rowType>;

const VALID_ID_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;
const OPERATION_ID_RE = /^[A-Za-z0-9:._-]{1,96}$/;
const MAX_RECEIPTS_PER_ACTOR = 256;
export const MAX_TRANSIT_GATES_PER_TICK = 64;
const MAX_VISIBLE_TRANSIT_GATES = 64;
const MAX_ABOARD_CHARACTERS_PER_SHIP = 128;
const MAX_ACTUATOR_OUTPUTS_PER_SHIP = 256;
const DEFAULT_FALLBACK_SHIP_RADIUS_M = 12;
const MAX_PRECOMMIT_GAP_MICROS = 10_000_000n;
export const TRANSIT_EXIT_SPEED_MPS = 8;
const EPSILON = 1e-6;

const VALID_FAULT_REASON_CODES = new Set<TransitReasonCode>([
  "hardware_fault",
  "aperture_interlock_fault",
  "field_instability_fault",
  "charge_timeout",
]);

function fail(message: string): never {
  throw new SenderError(message);
}

function zero(value: number): number {
  return value === 0 ? 0 : value;
}

function normalizeAngleRad(rad: number): number {
  let wrapped = (rad + Math.PI) % (2 * Math.PI);
  if (wrapped < 0) wrapped += 2 * Math.PI;
  const result = wrapped - Math.PI;
  return result === 0 ? 0 : result;
}

function isDeploymentOperator(ctx: OperatorContext): boolean {
  return isShipOperator(ctx);
}

function actorFor(ctx: ReadContext) {
  return activeCharacterFor(ctx.db, ctx.sender);
}

function requireValidId(value: string, label: string): void {
  if (!VALID_ID_RE.test(value)) {
    fail(`${label} must be a valid non-empty identifier`);
  }
}

function requireValidOperationId(operationId: string): void {
  if (!OPERATION_ID_RE.test(operationId)) {
    fail(
      "Operation ID must be 1-96 characters of letters, digits, ':', '.', '_' or '-'",
    );
  }
}

function encodeCanonicalRequest(payload: unknown): string {
  return JSON.stringify(payload, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
}

function checkTransitReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  requestJson: string,
): { key: string; replay: boolean } {
  requireValidOperationId(operationId);
  const key = JSON.stringify([actorId, operationId]);
  const prior = ctx.db.transitGateReceipt.key.find(key);
  if (prior) {
    if (prior.requestJson !== requestJson) {
      fail("Operation ID reused with a different transit gate request");
    }
    return { key, replay: true };
  }
  return { key, replay: false };
}

function writeTransitReceipt(
  ctx: Context,
  params: {
    key: string;
    actorId: string;
    requestJson: string;
    gateId: string;
    sequenceId: bigint;
    revision: bigint;
  },
): void {
  const existing = [
    ...ctx.db.transitGateReceipt.by_actor.filter(params.actorId),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (existing.length >= MAX_RECEIPTS_PER_ACTOR) {
    ctx.db.transitGateReceipt.key.delete(existing.shift()!.key);
  }
  ctx.db.transitGateReceipt.insert({
    ...params,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

export function parseTransitStructureSpec(
  specJson: string,
): TransitStructureSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(specJson);
  } catch {
    fail("specJson must be valid JSON describing a TransitStructureSpec");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail("specJson must decode to a TransitStructureSpec object");
  }
  const spec = raw as TransitStructureSpec;
  const check = validateTransitStructureSpec(spec);
  if (!check.ok) {
    fail(`${check.code}: ${check.message}`);
  }
  if (spec.look !== undefined && !gateLook(spec.look))
    fail("Unknown look of a gate");
  return spec;
}
export const lookOf = (structure: StructureRow) =>
  gateLook(parseTransitStructureSpec(structure.specJson).look);
const durationsOf = (structure: StructureRow, look: GateLook) =>
  gateDurations(look, structure, {
    x: structure.destinationX,
    y: structure.destinationY,
  });
/** Whoever may know its solid parts may know the gate: their stage decides (#490). */
export function gateKnownTo(
  db: Pick<
    ReadContext["db"],
    "stationPlanHost" | "stationTester" | "stationFound"
  >,
  structure: StructureRow,
  look: GateLook | undefined,
  owner: Context["sender"],
): boolean {
  return (
    !look ||
    gateParts(structure.gateId, look, structure).every(({ stationId }) => {
      const host = db.stationPlanHost.stationId.find(stationId);
      return !!host && stationKnownTo(db, host, owner);
    })
  );
}

/** The gates of this system that this player may know. */
export const knownGates = (
  db: Pick<
    ReadContext["db"],
    | "transitGateStructure"
    | "stationPlanHost"
    | "stationTester"
    | "stationFound"
  >,
  systemId: string,
  owner: Context["sender"],
  /** Asked first, because the plan of a gate is long. */
  near: (at: { x: number; y: number }) => boolean = () => true,
) =>
  [...db.transitGateStructure.by_system.filter(systemId)].filter(
    (row) => near(row) && gateKnownTo(db, row, lookOf(row), owner),
  );
/** A gate that works leads from this system to another one, and this player may use it. */
export const gateLeadsOut = (
  db: Pick<
    ReadContext["db"],
    | "transitGateStructure"
    | "stationPlanHost"
    | "stationTester"
    | "stationFound"
  >,
  systemId: string,
  owner: Context["sender"],
) =>
  [...db.transitGateStructure.by_system.filter(systemId)].some(
    (row) =>
      !!row.destinationSystemId &&
      row.destinationSystemId !== systemId &&
      row.powered &&
      !row.faultCode &&
      row.lifecycle === "active" &&
      gateKnownTo(db, row, lookOf(row), owner),
  );

/** What this pilot pays for this ship. Gates without a picture are free. */
function fareOf(
  ctx: Context,
  structure: StructureRow,
  shipId: string,
  pilotId: string,
) {
  const look = lookOf(structure),
    sizeClass = look && shipPrefabBinding(ctx.db, shipId)?.doc.sizeClass;
  return sizeClass
    ? gateFare(
        look.fares,
        sizeClass,
        structure.systemId,
        Number(moneyOf(ctx.db, pilotId, CREDITS).balance),
      )
    : { fare: 0, short: 0 };
}

/** Why the ship cannot go now, apart from its place before the gate. */
export function shipHeldBack(
  ctx: Context,
  shipId: string,
  {
    systemId,
    destinationSystemId,
  }: Pick<StructureRow, "systemId" | "destinationSystemId">,
): string | undefined {
  const { db } = ctx;
  if (destinationSystemId !== systemId) {
    let ships = 0;
    for (const _ of everyShipIn(db, destinationSystemId)) ships++;
    for (const state of db.transitGateState?.iter() ?? [])
      if (
        isActiveSequencePhase(state.phase) &&
        state.destinationSystemId === destinationSystemId &&
        state.activeShipId &&
        state.activeShipId !== shipId
      )
        ships++;
    for (const drive of db.shipJumpDrive?.iter() ?? [])
      if (
        (drive.phase === "charging" ||
          drive.phase === "opening" ||
          drive.phase === "transit" ||
          drive.phase === "exit") &&
        drive.targetSystemId === destinationSystemId &&
        drive.shipId !== shipId
      )
        ships++;
    if (ships >= SHARED_SYSTEM_MAX_TOTAL_SHIPS)
      return "There is no room for another ship on the other side. Try again later";
    // Their ship is their way off the station.
    for (const { characterId, ...at } of db.worldAdmission.by_system.filter(
      systemId,
    ))
      if (
        at.shipId === shipId &&
        db.stationVisit?.characterId.find(characterId)
      )
        return "Somebody of your crew is on a station. Wait until they are back aboard";
  }
  if (db.shipTransit?.shipId.find(shipId)?.reason === "")
    return "Leave supercruise first";
  for (const actor of db.character.by_ship.filter(shipId))
    if (db.evaBody?.characterId.find(actor.id))
      return "Somebody of your crew is outside. Wait until they are back aboard";
  for (const _ of db.evaBody?.by_anchor.filter(shipId) ?? [])
    return "Somebody stands on your hull. Wait until they are gone";
  return undefined;
}

function gateSizeProblem(
  ctx: Context,
  shipId: string,
  structure: StructureRow,
  look: GateLook,
) {
  const size = shipPrefabBinding(ctx.db, shipId)?.doc.sizeClass;
  return size
    ? gateSizeAdvice(look, size, wayOutOf(ctx, structure).look)
    : "Cannot check ship size for this gate";
}

/** Another ship between this one and the light. */
function runBlocked(
  { db }: Context,
  structure: StructureRow,
  look: GateLook,
  motion: { shipId: string; x: number; y: number },
): boolean {
  for (const other of shipMotionsIn(db, structure.systemId))
    if (
      other.shipId !== motion.shipId &&
      inGateRun(
        structure,
        look,
        motion,
        other,
        shipPrefabBinding(db, other.shipId)?.eva.radiusM ??
          DEFAULT_FALLBACK_SHIP_RADIUS_M,
      )
    )
      return true;
  return false;
}

/** Where ships of this gate come out: at the front of the other one. A route without a gate at its end has
 * a place of its own. */
function wayOutOf({ db }: Pick<Context, "db">, structure: StructureRow) {
  const out = db.transitGateStructure.gateId.find(structure.destinationGateId);
  return out
    ? { gate: out, look: lookOf(out), pose: gateWayOut(out) }
    : {
        gate: undefined,
        look: undefined,
        pose: {
          x: structure.destinationX,
          y: structure.destinationY,
          heading: structure.destinationHeading,
        },
      };
}
/** Somebody goes in at the other gate, or is about to come out of it. */
function otherGateBusy({ db }: Context, structure: StructureRow): boolean {
  const { destinationGateId: out } = structure;
  for (const state of db.transitGateState.iter())
    if (
      state.gateId !== structure.gateId &&
      isActiveSequencePhase(state.phase) &&
      (state.gateId === out || state.destinationGateId === out)
    )
      return true;
  return false;
}

const hulls = new WeakMap<object, { width: number; length: number }>();
/** Half of the width and of the length of a ship, with its engines. */
function hullOf(db: Context["db"], shipId: string) {
  const eva = shipPrefabBinding(db, shipId)?.eva;
  if (!eva?.hull.length) return;
  let half = hulls.get(eva);
  if (!half) {
    half = { width: 0, length: 0 };
    for (const { outline } of eva.hull)
      for (const [x, y] of outline.outer) {
        half.width = Math.max(half.width, Math.abs(x));
        half.length = Math.max(half.length, Math.abs(y));
      }
    for (const { at, lengthM } of eva.engines ?? [])
      half.length = Math.max(half.length, Math.abs(at[1]) + lengthM);
    hulls.set(eva, half);
  }
  return half;
}
const NO_HULL = {
  width: DEFAULT_FALLBACK_SHIP_RADIUS_M,
  length: DEFAULT_FALLBACK_SHIP_RADIUS_M,
};
/** Other ships and people outside, in the system of this gate. */
function standingAt(
  { db }: Context,
  systemId: string,
  shipId: string,
): GateObstacle[] {
  const all: GateObstacle[] = [];
  for (const { shipId: id, x, y, heading } of shipMotionsIn(db, systemId))
    if (id !== shipId) {
      const hull = hullOf(db, id),
        radiusM = Math.hypot((hull ?? NO_HULL).width, (hull ?? NO_HULL).length);
      all.push({ x, y, heading, radiusM, hull });
    }
  for (const { x, y, systemId: at } of db.evaBody?.iter() ?? [])
    if (at === systemId) all.push({ x, y, heading: 0, radiusM: 1 });
  return all;
}
/** The way out for this ship. Without `lane` somebody is in the way. */
function laneOut(ctx: Context, structure: StructureRow, shipId: string) {
  const { gate, look } = wayOutOf(ctx, structure);
  if (!gate || !look) return;
  const ship = hullOf(ctx.db, shipId) ?? NO_HULL,
    others = standingAt(ctx, gate.systemId, shipId);
  return { gate, look, ship, others, lane: gateLane(gate, look, ship, others) };
}
const wayOutFree = (ctx: Context, structure: StructureRow, shipId: string) => {
  if (otherGateBusy(ctx, structure)) return false;
  const out = laneOut(ctx, structure, shipId);
  return !out || out.lane !== undefined;
};
/** Where the ship comes out now, for the rest of the way out: its own lane, the other one, or a free place
 * beside the way. */
function arrivalPose(
  ctx: Context,
  structure: StructureRow,
  shipId: string,
  sequence: bigint,
  /** Without the way from the light: a gate that broke down lets go of the ship there. */
  settled: boolean,
) {
  const out = laneOut(ctx, structure, shipId);
  if (!out) return wayOutOf(ctx, structure).pose;
  const { gate, look, ship, others, lane } = out;
  if (look.light.kind === "storm") {
    const at = wildArrival(ctx.db, shipId, sequence, gate);
    if (at) return { ...at, heading: gateWayOut(gate).heading };
  }
  return lane === undefined
    ? gateBeside(gate, look, ship, others)
    : gateThrow(gate, look, settled ? Infinity : 0, lane);
}

/** The gate has the ship: into the light, and out of the other one. */
function moveShipThroughGate(
  ctx: Context,
  structure: StructureRow,
  look: GateLook,
  state: { phase: string; phaseStartedAtMicros: bigint },
  shipId: string,
): void {
  const motion = shipMotionOf(ctx.db, shipId);
  if (!motion) return;
  const t =
    Number(ctx.timestamp.microsSinceUnixEpoch - state.phaseStartedAtMicros) /
    1e6;
  if (state.phase === "transit")
    updateShipWorldPose(ctx, motion, {
      ...gatePull(structure, look, motion, t),
      omega: 0,
    });
  else throwShip(ctx, structure, motion, t);
}
/** On the way out of the light. A ship that was put beside the way stays there. */
function throwShip(
  ctx: Context,
  structure: StructureRow,
  motion: Parameters<typeof updateShipWorldPose>[1],
  t: number,
  /** The gate lets go: 1 or -1, the side that a rough one throws the ship to. */
  letGo = 0,
) {
  const { gate, look } = wayOutOf(ctx, structure),
    lane = gate && look && gateLaneOf(gate, look, motion);
  // A scattered ship behind the gate can line up with a lane by chance.
  if (
    lane === undefined ||
    Math.hypot(motion.x - gate!.x, motion.y - gate!.y) > look!.reachM
  ) {
    // Thrown far out: it stays where it is, but a rough gate still lets go of it askew.
    if (letGo && look?.rough)
      updateShipWorldPose(ctx, motion, {
        ...{ x: motion.x, y: motion.y, heading: motion.heading },
        vx: motion.vx + Math.cos(motion.heading) * letGo * look.rough.asideMs,
        vy: motion.vy + Math.sin(motion.heading) * letGo * look.rough.asideMs,
        omega: letGo * look.rough.spin,
      });
    return;
  }
  const pose = gateThrow(gate!, look!, t, lane),
    aside = letGo * (look!.rough?.asideMs ?? 0);
  updateShipWorldPose(ctx, motion, {
    ...pose,
    vx: pose.vx + Math.cos(pose.heading) * aside,
    vy: pose.vy + Math.sin(pose.heading) * aside,
    omega: letGo * (look!.rough?.spin ?? 0),
  });
}

export function deriveTransitEnergyRequiredMJ(
  spec: TransitStructureSpec,
): number {
  const minPower =
    spec.minOperatingPowerMW ??
    TRANSIT_STRUCTURE_LIMITS.defaultMinOperatingPowerMW;
  return Math.min(
    TRANSIT_STRUCTURE_LIMITS.maxEnergyRequiredMJ,
    Math.max(10, minPower * 4),
  );
}

function isActiveSequencePhase(phase: string): boolean {
  return (
    phase === "alignment" ||
    phase === "charging" ||
    phase === "opening" ||
    phase === "transit" ||
    phase === "exit"
  );
}

/** A ship is on its way into this gate, or out of it. */
export const gateIsBusy = (
  db: Pick<Context["db"], "transitGateState">,
  gateId: string,
) =>
  [...db.transitGateState.iter()].some(
    (state) =>
      isActiveSequencePhase(state.phase) &&
      (state.gateId === gateId || state.destinationGateId === gateId),
  );
/** The state of a gate that nobody has used yet. */
export const newGateState = (
  gate: Pick<
    StructureRow,
    "gateId" | "systemId" | "kind" | "powered" | "powerAvailableMW"
  >,
  micros: bigint,
): StateRow => ({
  ...fromSimState(
    createTransitGateState(
      {
        gateId: gate.gateId,
        kind: gate.kind as TransitStructureSpec["kind"],
        originSystemId: gate.systemId,
        powerAvailableMW: gate.powered ? gate.powerAvailableMW : 0,
      },
      micros,
    ),
    gate.systemId,
    "",
  ),
  revision: 1n,
});

function isPreCommitPhase(phase: string): boolean {
  return phase === "alignment" || phase === "charging" || phase === "opening";
}

function toSimState(row: StateRow): TransitGateState {
  if (!isTransitStructureKind(row.kind)) {
    fail(`Corrupt transit gate kind on ${row.gateId}: ${row.kind}`);
  }
  if (!isTransitGatePhase(row.phase)) {
    fail(`Corrupt transit gate phase on ${row.gateId}: ${row.phase}`);
  }
  return {
    gateId: row.gateId,
    kind: row.kind,
    phase: row.phase,
    phaseStartedAtMicros: row.phaseStartedAtMicros,
    phaseDurationMicros: row.phaseDurationMicros,
    lastUpdatedAtMicros: row.lastSteppedMicros,
    sequenceId: row.sequenceId,
    activeShipId: row.activeShipId || null,
    originSystemId: row.originSystemId,
    destinationSystemId: row.destinationSystemId || null,
    destinationGateId: row.destinationGateId || null,
    energyChargedMJ: row.energyChargedMJ,
    energyRequiredMJ: row.energyRequiredMJ,
    powerAvailableMW: row.powerAvailableMW,
    reasonCode: row.reasonCode ? (row.reasonCode as TransitReasonCode) : null,
    revision: row.revision,
  };
}

function fromSimState(
  state: TransitGateState,
  systemId: string,
  activePilotCharacterId: string,
): StateRow {
  return {
    gateId: state.gateId,
    systemId,
    kind: state.kind,
    phase: state.phase,
    phaseStartedAtMicros: state.phaseStartedAtMicros,
    phaseDurationMicros: state.phaseDurationMicros,
    sequenceId: state.sequenceId,
    activeShipId: state.activeShipId ?? "",
    activePilotCharacterId: state.activeShipId ? activePilotCharacterId : "",
    originSystemId: state.originSystemId,
    destinationSystemId: state.destinationSystemId ?? "",
    destinationGateId: state.destinationGateId ?? "",
    energyChargedMJ: state.energyChargedMJ,
    energyRequiredMJ: state.energyRequiredMJ,
    powerAvailableMW: state.powerAvailableMW,
    reasonCode: state.reasonCode ?? "",
    lastSteppedMicros: state.lastUpdatedAtMicros,
    revision: state.revision,
  };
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

/** True when `shipId` has an active `"docked"` collar link or is held at a station berth. */
export function isShipActivelyDocked(
  db: Pick<Context["db"], "shipDockingLink" | "stationBerthClaim">,
  shipId: string,
): boolean {
  if (isShipClamped(db, shipId)) return true;
  if (!db.shipDockingLink) return false;
  for (const link of db.shipDockingLink.by_ship_a.filter(shipId)) {
    if (
      link.state === "docked" &&
      shipsActivelyDocked(db, shipId, link.shipBId)
    ) {
      return true;
    }
  }
  for (const link of db.shipDockingLink.by_ship_b.filter(shipId)) {
    if (
      link.state === "docked" &&
      shipsActivelyDocked(db, shipId, link.shipAId)
    ) {
      return true;
    }
  }
  return false;
}

function isDestinationReady(
  db: Pick<
    Context["db"],
    "worldSystem" | "transitGateStructure" | "transitGateState"
  >,
  destinationSystemId: string,
  destinationGateId: string,
): boolean {
  if (!db.worldSystem.id.find(destinationSystemId)) return false;
  const destGate = db.transitGateStructure.gateId.find(destinationGateId);
  if (!destGate) {
    // Destination gate ID may represent a one-way exit beacon in an existing system.
    return true;
  }
  if (
    destGate.systemId !== destinationSystemId ||
    destGate.lifecycle !== "active" ||
    !destGate.powered ||
    destGate.faultCode !== ""
  ) {
    return false;
  }
  const destState = db.transitGateState.gateId.find(destinationGateId);
  if (
    destState &&
    (destState.phase === "fault" || destState.phase === "power_loss")
  ) {
    return false;
  }
  return true;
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
    if (ctx.db.combatAim) {
      clearAim(ctx, characterId);
    }
  }

  if (ctx.db.actuatorOutput?.by_ship && shipId) {
    let count = 0;
    const toDelete: string[] = [];
    for (const out of ctx.db.actuatorOutput.by_ship.filter(shipId)) {
      if (++count > MAX_ACTUATOR_OUTPUTS_PER_SHIP) break;
      toDelete.push(out.id);
    }
    for (const id of toDelete) {
      ctx.db.actuatorOutput.id.delete(id);
    }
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

function collectAboardCharacterIds(ctx: Context, shipId: string): string[] {
  const ids = new Set<string>();
  if (ctx.db.constructionLocation?.by_instance) {
    for (const loc of ctx.db.constructionLocation.by_instance.filter(shipId)) {
      if (ids.size >= MAX_ABOARD_CHARACTERS_PER_SHIP) break;
      if (ctx.db.evaBody?.characterId?.find(loc.characterId)) continue;
      if (ctx.db.stationVisitorAdmission?.characterId?.find(loc.characterId)) {
        continue;
      }
      ids.add(loc.characterId);
    }
  }
  if (ctx.db.character?.by_ship) {
    for (const actor of ctx.db.character.by_ship.filter(shipId)) {
      if (ids.size >= MAX_ABOARD_CHARACTERS_PER_SHIP) break;
      if (ids.has(actor.id)) continue;
      if (ctx.db.evaBody?.characterId?.find(actor.id)) continue;
      if (ctx.db.stationVisitorAdmission?.characterId?.find(actor.id)) continue;
      const loc = ctx.db.constructionLocation?.characterId?.find(actor.id);
      if (loc && loc.instanceId !== shipId) continue;
      ids.add(actor.id);
    }
  }
  return [...ids];
}

function pilotStillAtHelm(
  ctx: Context,
  pilotCharacterId: string,
  shipId: string,
): boolean {
  if (!flightComputerOnline(ctx, shipId)) return false;
  if (!pilotCharacterId) return true;
  const actor = ctx.db.character?.id?.find(pilotCharacterId);
  if (!actor?.connected || actor.shipId !== shipId) return false;
  if (isDead(ctx, pilotCharacterId)) return false;
  if (ctx.db.evaBody?.characterId?.find(pilotCharacterId)) return false;
  if (ctx.db.stationVisitorAdmission?.characterId?.find(pilotCharacterId))
    return false;
  const seat = ctx.db.station?.shipId?.find(shipId);
  return (
    !!seat?.operational &&
    seat.occupantId === pilotCharacterId &&
    mayAboard(
      { db: ctx.db, sender: actor.owner },
      actor.id,
      shipId,
      "fly",
      ctx.timestamp.microsSinceUnixEpoch,
    )
  );
}

/** Puts the ship and everybody aboard into another star system, as one step. Returns who was aboard. */
export function relocateShip(
  ctx: Context,
  shipId: string,
  systemId: string,
  at: { x: number; y: number; heading: number },
  speedMps: number,
): string[] {
  ctx.db.shipTow?.shipId.delete(shipId);
  const motion = shipMotionOf(ctx.db, shipId);
  if (motion) {
    const { x: destX, y: destY, heading: destHeading } = at;
    // Sidereal ship-local forward axis is +Y; world forward vector is (-sin(heading), cos(heading)).
    const exitVx = zero(-Math.sin(destHeading) * speedMps);
    const exitVy = zero(Math.cos(destHeading) * speedMps);
    const cell = spatialCell({ x: destX, y: destY });
    const destSystem = ctx.db.worldSystem.id.find(systemId);
    const destSystemTick = systemTick(ctx.db, destSystem);
    const nextTick =
      destSystemTick > motion.serverTick
        ? destSystemTick
        : motion.serverTick + 1n;

    saveShipMotion(ctx.db, {
      ...motion,
      systemId,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      x: destX,
      y: destY,
      vx: exitVx,
      vy: exitVy,
      heading: destHeading,
      omega: 0,
      serverTick: nextTick,
    });

    const shipRow = ctx.db.ship?.id?.find(shipId);
    if (shipRow) {
      ctx.db.ship.id.update({
        ...shipRow,
        x: destX,
        y: destY,
        vx: exitVx,
        vy: exitVy,
        heading: destHeading,
        omega: 0,
        tick: nextTick,
      });
    }
  }

  // Atomically update worldAdmission.systemId for EVERY character aboard activeShipId
  // (owner + admitted passengers) and keep constructionPassengerVisit admissionRevision aligned.
  const aboardIds = collectAboardCharacterIds(ctx, shipId);
  for (const characterId of aboardIds) {
    const adm = ctx.db.worldAdmission.characterId.find(characterId);
    if (adm) {
      const nextRevision = adm.revision + 1n;
      ctx.db.worldAdmission.characterId.update({
        ...adm,
        systemId,
        revision: nextRevision,
      });
      const visit =
        ctx.db.constructionPassengerVisit?.characterId?.find(characterId);
      if (visit && visit.shipId === shipId) {
        ctx.db.constructionPassengerVisit.characterId.update({
          ...visit,
          admissionRevision: nextRevision,
        });
      }
    }
  }
  wakeShip(ctx.db, shipId);
  return aboardIds;
}

function commitShipArrival(
  ctx: Context,
  structure: StructureRow,
  event: Extract<TransitGateEvent, { kind: "arrival_commit" }>,
  pilotCharacterId: string,
): void {
  const at = arrivalPose(
      ctx,
      structure,
      event.shipId,
      event.sequenceId,
      !!event.failsafe,
    ),
    aboardIds = relocateShip(
      ctx,
      event.shipId,
      event.destinationSystemId,
      at,
      TRANSIT_EXIT_SPEED_MPS,
    );
  clearPilotAndShipInputs(ctx, pilotCharacterId, event.shipId);

  safeRecordLifecycle(
    ctx,
    {
      objectId: event.shipId,
      objectKind: "ship",
      frameId: event.destinationSystemId,
      adoptAs: "active",
    },
    "object.updated",
    {
      causationId: `transit:arrive:${event.gateId}:${event.sequenceId}`,
      ...(pilotCharacterId ? { actorId: pilotCharacterId } : {}),
    },
    {
      event: "transit.arrival_commit",
      gateId: event.gateId,
      sequenceId: event.sequenceId.toString(),
      originSystemId: event.originSystemId,
      destinationSystemId: event.destinationSystemId,
      destinationGateId: event.destinationGateId,
      failsafe: event.failsafe,
      aboardCount: aboardIds.length,
    },
  );
}

function applyTransitEvents(
  ctx: Context,
  structure: StructureRow,
  events: readonly TransitGateEvent[],
  pilotCharacterId: string,
): void {
  for (const event of events) {
    switch (event.kind) {
      case "departure_commit": {
        const from = shipMotionOf(ctx.db, event.shipId);
        if (from)
          leaveWake(ctx, {
            shipId: event.shipId,
            pilotId: pilotCharacterId,
            from,
          });
        lockShipVelocityDuringTransit(ctx, event.shipId, pilotCharacterId);
        // Never throw inside the world step: clamp the deduction to the available balance.
        const pilot = ctx.db.character.id.find(pilotCharacterId),
          { fare, short } = pilot
            ? fareOf(ctx, structure, event.shipId, pilot.id)
            : { fare: 0, short: 0 };
        if (pilot && fare > short) {
          const avail = moneyOf(ctx.db, pilot.id, CREDITS).balance;
          const due = BigInt(Math.max(0, Math.floor(fare - short)));
          const pay = due < avail ? due : avail;
          if (pay > 0n)
            changeMoney(ctx, pilot, {
              currency: CREDITS,
              delta: -pay,
              reason: "jump-gate",
              operationId: `gate:${event.gateId}:${event.sequenceId}`,
              ref: event.shipId,
            });
        }
        safeRecordLifecycle(
          ctx,
          {
            objectId: event.shipId,
            objectKind: "ship",
            frameId: event.originSystemId,
            adoptAs: "active",
          },
          "object.updated",
          {
            causationId: `transit:depart:${event.gateId}:${event.sequenceId}`,
            ...(pilotCharacterId ? { actorId: pilotCharacterId } : {}),
          },
          {
            event: "transit.departure_commit",
            gateId: event.gateId,
            sequenceId: event.sequenceId.toString(),
            originSystemId: event.originSystemId,
            destinationSystemId: event.destinationSystemId,
            destinationGateId: event.destinationGateId,
            energyConsumedMJ: event.energyConsumedMJ,
          },
        );
        break;
      }
      case "arrival_commit": {
        commitShipArrival(ctx, structure, event, pilotCharacterId);
        break;
      }
      case "sequence_completed": {
        const motion = shipMotionOf(ctx.db, event.shipId);
        if (
          motion?.systemId === event.destinationSystemId &&
          wayOutOf(ctx, structure).look
        ) {
          throwShip(
            ctx,
            structure,
            motion,
            Infinity,
            event.sequenceId % 2n === 0n ? 1 : -1,
          );
          clearPilotAndShipInputs(ctx, pilotCharacterId, event.shipId);
        }
        safeRecordLifecycle(
          ctx,
          {
            objectId: event.shipId,
            objectKind: "ship",
            frameId: event.destinationSystemId,
            adoptAs: "active",
          },
          "object.updated",
          {
            causationId: `transit:complete:${event.gateId}:${event.sequenceId}`,
            ...(pilotCharacterId ? { actorId: pilotCharacterId } : {}),
          },
          {
            event: "transit.sequence_completed",
            gateId: event.gateId,
            sequenceId: event.sequenceId.toString(),
            originSystemId: event.originSystemId,
            destinationSystemId: event.destinationSystemId,
            destinationGateId: event.destinationGateId,
          },
        );
        break;
      }
      case "sequence_aborted": {
        if (event.shipId) {
          clearPilotAndShipInputs(ctx, pilotCharacterId, event.shipId);
        }
        safeRecordLifecycle(
          ctx,
          {
            objectId: event.shipId ?? event.gateId,
            objectKind: event.shipId ? "ship" : "station",
            frameId: structure.systemId,
            adoptAs: "active",
          },
          "object.updated",
          {
            causationId: `transit:abort:${event.gateId}:${event.sequenceId}:${event.atMicros}`,
            ...(pilotCharacterId ? { actorId: pilotCharacterId } : {}),
          },
          {
            event: "transit.sequence_aborted",
            gateId: event.gateId,
            sequenceId: event.sequenceId.toString(),
            fromPhase: event.fromPhase,
            reasonCode: event.reasonCode,
            failsafeExit: event.failsafeExit,
          },
        );
        break;
      }
      case "gate_recovered": {
        safeRecordLifecycle(
          ctx,
          {
            objectId: event.gateId,
            objectKind: "station",
            frameId: structure.systemId,
            adoptAs: "active",
          },
          "object.updated",
          {
            causationId: `transit:recover:${event.gateId}:${event.atMicros}`,
          },
          {
            event: "transit.gate_recovered",
            gateId: event.gateId,
            fromPhase: event.fromPhase,
          },
        );
        break;
      }
      default:
        break;
    }
  }
}

function buildShipDescriptor(
  ctx: Context,
  structure: StructureRow,
  shipId: string,
  motion: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    heading: number;
  },
): TransitShipDescriptor {
  const prefabRadiusM = shipPrefabBinding(ctx.db, shipId)?.eva.radiusM;
  const boundingRadiusM =
    typeof prefabRadiusM === "number" &&
    Number.isFinite(prefabRadiusM) &&
    prefabRadiusM > 0
      ? prefabRadiusM
      : DEFAULT_FALLBACK_SHIP_RADIUS_M;
  const lengthM = boundingRadiusM * 2;
  const shipRow = ctx.db.ship?.id?.find(shipId);
  const massKg =
    shipRow && Number.isFinite(shipRow.massKg) && shipRow.massKg > 0
      ? shipRow.massKg
      : undefined;

  return {
    shipId,
    boundingRadiusM,
    lengthM,
    ...(massKg !== undefined ? { massKg } : {}),
    distanceToEntryM: Math.hypot(
      motion.x - structure.x,
      motion.y - structure.y,
    ),
    headingErrorRad: normalizeAngleRad(motion.heading - structure.heading),
    relativeSpeedMps: Math.hypot(motion.vx, motion.vy),
    authorized: true,
  };
}

// ---------------------------------------------------------------------------
// Authoritative Reducers
// ---------------------------------------------------------------------------

export interface RegisterTransitGateArgs {
  operationId: string;
  gateId: string;
  systemId: string;
  name: string;
  x: number;
  y: number;
  heading: number;
  specJson: string;
  destinationSystemId: string;
  destinationGateId: string;
  destinationX: number;
  destinationY: number;
  destinationHeading: number;
  powerAvailableMW: number;
  powered: boolean;
  expectedRevision: bigint;
}

/**
 * Operator-only reducer: registers or updates a modular jump gate or linear
 * accelerator structure after validating `TransitStructureSpec` and both star
 * systems, and initializes its live state in `standby`.
 */
export function registerTransitGate(
  ctx: Context,
  args: RegisterTransitGateArgs,
): void {
  requireShipOperator(ctx);
  const actorId = `operator:${ctx.sender.toHexString()}`;
  const requestJson = encodeCanonicalRequest({
    op: "register-transit-gate-v1",
    ...args,
  });
  const receipt = checkTransitReceipt(
    ctx,
    actorId,
    args.operationId,
    requestJson,
  );
  if (receipt.replay) return;

  requireValidId(args.gateId, "gateId");
  requireValidId(args.systemId, "systemId");
  requireValidId(args.destinationSystemId, "destinationSystemId");
  requireValidId(args.destinationGateId, "destinationGateId");
  if (args.destinationGateId === args.gateId) {
    fail("destinationGateId must differ from gateId");
  }

  const trimmedName = args.name.trim();
  if (trimmedName.length < 2 || trimmedName.length > 64) {
    fail("Transit gate name must be 2-64 characters");
  }

  try {
    validateSpacePoint({ x: args.x, y: args.y });
    validateSpacePoint({ x: args.destinationX, y: args.destinationY });
  } catch (error) {
    fail(error instanceof Error ? error.message : "Invalid space coordinates");
  }
  if (
    !Number.isFinite(args.heading) ||
    !Number.isFinite(args.destinationHeading)
  ) {
    fail("Gate heading and destinationHeading must be finite numbers");
  }
  if (
    !Number.isFinite(args.powerAvailableMW) ||
    args.powerAvailableMW < 0 ||
    args.powerAvailableMW > TRANSIT_STRUCTURE_LIMITS.maxPowerMW
  ) {
    fail(
      `powerAvailableMW must be finite and in [0, ${TRANSIT_STRUCTURE_LIMITS.maxPowerMW}]`,
    );
  }

  const spec = parseTransitStructureSpec(args.specJson);

  if (!ctx.db.worldSystem.id.find(args.systemId)) {
    fail(`Unknown origin star system: ${args.systemId}`);
  }
  if (!ctx.db.worldSystem.id.find(args.destinationSystemId)) {
    fail(`Unknown destination star system: ${args.destinationSystemId}`);
  }

  // One front: whoever comes out of the other gate flies away from the side where ships go in there.
  const other = ctx.db.transitGateStructure.gateId.find(args.destinationGateId),
    out = other && gateWayOut(other);
  if (
    other &&
    out &&
    (other.systemId !== args.destinationSystemId ||
      Math.hypot(out.x - args.destinationX, out.y - args.destinationY) > 1 ||
      Math.abs(normalizeAngleRad(out.heading - args.destinationHeading)) > 0.01)
  )
    fail(
      `Ships come out at the front of ${args.destinationGateId}: destination ${other.systemId}, ${out.x}, ${out.y}, heading ${out.heading}`,
    );

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const existing = ctx.db.transitGateStructure.gateId.find(args.gateId);
  // The gates that lead here know where their ships come out, also after this one was turned.
  const tellOthers = () => {
    const front = gateWayOut(args);
    for (const row of [...ctx.db.transitGateStructure.iter()])
      if (
        row.destinationGateId === args.gateId &&
        (row.destinationSystemId !== args.systemId ||
          row.destinationX !== front.x ||
          row.destinationY !== front.y ||
          row.destinationHeading !== front.heading)
      )
        ctx.db.transitGateStructure.gateId.update({
          ...row,
          destinationSystemId: args.systemId,
          destinationX: front.x,
          destinationY: front.y,
          destinationHeading: front.heading,
          revision: row.revision + 1n,
          updatedMicros: now,
        });
  };
  for (const state of ctx.db.transitGateState.iter())
    if (
      state.destinationGateId === args.gateId &&
      isActiveSequencePhase(state.phase)
    )
      fail("A ship is on its way to this gate. Wait until it is out");
  // Its solid parts stand where the gate is. New ones are for testers until somebody shows them.
  const look = gateLook(spec.look);
  const placeParts = () => {
    for (const part of look ? gateParts(args.gateId, look, args) : [])
      writeStation(ctx, {
        ...part,
        systemId: args.systemId,
        name: trimmedName,
        factionId: spec.factionPaletteId,
        stage:
          ctx.db.stationPlanHost.stationId.find(part.stationId)?.stage ??
          "testers",
      });
  };
  const effectivePowerMW = args.powered ? args.powerAvailableMW : 0;

  if (!existing) {
    if (args.expectedRevision !== 0n) {
      fail(
        "Revision conflict: expectedRevision must be 0 when creating a gate",
      );
    }
    const structureRow: StructureRow = {
      gateId: args.gateId,
      systemId: args.systemId,
      kind: spec.kind,
      name: trimmedName,
      factionPaletteId: spec.factionPaletteId,
      x: args.x,
      y: args.y,
      heading: args.heading,
      specJson: JSON.stringify(spec),
      destinationSystemId: args.destinationSystemId,
      destinationGateId: args.destinationGateId,
      destinationX: args.destinationX,
      destinationY: args.destinationY,
      destinationHeading: args.destinationHeading,
      powerAvailableMW: args.powerAvailableMW,
      powered: args.powered,
      faultCode: "",
      lifecycle: "active",
      revision: 1n,
      createdMicros: now,
      updatedMicros: now,
    };
    ctx.db.transitGateStructure.insert(structureRow);
    placeParts();
    tellOthers();

    const initialSim = createTransitGateState(
      {
        gateId: args.gateId,
        kind: spec.kind,
        originSystemId: args.systemId,
        powerAvailableMW: effectivePowerMW,
      },
      now,
    );
    const initialStateRow: StateRow = {
      ...fromSimState(initialSim, args.systemId, ""),
      revision: 1n,
    };
    ctx.db.transitGateState.insert(initialStateRow);

    writeTransitReceipt(ctx, {
      key: receipt.key,
      actorId,
      requestJson,
      gateId: args.gateId,
      sequenceId: 0n,
      revision: 1n,
    });
    safeRecordLifecycle(
      ctx,
      {
        objectId: args.gateId,
        objectKind: "station",
        frameId: args.systemId,
      },
      "object.created",
      { causationId: `transit:register:${args.operationId}` },
      {
        event: "transit.gate_registered",
        kind: spec.kind,
        systemId: args.systemId,
        destinationSystemId: args.destinationSystemId,
      },
    );
    return;
  }

  if (existing.revision !== args.expectedRevision) {
    fail("Revision conflict: reload the current transit gate structure");
  }
  const existingState = ctx.db.transitGateState.gateId.find(args.gateId);
  if (existingState && isActiveSequencePhase(existingState.phase)) {
    fail("Cannot reconfigure transit gate while a transit sequence is active");
  }

  const nextStructureRevision = existing.revision + 1n;
  placeParts();
  ctx.db.transitGateStructure.gateId.update({
    ...existing,
    systemId: args.systemId,
    kind: spec.kind,
    name: trimmedName,
    factionPaletteId: spec.factionPaletteId,
    x: args.x,
    y: args.y,
    heading: args.heading,
    specJson: JSON.stringify(spec),
    destinationSystemId: args.destinationSystemId,
    destinationGateId: args.destinationGateId,
    destinationX: args.destinationX,
    destinationY: args.destinationY,
    destinationHeading: args.destinationHeading,
    powerAvailableMW: args.powerAvailableMW,
    powered: args.powered,
    revision: nextStructureRevision,
    updatedMicros: now,
  });
  tellOthers();

  let nextStateRevision = nextStructureRevision;
  if (existingState) {
    nextStateRevision = existingState.revision + 1n;
    ctx.db.transitGateState.gateId.update({
      ...existingState,
      systemId: args.systemId,
      originSystemId: args.systemId,
      kind: spec.kind,
      powerAvailableMW: effectivePowerMW,
      lastSteppedMicros: now,
      revision: nextStateRevision,
    });
  } else {
    const freshSim = createTransitGateState(
      {
        gateId: args.gateId,
        kind: spec.kind,
        originSystemId: args.systemId,
        powerAvailableMW: effectivePowerMW,
      },
      now,
    );
    ctx.db.transitGateState.insert({
      ...fromSimState(freshSim, args.systemId, ""),
      revision: nextStructureRevision,
    });
  }

  writeTransitReceipt(ctx, {
    key: receipt.key,
    actorId,
    requestJson,
    gateId: args.gateId,
    sequenceId: existingState?.sequenceId ?? 0n,
    revision: nextStateRevision,
  });
  safeRecordLifecycle(
    ctx,
    {
      objectId: args.gateId,
      objectKind: "station",
      frameId: args.systemId,
      adoptAs: "active",
    },
    "object.updated",
    { causationId: `transit:register:${args.operationId}` },
    {
      event: "transit.gate_updated",
      kind: spec.kind,
      systemId: args.systemId,
      destinationSystemId: args.destinationSystemId,
    },
  );
}

export interface SetTransitGateServiceArgs {
  operationId: string;
  gateId: string;
  /** "power_loss" | "restore_power" | "inject_fault" | "recover" | "set_lifecycle" */
  action: string;
  powerAvailableMW: number;
  faultCode: string;
  lifecycle: string;
  expectedRevision: bigint;
}

/**
 * Operator-only reducer: injects/restores power loss, injects hardware/field
 * faults (including fail-safe mid-transit arrival commit), triggers recovery
 * into `cooldown -> standby`, or updates route lifecycle, preserving CAS
 * `expectedRevision` and idempotent `operationId`.
 */
export function setTransitGateService(
  ctx: Context,
  args: SetTransitGateServiceArgs,
): void {
  requireShipOperator(ctx);
  const actorId = `operator:${ctx.sender.toHexString()}`;
  const requestJson = encodeCanonicalRequest({
    op: "set-transit-gate-service-v1",
    ...args,
  });
  const receipt = checkTransitReceipt(
    ctx,
    actorId,
    args.operationId,
    requestJson,
  );
  if (receipt.replay) return;

  const structure = ctx.db.transitGateStructure.gateId.find(args.gateId);
  const stateRow = ctx.db.transitGateState.gateId.find(args.gateId);
  if (!structure || !stateRow) {
    fail(`Transit gate not found: ${args.gateId}`);
  }
  if (stateRow.revision !== args.expectedRevision) {
    fail("Revision conflict: reload the current transit gate state");
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const simState = toSimState(stateRow);
  const priorPilotId = stateRow.activePilotCharacterId;

  if (args.action === "power_loss") {
    const stepped = injectTransitPowerLoss(simState, now);
    applyTransitEvents(ctx, structure, stepped.events, priorPilotId);

    const nextRevision =
      stepped.state.revision > stateRow.revision
        ? stepped.state.revision
        : stateRow.revision + 1n;
    const nextStateRow: StateRow = {
      ...fromSimState(stepped.state, structure.systemId, ""),
      revision: nextRevision,
    };
    ctx.db.transitGateStructure.gateId.update({
      ...structure,
      powered: false,
      powerAvailableMW: 0,
      revision: structure.revision + 1n,
      updatedMicros: now,
    });
    ctx.db.transitGateState.gateId.update(nextStateRow);
    writeTransitReceipt(ctx, {
      key: receipt.key,
      actorId,
      requestJson,
      gateId: structure.gateId,
      sequenceId: nextStateRow.sequenceId,
      revision: nextStateRow.revision,
    });
    return;
  }

  if (args.action === "restore_power") {
    if (
      !Number.isFinite(args.powerAvailableMW) ||
      args.powerAvailableMW <= 0 ||
      args.powerAvailableMW > TRANSIT_STRUCTURE_LIMITS.maxPowerMW
    ) {
      fail(
        `powerAvailableMW must be finite and in (0, ${TRANSIT_STRUCTURE_LIMITS.maxPowerMW}]`,
      );
    }
    const nextRevision = stateRow.revision + 1n;
    ctx.db.transitGateStructure.gateId.update({
      ...structure,
      powered: true,
      powerAvailableMW: args.powerAvailableMW,
      revision: structure.revision + 1n,
      updatedMicros: now,
    });
    ctx.db.transitGateState.gateId.update({
      ...stateRow,
      powerAvailableMW: args.powerAvailableMW,
      lastSteppedMicros: now,
      revision: nextRevision,
    });
    writeTransitReceipt(ctx, {
      key: receipt.key,
      actorId,
      requestJson,
      gateId: structure.gateId,
      sequenceId: stateRow.sequenceId,
      revision: nextRevision,
    });
    return;
  }

  if (args.action === "inject_fault") {
    const faultCode: TransitReasonCode = args.faultCode
      ? (args.faultCode as TransitReasonCode)
      : "hardware_fault";
    if (!VALID_FAULT_REASON_CODES.has(faultCode)) {
      fail(`Unsupported transit fault code: ${args.faultCode}`);
    }
    const stepped = injectTransitFault(simState, now, faultCode);
    applyTransitEvents(ctx, structure, stepped.events, priorPilotId);

    const nextRevision =
      stepped.state.revision > stateRow.revision
        ? stepped.state.revision
        : stateRow.revision + 1n;
    const nextStateRow: StateRow = {
      ...fromSimState(stepped.state, structure.systemId, ""),
      revision: nextRevision,
    };
    ctx.db.transitGateStructure.gateId.update({
      ...structure,
      faultCode,
      revision: structure.revision + 1n,
      updatedMicros: now,
    });
    ctx.db.transitGateState.gateId.update(nextStateRow);
    writeTransitReceipt(ctx, {
      key: receipt.key,
      actorId,
      requestJson,
      gateId: structure.gateId,
      sequenceId: nextStateRow.sequenceId,
      revision: nextStateRow.revision,
    });
    return;
  }

  if (args.action === "recover") {
    const requestedPower =
      Number.isFinite(args.powerAvailableMW) && args.powerAvailableMW > 0
        ? args.powerAvailableMW
        : structure.powerAvailableMW;
    if (
      !Number.isFinite(requestedPower) ||
      requestedPower < 0 ||
      requestedPower > TRANSIT_STRUCTURE_LIMITS.maxPowerMW
    ) {
      fail("Invalid recovery powerAvailableMW");
    }
    const powerOnline = requestedPower > 0;
    const recovered = recoverTransitGate(simState, now, {
      powerOnline,
      powerAvailableMW: requestedPower,
    });
    if (!recovered.ok) {
      fail(`${recovered.reasonCode}: ${recovered.message}`);
    }
    applyTransitEvents(ctx, structure, recovered.events, "");

    const nextStateRow = fromSimState(recovered.state, structure.systemId, "");
    ctx.db.transitGateStructure.gateId.update({
      ...structure,
      powered: powerOnline,
      powerAvailableMW: requestedPower,
      faultCode: "",
      revision: structure.revision + 1n,
      updatedMicros: now,
    });
    ctx.db.transitGateState.gateId.update(nextStateRow);
    writeTransitReceipt(ctx, {
      key: receipt.key,
      actorId,
      requestJson,
      gateId: structure.gateId,
      sequenceId: nextStateRow.sequenceId,
      revision: nextStateRow.revision,
    });
    return;
  }

  if (args.action === "set_lifecycle") {
    if (args.lifecycle !== "active" && args.lifecycle !== "disabled") {
      fail("Transit gate lifecycle must be 'active' or 'disabled'");
    }
    if (
      args.lifecycle === "active" &&
      (!ctx.db.worldSystem.id.find(structure.systemId) ||
        !ctx.db.worldSystem.id.find(structure.destinationSystemId))
    ) {
      fail(
        "Cannot activate transit gate while origin or destination system is closed",
      );
    }
    const nextRevision = stateRow.revision + 1n;
    ctx.db.transitGateStructure.gateId.update({
      ...structure,
      lifecycle: args.lifecycle,
      revision: structure.revision + 1n,
      updatedMicros: now,
    });
    ctx.db.transitGateState.gateId.update({
      ...stateRow,
      lastSteppedMicros: now,
      revision: nextRevision,
    });
    writeTransitReceipt(ctx, {
      key: receipt.key,
      actorId,
      requestJson,
      gateId: structure.gateId,
      sequenceId: stateRow.sequenceId,
      revision: nextRevision,
    });
    return;
  }

  fail(`Unsupported transit gate service action: ${args.action}`);
}

export interface RequestShipTransitArgs {
  operationId: string;
  gateId: string;
  shipId: string;
}

/**
 * Admitted alive active pilot reducer: requests a transit sequence for `shipId`
 * through `gateId`. Computes ship radius, distance, alignment, and speed
 * strictly server-side; rejects non-pilot owners and docked ships; commits
 * either `"alignment"` or `"denied"` cleanly with idempotent receipt.
 */
export function requestShipTransit(
  ctx: Context,
  args: RequestShipTransitArgs,
): void {
  requireGame(ctx);
  requireAlive(ctx);
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) {
    fail("Connected character required for ship transit");
  }

  const requestJson = encodeCanonicalRequest({
    op: "request-ship-transit-v1",
    gateId: args.gateId,
    shipId: args.shipId,
  });
  const receipt = checkTransitReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
  );
  if (receipt.replay) return;

  // Ship ownership grants NO piloting; an occupied operational control station is mandatory.
  if (!pilotHoldsHelm(ctx, actor.id, args.shipId, true)) {
    fail("Active occupied control station required to initiate ship transit");
  }
  requireMovable(ctx.db, args.shipId);

  const admission = ctx.db.worldAdmission.characterId.find(actor.id);
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    admission.shipId !== args.shipId
  ) {
    fail("Admitted star system presence aboard ship required for transit");
  }

  const structure = ctx.db.transitGateStructure.gateId.find(args.gateId);
  const stateRow = ctx.db.transitGateState.gateId.find(args.gateId);
  const look = structure && lookOf(structure);
  // The same words for a gate that nobody has found yet, wherever it is (#1786).
  if (
    !structure ||
    !stateRow ||
    (look && !gateKnownTo(ctx.db, structure, look, ctx.sender))
  ) {
    fail(`Transit gate not found: ${args.gateId}`);
  }
  if (admission.systemId !== structure.systemId) {
    fail("Ship must be in the transit gate's star system");
  }

  const motion = shipMotionOf(ctx.db, args.shipId);
  if (!motion || motion.systemId !== structure.systemId) {
    fail("Ship world motion in the transit gate's star system is required");
  }

  if (isShipActivelyDocked(ctx.db, args.shipId)) {
    fail("Undock ship before initiating transit");
  }
  const ownDrive = ctx.db.shipJumpDrive?.shipId?.find(args.shipId);
  if (
    ownDrive &&
    (ownDrive.phase === "charging" ||
      ownDrive.phase === "opening" ||
      ownDrive.phase === "transit" ||
      ownDrive.phase === "exit")
  ) {
    fail("The ship's jump drive is already running");
  }
  if (look) {
    const wrong =
      shipHeldBack(ctx, args.shipId, structure) ??
      gateSizeProblem(ctx, args.shipId, structure, look) ??
      gateAdvice(structure, look, motion) ??
      (runBlocked(ctx, structure, look, motion)
        ? "Another ship is in front of the light. Wait until it is away"
        : undefined) ??
      (otherGateBusy(ctx, structure)
        ? "The way out is not free. Wait a moment"
        : undefined);
    if (wrong) fail(wrong);
    const { short } = fareOf(ctx, structure, args.shipId, actor.id);
    if (short) fail(`You need ${short} more credits for this gate`);
  }

  // Prevent starting a second sequence for a ship already bound to any active gate.
  for (const active of ctx.db.transitGateState.by_active_ship.filter(
    args.shipId,
  )) {
    if (isActiveSequencePhase(active.phase)) {
      fail("Ship is already bound to an active transit sequence");
    }
  }

  const spec = parseTransitStructureSpec(structure.specJson);
  const shipDesc = buildShipDescriptor(ctx, structure, args.shipId, motion);
  const route: TransitRouteDescriptor = {
    originSystemId: structure.systemId,
    destinationSystemId: structure.destinationSystemId,
    destinationGateId: structure.destinationGateId,
    routeOpen: structure.lifecycle === "active",
    destinationReady: isDestinationReady(
      ctx.db,
      structure.destinationSystemId,
      structure.destinationGateId,
    ),
    energyRequiredMJ: deriveTransitEnergyRequiredMJ(spec),
  };
  const power: TransitPowerSupply = {
    online: structure.powered && structure.faultCode === "",
    powerAvailableMW: structure.powered ? structure.powerAvailableMW : 0,
  };

  const durations = look && durationsOf(structure, look);

  // Explicit pure eligibility check + state-machine initiation.
  evaluateShipTransitEligibility(spec, route, shipDesc, power);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const simState = toSimState(stateRow);
  const result = requestTransitSequence(
    simState,
    {
      spec,
      route,
      ship: shipDesc,
      power,
      ...(durations && { durations }),
    },
    now,
  );

  // If the gate refused without state mutation (busy/cooldown/fault/power_loss),
  // reject cleanly so the active or latched gate state is untouched.
  if (!result.accepted && result.state === simState) {
    fail(`${result.reasonCode}: ${result.message}`);
  }

  const nextStateRow = fromSimState(
    result.state,
    structure.systemId,
    result.accepted ? actor.id : "",
  );
  ctx.db.transitGateState.gateId.update(nextStateRow);

  writeTransitReceipt(ctx, {
    key: receipt.key,
    actorId: actor.id,
    requestJson,
    gateId: structure.gateId,
    sequenceId: nextStateRow.sequenceId,
    revision: nextStateRow.revision,
  });

  safeRecordLifecycle(
    ctx,
    {
      objectId: structure.gateId,
      objectKind: "station",
      frameId: structure.systemId,
      adoptAs: "active",
    },
    "object.updated",
    {
      causationId: `transit:request:${args.operationId}`,
      actorId: actor.id,
    },
    result.accepted
      ? {
          event: "transit.sequence_initiated",
          gateId: structure.gateId,
          shipId: args.shipId,
          sequenceId: nextStateRow.sequenceId.toString(),
        }
      : {
          event: "transit.sequence_denied",
          gateId: structure.gateId,
          shipId: args.shipId,
          reasonCode: result.reasonCode ?? "denied",
        },
  );
}

export interface CancelShipTransitArgs {
  operationId: string;
  gateId: string;
}

/**
 * Active pilot of `activeShipId` or deployment operator reducer: cancels a
 * pre-commit transit sequence safely, clears stale helm inputs, and refuses
 * cancellation past the point of no return (`transit` / `exit`).
 */
export function cancelShipTransit(
  ctx: Context,
  args: CancelShipTransitArgs,
): void {
  const operator = isDeploymentOperator(ctx);
  let actorId: string;
  let callingCharacterId = "";

  if (operator) {
    actorId = `operator:${ctx.sender.toHexString()}`;
  } else {
    requireGame(ctx);
    requireAlive(ctx);
    const actor = actorFor(ctx);
    if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) {
      fail("Connected pilot or deployment operator required");
    }
    actorId = actor.id;
    callingCharacterId = actor.id;
  }

  const requestJson = encodeCanonicalRequest({
    op: "cancel-ship-transit-v1",
    gateId: args.gateId,
  });
  const receipt = checkTransitReceipt(
    ctx,
    actorId,
    args.operationId,
    requestJson,
  );
  if (receipt.replay) return;

  const structure = ctx.db.transitGateStructure.gateId.find(args.gateId);
  const stateRow = ctx.db.transitGateState.gateId.find(args.gateId);
  if (
    !structure ||
    !stateRow ||
    (!operator &&
      !gateKnownTo(ctx.db, structure, lookOf(structure), ctx.sender))
  ) {
    fail(`Transit gate not found: ${args.gateId}`);
  }

  if (!operator) {
    if (
      !stateRow.activeShipId ||
      !pilotHoldsHelm(ctx, callingCharacterId, stateRow.activeShipId)
    ) {
      fail(
        "Active pilot of the transiting ship or deployment operator required",
      );
    }
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const priorShipId = stateRow.activeShipId;
  const priorPilotId = stateRow.activePilotCharacterId;
  const result = cancelTransitSequence(
    toSimState(stateRow),
    now,
    "cancelled_by_request",
  );
  if (!result.ok) {
    fail(`${result.reasonCode}: ${result.message}`);
  }

  const nextStateRow = fromSimState(result.state, structure.systemId, "");
  ctx.db.transitGateState.gateId.update(nextStateRow);

  if (priorShipId) {
    clearPilotAndShipInputs(
      ctx,
      priorPilotId || callingCharacterId,
      priorShipId,
    );
  }
  applyTransitEvents(
    ctx,
    structure,
    result.events,
    priorPilotId || callingCharacterId,
  );

  writeTransitReceipt(ctx, {
    key: receipt.key,
    actorId,
    requestJson,
    gateId: structure.gateId,
    sequenceId: nextStateRow.sequenceId,
    revision: nextStateRow.revision,
  });
}

// ---------------------------------------------------------------------------
// 20 Hz Scheduled World Tick
// ---------------------------------------------------------------------------

function needsTickStep(structure: StructureRow, stateRow: StateRow): boolean {
  if (stateRow.phase !== "standby") {
    // Latched fault/power_loss rows with matching status don't need writes every tick.
    if (stateRow.phase === "fault" && structure.faultCode !== "") {
      return false;
    }
    if (stateRow.phase === "power_loss" && !structure.powered) {
      return false;
    }
    return true;
  }
  // Idle standby gate only needs a step if structure fault/power drifted.
  const expectedPower = structure.powered ? structure.powerAvailableMW : 0;
  return (
    !structure.powered ||
    structure.faultCode !== "" ||
    stateRow.powerAvailableMW !== expectedPower
  );
}

/**
 * Advances active transit gates deterministically from the server clock
 * (`ctx.timestamp.microsSinceUnixEpoch`), bounded to `MAX_TRANSIT_GATES_PER_TICK`
 * (64) active gates per tick.
 */
export function stepTransitGatesTick(ctx: Context): number {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const states = [...ctx.db.transitGateState.iter()].sort((a, b) =>
    a.gateId < b.gateId ? -1 : a.gateId > b.gateId ? 1 : 0,
  );

  let steppedCount = 0;
  for (const stateRow of states) {
    const structure = ctx.db.transitGateStructure.gateId.find(stateRow.gateId);
    if (!structure) continue;
    if (!needsTickStep(structure, stateRow)) continue;
    if (steppedCount >= MAX_TRANSIT_GATES_PER_TICK) break;
    steppedCount++;

    const spec = parseTransitStructureSpec(structure.specJson),
      look = gateLook(spec.look);
    const maxEntryDistanceM =
      spec.entryZoneRadiusM ??
      Math.max(spec.apertureRadiusM * 4, spec.corridorLengthM);
    const maxHeadingErrorRad =
      spec.maxHeadingErrorRad ??
      TRANSIT_STRUCTURE_LIMITS.defaultMaxHeadingErrorRad;

    let shipPresent: boolean | undefined;
    let shipAligned: boolean | undefined;
    if (isPreCommitPhase(stateRow.phase) && stateRow.activeShipId) {
      const motion = shipMotionOf(ctx.db, stateRow.activeShipId);
      const docked = isShipActivelyDocked(ctx.db, stateRow.activeShipId);
      const stalePreCommit =
        now - stateRow.lastSteppedMicros > MAX_PRECOMMIT_GAP_MICROS;
      if (
        !motion ||
        motion.systemId !== structure.systemId ||
        docked ||
        stalePreCommit ||
        isShipDestroyed(ctx, stateRow.activeShipId) ||
        !pilotStillAtHelm(
          ctx,
          stateRow.activePilotCharacterId,
          stateRow.activeShipId,
        )
      ) {
        shipPresent = false;
        shipAligned = false;
      } else {
        const dist = Math.hypot(motion.x - structure.x, motion.y - structure.y);
        const headingErr = Math.abs(
          normalizeAngleRad(motion.heading - structure.heading),
        );
        shipPresent = dist <= maxEntryDistanceM + EPSILON;
        shipAligned = headingErr <= maxHeadingErrorRad + EPSILON;
        if (
          look &&
          (shipHeldBack(ctx, stateRow.activeShipId, structure) ||
            gateSizeProblem(ctx, stateRow.activeShipId, structure, look) ||
            (stateRow.activePilotCharacterId &&
              fareOf(
                ctx,
                structure,
                stateRow.activeShipId,
                stateRow.activePilotCharacterId,
              ).short > 0))
        )
          shipPresent = false;
      }
    }

    const durations = look && durationsOf(structure, look);
    const env: TransitGateStepEnv = {
      powerOnline: structure.powered,
      powerAvailableMW: structure.powered ? structure.powerAvailableMW : 0,
      routeOpen: structure.lifecycle === "active",
      destinationReady:
        isDestinationReady(
          ctx.db,
          structure.destinationSystemId,
          structure.destinationGateId,
        ) &&
        !(
          look &&
          isPreCommitPhase(stateRow.phase) &&
          otherGateBusy(ctx, structure)
        ),
      ...(durations && { durations }),
      ...(shipPresent !== undefined ? { shipPresent } : {}),
      ...(shipAligned !== undefined ? { shipAligned } : {}),
      faultCode: structure.faultCode
        ? (structure.faultCode as TransitReasonCode)
        : null,
    };

    const simState = toSimState(
      look && stateRow.phase === "transit"
        ? {
            ...stateRow,
            phaseDurationMicros: gateFlightMicros(
              now - stateRow.phaseStartedAtMicros,
              stateRow.phaseDurationMicros,
              durations!.transitMicros!,
              () => wayOutFree(ctx, structure, stateRow.activeShipId),
            ),
          }
        : stateRow,
    );
    const clock =
      simState.phase === "transit" && simState.activeShipId
        ? arrivalDuration(
            ctx,
            simState.activeShipId,
            simState.phaseStartedAtMicros,
            simState.phaseDurationMicros,
          )
        : simState.phaseDurationMicros;
    const step = stepTransitGate(
      clock === simState.phaseDurationMicros
        ? simState
        : { ...simState, phaseDurationMicros: clock },
      env,
      now,
    );
    if (step.state.phase === "transit" && step.state.activeShipId) {
      const target = wayOutOf(ctx, structure);
      // An unpredictable exit does not grant a look at the other gate's neighbourhood.
      if (target.look?.light.kind !== "storm")
        advanceArrival(
          ctx,
          step.state.activeShipId,
          "gate",
          structure.destinationSystemId,
          target.pose.x,
          target.pose.y,
          step.state,
        );
    } else if (stateRow.phase === "transit")
      endArrival(ctx, stateRow.activeShipId);
    const priorPilotId = stateRow.activePilotCharacterId;

    applyTransitEvents(ctx, structure, step.events, priorPilotId);

    // Keep ship velocity & helm inputs locked throughout the post-commit transit phase.
    if (
      look &&
      step.state.activeShipId &&
      (step.state.phase === "transit" || step.state.phase === "exit")
    ) {
      clearPilotAndShipInputs(ctx, priorPilotId, step.state.activeShipId);
      moveShipThroughGate(
        ctx,
        structure,
        look,
        step.state,
        step.state.activeShipId,
      );
    } else if (step.state.phase === "transit" && step.state.activeShipId) {
      lockShipVelocityDuringTransit(ctx, step.state.activeShipId, priorPilotId);
    }

    const nextRow = fromSimState(
      step.state,
      structure.systemId,
      step.state.activeShipId ? priorPilotId : "",
    );
    const changed =
      nextRow.phase !== stateRow.phase ||
      nextRow.revision !== stateRow.revision ||
      nextRow.energyChargedMJ !== stateRow.energyChargedMJ ||
      nextRow.powerAvailableMW !== stateRow.powerAvailableMW ||
      nextRow.phaseDurationMicros !== stateRow.phaseDurationMicros ||
      nextRow.activeShipId !== stateRow.activeShipId ||
      nextRow.reasonCode !== stateRow.reasonCode ||
      step.events.length > 0;
    if (changed) {
      ctx.db.transitGateState.gateId.update(nextRow);
    }
  }

  return steppedCount;
}

// ---------------------------------------------------------------------------
// Filtered Actor-Scoped Public View (never expose private base tables)
// ---------------------------------------------------------------------------

/**
 * Projects modular transit gate structures and their live timestamped phase
 * state strictly for the observer's admitted star system. Both pilot and
 * external observers receive identical timestamped rows for
 * `sampleTransitTimeline`, with zero private actor/pilot IDs disclosed.
 */
export function visibleTransitGates(ctx: ReadContext) {
  if (ctx.db.retiredIdentity?.source?.find(ctx.sender)) return [];
  const actor = actorFor(ctx);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];

  const admission = ctx.db.worldAdmission?.characterId?.find(actor.id);
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    !ctx.db.worldSystem.id.find(admission.systemId)
  ) {
    return [];
  }

  const here = [
    ...ctx.db.transitGateStructure.by_system.filter(admission.systemId),
  ];
  let ships: ReadonlySet<string> | undefined;
  const seesShip = (shipId: string) =>
    !!shipId &&
    (shipId === admission.shipId ||
      (ships ??= new Set(visibleShipIds(ctx))).has(shipId));
  // The other gate of a pair says whether it is free and who is about to come out, also from another system.
  const seenRemote = new Set<string>();
  const others = here.flatMap(({ destinationGateId }) => {
    if (seenRemote.has(destinationGateId)) return [];
    const other = ctx.db.transitGateStructure.gateId.find(destinationGateId);
    if (!other || other.systemId === admission.systemId) return [];
    seenRemote.add(destinationGateId);
    return [other];
  });
  const structures = [...here, ...others].sort((a, b) =>
    a.gateId < b.gateId ? -1 : a.gateId > b.gateId ? 1 : 0,
  );

  const out = [];
  for (const structure of structures) {
    const state = ctx.db.transitGateState.gateId.find(structure.gateId);
    if (!state) continue;
    let spec: TransitStructureSpec;
    try {
      spec = parseTransitStructureSpec(structure.specJson);
    } catch {
      continue;
    }
    if (!gateKnownTo(ctx.db, structure, gateLook(spec.look), ctx.sender))
      continue;
    out.push({
      gateId: structure.gateId,
      systemId: structure.systemId,
      kind: structure.kind,
      name: structure.name,
      factionPaletteId: structure.factionPaletteId,
      x: structure.x,
      y: structure.y,
      heading: structure.heading,
      apertureRadiusM: spec.apertureRadiusM,
      corridorLengthM: spec.corridorLengthM,
      sectorCount: spec.sectorCount,
      towerCount: spec.towerCount,
      railSegmentCount: spec.railSegmentCount,
      destinationSystemId: structure.destinationSystemId,
      destinationGateId: structure.destinationGateId,
      phase: state.phase as TransitGatePhase,
      phaseStartedAtMicros: state.phaseStartedAtMicros,
      phaseDurationMicros: state.phaseDurationMicros,
      sequenceId: state.sequenceId,
      // That it is in use is public, which ship it is only to those who see her (#1786).
      activeShipId: seesShip(state.activeShipId) ? state.activeShipId : "",
      energyChargedMJ: state.energyChargedMJ,
      energyRequiredMJ: state.energyRequiredMJ,
      powerAvailableMW: state.powerAvailableMW,
      reasonCode: state.reasonCode,
      revision: state.revision,
      look: spec.look ?? "",
    });
    if (out.length >= MAX_VISIBLE_TRANSIT_GATES) break;
  }
  return out;
}
