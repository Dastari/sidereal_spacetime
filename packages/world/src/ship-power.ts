import { prepareRepairBays } from "./repair-bay";
import { isRunningDark } from "./ship-running-dark";
import {
  suspendShipShields,
  tickShipShields,
  shieldCharging,
} from "./ship-shields";
import { applyPropulsionLoad } from "./ship-propellant";
import { laserPulseJ } from "@sidereal/sim/ship-defense";
import { straightCruise } from "@sidereal/sim/ifcs";
import { consumeInputControl } from "./input-control";
/** S4-2: installed state owns joules; S4-1 compiles only topology and pinned rules. */
import {
  SHARED_SYSTEM_MAX_SHIPS,
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
} from "@sidereal/content/shared-system";
import { prefabPowerFactor as legacyPrefabPowerFactor } from "@sidereal/sim/combat-damage";
import { recordLifecycleEvent } from "./lifecycle";
import { t } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterListFor } from "./active-character";
import {
  compilePrefabShipSystems,
  shipSystemsAvailability,
  type PrefabShipSystemsCompile,
} from "@sidereal/sim/prefab-ship-systems";
import {
  powerDevices,
  stepPower,
  POWER_STEP_SECONDS,
  type PowerDevice,
} from "@sidereal/sim/ship-power";
import {
  JUMP_DRIVE_NOMINAL_POWER_KW,
  isJumpDrivePreCommitPhase,
} from "@sidereal/sim/jump-drive";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { prefabBindingOf } from "./combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  joinLines,
  linesSupplyChanged,
  shipLinesDevice,
} from "./factory-power";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { persistedMountSlotsOf } from "./ship-mounts";
import {
  persistedServiceFeedthroughsOf,
  persistedServiceRoutesOf,
} from "./ship-service-routes";
import { allocateShipChannelViaRoutes } from "@sidereal/sim/ship-service-routes";
import { emptyWindow } from "./simulation-stats";
import {
  lastStepMicros,
  saveStepWindow,
  STEP_MICROS,
  stepWindow,
} from "./world-clock";
import {
  dropPowerLevel,
  isDark,
  powerLevelFor,
  syncPowerLevels,
} from "./ship-power-level";
import { shownFuel, shownTanks, syncFuel } from "./shown-figures";
import {
  burnTickOf,
  devicesOf,
  ensureDurableBurnsOnIsolateMiss,
  saveCharge,
  saveFigures,
  settleCharge,
  withFigures,
  tanksOf,
} from "./ship-running";
import { shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import { systemsWithShips } from "./star-system";
import {
  noteSafetyChecked,
  safetyCheckDue,
  setShipRest,
  shipRestOf,
  wakeShipPower,
  warnUnwokenDrift,
} from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
export const SHIP_POWER_SOLVES_PER_TICK = SHARED_SYSTEM_MAX_SHIPS;
/** Module-local monotonic solve sequence for exact round-robin fairness when >60 ships are awake (#361). */
const LAST_POWER_SOLVE_SEQ = new Map<string, bigint>();
let nextPowerSolveSeq = 1n;
const MAX_POWER_CURSOR_ENTRIES = 1024;
export function clearPowerSolveCursor() {
  LAST_POWER_SOLVE_SEQ.clear();
  nextPowerSolveSeq = 1n;
}
type InstanceRow = NonNullable<
  ReturnType<Db["constructionInstance"]["id"]["find"]>
>;
type StateRow = NonNullable<ReturnType<Db["shipPowerState"]["shipId"]["find"]>>;
type PrefabBinding = NonNullable<ReturnType<typeof prefabBindingOf>>;
type PinnedShip = { instance: InstanceRow; binding: PrefabBinding };
const COMPILES = new Map<string, PrefabShipSystemsCompile>();
/** The instance row carries the whole ship document. Decode it once per ship and
 * pass it on; nothing in a power solve can change the pinned document. */
function pinnedShip(ctx: Pick<Context, "db">, shipId: string): PinnedShip {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  if (!instance || !binding)
    throw Error("Power requires pinned prefab instance");
  return { instance, binding };
}
function compile(
  ctx: Pick<Context, "db">,
  { instance, binding }: PinnedShip,
  serviceRoutes = persistedServiceRoutesOf(ctx.db, instance.id),
) {
  const shipId = instance.id;
  const conditions = [...ctx.db.shipComponentDamage.by_ship.filter(shipId)].map(
    (r) => ({ objectId: r.objectId, performance: r.performance }),
  );
  const mountSlots = persistedMountSlotsOf(ctx.db, shipId);
  const serviceFeedthroughs = persistedServiceFeedthroughsOf(ctx.db, shipId);
  const topology =
    mountSlots.length > 0 ||
    serviceRoutes.length > 0 ||
    serviceFeedthroughs.length > 0
      ? { mountSlots, serviceRoutes, serviceFeedthroughs }
      : undefined;
  const key = JSON.stringify([
    instance.blueprintSha256,
    instance.revision.toString(),
    binding.catalog,
    conditions,
    topology ?? null,
  ]);
  let value = COMPILES.get(key);
  if (!value) {
    value = compilePrefabShipSystems(
      binding.doc,
      binding.catalog,
      conditions,
      topology,
    );
    if (COMPILES.size >= 128) COMPILES.clear();
    COMPILES.set(key, value);
  }
  return value;
}
/** Returns the installed rows, read again only when this call changed one. */
function reconcile(
  ctx: Context,
  shipId: string,
  catalog: string,
  compiled: PrefabShipSystemsCompile,
  policy: "issue" | "compile" | "legacy" | "refit",
) {
  let changed = false;
  /** Before the first change: which devices store energy is about to be another list. */
  const change = () => {
    if (!changed) settleCharge(ctx.db, shipId);
    changed = true;
  };
  const devices = powerDevices(compiled.input);
  const old = devicesOf(ctx.db, shipId);
  const seen = new Set<string>();
  for (const d of devices) {
    const identity = `${catalog}/${d.definition}`;
    const found = old.find(
      (r) =>
        r.mountId === d.id &&
        r.definition.split("/").at(-1)?.split("@")[0] ===
          d.definition.split("@")[0],
    );
    if (found) {
      seen.add(found.id);
      if (found.definition !== identity || found.energyJ > d.capacityJ) {
        change();
        ctx.db.shipPowerDevice.id.update({
          ...found,
          definition: identity,
          energyJ: Math.min(found.energyJ, d.capacityJ),
        });
      }
      continue;
    }
    change();
    const id = ctx.newUuidV4().toString();
    seen.add(id);
    const performance = compiled.input.performance?.[d.id] ?? 1;
    const energyJ = policy === "issue" && d.alive ? d.capacityJ : 0;
    ctx.db.shipPowerDevice.insert({
      id,
      shipId,
      mountId: d.id,
      definition: identity,
      // Charge provisioning is an explicit trusted install action, never a compile effect.
      energyJ,
      running: policy === "legacy" && performance === 1 && d.generationW > 0,
      issuedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    const capacityL = compiled.input.catalog.components.find(
      (c) => c.id === d.definition.split("@")[0],
    )?.fluids.fuelCapacityL;
    if (capacityL)
      ctx.db.shipPropellant.insert({
        id,
        shipId,
        capacityL,
        remainingL: policy === "compile" || policy === "refit" ? 0 : capacityL,
      });
    recordLifecycleEvent(
      ctx,
      {
        objectId: id,
        objectKind: "component",
        definitionRef: identity,
        frameId: shipId,
        ownerId: shipId,
      },
      "component.installed",
      { causationId: `power-install:${id}` },
      { mountId: d.id, energyJ, policy },
    );
  }
  const fuel = new Map(
    tanksOf(ctx.db, shipId).map((tank) => [tank.id, tank.remainingL]),
  );
  let spareJ = 0,
    spareL = 0;
  for (const row of old)
    if (!seen.has(row.id)) {
      change();
      spareJ += row.energyJ;
      spareL += fuel.get(row.id) ?? 0;
      retire(ctx, row);
    }
  if (policy === "refit") pourOver(ctx, shipId, devices, spareJ, spareL);
  if (changed) syncFuel(ctx.db, shipId);
  return changed ? devicesOf(ctx.db, shipId) : old;
}
/** A shipyard fills what it leaves in the ship with what was in the tanks and batteries that it took
 * out. New ones are empty, so changing parts never makes fuel or charge. */
function pourOver(
  ctx: Context,
  shipId: string,
  devices: ReturnType<typeof powerDevices>,
  energyJ: number,
  fuelL: number,
) {
  const capacityJ = new Map(devices.map((d) => [d.id, d.capacityJ]));
  for (const row of devicesOf(ctx.db, shipId)) {
    const more = Math.min(
      energyJ,
      (capacityJ.get(row.mountId) ?? 0) - row.energyJ,
    );
    if (!(more > 0)) continue;
    energyJ -= more;
    ctx.db.shipPowerDevice.id.update({ ...row, energyJ: row.energyJ + more });
  }
  for (const tank of tanksOf(ctx.db, shipId)) {
    const more = Math.min(fuelL, tank.capacityL - tank.remainingL);
    if (!(more > 0)) continue;
    fuelL -= more;
    ctx.db.shipPropellant.id.update({
      ...tank,
      remainingL: tank.remainingL + more,
    });
  }
}
function retire(
  ctx: Context,
  row: NonNullable<ReturnType<Db["shipPowerDevice"]["id"]["find"]>>,
) {
  recordLifecycleEvent(
    ctx,
    {
      objectId: row.id,
      objectKind: "component",
      definitionRef: row.definition,
      frameId: row.shipId,
      ownerId: row.shipId,
    },
    "component.removed",
    { causationId: `power-retire:${row.id}` },
    { mountId: row.mountId, energyJ: row.energyJ },
  );
  if (
    row.mountId.startsWith("mount:") &&
    row.definition.includes("laser-cannon.")
  ) {
    ctx.db.shipWeaponCharge.key.delete(row.shipId + "/" + row.mountId.slice(6));
  }
  if (row.definition.includes("/drone-bay."))
    ctx.db.shipRepairBay.deviceId.delete(row.id);
  ctx.db.shipPropellant.id.delete(row.id);
  ctx.db.shipDeviceSwitch.deviceId.delete(row.id);
  ctx.db.shipPowerDevice.id.delete(row.id);
}
/** Called only by trusted prefab install. Existing matching devices retain their UUID/J. */
export function installPrefabPower(
  ctx: Context,
  shipId: string,
  policy: "issue" | "refit" = "issue",
) {
  const marker = ctx.db.shipPowerInstallation.shipId.find(shipId);
  if (!marker)
    ctx.db.shipPowerInstallation.insert({
      shipId,
      initializedMicros: ctx.timestamp.microsSinceUnixEpoch,
      policy: "issued",
      lastSolvedTick: 0n,
    });
  else {
    // The caller may already have dropped the solved row, so the marker takes
    // over from the fleet clock. A reinstall can never solve one tick twice.
    const fleetTick = fleetSolve(ctx.db)?.tick ?? 0n;
    const policy =
      marker.policy === "legacy-pending" ? "issued" : marker.policy;
    const lastSolvedTick =
      marker.lastSolvedTick > fleetTick ? marker.lastSolvedTick : fleetTick;
    if (policy !== marker.policy || lastSolvedTick !== marker.lastSolvedTick)
      ctx.db.shipPowerInstallation.shipId.update({
        ...marker,
        policy,
        lastSolvedTick,
      });
  }
  const pinned = pinnedShip(ctx, shipId);
  reconcile(ctx, shipId, pinned.binding.catalog, compile(ctx, pinned), policy);
  ctx.db.shipPowerState.shipId.delete(shipId);
  dropPowerLevel(ctx.db, shipId);
  wakeShipPower(ctx.db, shipId);
}
function initializeLegacy(
  ctx: Context,
  marker: NonNullable<
    ReturnType<Db["shipPowerInstallation"]["shipId"]["find"]>
  >,
  catalog: string,
  compiled: PrefabShipSystemsCompile,
) {
  const { shipId } = marker;
  const legacy = marker.policy === "legacy-pending";
  const installed = reconcile(
    ctx,
    shipId,
    catalog,
    compiled,
    legacy ? "legacy" : "compile",
  );
  if (legacy) {
    restoreKnownLegacyDerating(ctx, shipId, compiled);
    ctx.db.shipPowerInstallation.shipId.update({
      ...marker,
      policy: "legacy-running",
    });
  }
  return installed;
}
/** Only remove a proven old power factor; unrelated physical reductions remain unchanged. */
function restoreKnownLegacyDerating(
  ctx: Context,
  shipId: string,
  compiled: PrefabShipSystemsCompile,
) {
  const { fittings, factor, physical } = legacyDerating(ctx, shipId, compiled);
  if (factor >= 1) return;
  let corrected = false;
  for (const f of fittings) {
    const mount = prefabSourceMountId(f.sourceDeviceId);
    if (!mount || f.revision < 1n) continue;
    const actual = physical(mount),
      expected = actual * factor;
    if (Math.abs(f.availability - expected) > 1e-9 || f.availability >= actual)
      continue;
    const receipt = ctx.db.constructionFlightReceipt.id.find(
      JSON.stringify([
        "server-flight-damage",
        `combat-damage:${f.id}:${f.revision - 1n}`,
      ]),
    );
    if (!receipt) continue;
    try {
      const record = JSON.parse(receipt.requestJson),
        event = JSON.parse(record.event);
      if (
        record.result !== "applied" ||
        event.id !== `combat-damage:${f.id}:${f.revision - 1n}` ||
        event.shipId !== shipId ||
        event.fittingId !== f.id ||
        String(event.expectedFittingRevision) !== String(f.revision - 1n) ||
        !Number.isFinite(event.lossFraction) ||
        event.lossFraction <= 0 ||
        event.lossFraction > 1 ||
        (record.sourceCreatedMicros !== undefined &&
          BigInt(record.sourceCreatedMicros) >=
            ctx.db.shipPowerClock.id.find(0)!.legacyCutoffMicros) ||
        event.sourceEventId?.startsWith(`combat-damage:${shipId}:`) !== true
      )
        continue;
      ctx.db.constructionFlightFitting.id.update({
        ...f,
        availability: actual,
        revision: f.revision + 1n,
      });
      corrected = true;
    } catch {
      /* Unknown provenance stays conservative. */
    }
  }
  const binding = ctx.db.constructionFlightBinding.shipId.find(shipId);
  if (corrected && binding)
    ctx.db.constructionFlightBinding.shipId.update({
      ...binding,
      revision: binding.revision + 1n,
    });
}
function legacyDerating(
  ctx: Context,
  shipId: string,
  compiled: PrefabShipSystemsCompile,
) {
  const fittings = [
    ...ctx.db.constructionFlightFitting.by_ship.filter(shipId),
  ].filter((f) => f.installed && f.powered);
  const fitted = new Set(
    fittings.map((f) => prefabSourceMountId(f.sourceDeviceId)),
  );
  const definitions = new Map(
    compiled.input.catalog.components.map((d) => [d.id, d]),
  );
  const mounts = compiled.input.components.map((p) => ({
    mountId: p.id.slice("mount:".length),
    generationKw: definitions.get(p.componentId)!.power.generationKw,
    activeKw: definitions.get(p.componentId)!.power.activeKw,
    fitted: fitted.has(p.id.slice("mount:".length)),
  }));
  const physical = (id: string) =>
    compiled.input.performance?.[`mount:${id}`] ?? 1;
  const factor = legacyPrefabPowerFactor(mounts, physical);
  return { fittings, factor, physical };
}
/** Queued pre-runtime events may drain after the one-time cleanup. Preserve their original
 * receipt payload but apply only proven physical loss, never raise current availability. */
export function legacyQueuedPowerDamageLoss(
  ctx: Context,
  event: {
    id: string;
    shipId: string;
    fittingId: string;
    sourceEventId: string;
    createdMicros: bigint;
    lossFraction: number;
    expectedFittingRevision: bigint;
  },
  fitting: NonNullable<
    ReturnType<Db["constructionFlightFitting"]["id"]["find"]>
  >,
) {
  const clock = ctx.db.shipPowerClock.id.find(0);
  const marker = ctx.db.shipPowerInstallation.shipId.find(event.shipId);
  if (
    !clock ||
    event.createdMicros >= clock.legacyCutoffMicros ||
    (marker?.policy !== "legacy-pending" &&
      marker?.policy !== "legacy-running") ||
    event.id !== `combat-damage:${fitting.id}:${fitting.revision}` ||
    event.expectedFittingRevision !== fitting.revision ||
    !event.sourceEventId.startsWith(`combat-damage:${event.shipId}:`) ||
    !fitting.installed ||
    !fitting.powered
  )
    return event.lossFraction;
  const { factor, physical } = legacyDerating(
    ctx,
    event.shipId,
    compile(ctx, pinnedShip(ctx, event.shipId)),
  );
  const mount = prefabSourceMountId(fitting.sourceDeviceId);
  if (!mount || factor >= 1) return event.lossFraction;
  const actual = physical(mount);
  const oldTarget = fitting.availability * (1 - event.lossFraction);
  if (oldTarget >= actual || Math.abs(oldTarget - actual * factor) > 1e-9)
    return event.lossFraction;
  return fitting.availability > 0
    ? 1 - Math.min(fitting.availability, actual) / fitting.availability
    : 0;
}
/** Trusted refit lifecycle, never exposed as a client reducer. A replacement at the SAME
 * socket/component retires the old UUID. Compiler recreation is empty, not issue stock. */
export function replaceInstalledPowerDevice(
  ctx: Context,
  shipId: string,
  mountId: string,
  expectedDeviceId: string,
) {
  const installed = devicesOf(ctx.db, shipId).find(
    (device) => device.id === expectedDeviceId,
  );
  if (installed?.mountId !== mountId)
    throw Error("Power device replacement revision mismatch");
  const pinned = pinnedShip(ctx, shipId);
  const compiled = compile(ctx, pinned);
  if (!compiled.input.components.some((p) => p.id === mountId))
    throw Error("Installed power mount required");
  settleCharge(ctx.db, shipId);
  retire(ctx, installed);
  reconcile(ctx, shipId, pinned.binding.catalog, compiled, "compile");
  invalidate(
    ctx,
    shipId,
    ctx.db.shipPowerState.shipId.find(shipId),
    fleetSolve(ctx.db)?.tick ?? 0n,
  );
  markShipSystemsDirty(ctx, shipId, "refit");
  markShipFlightDirty(ctx, shipId);
}
/** No wall-clock catch-up: server downtime freezes energy; repeat schedule calls solve once.
 *
 * `fleetSolve` is the shared freshness stamp. When this returns, every remaining
 * `shipPowerState` row was solved then; a ship that was skipped, failed or left the island
 * has no row. An idle ship therefore needs no write of its own, and the stamp itself is
 * the world step's own clock row. */
export function stepShipPower(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    tick = now / 50_000n;
  const existingClock = ctx.db.shipPowerClock.id.find(0);
  const clock = existingClock ?? {
    id: 0,
    legacyCutoffMicros: now,
    lastTick: 0n,
    admissionValid: true,
    solvedMicros: 0n,
  };
  const last = fleetSolve(ctx.db) ?? { tick: 0n, micros: 0n };
  const admitted: ShipMotionRow[] = [];
  let valid = true;
  // Every star system has a total-ship safety limit; resting ships do not consume the
  // per-tick active solve budget (#361).
  for (const systemId of systemsWithShips(ctx.db)) {
    let count = 0;
    for (const motion of shipMotionsIn(ctx.db, systemId)) {
      if (++count > SHARED_SYSTEM_MAX_TOTAL_SHIPS) {
        valid = false;
        break;
      }
      admitted.push(motion);
    }
  }
  // Nothing solves during an overflow, so the stamp must not advance. It also never
  // goes back: rows solved ahead of a rewound clock stay in the future and are refused.
  // A repeated tick keeps its first solve time, so the repeat cannot extend its 100 ms life.
  const nextClock = {
    ...clock,
    ...(valid && tick > last.tick
      ? {}
      : { lastTick: last.tick, solvedMicros: last.micros }),
    admissionValid: valid,
  };
  if (!existingClock) ctx.db.shipPowerClock.insert(nextClock);
  else if (
    nextClock.lastTick !== clock.lastTick ||
    nextClock.solvedMicros !== clock.solvedMicros ||
    nextClock.admissionValid !== clock.admissionValid
  )
    ctx.db.shipPowerClock.id.update(nextClock);
  stampWorldStep(ctx.db, now);
  if (!valid) {
    // Invalid historical/manual admission already exceeds the physics contract. Fail the
    // entire fleet closed, never integrate a partial island or throw the character/world tick.
    if (clock.admissionValid)
      for (const actor of ctx.db.character.iter()) {
        suspendShipShields(ctx, actor.shipId);
        clearShipControl(ctx.db, actor.shipId);
      }
    syncPowerLevels(ctx.db, nextClock, []);
    return;
  }
  const current = new Set<string>();
  const written = new Set<string>();
  const awakeMotions: typeof admitted = [];
  const safetyRecheck = new Set<string>();
  for (const motion of admitted) {
    const shipId = motion.shipId;
    const rest = shipRestOf(ctx.db, shipId);
    if (rest?.power && tick > last.tick) {
      const safetyDue = safetyCheckDue(shipId, "power", tick);
      const fastGuardsOk =
        Boolean(ctx.db.ship.id.find(shipId)) &&
        !ctx.db.shipSystemsDirty.shipId.find(shipId) &&
        !ctx.db.station?.shipId.find(shipId)?.occupantId &&
        ctx.db.shipTransit?.shipId.find(shipId)?.reason !== "" &&
        !ctx.db.shipAfterburner?.shipId.find(shipId)?.mode &&
        !shipJumpDriveDevice(ctx.db, shipId) &&
        burnTickOf(ctx.db, shipId) < last.tick &&
        (ctx.db.shipPowerLevel
          ? !!ctx.db.shipPowerLevel.shipId.find(shipId)
          : !!ctx.db.shipPowerState.shipId.find(shipId));
      if (fastGuardsOk && !safetyDue) {
        current.add(shipId);
        continue;
      }
      if (safetyDue) safetyRecheck.add(shipId);
    }
    awakeMotions.push(motion);
  }
  const awakeCandidates = awakeMotions.flatMap((motion) => {
    const instance = ctx.db.constructionInstance.id.find(motion.shipId);
    const binding =
      instance && ctx.db.ship.id.find(instance.id) && prefabBindingOf(instance);
    return instance && binding ? [{ instance, binding, motion }] : [];
  });
  let selected: typeof awakeCandidates;
  if (awakeCandidates.length > SHIP_POWER_SOLVES_PER_TICK) {
    // Fair oldest-solved-first batching so >60 simultaneously awake ships keep advancing
    // without overflowing the per-tick solve budget or shutting down the fleet (#361).
    const ordered = awakeCandidates
      .map((entry) => {
        const id = entry.instance.id;
        const lastSeq = LAST_POWER_SOLVE_SEQ.get(id) ?? 0n;
        return { entry, lastSeq };
      })
      .sort((a, b) =>
        a.lastSeq < b.lastSeq
          ? -1
          : a.lastSeq > b.lastSeq
            ? 1
            : a.entry.instance.id < b.entry.instance.id
              ? -1
              : a.entry.instance.id > b.entry.instance.id
                ? 1
                : 0,
      );
    selected = ordered.slice(0, SHIP_POWER_SOLVES_PER_TICK).map((x) => x.entry);
    for (const deferred of ordered.slice(SHIP_POWER_SOLVES_PER_TICK))
      current.add(deferred.entry.instance.id);
  } else {
    selected = awakeCandidates.sort((a, b) =>
      a.instance.id < b.instance.id
        ? -1
        : a.instance.id > b.instance.id
          ? 1
          : 0,
    );
  }
  if (LAST_POWER_SOLVE_SEQ.size >= MAX_POWER_CURSOR_ENTRIES)
    LAST_POWER_SOLVE_SEQ.clear();
  for (const pinned of selected) {
    const { instance, binding, motion } = pinned;
    const shipId = instance.id;
    LAST_POWER_SOLVE_SEQ.set(shipId, nextPowerSolveSeq++);
    if (tick > last.tick)
      ensureDurableBurnsOnIsolateMiss(ctx.db, shipId, last.tick);
    let marker = ctx.db.shipPowerInstallation.shipId.find(shipId);
    if (!marker) {
      const legacy =
        instance.createdMicros < clock.legacyCutoffMicros &&
        motion.serverTick < clock.legacyCutoffMicros / 50_000n;
      marker = ctx.db.shipPowerInstallation.insert({
        shipId,
        initializedMicros: now,
        policy: legacy ? "legacy-pending" : "unissued",
        lastSolvedTick: 0n,
      });
    }

    const row = ctx.db.shipSystemsState.shipId.find(shipId);
    const previous = ctx.db.shipPowerState.shipId.find(shipId);
    if (
      !row ||
      ctx.db.shipSystemsDirty.shipId.find(shipId) ||
      row.instanceRevision !== instance.revision
    ) {
      if (safetyRecheck.has(shipId)) warnUnwokenDrift(shipId, "power");
      invalidate(ctx, shipId, previous, last.tick);
      continue;
    }
    // A stored row was last solved at the previous fleet stamp, whatever its own tick says.
    const lastSolvedTick = previous
      ? solvedTickOf(previous, last.tick)
      : marker.lastSolvedTick;
    if (
      previous &&
      lastSolvedTick >= tick &&
      previous.inputHash === row.inputHash &&
      previous.instanceRevision === instance.revision
    ) {
      current.add(shipId);
      continue;
    }
    const serviceRoutes = persistedServiceRoutesOf(ctx.db, shipId);
    const compiled = compile(ctx, pinned, serviceRoutes);
    if (compiled.inputHash !== row.inputHash) {
      if (safetyRecheck.has(shipId)) warnUnwokenDrift(shipId, "power");
      markShipSystemsDirty(ctx, shipId, "backfill");
      invalidate(ctx, shipId, previous, last.tick);
      continue;
    }
    const installed = initializeLegacy(ctx, marker, binding.catalog, compiled);
    // Already solved this tick under an older compile. Consumers refuse the mismatched row.
    if (lastSolvedTick >= tick) {
      if (previous) current.add(shipId);
      continue;
    }
    const station = ctx.db.station?.shipId.find(shipId);
    const actor =
      station?.operational && station.occupantId
        ? ctx.db.character.id.find(station.occupantId)
        : undefined;
    const command =
      actor?.connected && actor.shipId === shipId
        ? ctx.db.input.characterId.find(actor.id)
        : undefined;
    const fieldActive = ctx.db.shipTransit?.shipId.find(shipId)?.reason === "";
    const mode =
      fieldActive ||
      (actor &&
        command &&
        straightCruise(motion, command) &&
        command.updatedMicros <= now &&
        now - command.updatedMicros < 300000n &&
        consumeInputControl(ctx, actor.id))
        ? "cruise"
        : "combat";
    const { fuel, devices, isolated } = prepareShipPowerDevices(
      ctx.db,
      shipId,
      compiled,
      installed,
      mode,
      fieldActive,
    );
    const driveSupply = applyPropulsionLoad(
      ctx.db,
      shipId,
      compiled,
      devices,
      installed,
      lastSolvedTick,
      tick,
      isolated,
    );
    const disrupted = new Set(
      [...ctx.db.shipDisruption.by_ship.filter(shipId)]
        .filter((row) => row.untilMicros > now)
        .map((row) => row.mountId.replace(/^mount:/, "")),
    );
    const charging = mode === "combat" && shieldCharging(ctx, shipId);
    for (const d of devices) {
      if (disrupted.has(d.id.replace(/^mount:/, ""))) {
        d.alive = false;
        d.demandW = 0;
        d.generationW = 0;
      } else if (d.definition.startsWith("shield-") && !charging) {
        d.demandW = mode === "cruise" ? 0 : Math.min(d.demandW, d.idleW);
      }
    }
    // The combat solver budgets steady active demand. Lasers instead draw
    // that allowance while charging, then drop to idle. Debit only the
    // delivered load above idle, after network and physical route losses.
    const chargeLasers: ((supply: Readonly<Record<string, number>>) => void)[] =
      [];
    let lasersSteady = true;
    for (const d of devices) {
      if (
        isolated.has(d.id) ||
        !d.definition.startsWith("laser-cannon.") ||
        !d.id.startsWith("mount:")
      )
        continue;
      const component = compiled.input.catalog.components.find(
        (c) => c.id === d.definition.split("@")[0],
      );
      const installedLaser = installed.find((r) => r.mountId === d.id);
      if (!installedLaser || !component) continue;
      const capacity = laserPulseJ(component);
      if (!capacity) continue;
      const key = shipId + "/" + d.id.slice(6);
      const prev = ctx.db.shipWeaponCharge.key.find(key);
      const initial =
        d.alive && prev?.deviceId === installedLaser.id
          ? Math.min(prev.energyJ, capacity)
          : 0;
      if (d.alive && initial < capacity) lasersSteady = false;
      // The mount follows the target all the time, also when the pulse is ready.
      const heldW = d.idleW + (d.mountW ?? 0);
      d.demandW = Math.min(
        d.demandW,
        heldW + (capacity - initial) / POWER_STEP_SECONDS,
      );
      chargeLasers.push((supply) => {
        const delivered = d.alive
          ? Math.max(0, d.demandW * (supply[d.id] ?? 0) - heldW) *
            POWER_STEP_SECONDS
          : 0;
        const energyJ = Math.min(capacity, initial + delivered);
        if (prev?.deviceId === installedLaser.id && energyJ === prev.energyJ)
          return;
        lasersSteady = false;
        const next = { key, deviceId: installedLaser.id, energyJ };
        if (prev) ctx.db.shipWeaponCharge.key.update(next);
        else ctx.db.shipWeaponCharge.insert(next);
      });
    }
    const advanceBays = prepareRepairBays(
      ctx,
      shipId,
      compiled.input,
      devices,
      isolated,
      fieldActive,
    );
    const lines = shipLinesDevice(ctx, shipId);
    const jumpDrive = shipJumpDriveDevice(ctx.db, shipId);
    const extraDevices = [
      ...(lines ? [lines] : []),
      ...(jumpDrive ? [jumpDrive] : []),
    ];
    let powerNetworks: Parameters<typeof stepPower>[1] =
      compiled.report.networks;
    if (lines) powerNetworks = joinLines(powerNetworks, devices);
    if (jumpDrive)
      powerNetworks = joinPowerDevice(
        powerNetworks,
        devices,
        JUMP_DRIVE_POWER_DEVICE_ID,
      );
    const result = stepPower(
      extraDevices.length ? [...devices, ...extraDevices] : devices,
      powerNetworks,
      installed.map((r) => ({
        id: r.mountId,
        uuid: r.id,
        energyJ: r.energyJ,
        running: r.running,
      })),
    );
    let devicesSteady = true;
    for (const state of result.devices) {
      if (state.id === lines?.id || state.id === jumpDrive?.id) continue;
      const old = installed.find((r) => r.id === state.uuid)!;
      if (old.energyJ !== state.energyJ || old.running !== state.running)
        devicesSteady = false;
      if (old.running !== state.running)
        ctx.db.shipPowerDevice.id.update({
          ...old,
          energyJ: state.energyJ,
          running: state.running,
        });
    }
    const stores = new Set(
      devices.filter((d) => d.capacityJ > 0).map((d) => d.id),
    );
    const chargeChanged = saveCharge(
      ctx.db,
      shipId,
      result.devices
        .filter((state) => stores.has(state.id) || state.energyJ > 0)
        .map((state) => ({ id: state.uuid, energyJ: state.energyJ })),
    );
    const supply = Object.fromEntries(
      devices.map((d) => [
        d.id,
        isolated.has(d.id)
          ? 0
          : (result.supply[d.id] ?? 0) * driveSupply(d, fuel[d.id]?.fuel ?? 1),
      ]),
    );
    // When persisted power service routes exist on this ship, route live power delivery
    // through `allocateConstructionServices` so severed conduits/feedthroughs cut supply.
    const hasPowerRoutes = serviceRoutes.some((r) => r.networkKind === "power");
    if (hasPowerRoutes) {
      const shipFeedthroughs = persistedServiceFeedthroughsOf(ctx.db, shipId);
      const stateById = new Map(result.devices.map((s) => [s.id, s]));
      const routeSupplies = devices
        .map((d) => {
          const st = stateById.get(d.id);
          const genJ = st?.running ? d.generationW * POWER_STEP_SECONDS : 0;
          const batJ =
            d.capacityJ > 0 && st
              ? Math.min(st.energyJ, d.dischargeW * POWER_STEP_SECONDS)
              : 0;
          return { portId: d.id, availableQuantity: genJ + batJ };
        })
        .filter((s) => s.availableQuantity > 0);
      const routeDemands = devices
        .filter((d) => d.alive && d.demandW > 0)
        .map((d) => ({
          portId: d.id,
          requestedQuantity: d.demandW * POWER_STEP_SECONDS,
          priority: Math.max(0, Math.min(255, 255 - d.priority)),
        }));
      const routed = allocateShipChannelViaRoutes({
        channel: "power",
        nodeIds: devices.map((d) => d.id),
        routes: serviceRoutes,
        feedthroughs: shipFeedthroughs,
        supplies: routeSupplies,
        demands: routeDemands,
        seconds: POWER_STEP_SECONDS,
      });
      for (const dem of routeDemands) {
        supply[dem.portId] = Math.min(
          supply[dem.portId] ?? 0,
          routed.deliveredFraction[dem.portId] ?? 0,
        );
      }
    }
    if (lines) supply[lines.id] = result.supply[lines.id] ?? 0;
    if (jumpDrive) supply[jumpDrive.id] = result.supply[jumpDrive.id] ?? 0;
    for (const charge of chargeLasers) charge(supply);
    advanceBays?.(supply);
    const coreIds = compiled.input.components
      .filter((p) => p.componentId.startsWith("computer-core."))
      .map((p) => p.id);
    for (const id of coreIds)
      if ((compiled.input.performance?.[id] ?? 1) < 1) supply[id] = 0;
    const corePowered = coreIds.some(
      (id) =>
        (compiled.input.performance?.[id] ?? 1) === 1 && (supply[id] ?? 0) >= 1,
    );
    let capacityHp = 0,
      rechargePerS = 0,
      delayS = 0,
      emitter = false,
      generator = false;
    for (const d of devices) {
      if (!d.definition.startsWith("shield-")) continue;
      const shield = compiled.input.catalog.components.find(
        (c) => c.id === d.definition.split("@")[0],
      )?.shield;
      if (!shield) continue;
      const ready = d.alive && (supply[d.id] ?? 0) >= 1;
      if (shield.role === "emitter") {
        emitter ||= ready;
        continue;
      }
      const condition = compiled.input.performance?.[d.id] ?? 1;
      capacityHp += shield.capacityHp * condition;
      if (ready) {
        generator = true;
        rechargePerS += shield.rechargePerS * condition;
        delayS = Math.max(delayS, shield.rechargeDelayS);
      }
    }
    const shieldsSteady = tickShipShields(
      ctx,
      shipId,
      capacityHp,
      charging ? rechargePerS : 0,
      delayS,
      mode === "combat" && corePowered && emitter && generator,
    );
    const supplyJson = JSON.stringify(supply);
    const next = {
      shipId,
      instanceRevision: instance.revision,
      inputHash: row.inputHash,
      tick,
      solvedMicros: now,
      energyJ: result.devices.reduce((n, s) => n + s.energyJ, 0),
      generationW:
        result.networks.reduce((n, r) => n + r.generationJ, 0) /
        POWER_STEP_SECONDS,
      demandW: devices.reduce(
        (n, d) => n + d.demandW,
        (lines?.demandW ?? 0) + (jumpDrive?.demandW ?? 0),
      ),
      brownout: result.networks.some((r) => r.brownout),
      corePowered,
      supplyJson,
      networksJson: JSON.stringify(result.networks),
    };
    const figuresChanged = saveFigures(ctx.db, shipId, next);
    const solveChanged = !previous || !sameSolve(previous, next);
    if (solveChanged) {
      written.add(shipId);
      if (previous) ctx.db.shipPowerState.shipId.update(next);
      else ctx.db.shipPowerState.insert(next);
      wakeShipPower(ctx.db, shipId);
    }
    current.add(shipId);
    if (lines) linesSupplyChanged(ctx, shipId, previous, supply);
    if (
      !previous ||
      previous.supplyJson !== supplyJson ||
      previous.corePowered !== corePowered
    )
      markShipFlightDirty(ctx, shipId);
    if (!corePowered || (previous && !previous.corePowered))
      clearShipControl(ctx.db, shipId);
    const canRest =
      !solveChanged &&
      !figuresChanged &&
      !chargeChanged &&
      devicesSteady &&
      driveSupply.steady &&
      shieldsSteady &&
      (!charging || capacityHp === 0) &&
      lasersSteady &&
      (advanceBays ? advanceBays.steady : true) &&
      !lines &&
      !jumpDrive &&
      disrupted.size === 0 &&
      mode === "combat" &&
      !fieldActive &&
      !station?.occupantId &&
      marker.policy !== "legacy-pending";
    if (canRest) {
      noteSafetyChecked(shipId, "power", tick);
      if (!shipRestOf(ctx.db, shipId)?.power)
        setShipRest(ctx.db, shipId, { power: true, checkedTick: tick });
    } else {
      if (safetyRecheck.has(shipId)) warnUnwokenDrift(shipId, "power");
      if (shipRestOf(ctx.db, shipId)?.power)
        setShipRest(ctx.db, shipId, { power: false });
    }
  }
  // The shared stamp must never vouch for a ship this step did not solve, such as one
  // that left the island. The count keeps the normal step from decoding every row again.
  if (ctx.db.shipPowerState.count() !== BigInt(current.size))
    for (const row of [...ctx.db.shipPowerState.iter()])
      if (!current.has(row.shipId)) dropSolve(ctx, row, last.tick);
  syncPowerLevels(
    ctx.db,
    { lastTick: fleetSolve(ctx.db)?.tick ?? 0n, admissionValid: valid },
    written,
  );
}
/** Everything a consumer reads except when it was solved and the totals, which are in
 * `ship_running`. What each network moved is part of the totals. */
function sameSolve(a: StateRow, b: StateRow) {
  return (
    a.instanceRevision === b.instanceRevision &&
    a.inputHash === b.inputHash &&
    isDark(a) === isDark(b) &&
    a.brownout === b.brownout &&
    a.corePowered === b.corePowered &&
    a.supplyJson === b.supplyJson
  );
}
function solvedTickOf(row: { tick: bigint }, fleetTick: bigint) {
  return row.tick > fleetTick ? row.tick : fleetTick;
}
/** When the whole admitted fleet was last solved. That is the last world step, unless the
 * power clock row holds a later or a kept solve (see the table). A row from before
 * `solvedMicros` existed gives only its tick: use the step in that tick, or its start,
 * which is never later than the solve and so can only shorten a row's life. */
export function fleetSolve(db: ReadContext["db"]) {
  const clock = db.shipPowerClock.id.find(0);
  if (!clock) return undefined;
  const step = lastStepMicros(db);
  const stepTick = step === undefined ? undefined : step / STEP_MICROS;
  if (step && stepTick! > clock.lastTick && clock.admissionValid)
    return { tick: stepTick!, micros: step };
  return {
    tick: clock.lastTick,
    micros:
      clock.solvedMicros ||
      (step && stepTick === clock.lastTick
        ? step
        : clock.lastTick * STEP_MICROS),
  };
}
/** The fleet solve is part of this world step. The end of the step writes the same row
 * again with its statistics, which costs nothing extra in one transaction. */
function stampWorldStep(db: Db, now: bigint) {
  const window = stepWindow(db);
  if (window?.last !== now)
    saveStepWindow(db, window ? { ...window, last: now } : emptyWindow(now, 0));
}
/** Remove a solve. The marker keeps its tick, so a later solve neither repeats this
 * tick nor loses the flight impulse that still has to be paid for. */
function dropSolve(ctx: Context, row: StateRow, fleetTick: bigint) {
  ctx.db.shipPowerState.shipId.delete(row.shipId);
  dropPowerLevel(ctx.db, row.shipId);
  wakeShipPower(ctx.db, row.shipId);
  const marker = ctx.db.shipPowerInstallation.shipId.find(row.shipId);
  const lastSolvedTick = solvedTickOf(row, fleetTick);
  if (marker && marker.lastSolvedTick < lastSolvedTick)
    ctx.db.shipPowerInstallation.shipId.update({ ...marker, lastSolvedTick });
}
function clearShipControl(db: Db, shipId: string) {
  for (const actor of db.character.by_ship.filter(shipId)) {
    const input = db.input.characterId.find(actor.id);
    if (input && (input.throttle || input.turn))
      db.input.characterId.update({
        ...input,
        throttle: 0,
        turn: 0,
      });
  }
}
function invalidate(
  ctx: Context,
  shipId: string,
  row: ReturnType<Db["shipPowerState"]["shipId"]["find"]>,
  fleetTick: bigint,
) {
  suspendShipShields(ctx, shipId);
  if (row) {
    dropSolve(ctx, row, fleetTick);
    markShipFlightDirty(ctx, shipId);
  }
  clearShipControl(ctx.db, shipId);
}
type PowerReadContext = {
  db: ReadContext["db"];
  timestamp?: Context["timestamp"];
};
/** The stored row of a clean, matching compile with its effective solve time. It says
 * nothing about age: callers must still apply `solveAge`. */
function matchedSolve(
  ctx: PowerReadContext,
  shipId: string,
  instance?: InstanceRow,
) {
  // Views have no clock. Which tick was solved last does not change their answer, so they read
  // the level, and the state only for a figure or a tick (ship-power-level.ts).
  const timed = (stored: StateRow): StateRow => {
    const fleet = fleetSolve(ctx.db)!;
    return {
      ...withFigures(ctx.db, stored),
      tick: solvedTickOf(stored, fleet.tick),
      solvedMicros:
        stored.tick >= fleet.tick ? stored.solvedMicros : fleet.micros,
    };
  };
  const level = powerLevelFor(ctx.db, shipId, timed);
  const row = level ?? ctx.db.shipPowerState.shipId.find(shipId);
  if (
    !row ||
    (!level &&
      (!ctx.db.shipPowerClock.id.find(0)?.admissionValid ||
        row.tick !== row.solvedMicros / 50_000n)) ||
    ctx.db.shipSystemsDirty.shipId.find(shipId)
  )
    return undefined;
  const compiled = ctx.db.shipSystemsState.shipId.find(shipId);
  // Last, because it decodes the whole ship document.
  const revision = (instance ?? ctx.db.constructionInstance.id.find(shipId))
    ?.revision;
  if (
    !compiled ||
    row.inputHash !== compiled.inputHash ||
    row.instanceRevision !== revision ||
    compiled.instanceRevision !== revision
  )
    return undefined;
  if (level) return { row: level, ahead: false };
  return {
    row: timed(row),
    // Only a rewound or missing step can leave a row ahead of the fleet stamp.
    ahead: row.tick > fleetSolve(ctx.db)!.tick,
  };
}
/** Steering, walking and aim input expire this long after they were sent. */
const COMMAND_LIFE_MICROS = 300_000n;
/** Enqueue timestamps can precede a committed scheduled solve by microseconds.
 * The transaction reads that committed state, including across a tick boundary.
 * Permit at most one fixed step ahead; old-state expiry remains exactly 100 ms.
 * Views have no clock and only see the last committed step. */
function solveAge(
  ctx: PowerReadContext,
  { row, ahead }: NonNullable<ReturnType<typeof matchedSolve>>,
): "fresh" | "stale" | "late-command" | "future" {
  if (ahead) return "future";
  if (!ctx.timestamp) return "fresh";
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const age = now - row.solvedMicros;
  if (age < -50_000n || row.tick > now / 50_000n + 1n) {
    // On a busy server a command waits while a later step commits (#230). The state is
    // then newer than the command, not older. Only the stamp of the last world step proves
    // that; after a clock was set back it lies before the solve and nothing is accepted.
    const last = lastStepMicros(ctx.db);
    if (last === undefined || last / 50_000n !== row.tick) return "future";
    return age < -COMMAND_LIFE_MICROS ? "late-command" : "fresh";
  }
  return age > 100_000n ? "stale" : "fresh";
}
/** Current authority only. A missing/dirty compile must never reuse yesterday's power.
 * `tick` and `solvedMicros` are those of the last solve, also when it changed nothing. */
export function currentShipPower(
  ctx: PowerReadContext,
  shipId: string,
  instance?: InstanceRow,
) {
  const solve = matchedSolve(ctx, shipId, instance);
  return solve && solveAge(ctx, solve) === "fresh" ? solve.row : undefined;
}
/** A clean powered solve that only grew too old. Never true for missing, dirty,
 * mismatched, inadmissible or future state. */
export function shipPowerExpired(ctx: PowerReadContext, shipId: string) {
  const solve = matchedSolve(ctx, shipId);
  return !!solve?.row.corePowered && solveAge(ctx, solve) === "stale";
}
/** A clean powered solve of the last world step, read by a command that waited so long that
 * its input has expired. */
export function shipPowerPassedCommand(ctx: PowerReadContext, shipId: string) {
  const solve = matchedSolve(ctx, shipId);
  return !!solve?.row.corePowered && solveAge(ctx, solve) === "late-command";
}
export type PrefabPowerStatus = "ready" | "stale-power" | "unpowered";

/**
 * Pure read-only classifier for prefab ship power readiness.
 * Preserves currentShipPower's 100 ms freshness window and never advances simulation.
 */
export function prefabPowerStatus(
  ctx: PowerReadContext,
  shipId: string,
): PrefabPowerStatus {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance || !prefabBindingOf(instance)) return "ready";
  const solve = matchedSolve(ctx, shipId, instance);
  if (!solve?.row.corePowered) return "unpowered";
  return solveAge(ctx, solve) === "fresh" ? "ready" : "stale-power";
}
export function prefabPowerReady(
  ctx: { db: ReadContext["db"]; timestamp?: Context["timestamp"] },
  shipId: string,
  instance?: InstanceRow | null,
) {
  const row =
    instance === undefined
      ? ctx.db.constructionInstance.id.find(shipId)
      : instance;
  // The power runtime governs prefab ships only; other construction admissions retain their gate.
  return (
    !row ||
    !prefabBindingOf(row) ||
    !!currentShipPower(ctx, shipId, row)?.corePowered
  );
}
export function powerSupplyOf(
  ctx: Pick<Context, "db">,
  shipId: string,
): Readonly<Record<string, number>> {
  const row = currentShipPower(ctx, shipId);
  return row ? JSON.parse(row.supplyJson) : {};
}
function ownedShips(ctx: ReadContext) {
  const ids = new Set<string>();
  let count = 0;
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (++count > 64) break;
    ids.add(ship.id);
  }
  return ids;
}
function readableShips(ctx: ReadContext) {
  const ids = ownedShips(ctx);
  let count = 0;
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    if (++count > 4) break;
    const visit = ctx.db.constructionPassengerVisit.characterId.find(actor.id);
    if (
      visit?.shipId === actor.shipId &&
      acceptedPassengerAccess(ctx, actor.id).readInterior
    )
      ids.add(actor.shipId);
  }
  return ids;
}
export const tankProjection = t.row("ShipTankStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  remainingL: t.f64(),
  capacityL: t.f64(),
});
/** In whole litres, for the owner: only they can open the card of a tank. Everybody aboard reads the
 * total below. */
export function ownShipTanks(ctx: ReadContext) {
  return [...ownedShips(ctx)].flatMap((shipId) =>
    shownTanks(ctx.db, shipId).map((tank) => ({ shipId, ...tank })),
  );
}
export const propellantProjection = t.row("ShipPropellantStatus", {
  shipId: t.string().primaryKey(),
  remainingL: t.f64(),
  capacityL: t.f64(),
});
/** To a tenth of a litre. */
export function ownShipPropellant(ctx: ReadContext) {
  return [...readableShips(ctx)].flatMap((shipId) => {
    const fuel = shownFuel(ctx.db, shipId);
    return fuel
      ? [{ shipId, remainingL: fuel.remainingL, capacityL: fuel.capacityL }]
      : [];
  });
}
export const powerSummaryProjection = t.row("ShipPowerSummary", {
  shipId: t.string().primaryKey(),
  instanceRevision: t.u64(),
  tick: t.u64(),
  energyJ: t.f64(),
  generationW: t.f64(),
  demandW: t.f64(),
  brownout: t.bool(),
  corePowered: t.bool(),
  networksJson: t.string(),
});
export const powerDeviceProjection = t.row("ShipPowerDeviceStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  definition: t.string(),
  energyJ: t.f64(),
  running: t.bool(),
});
/** The sender's active character sits at the helm of this ship. */
function pilotsShip(ctx: ReadContext, shipId: string) {
  return activeCharacterListFor(ctx.db, ctx.sender).some(
    ({ id }) =>
      ctx.db.constructionPilotSeat.characterId.find(id)?.shipId === shipId ||
      ctx.db.station.shipId.find(shipId)?.occupantId === id,
  );
}
/** `tick` is the last solve for the pilot, whose client paces steering by it. For everybody else
 * it is the last solve that changed something, so the row changes only with its figures and the
 * view does not run at every step (#512). */
export function ownShipPower(ctx: ReadContext) {
  return [...readableShips(ctx)].flatMap((id) => {
    const row = currentShipPower(ctx, id);
    if (!row) return [];
    const { tick } = pilotsShip(ctx, id)
      ? row
      : ctx.db.shipPowerState.shipId.find(id)!;
    const {
      shipId,
      instanceRevision,
      energyJ,
      generationW,
      demandW,
      brownout,
      corePowered,
      networksJson,
    } = row;
    return [
      {
        shipId,
        instanceRevision,
        tick,
        energyJ,
        generationW,
        demandW,
        brownout,
        corePowered,
        networksJson,
      },
    ];
  });
}
export function ownShipPowerDevices(ctx: ReadContext) {
  return [...readableShips(ctx)].flatMap((shipId) =>
    devicesOf(ctx.db, shipId).map(
      ({ id, mountId, definition, energyJ, running }) => ({
        id,
        shipId,
        mountId,
        definition,
        energyJ,
        running,
      }),
    ),
  );
}

/** Power network device ID injected into `stepShipPower` while a jump drive charges or opens. */
export const JUMP_DRIVE_POWER_DEVICE_ID = "jump-drive";

function jumpDriveLoadDevice(): PowerDevice {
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

/** Active jump-drive power load for `stepShipPower`, or undefined when idle/in-light/cooling. */
function shipJumpDriveDevice(
  db: Pick<Db, "shipJumpDrive">,
  shipId: string,
): PowerDevice | undefined {
  // Older ship-power tests omit the jump-drive table.
  const row = db.shipJumpDrive?.shipId.find(shipId);
  if (!row?.installed || !isJumpDrivePreCommitPhase(row.phase)) {
    return undefined;
  }
  return jumpDriveLoadDevice();
}

/** Attaches `deviceId` to the ship's strongest power network island. */
function joinPowerDevice<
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
 * Shared power-device preparation used by both `stepShipPower` and
 * `availableJumpDrivePowerKw`: reactor fuel starvation, running-dark/supercruise
 * combat isolation, and manual device switches.
 */
function prepareShipPowerDevices(
  db: Db,
  shipId: string,
  compiled: PrefabShipSystemsCompile,
  installed: readonly { id: string; mountId: string }[],
  mode: "combat" | "cruise",
  fieldActive: boolean,
) {
  const fuel = shipSystemsAvailability(compiled, mode);
  // A reactor needs a connected fuel source to start.
  // An intact but starved source is stopped without damaging any installed store.
  const devices = powerDevices(compiled.input, mode).map((d) =>
    d.generationW > 0 && (fuel[d.id]?.fuel ?? 1) < 1
      ? { ...d, generationW: 0, demandW: 0, idleW: 0 }
      : d,
  );
  // Settle the previous flight impulse even if a switch just opened.
  // Do not simulate destruction or discharge storage when a device is isolated.
  const isolated = new Set<string>();
  // Transit temporarily cuts the bus from spool-up through drop. Keep physical switch settings.
  // A dark ship gives its shields and weapons no power either.
  if (fieldActive || isRunningDark(db, shipId)) {
    const combat = new Set(
      compiled.input.catalog.components
        .filter((c) => c.weapon || c.id.startsWith("shield-"))
        .map((c) => c.id),
    );
    for (const p of compiled.input.components)
      if (combat.has(p.componentId)) isolated.add(p.id);
  }
  for (const sw of db.shipDeviceSwitch.by_ship.filter(shipId)) {
    if (!sw.enabled) {
      const device = installed.find((d) => d.id === sw.deviceId);
      if (device) isolated.add(device.mountId);
    }
  }
  for (const d of devices) {
    if (!isolated.has(d.id)) continue;
    d.generationW = d.demandW = d.idleW = 0;
  }
  return { fuel, devices, isolated };
}

/**
 * Returns the exact power (kW) available to `shipId`'s jump drive right now.
 * Uses the live `stepShipPower` supply while charging/opening, or runs a pure
 * read-only `stepPower` trial through the shared `prepareShipPowerDevices` path.
 */
export function availableJumpDrivePowerKw(
  ctx: Pick<Context, "db" | "timestamp">,
  shipId: string,
): number {
  const powerState = ctx.db.shipPowerState.shipId.find(shipId);
  if (powerState) {
    if (!powerState.corePowered) return 0;
    const supply = JSON.parse(powerState.supplyJson) as Record<string, number>;
    if (JUMP_DRIVE_POWER_DEVICE_ID in supply) {
      return (
        Math.max(0, Math.min(1, supply[JUMP_DRIVE_POWER_DEVICE_ID] ?? 0)) *
        JUMP_DRIVE_NOMINAL_POWER_KW
      );
    }
  }

  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  if (!instance || !binding) return 0;
  const installed = devicesOf(ctx.db, shipId);
  if (installed.length === 0) return 0;

  const serviceRoutes = persistedServiceRoutesOf(ctx.db, shipId);
  const compiled = compile(ctx, { instance, binding }, serviceRoutes);
  const fieldActive = ctx.db.shipTransit.shipId.find(shipId)?.reason === "";
  const { devices } = prepareShipPowerDevices(
    ctx.db,
    shipId,
    compiled,
    installed,
    fieldActive ? "cruise" : "combat",
    fieldActive,
  );
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const disrupted = new Set(
    [...ctx.db.shipDisruption.by_ship.filter(shipId)]
      .filter((row) => row.untilMicros > now)
      .map((row) => row.mountId.replace(/^mount:/, "")),
  );
  for (const d of devices) {
    if (disrupted.has(d.id.replace(/^mount:/, ""))) {
      d.alive = false;
      d.demandW = 0;
      d.generationW = 0;
    }
  }
  const trialDevice = jumpDriveLoadDevice();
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
