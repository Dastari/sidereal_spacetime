import {
  advanceTransit,
  type TransitHooks,
  type TransitFlight,
  type TransitRow,
} from "./supercruise";
import {
  applyOverdrive,
  recordEngineHeat,
  type AfterburnerHooks,
  type Overdriven,
} from "./afterburner";
import { dropJets, saveJets } from "./shown-figures";
import { isMainDrive, pushJets, scaleThrust } from "@sidereal/sim/afterburner";
import { applySpaceBrake } from "@sidereal/sim/space-brake";
import { ABILITY_RULES } from "@sidereal/content/progression";
import {
  darkThrust,
  heldInTheDark,
  RUNNING_DARK,
} from "@sidereal/sim/running-dark";
import {
  LET_GO,
  TRANSIT_HOLD_TICKS,
  transitLookM,
  type TransitObstacle,
} from "@sidereal/sim/supercruise";

import { ZoneBudgetError } from "@sidereal/sim/zones";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type { Identity } from "spacetimedb";
import { STEP_MICROS } from "./world-clock";
import {
  coast,
  coasted,
  openDrift,
  type DriftDatabase,
  type Watch,
} from "./world-drift";
import {
  SYSTEM_SPACE_LIMITS,
  stepSystemSpace,
  type SystemFlightControl,
  type SystemActuatorConsumption,
} from "@sidereal/sim/system-space";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import type { Motion } from "@sidereal/sim";
import type { EvaShipModel } from "@sidereal/sim/eva";
import {
  contactOutline,
  resolveFixedObstacles,
  type RigidBody,
  type MotionSegment,
} from "@sidereal/sim/collision";
import {
  SHARED_SYSTEM_MAX_SHIPS,
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
  SHARED_SYSTEM_SEED,
  SOLAR_SYSTEM_BODY_LIMIT,
} from "@sidereal/content/shared-system";
import {
  toCenterOfMassMotion,
  toAuthoredFrameMotion,
} from "@sidereal/sim/flight-frame";
import {
  STATION_KEEPING,
  stationKeepingDesired,
  type StationBerth,
} from "@sidereal/sim/station-keeping";
import {
  compiledCruiseSpeed,
  STANDARD_CRUISE_SPEED,
} from "@sidereal/sim/flight-definition";
import { holdsCruise, type MassProperties } from "@sidereal/sim/ifcs";
import { consumeInputControl, type InputControlContext } from "./input-control";
import { heldByAutopilot } from "./ship-autopilot-order";
import type {
  SharedWorldDatabase,
  ShipMotionRow,
  BodyMotionRow,
} from "./shared-world";
import { shipMotionOf, shipMotionsIn, writeShipMotion } from "./ship-motion";
import {
  cachedFlightDefinition,
  flightKeyDigest,
  noteSafetyChecked,
  rememberFlightDefinition,
  safetyCheckDue,
  setShipRest,
  shipRestOf,
  wakeShipFlight,
  warnUnwokenDrift,
} from "./ship-rest";
interface Actor {
  id: string;
  owner: Identity;
  connected: boolean;
  sprinting: boolean;
  shipId: string;
}
interface Output {
  id: string;
  shipId: string;
  actuatorId: string;
  throttle: number;
  tick: bigint;
}
export interface SharedPhysicsContext extends Omit<InputControlContext, "db"> {
  db: Omit<InputControlContext["db"], "character"> &
    SharedWorldDatabase & {
      character: {
        id: {
          find(id: string): Actor | null | undefined;
          update(row: Actor): unknown;
        };
        by_owner: { filter(owner: Identity): Iterable<Actor> };
      };
      ship: { id: { find(id: string): { id: string } | null | undefined } };
      station: {
        shipId: {
          find(id: string):
            | {
                id: string;
                shipId: string;
                occupantId?: string;
                operational: boolean;
              }
            | null
            | undefined;
        };
      };
      actuatorOutput: {
        by_ship: { filter(shipId: string): Iterable<Output> };
        id: {
          delete(id: string): unknown;
          find(id: string): Output | null | undefined;
          update(row: Output): unknown;
        };
        insert(row: Output): unknown;
        count?(): bigint;
      };
    };
}
/** A ship or loose rock that may meet a station, where it is now. */
export interface SpaceMover {
  id: string;
  kind: "ship" | "rock";
  x: number;
  y: number;
}
/** Swept single-tick motion of a mover tested against fixed obstacles outside the 64-body island. */
export interface SpaceMoverSweep extends SpaceMover {
  nextX: number;
  nextY: number;
  boundRadius: number;
}
export interface SharedPhysicsReport {
  systemId: string;
  status: "absent" | "idle" | "stepped" | "exhausted";
  reason?: string;
  bodyCount: number;
  changedMotions: number;
  changedOutputs: number;
  impacts: number;
  /** All three substeps ran, so every coasting body is one step further on. */
  advanced?: boolean;
}
const NOBODY: ReadonlySet<string> = new Set();
/** Without a word from the helm for so long nobody flies the ship. */
const UNFLOWN_MICROS = 3_000_000n;
function limited<T>(rows: Iterable<T>, max: number): T[] | undefined {
  const result: T[] = [];
  for (const row of rows) {
    if (result.length === max) return undefined;
    result.push(row);
  }
  return result;
}
function motionFields(frame: Motion) {
  const cell = spatialCell(frame);
  return {
    x: frame.x,
    y: frame.y,
    vx: frame.vx,
    vy: frame.vy,
    heading: frame.heading,
    omega: frame.omega,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
  };
}
function elsewhere(db: SharedWorldDatabase, id: string, systemId: string) {
  const at = shipMotionOf(db, id) ?? db.bodyWorldMotion.bodyId.find(id);
  return !!at && at.systemId !== systemId;
}
/** Full authoritative content digest of a ship's flight definition and contact outline.
 * Because this hashes every committed field that feeds `resolveShipFlightDefinition` and
 * `contactOutline`, a rolled-back reducer's cache entry can never match a different committed row. */
function computeFlightKey(
  db: object,
  shipId: string,
  outline: ReturnType<typeof contactOutline> | undefined,
): { flightKey: string; contentKey: string } | undefined {
  const ext = db as {
    constructionInstance?: {
      id: { find(id: string): { revision: bigint } | null | undefined };
    };
    constructionFlightBinding?: {
      shipId: {
        find(id: string):
          | {
              shipId: string;
              instanceId: string;
              instanceRevision: bigint;
              definitionId: string;
              definitionSha256: string;
              lifecycle: string;
              stationId: string;
              deckId: string;
              revision: bigint;
            }
          | null
          | undefined;
      };
    };
    constructionFlightCompiled?: {
      shipId: {
        find(id: string):
          | {
              revision: bigint;
              status: string;
              reason: string;
              inputHash: string;
              definitionHash: string;
              massKg: number;
              centerX: number;
              centerY: number;
              inertiaKgM2: number;
              hullJson: string;
              actuatorsJson: string;
              computersJson: string;
              envelopeJson: string;
            }
          | null
          | undefined;
      };
    };
    constructionFlightFitting?: {
      by_ship: {
        filter(shipId: string): Iterable<{
          id: string;
          placedObjectId: string;
          sourceDeviceId: string;
          definitionId: string;
          definitionRevision: number;
          installed: boolean;
          powered: boolean;
          availability: number;
          revision: bigint;
        }>;
      };
    };
  };
  const b = ext.constructionFlightBinding?.shipId.find(shipId);
  const c = ext.constructionFlightCompiled?.shipId.find(shipId);
  if (!b || !c) return undefined;
  const instRev = ext.constructionInstance?.id.find(shipId)?.revision;
  const fittings = ext.constructionFlightFitting
    ? [...ext.constructionFlightFitting.by_ship.filter(shipId)]
        .map((f) => [
          f.id,
          f.placedObjectId,
          f.sourceDeviceId,
          f.definitionId,
          f.definitionRevision,
          f.installed,
          f.powered,
          f.availability,
          f.revision.toString(),
        ])
        .sort((a, z) => (a[0]! < z[0]! ? -1 : a[0]! > z[0]! ? 1 : 0))
    : [];
  const contentKey = JSON.stringify([
    instRev?.toString() ?? "",
    b.shipId,
    b.instanceId,
    b.instanceRevision.toString(),
    b.definitionId,
    b.definitionSha256,
    b.lifecycle,
    b.stationId,
    b.deckId,
    b.revision.toString(),
    c.revision.toString(),
    c.status,
    c.reason,
    c.inputHash,
    c.definitionHash,
    c.massKg,
    c.centerX,
    c.centerY,
    c.inertiaKgM2,
    c.hullJson,
    c.actuatorsJson,
    c.computersJson,
    c.envelopeJson,
    fittings,
    outline ?? null,
  ]);
  return { flightKey: flightKeyDigest(contentKey), contentKey };
}
/** Module-local monotonic step sequence per ship for exact round-robin fairness when >60 ships
 * or >1024 actuators are active in one star system (#361). Falls back to `ship.serverTick`. */
const LAST_PHYSICS_STEP_SEQ = new Map<string, bigint>();
let nextPhysicsStepSeq = 1n;
/** Deferred step count for active moving ships skipped by the 60-ship / 1024-actuator budget (#361).
 * Used to coast-catch-up in clear open space on the next stepped tick so client interpolation
 * stays at constant speed with zero hiccup. Never exceeds 4 steps; never catches up near obstacles. */
const DEFERRED_COAST_STEPS = new Map<string, number>();
const MAX_DEFERRED_COAST_STEPS = 4;
const DEFERRED_COAST_CLEARANCE_M = 60;
const MAX_PHYSICS_CURSOR_ENTRIES = 1024;
/** Clearance buffer (metres) when waking resting ships near active movers (added to radii + 1-tick travel). */
const WAKE_PROXIMITY_MARGIN_M = 24;
/** Tight contact-chain margin (metres) when a woken resting ship checks touching neighbors (< 50 m berth gap). */
const CONTACT_CHAIN_MARGIN_M = 4;
const CLUSTER_PROXIMITY_MARGIN_M = 150;
const DEFAULT_SHIP_BOUND_M = 60;
const STEP_SECONDS = 0.05;

/** Last verified `actuator_output` actuator-id list per ship, gated by `actuatorOutput.count()`
 * so steady-state flight skips re-reading ~18 `actuator_output` rows per active ship (#361). */
const KNOWN_OUTPUT_IDS = new Map<string, readonly string[]>();
let lastVerifiedOutputCount: bigint | undefined;
const MAX_KNOWN_OUTPUT_ENTRIES = 512;

export function clearPhysicsStepCursor() {
  LAST_PHYSICS_STEP_SEQ.clear();
  DEFERRED_COAST_STEPS.clear();
  KNOWN_OUTPUT_IDS.clear();
  lastVerifiedOutputCount = undefined;
  nextPhysicsStepSeq = 1n;
}

function hullBoundM(hull: {
  radius: number;
  halfLength: number;
  longitudinalOffset?: number;
}) {
  return hull.radius + hull.halfLength + Math.abs(hull.longitudinalOffset ?? 0);
}

/** Group active ships into connected proximity clusters and pack whole clusters fairly
 * (oldest-stepped first) within `maxShips`. If the highest-priority cluster alone exceeds
 * `maxShips`, slice it fairly by `(lastStepped, shipId)` so physics never freezes (#361). */
function selectFairActiveSlice<
  T extends {
    ship: ShipMotionRow;
    x: number;
    y: number;
    speed: number;
    lastStepped: bigint;
  },
>(candidates: readonly T[], maxShips: number): T[] {
  const byFairness = (a: T, b: T) =>
    a.lastStepped < b.lastStepped
      ? -1
      : a.lastStepped > b.lastStepped
        ? 1
        : a.ship.shipId < b.ship.shipId
          ? -1
          : a.ship.shipId > b.ship.shipId
            ? 1
            : 0;
  if (candidates.length <= maxShips) return [...candidates].sort(byFairness);

  const n = candidates.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let i = 0; i < n; i++) {
    const a = candidates[i]!;
    for (let j = i + 1; j < n; j++) {
      const b = candidates[j]!;
      const reach =
        CLUSTER_PROXIMITY_MARGIN_M + (a.speed + b.speed) * STEP_SECONDS;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      if (dx * dx + dy * dy <= reach * reach) unite(i, j);
    }
  }
  const groups = new Map<number, T[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(candidates[i]!);
    else groups.set(root, [candidates[i]!]);
  }
  const clusters = [...groups.values()].map((members) =>
    members.sort(byFairness),
  );
  clusters.sort((a, b) => byFairness(a[0]!, b[0]!));

  const selected: T[] = [];
  for (const cluster of clusters) {
    if (selected.length + cluster.length <= maxShips) {
      selected.push(...cluster);
    } else if (selected.length === 0) {
      selected.push(...cluster.slice(0, maxShips));
      break;
    }
  }
  return selected.sort(byFairness);
}

/** The same flight, never told to go faster than `mps`. A faster ship brakes with its own drives. */
function noFasterThan(
  c: SystemFlightControl,
  mps: number,
): SystemFlightControl {
  const speed = c.desired ? Math.hypot(c.desired.vx, c.desired.vy) : 0,
    share = speed > mps ? mps / speed : 1;
  return {
    ...c,
    maxForwardSpeed: Math.min(c.maxForwardSpeed, mps),
    maxReverseSpeed: Math.min(c.maxReverseSpeed, mps),
    ...(c.desired && {
      desired: {
        ...c.desired,
        vx: c.desired.vx * share,
        vy: c.desired.vy * share,
      },
    }),
  };
}

/** One invocation per fixed world tick/system, never once per observer or ship.
 * All ship inertia, hull offsets and control inputs come from compiled authority.
 * Persisted motion retains the authored origin while contacts advance the COM.
 * Parent scheduled reducer must verify ctx.sender === ctx.databaseIdentity. */
export function stepSharedWorld(
  ctx: SharedPhysicsContext,
  systemId: string = SHARED_SYSTEM_SEED.systemId,
  hooks: {
    transit?: TransitHooks;
    /** Live grid authority is independent of the cached physical definition. */
    computerOnline?(shipId: string): boolean;
    afterburner?: AfterburnerHooks;
    /** Somebody at the helm steers this ship in this step, in ordinary flight. */
    flownByHand?(
      ship: ShipMotionRow,
      definition: ReturnType<typeof resolveShipFlightDefinition>,
    ): void;
    /** Ships that fly by order, with or without somebody at the helm (`ship-autopilot.ts`). */
    autopilot?: {
      ordered(shipId: string): boolean;
      holdsField(shipId: string): boolean;
      /** Nobody flies this ship, and it moves: the controls that bring it to rest, if it can do that. */
      leftAlone?(
        ship: ShipMotionRow,
        definition: ReturnType<typeof resolveShipFlightDefinition>,
      ): { throttle: number; turn: number; sprint: boolean } | undefined;
      steer(
        ship: ShipMotionRow,
        definition: ReturnType<typeof resolveShipFlightDefinition>,
        inField: boolean,
      ):
        | {
            throttle: number;
            turn: number;
            sprint: boolean;
            /** This motion instead of the stick: into a berth it also goes sideways. */
            desired?: SystemFlightControl["desired"];
          }
        | undefined;
    };
    /** The main engines that run above their limits (Push It). */
    pushedDrives?(shipId: string): ReadonlySet<string> | undefined;
    /** How much harder this pilot brakes and turns with a ship they steer by hand (Light Touch). */
    jetPush?(characterId: string): number;
    /** The ship runs dark: no burner, and its main engines at a low limit. */
    runningDark?(shipId: string): boolean;
    compileDirty(systemId: string, shipIds?: readonly string[]): void;
    hullForShip?(shipId: string): EvaShipModel | undefined;
    /** A jump gate has it in its light: it meets nothing. */
    untouchable?(shipId: string): boolean;
    /** Stations that players own never move: they are no ships of the step, but `fixedBodies`. */
    anchored?(shipId: string): boolean;
    /** Unmanned platforms only. They accept no helm or transit control. */
    stationKeeping?(shipId: string): StationBerth | undefined;
    /** Stations and nearby procedural field rocks: bodies that never move and are never written back. */
    fixedBodies?(
      systemId: string,
      movers: readonly SpaceMover[],
      maxBodies?: number,
    ): readonly RigidBody[];
    /** What a ship in supercruise could meet before it can stop. Asked only for such ships. */
    cruiseObstacles?(
      systemId: string,
      ship: ShipMotionRow,
      hullM: number,
      lookM: number,
    ): readonly TransitObstacle[];
    /** The highest speed where the ship is, m/s. Infinity where the map sets none. */
    speedLimit?(ship: ShipMotionRow): number;
    /** Fixed obstacles (e.g. procedural field rocks) checked per mover outside the 64-body island. */
    fixedObstaclesForMover?(
      systemId: string,
      mover: SpaceMoverSweep,
    ): readonly RigidBody[];
    definitionForShip(
      shipId: string,
    ): ReturnType<typeof resolveShipFlightDefinition>;
    canPilot(
      characterId: string,
      shipId?: string,
      definition?: ReturnType<typeof resolveShipFlightDefinition>,
      shipMotion?: ShipMotionRow,
    ): boolean;
    recordConsumption(
      sampleTick: bigint,
      usage: readonly SystemActuatorConsumption[],
    ): void;
    zones?(
      systemId: string,
      ships: readonly ShipMotionRow[],
      trace: readonly MotionSegment[],
      tick: bigint,
    ): boolean;
    /** Optional per-step read caches shared with `stepShipPower` (#361). */
    preRead?: {
      shipExists?(shipId: string): boolean;
      stationOf?(
        shipId: string,
      ): ReturnType<SharedPhysicsContext["db"]["station"]["shipId"]["find"]>;
    };
    /** The world step's own clock. Without it the system row keeps the tick itself and
     * every moving body is written on every step. */
    clock?: {
      /** Tick of the step before this one. */
      previousTick: bigint;
      /** Physics steps run so far. */
      steps: number;
      /** How many steps an unseen coasting body's row may wait. */
      maxBehind: number;
      drift: DriftDatabase;
      /** Asked only when a body coasts. `at` gives a ship's present position. */
      watch(
        at: (shipId: string) => { x: number; y: number } | undefined,
      ): Watch;
    };
  },
): SharedPhysicsReport {
  const report: SharedPhysicsReport = {
    systemId,
    status: "absent",
    bodyCount: 0,
    changedMotions: 0,
    changedOutputs: 0,
    impacts: 0,
  };
  const system = ctx.db.worldSystem.id.find(systemId);
  if (!system) return report;
  const sampleTick = ctx.timestamp.microsSinceUnixEpoch / STEP_MICROS;
  const { clock } = hooks;
  const lastTick =
    clock && clock.previousTick > system.lastSimulationTick
      ? clock.previousTick
      : system.lastSimulationTick;
  if (lastTick >= sampleTick) {
    // Only a clock that ran backwards needs its tick kept; the step clock follows it back.
    if (lastTick > sampleTick && lastTick !== system.lastSimulationTick)
      ctx.db.worldSystem.id.update({ ...system, lastSimulationTick: lastTick });
    return {
      ...report,
      status: lastTick === sampleTick ? "idle" : "exhausted",
      reason:
        lastTick === sampleTick ? "sample-already-applied" : "sample-regressed",
    };
  }
  const allStoredShips = limited(
    shipMotionsIn(ctx.db, systemId),
    SHARED_SYSTEM_MAX_TOTAL_SHIPS,
  );
  if (!allStoredShips)
    return {
      ...report,
      status: "exhausted",
      reason: "island-admission-budget",
    };
  const descriptions = limited(
    ctx.db.systemBody.by_system.filter(systemId),
    SOLAR_SYSTEM_BODY_LIMIT,
  );
  if (!descriptions)
    return {
      ...report,
      status: "exhausted",
      reason: "island-admission-budget",
    };
  const drift =
    clock &&
    openDrift(clock.drift, clock.steps, clock.maxBehind, () =>
      clock.watch((id) => shipRows.get(id)),
    );
  const allSystemBodyIds = new Set<string>(allStoredShips.map((s) => s.shipId));
  const rejectIsland = (
    reason: string,
    targetShips: readonly ShipMotionRow[] = allStoredShips,
  ): SharedPhysicsReport => {
    KNOWN_OUTPUT_IDS.clear();
    lastVerifiedOutputCount = undefined;
    // No command was integrated. Clear retained telemetry for the affected ships
    // so a rejected initial definition cannot leave another ship's old burn lit.
    for (const ship of targetShips) {
      const outputs = limited(
        ctx.db.actuatorOutput.by_ship.filter(ship.shipId),
        256,
      );
      if (!outputs) throw Error("Flight output budget");
      for (const output of outputs) {
        ctx.db.actuatorOutput.id.delete(output.id);
        report.changedOutputs++;
      }
      if (outputs.length) dropJets(ctx.db, ship.shipId);
      wakeShipFlight(ctx.db, ship.shipId);
    }
    return { ...report, status: "exhausted", reason };
  };

  // Validate system bodies first so asteroid count bounds active ship capacity cleanly.
  const stars: { x: number; y: number; radius: number }[] = [];
  const unflown = new Set<string>();
  const rockBodies: RigidBody[] = [];
  const rockRows = new Map<string, BodyMotionRow>();
  const stored = new Map<
    string,
    { row: Motion; tick: bigint; behind: number }
  >();
  const movingRocks: { x: number; y: number; speed: number; radius: number }[] =
    [];
  for (const body of descriptions) {
    if (body.systemId !== systemId) return rejectIsland("invalid-system-body");
    if (body.kind === "star" && system.seedRevision >= 2n) {
      const star = ctx.db.bodyWorldMotion.bodyId.find(body.id);
      if (
        !star ||
        star.systemId !== systemId ||
        !Number.isFinite(star.x + star.y + body.radius) ||
        body.radius <= 0
      )
        return rejectIsland("invalid-system-body");
      stars.push({ x: star.x, y: star.y, radius: body.radius });
    }
    if (body.kind !== "asteroid") continue;
    let motion = ctx.db.bodyWorldMotion.bodyId.find(body.id);
    if (!motion || motion.systemId !== systemId)
      return rejectIsland("missing-body-motion");
    const behind = drift?.behind(body.id, motion.serverTick) ?? 0;
    stored.set(body.id, { row: motion, tick: motion.serverTick, behind });
    if (behind)
      motion = { ...motion, ...motionFields(coast({ ...motion }, behind)) };
    allSystemBodyIds.add(body.id);
    rockRows.set(body.id, motion);
    rockBodies.push({
      ...motion,
      id: body.id,
      massKg: body.massKg,
      inertia: 0.5 * body.massKg * body.radius ** 2,
      radius: body.radius,
      halfLength: 0,
    });
    const speed = Math.hypot(motion.vx, motion.vy);
    if (speed > 0 || motion.omega !== 0 || behind > 0)
      movingRocks.push({
        x: motion.x,
        y: motion.y,
        speed,
        radius: body.radius,
      });
  }

  // Classify resting vs active ships (#361): resting ships (`ship_rest.flight`) that are
  // stationary, unmanned, outside proximity of any mover and not due for safety re-check
  // sit out `stepSystemSpace` completely and do not count against the 60-ship active budget.
  type Candidate = {
    ship: ShipMotionRow;
    rest: ReturnType<typeof shipRestOf>;
    flightDirty: boolean;
    safetyDue: boolean;
    cached: ReturnType<typeof cachedFlightDefinition>;
    behind: number;
    x: number;
    y: number;
    speed: number;
    radius: number;
    canMove: boolean;
    lastStepped: bigint;
    station: ReturnType<
      SharedPhysicsContext["db"]["station"]["shipId"]["find"]
    >;
    transit: ReturnType<TransitHooks["read"]> | undefined;
    inField: boolean;
    berth: StationBerth | undefined;
    untouchable: boolean;
  };
  const restingCandidates: Candidate[] = [];
  const activeCandidates: Candidate[] = [];
  const flightDirtyTable = (
    ctx.db as {
      constructionFlightDirty?: {
        shipId: { find(id: string): unknown };
        count?(): bigint;
      };
    }
  ).constructionFlightDirty;
  const hasFlightDirty =
    Boolean(flightDirtyTable) &&
    (!flightDirtyTable!.count || flightDirtyTable!.count() > 0n);
  for (const ship of allStoredShips) {
    const shipExists = hooks.preRead?.shipExists
      ? hooks.preRead.shipExists(ship.shipId)
      : Boolean(ctx.db.ship.id.find(ship.shipId));
    if (ship.systemId !== systemId || !shipExists)
      return rejectIsland("invalid-system-ship");
    if (hooks.anchored?.(ship.shipId)) continue;
    const rest = shipRestOf(ctx.db, ship.shipId);
    const flightDirty =
      hasFlightDirty && Boolean(flightDirtyTable!.shipId.find(ship.shipId));
    const safetyDue = Boolean(
      rest?.flight &&
      !flightDirty &&
      safetyCheckDue(ship.shipId, "flight", sampleTick),
    );
    const cached =
      rest?.flight && !flightDirty && !safetyDue
        ? cachedFlightDefinition(ship.shipId, rest.flightKey)
        : undefined;
    const behind = drift?.behind(ship.shipId, ship.serverTick) ?? 0;
    const station = hooks.preRead?.stationOf
      ? hooks.preRead.stationOf(ship.shipId)
      : ctx.db.station.shipId.find(ship.shipId);
    const transit = hooks.transit?.read(ship.shipId);
    const inField = transit?.reason === "";
    const berth = hooks.stationKeeping?.(ship.shipId);
    const untouchable = Boolean(hooks.untouchable?.(ship.shipId));
    const speed = Math.hypot(ship.vx, ship.vy);
    const stationary = speed === 0 && ship.omega === 0 && behind === 0;
    const radius =
      cached?.definition.status === "ready"
        ? hullBoundM(cached.definition.hull)
        : DEFAULT_SHIP_BOUND_M;
    const x = behind ? ship.x + ship.vx * behind * STEP_SECONDS : ship.x;
    const y = behind ? ship.y + ship.vy * behind * STEP_SECONDS : ship.y;
    const canMove =
      !stationary ||
      Boolean(station?.occupantId) ||
      inField ||
      Boolean(berth) ||
      Boolean(hooks.autopilot?.ordered(ship.shipId));
    const candidate: Candidate = {
      ship,
      rest,
      flightDirty,
      safetyDue,
      cached,
      behind,
      x,
      y,
      speed,
      radius,
      canMove,
      lastStepped: LAST_PHYSICS_STEP_SEQ.get(ship.shipId) ?? 0n,
      station,
      transit,
      inField,
      berth,
      untouchable,
    };
    if (cached && !canMove && !untouchable) restingCandidates.push(candidate);
    else activeCandidates.push(candidate);
  }

  // Wake any resting ship within conservative swept contact range of an actual mover
  // (moving/piloted ship or moving asteroid) so collisions stay 100% deterministic without
  // stationary safety-recheck ships domino-waking an entire parked berth grid (#361).
  if (restingCandidates.length) {
    const movers: {
      x: number;
      y: number;
      speed: number;
      radius: number;
      margin: number;
    }[] = [
      ...activeCandidates
        .filter((c) => c.canMove)
        .map((c) => ({
          x: c.x,
          y: c.y,
          speed: c.speed,
          radius: c.radius,
          margin: WAKE_PROXIMITY_MARGIN_M,
        })),
      ...movingRocks.map((r) => ({ ...r, margin: WAKE_PROXIMITY_MARGIN_M })),
    ];
    for (
      let mIdx = 0;
      mIdx < movers.length && restingCandidates.length;
      mIdx++
    ) {
      const m = movers[mIdx]!;
      const reach = m.radius + m.speed * STEP_SECONDS + m.margin;
      for (let rIdx = restingCandidates.length - 1; rIdx >= 0; rIdx--) {
        const r = restingCandidates[rIdx]!;
        const limit = reach + r.radius;
        const dx = r.x - m.x;
        const dy = r.y - m.y;
        if (dx * dx + dy * dy <= limit * limit) {
          restingCandidates.splice(rIdx, 1);
          activeCandidates.push(r);
          movers.push({
            x: r.x,
            y: r.y,
            speed: 0,
            radius: r.radius,
            margin: CONTACT_CHAIN_MARGIN_M,
          });
        }
      }
    }
  }

  const maxActiveShips = Math.max(
    1,
    Math.min(
      SHARED_SYSTEM_MAX_SHIPS,
      SYSTEM_SPACE_LIMITS.bodies - rockBodies.length,
    ),
  );
  const selectedCandidates = selectFairActiveSlice(
    activeCandidates,
    maxActiveShips,
  );
  hooks.compileDirty(
    systemId,
    selectedCandidates.map((c) => c.ship.shipId),
  );

  const flights = new Map<string, TransitFlight>();
  const updates: TransitRow[] = [];
  const overdriven = new Map<string, Overdriven>();
  /** Engines held back on the ships that run dark. */
  const heldBack = new Map<string, ReadonlySet<string>>();

  const bodies: RigidBody[] = [],
    controls: SystemFlightControl[] = [],
    shipRows = new Map<string, ShipMotionRow>(),
    masses = new Map<string, MassProperties>(),
    ships: ShipMotionRow[] = [],
    deferredCaughtUp = new Set<string>();
  const flightRest = new Set<string>();
  const flightSafetyRecheck = new Map<string, string>();
  const canSettleFlight = new Map<
    string,
    {
      definition: ReturnType<typeof resolveShipFlightDefinition>;
      outline: ReturnType<typeof contactOutline> | undefined;
    }
  >();
  /** Ships that changed their weight and wait to be compiled again. */
  const weighing = new Set<string>();
  let totalActuators = 0;
  for (const candidate of selectedCandidates) {
    let ship = candidate.ship;
    const { rest, flightDirty, safetyDue, cached, behind } = candidate;
    if (safetyDue && rest) flightSafetyRecheck.set(ship.shipId, rest.flightKey);
    const definition = cached
      ? cached.definition
      : hooks.definitionForShip(ship.shipId);
    if (definition.reason === "flight-compilation-pending")
      weighing.add(ship.shipId);
    if (definition.status === "invalid") {
      if (flightSafetyRecheck.has(ship.shipId))
        warnUnwokenDrift(ship.shipId, "flight");
      return rejectIsland(
        definition.reason,
        selectedCandidates.map((c) => c.ship),
      );
    }
    const actuatorNeed =
      definition.status === "ready" ? definition.actuators.length : 0;
    // Enforce the 1024-actuator contact-island budget fairly without freezing the system (#361):
    // remaining ships stay unstepped for this tick and move to the front of the next tick's queue.
    if (
      ships.length > 0 &&
      totalActuators + actuatorNeed > SYSTEM_SPACE_LIMITS.totalActuators
    )
      break;
    totalActuators += actuatorNeed;
    const mass = definition.mass;
    let motion = toCenterOfMassMotion(ship, mass);
    stored.set(ship.shipId, { row: ship, tick: ship.serverTick, behind });
    const deferredMissed = DEFERRED_COAST_STEPS.get(ship.shipId) ?? 0;
    if (deferredMissed > 0) DEFERRED_COAST_STEPS.delete(ship.shipId);
    let coastSteps = behind;
    if (
      behind === 0 &&
      deferredMissed > 0 &&
      (candidate.speed > 0 || ship.omega !== 0)
    ) {
      // Only coast-catch-up across missed fair-slice ticks when the swept path is clear of
      // all other ships and asteroids so a deferred ship can never tunnel through a contact.
      const sweep =
        candidate.speed * deferredMissed * STEP_SECONDS +
        candidate.radius +
        DEFERRED_COAST_CLEARANCE_M;
      const clearOfShips = allStoredShips.every((other) => {
        if (other.shipId === ship.shipId) return true;
        const limit = sweep + DEFAULT_SHIP_BOUND_M;
        const dx = other.x - ship.x;
        const dy = other.y - ship.y;
        return dx * dx + dy * dy > limit * limit;
      });
      const clearOfRocks =
        clearOfShips &&
        rockBodies.every((rock) => {
          const limit = sweep + rock.radius;
          const dx = rock.x - ship.x;
          const dy = rock.y - ship.y;
          return dx * dx + dy * dy > limit * limit;
        });
      if (clearOfRocks) {
        coastSteps = deferredMissed;
        deferredCaughtUp.add(ship.shipId);
      }
    }
    if (coastSteps > 0) {
      motion = coast(motion, coastSteps);
      ship = {
        ...ship,
        ...motionFields(toAuthoredFrameMotion(motion, mass)),
      };
    }
    ships.push(ship);
    shipRows.set(ship.shipId, ship);
    masses.set(ship.shipId, mass);
    const outline = cached
      ? cached.outline
      : (() => {
          const model = hooks.hullForShip?.(ship.shipId);
          return model ? contactOutline(model) : undefined;
        })();
    if (cached) flightRest.add(ship.shipId);
    const { berth, untouchable, station, transit, inField } = candidate;
    bodies.push({
      ...motion,
      ...definition.hull,
      outline,
      id: ship.shipId,
      massKg: mass.massKg,
      inertia: mass.inertiaKgM2,
      ...(berth ? { contactMassFactor: STATION_KEEPING.massFactor } : {}),
      ...(untouchable && { solidFor: NOBODY }),
    });
    const online = hooks.computerOnline?.(ship.shipId) ?? true;
    if (berth) {
      // Unmanned platforms accept no helm, transit or overdrive. Their keeper is
      // the installed flight computer flying the real powered actuators: thrust
      // is bounded by the allocator, availability already carries power and
      // propellant supply, and accepted impulse is debited like a pilot's burn.
      // Without a ready, installed and powered computer the hull simply coasts.
      if (definition.status === "ready") {
        const berthEnabled =
          online &&
          definition.computer.installed &&
          definition.computer.powered;
        controls.push({
          bodyId: ship.shipId,
          enabled: berthEnabled,
          intent: { throttle: 0, turn: 0 },
          desired: stationKeepingDesired(
            motion,
            toCenterOfMassMotion({ ...berth, vx: 0, vy: 0, omega: 0 }, mass),
          ),
          mass,
          actuators: definition.actuators,
          profile: definition.profile,
          envelope: definition.envelope,
          maxForwardSpeed: definition.speed.forward,
          maxReverseSpeed: definition.speed.reverse,
        });
        if (!cached && !flightDirty && !berthEnabled)
          canSettleFlight.set(ship.shipId, { definition, outline });
      }
      continue;
    }
    const actor = station?.occupantId
      ? ctx.db.character.id.find(station.occupantId)
      : undefined;
    const admission = actor
      ? ctx.db.worldAdmission.characterId.find(actor.id)
      : undefined;
    const input = actor ? ctx.db.input.characterId.find(actor.id) : undefined;
    const age = input
      ? ctx.timestamp.microsSinceUnixEpoch - input.updatedMicros
      : -1n;
    // Holding the seat and lease is separate from a drive reading being ready.
    const helm = !!(
      station?.operational &&
      station.shipId === ship.shipId &&
      actor?.connected &&
      actor.shipId === ship.shipId &&
      admission?.shipId === ship.shipId &&
      admission.systemId === systemId &&
      admission.owner.isEqual(actor.owner) &&
      input &&
      age >= 0n &&
      age < (inField ? 2500000n : 300000n) &&
      consumeInputControl(ctx, actor.id)
    );
    if (!helm) unflown.add(ship.shipId);
    const piloted = !!(
      online &&
      helm &&
      actor &&
      definition.status === "ready" &&
      definition.computer.installed &&
      definition.computer.powered &&
      hooks.canPilot(actor.id, ship.shipId, definition, ship)
    );
    // The order of the ship itself goes first; a hand on the controls has already ended it.
    let steered = online
      ? hooks.autopilot?.steer(ship, definition, inField)
      : undefined;
    // A slow connection is no empty seat: until then the ship coasts on and waits for its pilot.
    if (
      online &&
      !piloted &&
      !inField &&
      !untouchable &&
      (ship.vx || ship.vy || ship.omega) &&
      !hooks.autopilot?.ordered(ship.shipId) &&
      (helm || !actor?.connected || age < 0n || age >= UNFLOWN_MICROS)
    )
      steered = hooks.autopilot?.leftAlone?.(ship, definition);
    if (piloted && !steered && !inField) hooks.flownByHand?.(ship, definition);
    const enabled = piloted || !!steered;
    const command = steered ?? (enabled && age < 300000n ? input! : undefined);
    const spaceBraking = !!(
      piloted &&
      !steered &&
      !inField &&
      (command as { brake?: boolean } | undefined)?.brake
    );
    const strafe =
      !spaceBraking && piloted && !steered && !inField && command
        ? input!.dx
        : 0;
    if (definition.status === "ready") {
      const dark = !inField && !!hooks.runningDark?.(ship.shipId);
      const ordinary: SystemFlightControl = {
        bodyId: ship.shipId,
        enabled,
        intent: command
          ? {
              throttle: spaceBraking ? 0 : command.throttle,
              strafe,
              turn: command.turn,
            }
          : { throttle: 0, turn: 0 },
        ...(steered?.desired && { desired: steered.desired }),
        mass: definition.mass,
        actuators: definition.actuators,
        profile: definition.profile,
        envelope: definition.envelope,
        maxForwardSpeed:
          enabled && !spaceBraking && holdsCruise(steered ?? input!)
            ? compiledCruiseSpeed(definition.actuators)
            : definition.speed.forward,
        maxReverseSpeed: definition.speed.reverse,
      };
      const pushed = !inField && hooks.pushedDrives?.(ship.shipId);
      const steady =
        piloted && command && !steered && !inField
          ? pushJets(ordinary, hooks.jetPush?.(actor!.id) ?? 1)
          : ordinary;
      const driven = pushed
        ? scaleThrust(
            steady,
            (a) => isMainDrive(a) && pushed.has(a.id),
            "forward",
            ABILITY_RULES.pushed,
            steady.mass.massKg,
          )
        : steady;
      const control = dark ? darkThrust(driven, driven.mass.massKg) : driven;
      if (dark) {
        const ids = (of: typeof isMainDrive) =>
          new Set(control.actuators.filter(of).map((a) => a.id));
        heldBack.set(ship.shipId, ids(heldInTheDark));
        if (spaceBraking) {
          const stopped = applySpaceBrake(
            control,
            ship,
            definition.speed.forward,
            { brake: true, emergency: false, prevFlip: false },
          );
          overdriven.set(ship.shipId, {
            mode: "",
            brakeMode: stopped.brakeMode,
            engines: ids(isMainDrive),
          });
          controls.push(stopped.control);
        } else {
          overdriven.set(ship.shipId, {
            mode: "",
            brakeMode: "",
            engines: ids(isMainDrive),
          });
          controls.push(control);
        }
      } else if (hooks.afterburner) {
        const restingPassive =
          flightRest.has(ship.shipId) && !enabled && !inField;
        if (restingPassive) {
          controls.push(control);
        } else {
          const drive = applyOverdrive(
            control,
            ship,
            definition.speed.forward,
            {
              sprint:
                !spaceBraking && (inField || !!(steered ?? input)?.sprint),
              brake: spaceBraking,
            },
            {
              characterId: actor?.id ?? "",
              connectionId:
                actor && piloted && !steered && !inField
                  ? ctx.db.inputControl.characterId.find(actor.id)?.connectionId
                  : undefined,
            },
            hooks.afterburner,
          );
          overdriven.set(ship.shipId, {
            ...drive.overdriven,
            mode: inField ? "" : drive.overdriven.mode,
            brakeMode: inField ? "" : drive.overdriven.brakeMode,
          });
          controls.push(inField ? control : drive.control);
        }
      } else if (spaceBraking) {
        const stopped = applySpaceBrake(
          control,
          ship,
          definition.speed.forward,
          { brake: true, emergency: false, prevFlip: false },
        );
        controls.push(stopped.control);
      } else controls.push(control);
      const limit = hooks.speedLimit?.(ship) ?? Infinity;
      if (enabled && limit < Infinity)
        controls.push(noFasterThan(controls.pop()!, limit));
      // A pilot waiting at a pad can miss the 300 ms input window, then
      // send another neutral heartbeat. Neither changes flight rest (#1927).
      // Still solve the controls and require zero actual output below.
      // A valid pilot can start moving on the safety tick itself. Wake
      // here just as a cached ship wakes on output, before testing drift.
      if (
        safetyDue &&
        piloted &&
        !steered &&
        command &&
        (command.throttle || command.turn || strafe || spaceBraking)
      ) {
        wakeShipFlight(ctx.db, ship.shipId);
        flightSafetyRecheck.delete(ship.shipId);
      }
      const idleHelm =
        piloted &&
        !steered &&
        command?.throttle === 0 &&
        command.turn === 0 &&
        !spaceBraking &&
        !strafe &&
        candidate.speed === 0 &&
        ship.omega === 0;
      if (
        !cached &&
        !flightDirty &&
        (!enabled || idleHelm) &&
        !inField &&
        !dark &&
        definition.status === "ready"
      ) {
        const burner = hooks.afterburner?.read(ship.shipId);
        if (
          !burner ||
          (!burner.heat &&
            !burner.mode &&
            !burner.brakeMode &&
            !burner.requested)
        )
          canSettleFlight.set(ship.shipId, { definition, outline });
      }
    }
    if (transit && inField) {
      const local =
        definition.status === "ready"
          ? compiledCruiseSpeed(definition.actuators)
          : 0;
      const reverse =
        definition.status === "ready" ? definition.envelope.reverse : 0;
      // Without a drive the field still falls to a speed that a ship can have.
      const ceiling = local || STANDARD_CRUISE_SPEED;
      const ahead = () =>
        hooks.cruiseObstacles?.(
          systemId,
          ship,
          hullBoundM(definition.hull),
          transitLookM(transit.speed, ceiling, reverse),
        );
      const byAutopilot = heldByAutopilot(transit);
      const held = byAutopilot
        ? transit.systemId === systemId &&
          !!hooks.autopilot?.holdsField(ship.shipId)
        : helm &&
          actor?.id === transit.characterId &&
          transit.systemId === systemId &&
          ctx.db.inputControl.characterId.find(transit.characterId)
            ?.connectionId === transit.connectionId;
      const drive = enabled && !!local && !!hooks.transit?.ready(ship.shipId);
      const falls = !!transit.ending && transit.ending !== LET_GO,
        lost = held && !drive && !falls;
      // A refit, damage or power solve can leave one tick without a reading.
      // Coast briefly. A proven loss, or one that persists, ends the run.
      const hold =
        lost &&
        (transit.holdTicks ?? 0) < TRANSIT_HOLD_TICKS &&
        !!hooks.transit?.holds?.(ship.shipId, transit.characterId);
      const slow = (hooks.speedLimit?.(ship) ?? Infinity) < ceiling;
      const ending =
        lost && !hold
          ? "Drive offline"
          : transit.ending ||
            (!held && !byAutopilot
              ? "Helm control lost"
              : held && !slow
                ? ""
                : LET_GO);
      const steers =
        held && drive && !falls && !byAutopilot && age < 300000n && !!input;
      flights.set(ship.shipId, {
        ship,
        row: { ...transit, ending },
        ceiling,
        reverse,
        turn: steers ? input.turn : 0,
        control: drive
          ? controls[controls.length - 1]
          : { mass: definition.mass, actuators: [] },
        hold,
        ahead: ahead(),
      });
    }
  }
  bodies.push(...rockBodies);
  // A crowded system flies on without its stations/field rocks rather than standing still.
  const maxFixed = Math.max(0, SYSTEM_SPACE_LIMITS.bodies - bodies.length);
  const fixed =
    hooks.fixedBodies?.(
      systemId,
      [
        ...ships.map(({ shipId, x, y }) => ({
          id: shipId,
          kind: "ship" as const,
          x,
          y,
        })),
        ...[...rockRows].map(([id, { x, y }]) => ({
          id,
          kind: "rock" as const,
          x,
          y,
        })),
      ],
      maxFixed,
    ) ?? [];
  if (bodies.length + fixed.length <= SYSTEM_SPACE_LIMITS.bodies)
    bodies.push(...fixed);
  report.bodyCount = bodies.length;
  // Do not truncate/partition an over-budget shared island or move a subset of it.
  if (bodies.length > 64) return rejectIsland("body-budget", ships);
  const result = stepSystemSpace(
    flights.size ? bodies.filter((b) => !flights.has(b.id)) : bodies,
    flights.size ? controls.filter((c) => !flights.has(c.bodyId)) : controls,
    hooks?.zones ? new Set(shipRows.keys()) : undefined,
    undefined,
    stars,
    unflown,
  );
  if (flights.size && !result.exhausted) {
    if (controls.reduce((sum, c) => sum + c.actuators.length, 0) > 1024)
      return rejectIsland("actuator-budget");
    updates.push(
      ...advanceTransit(
        flights,
        bodies,
        restingCandidates.map(({ x, y, radius }) => ({
          x,
          y,
          radius: radius + 3,
          kind: "Traffic",
        })),
        result,
      ),
    );
  }
  // A throttle is a share of the rated thrust, for the flame, the heat and the scanners of others.
  if (heldBack.size)
    result.commands = result.commands.map((command) => {
      const held = heldBack.get(command.bodyId);
      if (!held) return command;
      const actuators = command.actuators.map((a) =>
        held.has(a.id)
          ? { ...a, throttle: a.throttle * RUNNING_DARK.engine }
          : a,
      );
      return { ...command, actuators };
    });
  // Preserve the selected fittings until the power solve. A reverse or emergency-stop
  // jet may share a mount with both an ordinary side jet and a forward nozzle.
  for (const sample of result.consumption) {
    const drive = overdriven.get(sample.bodyId);
    if (drive?.mode === "burn") {
      if (drive.allBoosted) {
        const fired = new Set<string>();
        for (const a of sample.actuators)
          if (a.newtonSeconds > 0 && drive.engines.has(a.id)) fired.add(a.id);
        if (fired.size) sample.reverseBurn = fired;
      } else if (drive.reverse) {
        sample.reverseBurn = drive.engines;
      }
    }
  }
  const consumed = result.consumption.some(
    (s) => s.reverseBurn?.size || s.actuators.some((a) => a.newtonSeconds > 0),
  );
  report.status = result.exhausted
    ? "exhausted"
    : result.changedBodyIds.length
      ? "stepped"
      : "idle";
  report.reason = result.reason;
  report.impacts = result.impacts;
  let zonesChanged = false;
  try {
    zonesChanged =
      hooks?.zones?.(systemId, ships, result.trace, sampleTick) ?? false;
  } catch (error) {
    if (error instanceof ZoneBudgetError)
      return { ...report, status: "exhausted", reason: "zone-work-budget" };
    throw error;
  }
  for (const row of updates) hooks.transit!.write(row);
  const updatedTransit = updates.length
    ? new Map(updates.map((row) => [row.shipId, row]))
    : undefined;
  if (flights.size && hooks.transit?.arrival)
    for (const [id, flight] of flights)
      hooks.transit.arrival(flight, updatedTransit?.get(id));
  const candidateByShip = new Map(
    selectedCandidates.map((c) => [c.ship.shipId, c]),
  );
  if (hooks.afterburner) {
    const heatShips =
      flightRest.size > 0
        ? ships.filter(
            (s) => !flightRest.has(s.shipId) || overdriven.has(s.shipId),
          )
        : ships;
    if (heatShips.length)
      recordEngineHeat(
        heatShips,
        overdriven,
        result.commands,
        hooks.afterburner,
      );
  }
  hooks.recordConsumption(sampleTick, result.consumption);
  const changed = new Set(result.changedBodyIds);
  const fixedIds = new Set(fixed.map(({ id }) => id));
  for (const id of fixedIds) changed.delete(id);
  report.advanced = !result.exhausted;
  const before = new Map(bodies.map((body) => [body.id, body]));
  let steppedBodies = result.bodies;
  if (report.advanced && hooks.fixedObstaclesForMover) {
    const resolved: RigidBody[] = [];
    for (const body of result.bodies) {
      if (fixedIds.has(body.id) || flights.has(body.id)) {
        resolved.push(body);
        continue;
      }
      const prev = before.get(body.id);
      if (!prev) {
        resolved.push(body);
        continue;
      }
      const boundRadius =
        body.radius +
        body.halfLength +
        Math.abs(body.longitudinalOffset ?? 0) +
        Math.abs(body.lateralOffset ?? 0);
      const obstacles = hooks.fixedObstaclesForMover(systemId, {
        id: body.id,
        kind: shipRows.has(body.id) ? "ship" : "rock",
        x: prev.x,
        y: prev.y,
        nextX: body.x,
        nextY: body.y,
        boundRadius,
      });
      if (!obstacles.length) {
        resolved.push(body);
        continue;
      }
      const hit = resolveFixedObstacles(prev, body, obstacles, STEP_SECONDS);
      if (hit.changed) {
        resolved.push(hit.body);
        changed.add(body.id);
        report.impacts += hit.impacts;
        report.status = "stepped";
      } else {
        resolved.push(body);
      }
    }
    steppedBodies = resolved;
  }
  for (const body of steppedBodies) {
    // Stations are in the solver but have no motion row.
    const old = stored.get(body.id);
    if (!old || (!changed.has(body.id) && !old.behind)) continue;
    const mass = masses.get(body.id);
    const motion = motionFields(
      mass ? toAuthoredFrameMotion(body, mass) : body,
    );
    // Nothing pushed it, so its stored start value still says where it is.
    if (
      drift &&
      report.advanced &&
      !flights.has(body.id) &&
      !deferredCaughtUp.has(body.id) &&
      coasted(before.get(body.id)!, body) &&
      drift.mayWait(body.id, old.row, motion, old.behind + 1)
    ) {
      drift.wait(body.id, old.tick, old.behind + 1);
      continue;
    }
    drift?.settle(body.id);
    const ship = shipRows.get(body.id),
      rock = rockRows.get(body.id);
    if (ship)
      writeShipMotion(ctx.db, {
        ...ship,
        ...motion,
        serverTick: sampleTick > ship.serverTick ? sampleTick : ship.serverTick,
      });
    else if (rock)
      ctx.db.bodyWorldMotion.bodyId.update({
        ...rock,
        ...motion,
        serverTick: sampleTick > rock.serverTick ? sampleTick : rock.serverTick,
      });
    report.changedMotions++;
  }
  if (report.advanced) {
    if (LAST_PHYSICS_STEP_SEQ.size >= MAX_PHYSICS_CURSOR_ENTRIES)
      LAST_PHYSICS_STEP_SEQ.clear();
    if (DEFERRED_COAST_STEPS.size >= MAX_PHYSICS_CURSOR_ENTRIES)
      DEFERRED_COAST_STEPS.clear();
    const steppedIds = new Set<string>();
    for (const ship of ships) {
      steppedIds.add(ship.shipId);
      LAST_PHYSICS_STEP_SEQ.set(ship.shipId, nextPhysicsStepSeq++);
    }
    for (const candidate of activeCandidates) {
      if (steppedIds.has(candidate.ship.shipId)) continue;
      if (candidate.speed > 0 || candidate.ship.omega !== 0) {
        const prev = DEFERRED_COAST_STEPS.get(candidate.ship.shipId) ?? 0;
        DEFERRED_COAST_STEPS.set(
          candidate.ship.shipId,
          Math.min(MAX_DEFERRED_COAST_STEPS, prev + 1),
        );
      }
    }
  }
  if (drift)
    for (const id of drift.ids())
      // What waits in another star system is stepped there; resting/deferred ships stay in this system.
      if (!allSystemBodyIds.has(id) && !elsewhere(ctx.db, id, systemId))
        drift.settle(id);
  const commandByShip = new Map(
    result.commands.map((command) => [command.bodyId, command]),
  );
  const skipOutputShips = new Set<string>();
  for (const shipId of flightRest) {
    const cmd = commandByShip.get(shipId);
    if (cmd && cmd.actuators.every((a) => a.throttle === 0))
      skipOutputShips.add(shipId);
    else wakeShipFlight(ctx.db, shipId);
  }
  const outputs = new Map(
    result.commands.map((command) => [
      command.bodyId,
      new Set(command.actuators.map((a) => a.id)),
    ]),
  );
  // Which engines a ship has. What they do is in `ship_running` and the shown rows.
  const outputCount = ctx.db.actuatorOutput.count?.();
  if (outputCount === undefined || outputCount !== lastVerifiedOutputCount)
    KNOWN_OUTPUT_IDS.clear();
  const verifiedOutputs = new Set<string>();
  const listed = new Set<string>();
  for (const ship of ships) {
    if (skipOutputShips.has(ship.shipId)) continue;
    const cmd = commandByShip.get(ship.shipId);
    if (outputCount !== undefined && cmd) {
      const known = KNOWN_OUTPUT_IDS.get(ship.shipId);
      if (
        known &&
        known.length === cmd.actuators.length &&
        cmd.actuators.every((a, i) => known[i] === a.id)
      ) {
        verifiedOutputs.add(ship.shipId);
        continue;
      }
    }
    const current = outputs.get(ship.shipId);
    if (!current && weighing.has(ship.shipId)) {
      // It waits for its turn to be weighed again and has the same engines: they stop, the list stays.
      dropJets(ctx.db, ship.shipId);
      KNOWN_OUTPUT_IDS.delete(ship.shipId);
      continue;
    }
    const oldOutputs = limited(
      ctx.db.actuatorOutput.by_ship.filter(ship.shipId),
      256,
    );
    if (!oldOutputs) throw Error("Flight output budget");
    for (const old of oldOutputs) {
      if (current?.has(old.actuatorId)) {
        listed.add(old.id);
        continue;
      }
      // Removal/rejection cannot leave a previously firing plume behind. Valid
      // repaired definitions backfill their complete output set on the next tick.
      ctx.db.actuatorOutput.id.delete(old.id);
      report.changedOutputs++;
    }
    if (!current) {
      dropJets(ctx.db, ship.shipId);
      KNOWN_OUTPUT_IDS.delete(ship.shipId);
    }
  }
  for (const command of result.commands) {
    if (skipOutputShips.has(command.bodyId)) continue;
    if (!verifiedOutputs.has(command.bodyId)) {
      for (const actuator of command.actuators) {
        const id = `${command.bodyId}:${actuator.id}`,
          motion = shipRows.get(command.bodyId)!;
        if (listed.has(id)) continue;
        // Engine-status views promise the complete installed actuator set. Backfill
        // each missing row once, then preserve steady idle silence.
        // This also repairs ships admitted before automatic shared entry existed.
        ctx.db.actuatorOutput.insert({
          id,
          shipId: command.bodyId,
          actuatorId: actuator.id,
          throttle: 0,
          tick: sampleTick > motion.serverTick ? sampleTick : motion.serverTick,
        });
        report.changedOutputs++;
      }
      if (outputCount !== undefined) {
        if (KNOWN_OUTPUT_IDS.size >= MAX_KNOWN_OUTPUT_ENTRIES)
          KNOWN_OUTPUT_IDS.clear();
        KNOWN_OUTPUT_IDS.set(
          command.bodyId,
          command.actuators.map((a) => a.id),
        );
      }
    }
    const transitNow =
      updatedTransit?.get(command.bodyId) ??
      candidateByShip.get(command.bodyId)?.transit;
    const flight = flights.get(command.bodyId);
    const inCruise =
      Boolean(transitNow && transitNow.reason === "") &&
      Boolean(flight && !flight.hold);
    const inOverload = overdriven.get(command.bodyId)?.mode === "burn";
    report.changedOutputs += saveJets(
      ctx.db,
      command.bodyId,
      command.actuators,
      inCruise || inOverload,
    );
    const settle = canSettleFlight.get(command.bodyId);
    const prevKey = flightSafetyRecheck.get(command.bodyId);
    if (
      settle &&
      // Contact exhaustion belongs to the entire system. It can prevent
      // new rest, but does not invalidate a stopped ship's flight cache.
      // Recheck its accepted output and the full key even on that tick.
      (!result.exhausted || prevKey !== undefined) &&
      command.actuators.every((a) => a.throttle === 0)
    ) {
      const keyed = computeFlightKey(ctx.db, command.bodyId, settle.outline);
      if (keyed) {
        if (prevKey !== undefined && prevKey !== keyed.flightKey)
          warnUnwokenDrift(command.bodyId, "flight");
        rememberFlightDefinition(command.bodyId, keyed.flightKey, {
          contentKey: keyed.contentKey,
          definition: settle.definition,
          outline: settle.outline,
        });
        noteSafetyChecked(command.bodyId, "flight", sampleTick);
        const curRest = shipRestOf(ctx.db, command.bodyId);
        if (!curRest?.flight || curRest.flightKey !== keyed.flightKey)
          setShipRest(ctx.db, command.bodyId, {
            flight: true,
            flightKey: keyed.flightKey,
            checkedTick: sampleTick,
          });
      }
    } else if (prevKey !== undefined) {
      warnUnwokenDrift(command.bodyId, "flight");
      wakeShipFlight(ctx.db, command.bodyId);
    }
  }
  if (outputCount !== undefined)
    lastVerifiedOutputCount = ctx.db.actuatorOutput.count!();
  // The step clock already says this sample ran. Without one, write one small clock
  // per active sample. Admission motion stamps are not proof that physics has run.
  if (
    !clock &&
    (report.changedMotions || report.changedOutputs || consumed || zonesChanged)
  )
    ctx.db.worldSystem.id.update({ ...system, lastSimulationTick: sampleTick });
  return report;
}
