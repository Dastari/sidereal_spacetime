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
import { AFTERBURNER, isMainDrive } from "@sidereal/sim/afterburner";
import {
  darkThrust,
  heldInTheDark,
  RUNNING_DARK,
} from "@sidereal/sim/running-dark";
import { TRANSIT_HOLD_TICKS } from "@sidereal/sim/supercruise";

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
  stepSystemSpace,
  type SystemFlightControl,
  type SystemActuatorConsumption,
} from "@sidereal/sim/system-space";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import type { Motion } from "@sidereal/sim";
import type { EvaShipModel } from "@sidereal/sim/eva";
import {
  contactOutline,
  type RigidBody,
  type MotionSegment,
} from "@sidereal/sim/collision";
import {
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
import { compiledCruiseSpeed } from "@sidereal/sim/flight-definition";
import { straightCruise, type MassProperties } from "@sidereal/sim/ifcs";
import { consumeInputControl, type InputControlContext } from "./input-control";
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
/** One invocation per fixed world tick/system, never once per observer or ship.
 * All ship inertia, hull offsets and control inputs come from compiled authority.
 * Persisted motion retains the authored origin while contacts advance the COM.
 * Parent scheduled reducer must verify ctx.sender === ctx.databaseIdentity. */
export function stepSharedWorld(
  ctx: SharedPhysicsContext,
  systemId: string = SHARED_SYSTEM_SEED.systemId,
  hooks: {
    transit?: TransitHooks;
    afterburner?: AfterburnerHooks;
    /** The ship runs dark: no burner, and its main engines at a low limit. */
    runningDark?(shipId: string): boolean;
    compileDirty(systemId: string, shipIds?: readonly string[]): void;
    hullForShip?(shipId: string): EvaShipModel | undefined;
    /** A jump gate has it in its light: it meets nothing. */
    untouchable?(shipId: string): boolean;
    /** Unmanned platforms only. They accept no helm or transit control. */
    stationKeeping?(shipId: string): StationBerth | undefined;
    /** Stations: bodies that never move and are never written back. */
    fixedBodies?(
      systemId: string,
      movers: readonly SpaceMover[],
    ): readonly RigidBody[];
    definitionForShip(
      shipId: string,
    ): ReturnType<typeof resolveShipFlightDefinition>;
    canPilot(characterId: string): boolean;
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
  const storedShips = limited(shipMotionsIn(ctx.db, systemId), 60);
  if (!storedShips)
    return {
      ...report,
      status: "exhausted",
      reason: "island-admission-budget",
    };
  hooks.compileDirty(
    systemId,
    storedShips.map((s) => s.shipId),
  );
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
  /** Present rows. A waiting row is brought up to date here, before anything reads it. */
  const ships = [...storedShips];
  const rejectIsland = (reason: string): SharedPhysicsReport => {
    // No command was integrated. Clear retained telemetry for the entire island
    // so a rejected initial definition cannot leave another ship's old burn lit.
    for (const ship of ships) {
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
  const flights = new Map<string, TransitFlight>();
  const updates: TransitRow[] = [];
  const overdriven = new Map<string, Overdriven>();
  /** Engines held back on the ships that run dark. */
  const heldBack = new Map<string, ReadonlySet<string>>();

  const bodies: RigidBody[] = [],
    controls: SystemFlightControl[] = [],
    shipRows = new Map<string, ShipMotionRow>(),
    rockRows = new Map<string, BodyMotionRow>(),
    masses = new Map<string, MassProperties>(),
    stored = new Map<string, { row: Motion; tick: bigint; behind: number }>();
  const flightRest = new Set<string>();
  const flightSafetyRecheck = new Map<string, string>();
  const canSettleFlight = new Map<
    string,
    {
      definition: ReturnType<typeof resolveShipFlightDefinition>;
      outline: ReturnType<typeof contactOutline> | undefined;
    }
  >();
  for (const [index, storedShip] of storedShips.entries()) {
    let ship = storedShip;
    if (ship.systemId !== systemId || !ctx.db.ship.id.find(ship.shipId))
      return rejectIsland("invalid-system-ship");
    const rest = shipRestOf(ctx.db, ship.shipId);
    const flightDirty = Boolean(
      (
        ctx.db as {
          constructionFlightDirty?: { shipId: { find(id: string): unknown } };
        }
      ).constructionFlightDirty?.shipId.find(ship.shipId),
    );
    const safetyDue = Boolean(
      rest?.flight &&
      !flightDirty &&
      safetyCheckDue(ship.shipId, "flight", sampleTick),
    );
    const cached =
      rest?.flight && !flightDirty && !safetyDue
        ? cachedFlightDefinition(ship.shipId, rest.flightKey)
        : undefined;
    if (safetyDue && rest) flightSafetyRecheck.set(ship.shipId, rest.flightKey);
    const definition = cached
      ? cached.definition
      : hooks.definitionForShip(ship.shipId);
    if (definition.status === "invalid") {
      if (flightSafetyRecheck.has(ship.shipId))
        warnUnwokenDrift(ship.shipId, "flight");
      return rejectIsland(definition.reason);
    }
    const mass = definition.mass;
    const behind = drift?.behind(ship.shipId, ship.serverTick) ?? 0;
    let motion = toCenterOfMassMotion(ship, mass);
    stored.set(ship.shipId, { row: ship, tick: ship.serverTick, behind });
    if (behind) {
      motion = coast(motion, behind);
      ship = ships[index] = {
        ...ship,
        ...motionFields(toAuthoredFrameMotion(motion, mass)),
      };
    }
    shipRows.set(ship.shipId, ship);
    masses.set(ship.shipId, mass);
    const outline = cached
      ? cached.outline
      : (() => {
          const model = hooks.hullForShip?.(ship.shipId);
          return model ? contactOutline(model) : undefined;
        })();
    if (cached) flightRest.add(ship.shipId);
    const berth = hooks.stationKeeping?.(ship.shipId);
    bodies.push({
      ...motion,
      ...definition.hull,
      outline,
      id: ship.shipId,
      massKg: mass.massKg,
      inertia: mass.inertiaKgM2,
      ...(berth ? { contactMassFactor: STATION_KEEPING.massFactor } : {}),
      ...(hooks.untouchable?.(ship.shipId) && { solidFor: NOBODY }),
    });
    if (berth) {
      // Unmanned platforms accept no helm, transit or overdrive. Their keeper is
      // the installed flight computer flying the real powered actuators: thrust
      // is bounded by the allocator, availability already carries power and
      // propellant supply, and accepted impulse is debited like a pilot's burn.
      // Without a ready, installed and powered computer the hull simply coasts.
      if (definition.status === "ready") {
        const berthEnabled =
          definition.computer.installed && definition.computer.powered;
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
    const station = ctx.db.station.shipId.find(ship.shipId);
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
    const transit = hooks.transit?.read(ship.shipId);
    const inField = transit?.reason === "";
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
    const enabled = !!(
      helm &&
      actor &&
      definition.status === "ready" &&
      definition.computer.installed &&
      definition.computer.powered &&
      hooks.canPilot(actor.id)
    );
    if (definition.status === "ready") {
      const dark = !inField && !!hooks.runningDark?.(ship.shipId);
      const ordinary: SystemFlightControl = {
        bodyId: ship.shipId,
        enabled,
        intent:
          enabled && age < 300000n
            ? { throttle: input!.throttle, turn: input!.turn }
            : { throttle: 0, turn: 0 },
        mass: definition.mass,
        actuators: definition.actuators,
        profile: definition.profile,
        envelope: definition.envelope,
        maxForwardSpeed:
          enabled && straightCruise(ship, input!)
            ? compiledCruiseSpeed(definition.actuators)
            : definition.speed.forward,
        maxReverseSpeed: definition.speed.reverse,
      };
      const control = dark
        ? darkThrust(ordinary, ordinary.mass.massKg)
        : ordinary;
      if (dark) {
        const ids = (of: typeof isMainDrive) =>
          new Set(control.actuators.filter(of).map((a) => a.id));
        heldBack.set(ship.shipId, ids(heldInTheDark));
        overdriven.set(ship.shipId, { mode: "", mains: ids(isMainDrive) });
        controls.push(control);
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
            definition.speed.forward * AFTERBURNER.speed,
            { sprint: inField || !!input?.sprint },
            {
              characterId: actor?.id ?? "",
              connectionId: actor
                ? ctx.db.inputControl.characterId.find(actor.id)?.connectionId
                : undefined,
            },
            hooks.afterburner,
          );
          overdriven.set(ship.shipId, {
            ...drive.overdriven,
            mode: inField ? "" : drive.overdriven.mode,
          });
          controls.push(inField ? control : drive.control);
        }
      } else controls.push(control);
      if (
        !cached &&
        !flightDirty &&
        !enabled &&
        !inField &&
        !dark &&
        definition.status === "ready"
      ) {
        const burner = hooks.afterburner?.read(ship.shipId);
        if (!burner || (!burner.heat && !burner.mode && !burner.requested))
          canSettleFlight.set(ship.shipId, { definition, outline });
      }
    }
    if (transit && inField) {
      const ceiling =
        definition.status === "ready"
          ? compiledCruiseSpeed(definition.actuators)
          : 0;
      const held =
        helm &&
        actor?.id === transit.characterId &&
        transit.systemId === systemId &&
        ctx.db.inputControl.characterId.find(transit.characterId)
          ?.connectionId === transit.connectionId;
      if (!held) {
        updates.push({ ...transit, speed: 0, reason: "Helm control lost" });
      } else if (!enabled || !ceiling || !hooks.transit?.ready(ship.shipId)) {
        // A refit, damage or power solve can leave one tick without a reading.
        // Coast briefly. A proven loss, or one that persists, ends the run.
        if (
          (transit.holdTicks ?? 0) < TRANSIT_HOLD_TICKS &&
          hooks.transit?.holds?.(ship.shipId, transit.characterId)
        )
          flights.set(ship.shipId, {
            ship,
            row: transit,
            ceiling,
            turn: 0,
            control: { mass: definition.mass, actuators: [] },
            hold: true,
          });
        else updates.push({ ...transit, speed: 0, reason: "Drive offline" });
      } else {
        flights.set(ship.shipId, {
          ship,
          row: transit,
          ceiling,
          turn: age < 300000n ? input!.turn : 0,
          control: controls[controls.length - 1],
        });
      }
    }
  }
  const stars: { x: number; y: number; radius: number }[] = [];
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
    rockRows.set(body.id, motion);
    bodies.push({
      ...motion,
      id: body.id,
      massKg: body.massKg,
      inertia: 0.5 * body.massKg * body.radius ** 2,
      radius: body.radius,
      halfLength: 0,
    });
  }
  // A crowded system flies on without its stations rather than standing still.
  const fixed =
    hooks.fixedBodies?.(systemId, [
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
    ]) ?? [];
  if (bodies.length + fixed.length <= 64) bodies.push(...fixed);
  report.bodyCount = bodies.length;
  // Do not truncate/partition an over-budget shared island or move a subset of it.
  if (bodies.length > 64) return rejectIsland("body-budget");
  const result = stepSystemSpace(
    flights.size ? bodies.filter((b) => !flights.has(b.id)) : bodies,
    flights.size ? controls.filter((c) => !flights.has(c.bodyId)) : controls,
    hooks?.zones ? new Set(shipRows.keys()) : undefined,
    undefined,
    stars,
  );
  if (flights.size && !result.exhausted) {
    if (controls.reduce((sum, c) => sum + c.actuators.length, 0) > 1024)
      return rejectIsland("actuator-budget");
    updates.push(...advanceTransit(flights, bodies, [], result));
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
  const consumed = result.consumption.some((s) =>
    s.actuators.some((a) => a.newtonSeconds > 0),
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
  for (const { id } of fixed) changed.delete(id);
  report.advanced = !result.exhausted;
  const before = new Map(bodies.map((body) => [body.id, body]));
  for (const body of result.bodies) {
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
  if (drift)
    for (const id of drift.ids())
      // What waits in another star system is stepped there.
      if (!stored.has(id) && !elsewhere(ctx.db, id, systemId)) drift.settle(id);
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
  const listed = new Set<string>();
  for (const ship of ships) {
    if (skipOutputShips.has(ship.shipId)) continue;
    const current = outputs.get(ship.shipId);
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
    if (!current) dropJets(ctx.db, ship.shipId);
  }
  for (const command of result.commands) {
    if (skipOutputShips.has(command.bodyId)) continue;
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
    const transitNow = hooks.transit?.read(command.bodyId);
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
      !result.exhausted &&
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
  // The step clock already says this sample ran. Without one, write one small clock
  // per active sample. Admission motion stamps are not proof that physics has run.
  if (
    !clock &&
    (report.changedMotions || report.changedOutputs || consumed || zonesChanged)
  )
    ctx.db.worldSystem.id.update({ ...system, lastSimulationTick: sampleTick });
  return report;
}
