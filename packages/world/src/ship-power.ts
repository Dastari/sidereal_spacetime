import { shipLampSpec, type ShipLampKind } from "@sidereal/content/ship-lamps";
import {
  deletePart,
  insertPart,
  shipPart,
  shipPlan,
  updatePart,
} from "./ship-parts-kept";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { jumpKeepsGuns, pushedParts, overcharged } from "./ability-state";
import { padLoad, padDevice } from "./home-pad-power";
import { prepareRepairBays } from "./repair-bay";
import { isRunningDark } from "./ship-running-dark";
import {
  isShieldCharging,
  shieldSectorsOf,
  suspendShipShields,
  tickShipShields,
} from "./ship-shields";
import {
  readSamples,
  sampleInstruments,
  type PropulsionSample,
} from "./ship-instruments";
import { AIR } from "@sidereal/sim/ship-air";
import { airReadings } from "./ship-air";
import { applyPropulsionLoad } from "./ship-propellant";
import { activeAutopilot } from "./ship-autopilot-order";
import { powerSignature } from "@sidereal/sim/sensor-signature";
import { economyFactors } from "@sidereal/content/economy-factors";
import { PULSE_FALLBACK, PULSE_UNBANKED } from "@sidereal/content/pulse-power";
import { holdsCruise } from "@sidereal/sim/ifcs";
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
import { remainingWeaponHeat, weaponCycle } from "@sidereal/sim/ship-defense";
import {
  componentOf,
  powerDevices,
  restingDevices,
  shorePowerW,
  stepPower,
  POWER_STEP_SECONDS,
  type PowerDevice,
} from "@sidereal/sim/ship-power";
import {
  JUMP_DRIVE_NOMINAL_POWER_KW,
  isJumpDrivePreCommitPhase,
} from "@sidereal/sim/jump-drive";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import {
  SHIELD_FIELD_M2,
  shieldStrength,
  type ShieldGeneratorOutput,
} from "@sidereal/sim/shield-endurance";
import { prefabBindingOf } from "./combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  joinLines,
  linesSupplyChanged,
  noteLinesCooling,
  shipLinesDevice,
} from "./factory-power";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { shipPrefabBinding } from "./ship-logic";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { freighterCruises } from "./freighters";
import { patrolCruises } from "./patrol-ships";
import { captainCruises } from "./pirate-ships";
import { isShipCrew, mayAboard } from "./ship-crew-access";
import { visitorSeesMount } from "./visitor-ship";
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
import { lampsAreOn, noteLampPower } from "./ship-lamps";
import { noteCameraPower } from "./ship-screens";
import { noteShipDark } from "./ship-wounds";
import {
  dropPowerLevel,
  isDark,
  powerLevelFor,
  syncPowerLevels,
} from "./ship-power-level";
import {
  savePowerMeter,
  saveRailBanks,
  powerSignal,
  shownFuel,
  shownGrid,
  shownPower,
  shownRailBanks,
  shownTanks,
  syncFuel,
} from "./shown-figures";
import { isShipClamped } from "./station-berths";
import {
  devicesOf,
  fittedDevices,
  ensureDurableBurnsOnIsolateMiss,
  orderOf,
  pulseSlot,
  pendingPulses,
  saveCharge,
  saveFigures,
  settleCharge,
  transientBurnTickOf,
  withFigures,
  tanksOf,
} from "./ship-running";
import { everyShipIn, type ShipMotionRow } from "./ship-motion";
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
interface CompiledPowerMeta {
  combatDevices: readonly PowerDevice[];
  cruiseDevices: readonly PowerDevice[];
  restDevices: readonly PowerDevice[];
  combatFuel: ReturnType<typeof shipSystemsAvailability>;
  cruiseFuel: ReturnType<typeof shipSystemsAvailability>;
  componentById: ReadonlyMap<
    string,
    PrefabShipSystemsCompile["input"]["catalog"]["components"][number]
  >;
  coreIds: readonly string[];
  combatMountIds: ReadonlySet<string>;
  hasDroneBay: boolean;
  /** Front lights and spot lights. */
  lamps: readonly { id: string; kind: ShipLampKind }[];
  /** The installed definition of each of `combatDevices`. */
  identities?: { catalog: string; list: readonly string[] };
}
const COMPILED_META = new WeakMap<
  PrefabShipSystemsCompile,
  CompiledPowerMeta
>();
function compiledMetaOf(compiled: PrefabShipSystemsCompile): CompiledPowerMeta {
  let meta = COMPILED_META.get(compiled);
  if (meta) return meta;
  const combatDevices = powerDevices(compiled.input, "combat");
  const cruiseDevices = powerDevices(compiled.input, "cruise");
  const combatFuel = shipSystemsAvailability(compiled, "combat");
  const cruiseFuel = shipSystemsAvailability(compiled, "cruise");
  const componentById = new Map(
    compiled.input.catalog.components.map((c) => [c.id, c]),
  );
  const coreIds = compiled.input.components
    .filter((p) => p.componentId.startsWith("computer-core."))
    .map((p) => p.id);
  const combatMountIds = new Set<string>();
  for (const p of compiled.input.components) {
    const def = componentById.get(p.componentId);
    if (def && (def.weapon || def.id.startsWith("shield-")))
      combatMountIds.add(p.id);
  }
  const hasDroneBay = combatDevices.some((d) =>
    d.definition.startsWith("drone-bay."),
  );
  meta = {
    combatDevices,
    cruiseDevices,
    restDevices: restingDevices(combatDevices),
    combatFuel,
    cruiseFuel,
    componentById,
    coreIds,
    combatMountIds,
    hasDroneBay,
    lamps: compiled.input.components.flatMap(({ id, componentId }) => {
      const kind = shipLampSpec(componentId)?.kind;
      return kind ? [{ id, kind }] : [];
    }),
  };
  COMPILED_META.set(compiled, meta);
  return meta;
}
const tableNonEmpty = (table: { count?(): bigint } | undefined) =>
  !table || typeof table.count !== "function" || table.count() > 0n;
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
  serviceRoutes?: ReturnType<typeof persistedServiceRoutesOf>,
  flags?: {
    hasDamage?: boolean;
    hasMountSlots?: boolean;
    hasServiceRoutes?: boolean;
    hasServiceFeedthroughs?: boolean;
  },
) {
  const shipId = instance.id;
  const routes =
    serviceRoutes ??
    (flags?.hasServiceRoutes === false
      ? []
      : persistedServiceRoutesOf(ctx.db, shipId));
  const conditions =
    flags?.hasDamage === false
      ? []
      : [...ctx.db.shipComponentDamage.by_ship.filter(shipId)].map((r) => ({
          objectId: r.objectId,
          performance: r.performance,
        }));
  const mountSlots =
    flags?.hasMountSlots === false ? [] : persistedMountSlotsOf(ctx.db, shipId);
  const serviceFeedthroughs =
    flags?.hasServiceFeedthroughs === false
      ? []
      : persistedServiceFeedthroughsOf(ctx.db, shipId);
  const topology =
    mountSlots.length > 0 || routes.length > 0 || serviceFeedthroughs.length > 0
      ? { mountSlots, serviceRoutes: routes, serviceFeedthroughs }
      : undefined;
  const key =
    conditions.length === 0 && !topology
      ? `${instance.blueprintSha256}|${instance.revision}|${binding.catalog}`
      : JSON.stringify([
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
    if (COMPILES.size >= 512) COMPILES.clear();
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
  const meta = compiledMetaOf(compiled);
  const devices = meta.combatDevices;
  const old = devicesOf(ctx.db, shipId);
  // As at nearly every step: each device has its row, and nothing else is installed.
  if (old.length === devices.length) {
    if (meta.identities?.catalog !== catalog)
      meta.identities = {
        catalog,
        list: devices.map((d) => `${catalog}/${d.definition}`),
      };
    const { list } = meta.identities;
    const rows = new Map(old.map((r) => [r.mountId, r]));
    if (
      devices.every((d, i) => {
        const row = rows.get(d.id);
        return row?.definition === list[i] && row!.energyJ <= d.capacityJ;
      })
    )
      return old;
  }
  const oldByMount = new Map<string, (typeof old)[number][]>();
  for (const r of old) {
    let list = oldByMount.get(r.mountId);
    if (!list) {
      list = [];
      oldByMount.set(r.mountId, list);
    }
    list.push(r);
  }
  const seen = new Set<string>();
  for (const d of devices) {
    const identity = `${catalog}/${d.definition}`;
    const baseDef = componentOf(d.definition);
    const found = oldByMount
      .get(d.id)
      ?.find((r) => r.definition.split("/").at(-1)?.split("@")[0] === baseDef);
    if (found) {
      seen.add(found.id);
      if (found.definition !== identity || found.energyJ > d.capacityJ) {
        change();
        updatePart(ctx.db, "shipPowerDevice", {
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
    insertPart(ctx.db, "shipPowerDevice", {
      id,
      shipId,
      mountId: d.id,
      definition: identity,
      // Charge provisioning is an explicit trusted install action, never a compile effect.
      energyJ,
      running: policy === "legacy" && performance === 1 && d.generationW > 0,
      issuedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    const capacityL = meta.componentById.get(baseDef)?.fluids.fuelCapacityL;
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
  let spareJ = 0,
    spareL = 0;
  if (seen.size < old.length) {
    const fuel = new Map(
      tanksOf(ctx.db, shipId).map((tank) => [tank.id, tank.remainingL]),
    );
    for (const row of old)
      if (!seen.has(row.id)) {
        change();
        spareJ += row.energyJ;
        spareL += fuel.get(row.id) ?? 0;
        retire(ctx, row);
      }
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
  devices: readonly PowerDevice[],
  energyJ: number,
  fuelL: number,
): ShipStores {
  const capacityJ = new Map(devices.map((d) => [d.id, d.capacityJ]));
  for (const row of devicesOf(ctx.db, shipId)) {
    const more = Math.min(
      energyJ,
      (capacityJ.get(row.mountId) ?? 0) - row.energyJ,
    );
    if (!(more > 0)) continue;
    energyJ -= more;
    updatePart(ctx.db, "shipPowerDevice", {
      ...row,
      energyJ: row.energyJ + more,
    });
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
  return { energyJ, fuelL };
}
/** Fuel and charge, wherever in the ship they are. */
export interface ShipStores {
  energyJ: number;
  fuelL: number;
}
export function shipStoresOf(db: Db, shipId: string): ShipStores {
  return {
    energyJ: devicesOf(db, shipId).reduce((sum, d) => sum + d.energyJ, 0),
    fuelL: tanksOf(db, shipId).reduce((sum, t) => sum + t.remainingL, 0),
  };
}
/** Fills the tanks and batteries of a ship with what the drones kept. Returns what has no room. */
export function pourInto(
  ctx: Context,
  shipId: string,
  { energyJ, fuelL }: ShipStores,
): ShipStores {
  if (!(energyJ > 0) && !(fuelL > 0)) return { energyJ: 0, fuelL: 0 };
  const { combatDevices } = compiledMetaOf(
    compile(ctx, pinnedShip(ctx, shipId)),
  );
  settleCharge(ctx.db, shipId);
  const left = pourOver(ctx, shipId, combatDevices, energyJ, fuelL);
  syncFuel(ctx.db, shipId);
  return left;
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
    /\/(?:laser-cannon|railgun|plasma-turret)\./.test(row.definition)
  ) {
    const key = row.shipId + "/" + row.mountId.slice(6);
    ctx.db.shipWeaponCharge.key.delete(key);
    const rail = ctx.db.shipRailCharge?.key.find(key);
    if (rail?.active && (!rail.deviceId || rail.deviceId === row.id))
      ctx.db.shipRailCharge.key.update({
        ...rail,
        active: false,
        pilotId: "",
        dueMicros: 0xffffffffffffffffn,
        deviceId: "",
        requiredJ: 0,
        fundedJ: 0,
      });
  }
  if (row.definition.includes("/drone-bay."))
    ctx.db.shipRepairBay.deviceId.delete(row.id);
  ctx.db.shipPropellant.id.delete(row.id);
  ctx.db.shipDeviceSwitch.deviceId.delete(row.id);
  deletePart(ctx.db, "shipPowerDevice", row);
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
      updatePart(ctx.db, "constructionFlightFitting", {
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
    updatePart(ctx.db, "constructionFlightBinding", {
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
export interface ShipPowerStepCaches {
  instances?: Map<string, ReturnType<Db["constructionInstance"]["id"]["find"]>>;
  ships?: Map<string, boolean>;
  stations?: Map<string, ReturnType<Db["station"]["shipId"]["find"]>>;
}
export function stepShipPower(
  ctx: Context,
  sharedCaches?: ShipPowerStepCaches,
) {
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
    for (const motion of everyShipIn(ctx.db, systemId)) {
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
  const awakeMotions: {
    motion: (typeof admitted)[number];
    hasShip: boolean;
  }[] = [];
  const safetyRecheck = new Set<string>();
  const instruments =
    ctx.db.shipInstruments && tick / 20n > last.tick / 20n
      ? new Map<string, PropulsionSample>()
      : undefined;
  // Hoist empty-table checks once per tick so resting and steady-state ships skip
  // hundreds of empty-table ABI lookups (#361).
  const hasSystemsDirty = tableNonEmpty(ctx.db.shipSystemsDirty);
  const hasTransit = tableNonEmpty(ctx.db.shipTransit);
  const hasAutopilot = tableNonEmpty(ctx.db.shipAutopilot);
  const hasCaptains = tableNonEmpty(ctx.db.pirateShip);
  const hasFreighters = tableNonEmpty(ctx.db.freighter);
  const hasPatrols = tableNonEmpty(ctx.db.patrolShip);
  const hasAfterburner = tableNonEmpty(ctx.db.shipAfterburner);
  const hasJumpDrive = tableNonEmpty(ctx.db.shipJumpDrive);
  const hasDamage = tableNonEmpty(ctx.db.shipComponentDamage);
  const hasMountSlots = tableNonEmpty(ctx.db.shipMountSlot);
  const hasServiceRoutes = tableNonEmpty(ctx.db.shipServiceRoute);
  const hasServiceFeedthroughs = tableNonEmpty(ctx.db.shipServiceFeedthrough);
  const hasDisruption = tableNonEmpty(ctx.db.shipDisruption);
  const hasDeviceSwitch = tableNonEmpty(ctx.db.shipDeviceSwitch);
  const hasFactoryLoad = tableNonEmpty(ctx.db.factoryLoad);
  const hasRunningDark = tableNonEmpty(ctx.db.shipRunningDark);
  const hasShieldImpact = tableNonEmpty(ctx.db.shieldImpact);
  const compileFlags = {
    hasDamage,
    hasMountSlots,
    hasServiceRoutes,
    hasServiceFeedthroughs,
  };
  const shieldFlags = { hasDisruption, hasShieldImpact };
  const instanceCache = sharedCaches?.instances;
  const shipCache = sharedCaches?.ships;
  const stationCache = sharedCaches?.stations;
  // As many levels as solves, the way `syncPowerLevels` left them: no resting ship lacks its own (#616).
  const levelsComplete =
    !!ctx.db.shipPowerLevel?.count &&
    ctx.db.shipPowerLevel.count() === ctx.db.shipPowerState.count();
  const shipExistsOf = (shipId: string) => {
    if (shipCache?.has(shipId)) return shipCache.get(shipId)!;
    const exists = Boolean(ctx.db.ship.id.find(shipId));
    shipCache?.set(shipId, exists);
    return exists;
  };
  const stationOf = (shipId: string) => {
    if (stationCache?.has(shipId)) return stationCache.get(shipId);
    const row = ctx.db.station?.shipId.find(shipId);
    stationCache?.set(shipId, row);
    return row;
  };
  for (const motion of admitted) {
    const shipId = motion.shipId;
    const rest = shipRestOf(ctx.db, shipId);
    let checkedShip: boolean | undefined;
    if (rest?.power && tick > last.tick) {
      const safetyDue = safetyCheckDue(shipId, "power", tick);
      checkedShip = shipExistsOf(shipId);
      // `recordFlightConsumption` and `saveAfterburner` always call `wakeShipPower` on
      // new burns or afterburner mode changes, so a resting ship only needs an O(1)
      // in-memory transient-burn check here; the staggered 10-second safety re-check
      // catches any direct SQL edits to `shipRun` / `shipAfterburner` (#361).
      const fastGuardsOk =
        checkedShip &&
        (!hasSystemsDirty || !ctx.db.shipSystemsDirty.shipId.find(shipId)) &&
        (!hasDisruption || !hasActiveDisruption(ctx.db, shipId, now)) &&
        !stationOf(shipId)?.occupantId &&
        (!hasTransit ||
          ctx.db.shipTransit?.shipId.find(shipId)?.reason !== "") &&
        (!hasAutopilot || !activeAutopilot(ctx.db, shipId)) &&
        (!hasJumpDrive || !shipJumpDriveDevice(ctx.db, shipId)) &&
        transientBurnTickOf(shipId) < last.tick &&
        (levelsComplete ||
          (ctx.db.shipPowerLevel
            ? !!ctx.db.shipPowerLevel.shipId.find(shipId)
            : !!ctx.db.shipPowerState.shipId.find(shipId)));
      if (fastGuardsOk && !safetyDue) {
        current.add(shipId);
        continue;
      }
      if (safetyDue) safetyRecheck.add(shipId);
    }
    awakeMotions.push({ motion, hasShip: checkedShip ?? false });
  }
  const awakeCandidates = awakeMotions.flatMap(({ motion, hasShip }) => {
    let instance: ReturnType<Db["constructionInstance"]["id"]["find"]>;
    if (instanceCache) {
      if (!instanceCache.has(motion.shipId))
        instanceCache.set(motion.shipId, shipPlan(ctx.db, motion.shipId));
      instance = instanceCache.get(motion.shipId) ?? null;
    } else {
      instance = shipPlan(ctx.db, motion.shipId);
    }
    const binding =
      instance &&
      (hasShip || shipExistsOf(instance.id)) &&
      prefabBindingOf(instance);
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

    const row = shipPart(ctx.db, "shipSystemsState", shipId);
    const previous = ctx.db.shipPowerState.shipId.find(shipId);
    if (
      !row ||
      (hasSystemsDirty && ctx.db.shipSystemsDirty.shipId.find(shipId)) ||
      row.instanceRevision !== instance.revision
    ) {
      if (safetyRecheck.has(shipId))
        warnUnwokenDrift(shipId, "power", "systems");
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
    const serviceRoutes = hasServiceRoutes
      ? persistedServiceRoutesOf(ctx.db, shipId)
      : [];
    const compiled = compile(ctx, pinned, serviceRoutes, compileFlags);
    if (compiled.inputHash !== row.inputHash) {
      if (safetyRecheck.has(shipId))
        warnUnwokenDrift(shipId, "power", "compile");
      markShipSystemsDirty(ctx, shipId, "backfill");
      invalidate(ctx, shipId, previous, last.tick);
      continue;
    }
    const meta = compiledMetaOf(compiled);
    const installed = initializeLegacy(ctx, marker, binding.catalog, compiled);
    // Already solved this tick under an older compile. Consumers refuse the mismatched row.
    if (lastSolvedTick >= tick) {
      if (previous) current.add(shipId);
      continue;
    }
    const station = stationOf(shipId);
    const actor =
      station?.operational && station.occupantId
        ? ctx.db.character.id.find(station.occupantId)
        : undefined;
    const command =
      actor?.connected && actor.shipId === shipId
        ? ctx.db.input.characterId.find(actor.id)
        : undefined;
    const fieldActive =
      hasTransit && ctx.db.shipTransit?.shipId.find(shipId)?.reason === "";
    const autopilot = hasAutopilot
      ? activeAutopilot(ctx.db, shipId)
      : undefined;
    // A computer captain keeps guns and shields awake, and has none while it flees at cruise.
    const captain = hasCaptains
        ? ctx.db.pirateShip?.shipId.find(shipId)
        : undefined,
      freighter = hasFreighters
        ? ctx.db.freighter?.shipId.find(shipId)
        : undefined,
      patrol = hasPatrols ? ctx.db.patrolShip?.shipId.find(shipId) : undefined,
      captained =
        (!!captain && captain.stage !== "beaten") ||
        (!!freighter && freighter.stage !== "beaten") ||
        (!!patrol && patrol.stage !== "beaten");
    const mode =
      fieldActive ||
      (!!captain && captainCruises(ctx.db, captain)) ||
      (!!freighter && freighterCruises(ctx.db, freighter)) ||
      (!!patrol && patrolCruises(ctx.db, patrol)) ||
      autopilot?.stage === "Cruising" ||
      (actor &&
        command &&
        holdsCruise(command) &&
        command.updatedMicros <= now &&
        now - command.updatedMicros < 300000n &&
        consumeInputControl(ctx, actor.id))
        ? "cruise"
        : "combat";
    // Nobody at the helm, and nobody shot at it for a while (#1220).
    const atRest =
      mode === "combat" &&
      !captained &&
      !station?.occupantId &&
      (ctx.db.shipDefense?.shipId.find(shipId)?.untilMicros ?? 0n) <= now;
    const jumpsShooting = hasJumpDrive && jumpKeepsGuns(ctx.db, shipId);
    const { fuel, devices, isolated } = prepareShipPowerDevices(
      ctx.db,
      shipId,
      compiled,
      installed,
      atRest ? "rest" : mode,
      fieldActive,
      { hasRunningDark, hasDeviceSwitch, guns: jumpsShooting },
    );
    const instrumentLoads: PropulsionSample | undefined = instruments
      ? {
          flying:
            !!actor?.connected &&
            actor.shipId === shipId &&
            !captained &&
            !autopilot &&
            (fieldActive || Math.hypot(motion.vx, motion.vy) > 0),
        }
      : undefined;
    if (instrumentLoads) instruments!.set(shipId, instrumentLoads);
    const driveSupply = applyPropulsionLoad(
      ctx.db,
      shipId,
      compiled,
      devices,
      installed,
      lastSolvedTick,
      tick,
      isolated,
      {
        occupantId: station?.occupantId,
        afterburnerMode: hasAfterburner ? undefined : "",
        motion,
        componentById: meta.componentById,
        deferFuelSave: true,
        measured: !!ctx.db.shipInstruments,
      },
    );
    const disrupted = hasDisruption
      ? new Set(
          [...ctx.db.shipDisruption.by_ship.filter(shipId)]
            .filter((r) => r.untilMicros > now)
            .map((r) => r.mountId.replace(/^mount:/, "")),
        )
      : EMPTY_STRINGS;
    const shieldSectors = shieldSectorsOf(ctx, shipId);
    const charging = mode === "combat" && isShieldCharging(shieldSectors, now);
    for (const d of devices) {
      if (disrupted.size > 0 && disrupted.has(d.id.replace(/^mount:/, ""))) {
        d.alive = false;
        d.demandW = 0;
        d.generationW = 0;
      } else if (d.definition.startsWith("shield-")) {
        if (!charging)
          d.demandW = mode === "cruise" ? 0 : Math.min(d.demandW, d.idleW);
      }
    }
    // The combat solver budgets steady active demand. Buffered pulse weapons (plasma)
    // refill their one-shot store between shots. Hold-to-charge weapons (railguns and
    // lasers) draw progressively only while actively charging, accumulate heat throughout
    // charge and hold, and cut out safely at heat capacity without firing.
    const chargeWeapons: ((
      supply: Readonly<Record<string, number>>,
    ) => void)[] = [];
    const pulses: { id: string; energyJ: number }[] = [];
    const pending = pendingPulses(ctx.db, shipId);
    let weaponsSteady = true;
    const fast = overcharged(ctx.db, shipId) === "fast";
    const coolant =
      row.coolantDemandLps > 0
        ? row.coolantSupplyLps / row.coolantDemandLps
        : 1;
    const installedByMount = new Map(installed.map((r) => [r.mountId, r]));
    const installedById = new Map(installed.map((r) => [r.id, r]));
    const writeCycleHeat = (
      key: string,
      mountId: string,
      componentId: string,
      shot: ReturnType<typeof weaponCycle>,
      heatJ: number,
    ) => {
      const cycles = ctx.db.shipWeaponCycle;
      if (!cycles) return;
      const cycle = cycles.key.find(key);
      const clamped = Math.max(0, Math.min(shot.heatCapacityJ, heatJ));
      const nextCycle = cycle
        ? { ...cycle, heatJ: clamped, updatedMicros: now }
        : {
            key,
            shipId,
            mountId,
            sequence: 0n,
            component: componentId,
            barrelMask: shot.barrelMask,
            mode: shot.mode,
            nextBarrel: 0,
            nextFireMicros: 0n,
            heatJ: clamped,
            updatedMicros: now,
            recentRequests: [],
          };
      if (cycle) cycles.key.update(nextCycle);
      else cycles.insert(nextCycle);
    };
    const dissipateActiveCharge = (
      rail: NonNullable<ReturnType<Db["shipRailCharge"]["key"]["find"]>>,
    ) => {
      ctx.db.shipRailCharge.key.update({
        ...rail,
        active: false,
        pilotId: "",
        dueMicros: 0xffffffffffffffffn,
        deviceId: "",
        requiredJ: 0,
        fundedJ: 0,
      });
    };
    for (const d of devices) {
      if (!d.pulseJ || !d.id.startsWith("mount:")) continue;
      const installedGun = installedByMount.get(d.id);
      if (!installedGun) continue;
      const heldW = d.idleW + (d.mountW ?? 0);
      const mountId = d.id.slice(6);
      const key = shipId + "/" + mountId;
      if (d.onDemandPulse) {
        const rail = ctx.db.shipRailCharge?.key.find(key);
        const component = meta.componentById.get(componentOf(d.definition));
        const active =
          !!component?.weapon &&
          !!rail?.active &&
          (!rail.deviceId || rail.deviceId === installedGun.id) &&
          rail.requiredJ > 0 &&
          now < rail.expiresMicros &&
          d.alive &&
          !isolated.has(d.id);
        if (!active) {
          d.demandW = heldW;
          continue;
        }
        weaponsSteady = false;
        const shot = weaponCycle(component, undefined, 0, coolant);
        const gunHeat = rail.heatFactor > 0 ? rail.heatFactor : 1;
        const initial = Math.min(
          rail.requiredJ,
          Math.max(rail.fundedJ, pending?.get(installedGun.id) ?? 0),
        );
        if (initial + 1e-3 >= rail.requiredJ) {
          // Fully funded hold: zero energy draw, steady hold heat until release or safe cutout.
          d.demandW = heldW;
          chargeWeapons.push((supply) => {
            if (!d.alive || (supply[d.id] ?? 0) < 1) return;
            const cycle = ctx.db.shipWeaponCycle?.key.find(key);
            const cooled = remainingWeaponHeat(cycle, now, shot.coolingW);
            const nextHeat =
              cooled + shot.holdHeatW * gunHeat * POWER_STEP_SECONDS;
            if (nextHeat >= shot.heatCapacityJ) {
              writeCycleHeat(
                key,
                mountId,
                component.id,
                shot,
                shot.heatCapacityJ,
              );
              dissipateActiveCharge(rail);
              return;
            }
            writeCycleHeat(key, mountId, component.id, shot, nextHeat);
            if (rail.fundedJ < rail.requiredJ) {
              ctx.db.shipRailCharge.key.update({
                ...rail,
                fundedJ: rail.requiredJ,
              });
            }
          });
          continue;
        }
        const slot = {
          id: pulseSlot(installedGun.id),
          energyJ: initial,
        };
        pulses.push(slot);
        const chargeMs = Math.max(
          50,
          Number((rail.readyMicros - rail.startedMicros) / 1000n) ||
            shot.chargeMs,
        );
        const chargeW = rail.requiredJ / (chargeMs / 1000);
        const remainingJ = Math.max(0, rail.requiredJ - initial);
        d.demandW = heldW + Math.min(chargeW, remainingJ / POWER_STEP_SECONDS);
        d.peakW = chargeW;
        if (component.kind === "railgun") d.bankOnly = true;
        chargeWeapons.push((supply) => {
          const delivered = d.alive
            ? Math.max(0, d.demandW * (supply[d.id] ?? 0) - heldW) *
              POWER_STEP_SECONDS
            : 0;
          const nextFunded = Math.min(rail.requiredJ, initial + delivered);
          const addedHeat =
            delivered > 0
              ? (shot.heatPerShotJ * gunHeat * delivered) / rail.requiredJ
              : 0;
          const cycle = ctx.db.shipWeaponCycle?.key.find(key);
          const cooled = remainingWeaponHeat(cycle, now, shot.coolingW);
          const nextHeat = cooled + addedHeat;
          if (nextHeat >= shot.heatCapacityJ) {
            slot.energyJ = 0;
            writeCycleHeat(
              key,
              mountId,
              component.id,
              shot,
              shot.heatCapacityJ,
            );
            dissipateActiveCharge(rail);
            return;
          }
          if (addedHeat > 0 || cycle?.heatJ) {
            writeCycleHeat(key, mountId, component.id, shot, nextHeat);
          }
          if (nextFunded + 1e-3 >= rail.requiredJ) {
            slot.energyJ = 0;
            if (rail.fundedJ < rail.requiredJ) {
              ctx.db.shipRailCharge.key.update({
                ...rail,
                fundedJ: rail.requiredJ,
              });
            }
          } else {
            slot.energyJ = nextFunded;
            // Periodic 4 Hz fundedJ checkpoint for HUD progress bar without 20 Hz view churn.
            if (tick % 5n === 0n && Math.abs(nextFunded - rail.fundedJ) >= 1) {
              ctx.db.shipRailCharge.key.update({
                ...rail,
                fundedJ: nextFunded,
              });
            }
          }
        });
        continue;
      }
      // Buffered non-hold pulse weapons (plasma turrets): unchanged one-shot refill.
      const slot = {
        id: pulseSlot(installedGun.id),
        energyJ: pending?.get(installedGun.id) ?? 0,
      };
      pulses.push(slot);
      if (isolated.has(d.id)) continue;
      const capacity = d.pulseJ;
      const prev = ctx.db.shipWeaponCharge.key.find(key);
      const initial =
        d.alive && prev?.deviceId === installedGun.id
          ? Math.min(prev.energyJ || slot.energyJ || 0, capacity)
          : 0;
      if (d.alive && initial < capacity && d.demandW > d.idleW)
        weaponsSteady = false;
      // The mount follows the target all the time, also when the pulse is ready.
      const normalW = Math.max(0, d.demandW - heldW);
      const extraW = fast ? normalW * (ABILITY_RULES.overRate - 1) : 0;
      d.demandW = Math.min(
        d.demandW + extraW,
        heldW + (capacity - initial) / POWER_STEP_SECONDS,
      );
      if (
        prev?.deviceId === installedGun.id &&
        initial === capacity &&
        prev.energyJ === capacity
      )
        continue;
      chargeWeapons.push((supply) => {
        const delivered = d.alive
          ? Math.max(0, d.demandW * (supply[d.id] ?? 0) - heldW) *
            POWER_STEP_SECONDS
          : 0;
        let energyJ = Math.min(capacity, initial + delivered);
        slot.energyJ = energyJ < capacity ? energyJ : 0;
        if (slot.energyJ) energyJ = 0;
        if (prev?.deviceId === installedGun.id && energyJ === prev.energyJ)
          return;
        weaponsSteady = false;
        const next = { key, deviceId: installedGun.id, energyJ };
        if (prev) ctx.db.shipWeaponCharge.key.update(next);
        else ctx.db.shipWeaponCharge.insert(next);
      });
    }
    const advanceBays =
      // A bay nobody has used yet has no row, but takes goods from the cargo grid (#1241).
      meta.hasDroneBay
        ? prepareRepairBays(
            ctx,
            shipId,
            compiled.input,
            devices,
            isolated,
            fieldActive,
            (otherId) => {
              const other = ctx.db.constructionInstance.id.find(otherId),
                binding = other && prefabBindingOf(other);
              return binding
                ? (compile(ctx, { instance: other, binding }).input ??
                    undefined)
                : undefined;
            },
            safetyRecheck.has(shipId),
          )
        : undefined;
    const lines = hasFactoryLoad ? shipLinesDevice(ctx, shipId) : undefined;
    const jumpDrive = hasJumpDrive
      ? shipJumpDriveDevice(ctx.db, shipId)
      : undefined;
    const shore = shorePowerFor(
      ctx.db,
      shipId,
      devices,
      installed,
      lines,
      jumpDrive,
    );
    // What feeds machines and belts: reactors that run, or the berth. Never the battery alone.
    const feeding = shore
      ? [shore]
      : devices.filter(
          (d) =>
            d.alive && d.generationW > 0 && installedByMount.get(d.id)?.running,
        );
    const fedLines = lines && feeding.length ? lines : undefined;
    const hangar = padLoad(ctx.db, shipId);
    const extraDevices = [
      ...(hangar ? [hangar] : []),
      ...(shore ? [shore] : []),
      ...(fedLines ? [fedLines] : []),
      ...(jumpDrive ? [jumpDrive] : []),
    ];
    let powerNetworks: Parameters<typeof stepPower>[1] =
      compiled.report.networks;
    if (shore) powerNetworks = joinShorePower(powerNetworks);
    if (hangar)
      powerNetworks = joinPowerDevice(powerNetworks, devices, hangar.id);
    if (fedLines) powerNetworks = joinLines(powerNetworks, feeding);
    if (jumpDrive)
      powerNetworks = joinPowerDevice(
        powerNetworks,
        devices,
        JUMP_DRIVE_POWER_DEVICE_ID,
      );
    const loads = extraDevices.length ? [...devices, ...extraDevices] : devices;
    const result = stepPower(
      loads,
      powerNetworks,
      [
        ...installed.map((r) => ({
          id: r.mountId,
          uuid: r.id,
          energyJ: r.energyJ,
          running: r.running,
        })),
        ...(shore
          ? [{ id: shore.id, uuid: shore.id, energyJ: 0, running: true }]
          : []),
      ],
      POWER_STEP_SECONDS,
      PULSE_FALLBACK.read(economyFactors()) / 100,
      PULSE_UNBANKED.read(economyFactors()) / 100,
    );
    // Charge stores, physical routes and the meter all use the same actual demand.
    if (result.limitedW)
      for (const d of devices) d.demandW = result.limitedW[d.id] ?? d.demandW;
    let devicesSteady = true;
    for (const state of result.devices) {
      if (
        state.id === hangar?.id ||
        state.id === lines?.id ||
        state.id === jumpDrive?.id ||
        state.id === shore?.id
      )
        continue;
      const old = installedById.get(state.uuid)!;
      if (old.energyJ !== state.energyJ || old.running !== state.running)
        devicesSteady = false;
      if (old.running !== state.running)
        updatePart(ctx.db, "shipPowerDevice", {
          ...old,
          energyJ: state.energyJ,
          running: state.running,
        });
    }
    const deviceById = new Map(devices.map((d) => [d.id, d]));
    const stored = result.devices.filter(
      (state) =>
        (deviceById.get(state.id)?.capacityJ ?? 0) > 0 || state.energyJ > 0,
    );
    const supply = Object.fromEntries(
      devices.map((d) => [
        d.id,
        isolated.has(d.id)
          ? 0
          : (result.supply[d.id] ?? 0) * driveSupply(d, fuel[d.id]?.fuel ?? 1),
      ]),
    );
    if (hangar) {
      supply[hangar.id] = result.supply[hangar.id] ?? 0;
      const core = ctx.db.ownStation.shipId.find(shipId)!;
      if (
        core.padReserveSpent &&
        supply[hangar.id] >= 0.999 &&
        !result.networks.some((n) => n.brownout)
      )
        ctx.db.ownStation.shipId.update({ ...core, padReserveSpent: false });
    }
    // When persisted power service routes exist on this ship, route live power delivery
    // through `allocateConstructionServices` so severed conduits/feedthroughs cut supply.
    const hasPowerRoutes = serviceRoutes.some((r) => r.networkKind === "power");
    if (hasPowerRoutes) {
      const shipFeedthroughs = hasServiceFeedthroughs
        ? persistedServiceFeedthroughsOf(ctx.db, shipId)
        : [];
      const stateById = new Map(result.devices.map((s) => [s.id, s]));
      const shoreAt =
        shore && devices.find((d) => d.alive && d.capacityJ > 0)?.id;
      const routeSupplies = devices
        .map((d) => {
          const st = stateById.get(d.id);
          const genJ =
            (st?.running ? d.generationW * POWER_STEP_SECONDS : 0) +
            // The line of the berth ends where the batteries do.
            (d.id === shoreAt ? shore!.generationW * POWER_STEP_SECONDS : 0);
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
    const coreIds = meta.coreIds;
    // A damaged or patched computer still runs the ship (#422); a missing, destroyed,
    // manually switched-off, EMP-disrupted, or unpowered core does not. Redundant cores
    // keep the ship online as long as at least one intact, enabled, un-disrupted core has full supply.
    const corePowered = coreIds.some((id) => {
      const device = deviceById.get(id);
      return (
        !!device?.alive &&
        !isolated.has(id) &&
        !disrupted.has(id.replace(/^mount:/, "")) &&
        (compiled.input.performance?.[id] ?? 1) > 0 &&
        (supply[id] ?? 0) >= 1
      );
    });
    if (lines) {
      supply[lines.id] = corePowered ? (result.supply[lines.id] ?? 0) : 0;
      noteLinesCooling(supply, devices);
    }
    if (jumpDrive)
      supply[jumpDrive.id] = corePowered
        ? (result.supply[jumpDrive.id] ?? 0)
        : 0;
    for (const charge of chargeWeapons) charge(supply);
    const chargeChanged = saveCharge(
      ctx.db,
      shipId,
      stored.map((state) => ({ id: state.uuid, energyJ: state.energyJ })),
      pulses,
    );
    advanceBays?.(supply);
    const pushed = pushedParts(ctx.db, shipId);
    const generators: ShieldGeneratorOutput[] = [];
    let delayS = 0,
      emitter = false,
      generator = false;
    for (const d of devices) {
      if (!d.definition.startsWith("shield-")) continue;
      const part = meta.componentById.get(componentOf(d.definition)),
        shield = part?.shield;
      if (!shield) continue;
      const delivered = d.demandW * (supply[d.id] ?? 0);
      const ready =
        d.alive &&
        !isolated.has(d.id) &&
        delivered >= d.idleW &&
        (supply[d.id] ?? 0) > 0;
      if (shield.role === "emitter") {
        emitter ||= ready;
        continue;
      }
      const condition = compiled.input.performance?.[d.id] ?? 1;
      generators.push({
        sizeClass: part.sizeClass,
        capacityHp: shield.capacityHp * condition,
        rechargePerS: ready
          ? shield.rechargePerS *
            (d.peakW ? Math.max(0, (delivered - d.idleW) / d.peakW) : 1) *
            condition *
            (pushed.has(d.id) ? ABILITY_RULES.pushed : 1)
          : 0,
      });
      if (ready) {
        generator = true;
        delayS = Math.max(delayS, shield.rechargeDelayS);
      }
    }
    const strength = shieldStrength(
      generators,
      compiled.input.hull.outerAreaM2 ?? 0,
    );
    const shieldsSteady = tickShipShields(
      ctx,
      shipId,
      strength.chargePerM2 * SHIELD_FIELD_M2,
      charging ? strength.rechargePerM2S * SHIELD_FIELD_M2 : 0,
      delayS,
      mode === "combat" &&
        corePowered &&
        emitter &&
        generator &&
        !jumpsShooting,
      { ...shieldFlags, preReadSectors: shieldSectors },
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
        (hangar?.demandW ?? 0) +
          (lines?.demandW ?? 0) +
          (jumpDrive?.demandW ?? 0),
      ),
      brownout: result.networks.some((r) => r.brownout),
      corePowered,
      supplyJson,
      networksJson: "",
    };
    const figuresChanged = saveFigures(
      ctx.db,
      shipId,
      // Don't log a second copy of the moving bank total at every step.
      pulses.length || stored.some((s) => deviceById.get(s.id)?.reserve)
        ? { ...next, energyJ: -1 }
        : next,
      driveSupply.pendingFuel,
    );
    if (driveSupply.pendingFuel && figuresChanged)
      wakeShipPower(ctx.db, shipId);
    const solveChanged = !previous || !sameSolve(previous, next);
    const hasChargeWeapons = devices.some((d) => d.onDemandPulse);
    savePowerMeter(
      ctx.db,
      shipId,
      stored.map((state) => ({
        energyJ: state.energyJ,
        capacityJ: deviceById.get(state.id)?.capacityJ || state.energyJ,
        flowW:
          (state.energyJ - installedById.get(state.uuid)!.energyJ) /
          POWER_STEP_SECONDS,
        reserve: !!deviceById.get(state.id)?.reserve,
      })),
      // The helm compares demand with available output. The private solve
      // and fuel burn still use only the joules actually generated.
      {
        ...next,
        generationW: feeding.reduce((total, d) => total + d.generationW, 0),
      },
      tick,
      // Sample moving banks on the meter clock even when the solve changes.
      // Keep the first reading and the last figures of a ship coming to rest.
      !previous ||
        (solveChanged && !stored.some((s) => deviceById.get(s.id)?.reserve)) ||
        (!figuresChanged && !chargeChanged),
      () =>
        powerSignature(
          loads,
          supply,
          meta.componentById,
          result.networks.reduce((n, r) => n + r.chargeJ, 0) /
            POWER_STEP_SECONDS,
          pushed,
          ABILITY_RULES.pushSignal,
        ),
      hasChargeWeapons
        ? () => {
            const updatedEnergy = new Map(
              result.devices.map((s) => [
                s.uuid,
                { energyJ: s.energyJ, running: s.running },
              ]),
            );
            const updatedInstalled = installed.map((r) => {
              const st = updatedEnergy.get(r.id);
              return st
                ? { ...r, energyJ: st.energyJ, running: st.running }
                : r;
            });
            const updatedPending = new Map<string, number>();
            for (const p of pulses) {
              if (p.energyJ > 0)
                updatedPending.set(p.id.slice("pulse/".length), p.energyJ);
            }
            return chargeBankStatusFor(ctx, shipId, {
              compiled,
              devices,
              installed: updatedInstalled,
              isolated,
              disrupted,
              pending: updatedPending,
              now,
            }).railBanksJson;
          }
        : undefined,
    );
    if (solveChanged) {
      next.networksJson = JSON.stringify(result.networks);
      written.add(shipId);
      if (previous) ctx.db.shipPowerState.shipId.update(next);
      else ctx.db.shipPowerState.insert(next);
      wakeShipPower(ctx.db, shipId);
    }
    if (!corePowered || !previous?.corePowered)
      noteShipDark(
        ctx,
        shipId,
        !corePowered && next.generationW <= 0 && next.energyJ <= 0,
      );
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
    if (!corePowered && previous?.corePowered)
      for (const hook of CORE_LOSS_HOOKS) hook(ctx, shipId);
    const canRest =
      !solveChanged &&
      !figuresChanged &&
      !chargeChanged &&
      devicesSteady &&
      driveSupply.steady &&
      shieldsSteady &&
      (!charging || strength.chargePerM2 === 0) &&
      weaponsSteady &&
      (advanceBays ? advanceBays.steady : true) &&
      // Lines ask for power by table (#565): `syncLoad` wakes the ship whenever they draw
      // more or less, so a hold full of machines at rest costs nothing here.
      !jumpDrive &&
      disrupted.size === 0 &&
      mode === "combat" &&
      !fieldActive &&
      !autopilot &&
      atRest &&
      marker.policy !== "legacy-pending";
    if (canRest) {
      noteSafetyChecked(shipId, "power", tick);
      if (!shipRestOf(ctx.db, shipId)?.power)
        setShipRest(ctx.db, shipId, { power: true, checkedTick: tick });
    } else {
      if (safetyRecheck.has(shipId))
        warnUnwokenDrift(
          shipId,
          "power",
          solveChanged
            ? "supply"
            : figuresChanged
              ? "totals"
              : chargeChanged
                ? "charge"
                : !devicesSteady
                  ? "devices"
                  : !driveSupply.steady
                    ? "propulsion"
                    : !shieldsSteady || (charging && strength.chargePerM2 !== 0)
                      ? "shields"
                      : !weaponsSteady
                        ? "lasers"
                        : advanceBays && !advanceBays.steady
                          ? "bays"
                          : "activity",
        );
      if (shipRestOf(ctx.db, shipId)?.power)
        setShipRest(ctx.db, shipId, { power: false });
    }
  }
  if (instruments)
    for (const shipId of current)
      sampleInstruments(ctx, shipId, tick, instruments.get(shipId));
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
  for (const shipId of written) {
    noteLampPower(ctx.db, shipId);
    noteCameraPower(ctx.db, shipId);
  }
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
  noteLampPower(ctx.db, row.shipId);
  noteCameraPower(ctx.db, row.shipId);
  const marker = ctx.db.shipPowerInstallation.shipId.find(row.shipId);
  const lastSolvedTick = solvedTickOf(row, fleetTick);
  if (marker && marker.lastSolvedTick < lastSolvedTick)
    ctx.db.shipPowerInstallation.shipId.update({ ...marker, lastSolvedTick });
}
function hasActiveDisruption(db: Db, shipId: string, now: bigint): boolean {
  if (!db.shipDisruption?.by_ship) return false;
  for (const row of db.shipDisruption.by_ship.filter(shipId))
    if (row.untilMicros > now) return true;
  return false;
}
/** Called immediately when a computer core switch toggles or a mount receives EMP/lightning
 * disruption. Always wakes ship power; if the last online core was lost, fails closed
 * immediately without waiting for the next 50 ms power tick, while redundant online cores
 * stay uninterrupted with zero flicker. */
export function noteShipCoreChange(ctx: Context, shipId: string) {
  wakeShipPower(ctx.db, shipId);
  const previous = ctx.db.shipPowerState?.shipId.find(shipId);
  if (!previous?.corePowered) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let supply: Record<string, number> = {};
  try {
    supply = JSON.parse(previous.supplyJson) as Record<string, number>;
  } catch {
    supply = {};
  }
  const hasOnlineCore = fittedDevices(ctx.db, shipId).some((device) => {
    const component = device.definition.split("/").at(-1)?.split("@")[0] ?? "";
    if (!component.startsWith("computer-core.")) return false;
    if ((supply[device.mountId] ?? 0) < 1) return false;
    if (
      (ctx.db.shipComponentDamage?.id.find(`${shipId}|${device.mountId}`)
        ?.performance ?? 1) <= 0
    )
      return false;
    if (ctx.db.shipDeviceSwitch?.deviceId.find(device.id)?.enabled === false)
      return false;
    const bareMount = device.mountId.replace(/^mount:/, "");
    const disruption = ctx.db.shipDisruption?.key.find(
      `${shipId}|${bareMount}`,
    );
    if (disruption && disruption.untilMicros > now) return false;
    return true;
  });
  if (!hasOnlineCore) {
    invalidate(ctx, shipId, previous, fleetSolve(ctx.db)?.tick ?? 0n);
  }
}
function clearShipControl(db: Db, shipId: string) {
  for (const actor of db.character.by_ship.filter(shipId)) {
    const input = db.input.characterId.find(actor.id);
    if (input && (input.throttle || input.turn || input.brake))
      db.input.characterId.update({
        ...input,
        throttle: 0,
        turn: 0,
        brake: false,
      });
  }
}
type CoreLossHook = (ctx: Context, shipId: string) => void;
const CORE_LOSS_HOOKS = new Set<CoreLossHook>();
/** Register an integration hook invoked immediately when a ship loses its last working
 * computer core (switch-off, EMP, destruction, or solve invalidation). */
export function registerCoreLossHook(hook: CoreLossHook): () => void {
  CORE_LOSS_HOOKS.add(hook);
  return () => {
    CORE_LOSS_HOOKS.delete(hook);
  };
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
  for (const hook of CORE_LOSS_HOOKS) hook(ctx, shipId);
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
  const compiled = shipPart(ctx.db, "shipSystemsState", shipId);
  // Last, because it decodes the whole ship document. A level needs no such look: whoever gives a ship
  // a new revision marks its systems dirty in the same transaction, which refuses it above. The view of
  // a pilot runs at every step (#616).
  const revision =
    instance?.revision ??
    level?.instanceRevision ??
    shipPrefabBinding(ctx.db, shipId)?.revision ??
    ctx.db.constructionInstance.id.find(shipId)?.revision;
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
/** Read validated current ship power when the full power tables exist, or fall back cleanly
 * for minimal unit-test databases that omit `shipPowerClock` / `shipSystemsState`. */
export function solvedShipPower(
  ctx: PowerReadContext,
  shipId: string,
  instance?: InstanceRow,
) {
  const db = ctx.db as Partial<Db>;
  if (db.shipPowerClock && db.shipSystemsState)
    return currentShipPower(ctx, shipId, instance);
  if (db.shipSystemsDirty?.shipId.find(shipId)) return undefined;
  return db.shipPowerState?.shipId.find(shipId) ?? undefined;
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
  if (instance === undefined) {
    const binding = shipPrefabBinding(ctx.db, shipId);
    if (binding) return !!currentShipPower(ctx, shipId)?.corePowered;
  }
  const row = instance === undefined ? shipPlan(ctx.db, shipId) : instance;
  // The power runtime governs prefab ships only; other construction admissions retain their gate.
  return (
    !row ||
    !prefabBindingOf(row) ||
    !!currentShipPower(ctx, shipId, row)?.corePowered
  );
}
/** Authoritative predicate for whether a ship's main computer is online and ready to execute
 * computer-mediated commands. Preserves `prefabPowerReady` semantics across reducers and views. */
export function shipComputerOnline(
  ctx: { db: ReadContext["db"]; timestamp?: Context["timestamp"] },
  shipId: string,
  instance?: InstanceRow | null,
) {
  return prefabPowerReady(ctx, shipId, instance);
}
/** The ship renews its air: the computer runs, and so does its life support, if it has one. */
export function airPowerReady(
  ctx: { db: ReadContext["db"]; timestamp?: Context["timestamp"] },
  shipId: string,
) {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance || !prefabBindingOf(instance)) return true;
  const row = currentShipPower(ctx, shipId, instance);
  if (!row?.corePowered) return false;
  const plants = fittedDevices(ctx.db, shipId).filter((d) =>
    d.definition.split("/").at(-1)!.startsWith("life-support."),
  );
  if (!plants.length) return true;
  const supply = JSON.parse(row.supplyJson) as Record<string, number>;
  return plants.some((d) => (supply[d.mountId] ?? 0) > 0);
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
const EMPTY_STRINGS: ReadonlySet<string> = new Set();
function readableShips(
  ctx: ReadContext,
  access: "cabin" | "instruments",
  actors = activeCharacterListFor(ctx.db, ctx.sender),
) {
  const ids = ownedShips(ctx);
  let count = 0;
  for (const actor of actors) {
    if (++count > 4) break;
    if (ids.has(actor.shipId)) continue;
    if (
      access === "instruments"
        ? isShipCrew(ctx, actor, actor.shipId)
        : ctx.db.constructionPassengerVisit.characterId.find(actor.id)
            ?.shipId === actor.shipId &&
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
/** In whole litres, for the owner: only they can open the card of a tank. Crew share the total below. */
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
  return [...readableShips(ctx, "instruments")].flatMap((shipId) => {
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
  /** Parts that get less than they ask for, 0..1 by id: what is dark while power is short (#337).
   * For the owner and the crew; empty for a guest and while everything has power. */
  shortJson: t.string(),
  signalThermal: t.f64(),
  signalEm: t.f64(),
});
export const powerDeviceProjection = t.row("ShipPowerDeviceStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  definition: t.string(),
  energyJ: t.f64(),
  running: t.bool(),
  /** Watts into a store, or out of it when negative. */
  flowW: t.f64(),
});
export const instrumentProjection = t.row("ShipInstrumentStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  heatPct: t.option(t.u8()),
  fuelMlS: t.option(t.i32()),
  fuelL: t.option(t.f64()),
  airLps: t.option(t.f64()),
  airOverCapacity: t.bool(),
  outletMlS: t.option(t.u32()),
  oxygenHours: t.option(t.f64()),
  oxygenMax: t.option(t.f64()),
  oxygenDraw: t.option(t.f64()),
  oxygenMade: t.option(t.f64()),
  filterWear: t.option(t.f64()),
  waterL: t.option(t.f64()),
  waterMaxL: t.option(t.f64()),
  motorC: t.option(t.f64()),
  motorLimitC: t.option(t.f64()),
  airLow: t.bool(),
  airFlying: t.bool(),
});
const shorts = new Map<string, { supplyJson: string; shortJson: string }>();
/** Written by the solve only when it changes, so this is read once and kept. */
function shortOf(shipId: string, supplyJson: string) {
  let known = shorts.get(shipId);
  if (known?.supplyJson !== supplyJson) {
    const short = Object.entries(
      JSON.parse(supplyJson) as Record<string, number>,
    ).flatMap(([id, part]) =>
      part < 0.995 && id !== "factory-cooling"
        ? [[id, Math.floor(part * 100) / 100] as const]
        : [],
    );
    if (shorts.size >= 256) shorts.clear();
    shorts.set(
      shipId,
      (known = {
        supplyJson,
        shortJson: short.length
          ? JSON.stringify(Object.fromEntries(short))
          : "",
      }),
    );
  }
  return known.shortJson;
}
const NOTHING = { energyJ: 0, generationW: 0, demandW: 0 };
/** The state of the grid at once, its figures at most once a second: for a pilot in flight this view
 * otherwise runs at every step (#512, #616). `tick` is the last solve that changed the state. Nobody
 * reads `networksJson` here any more; a published column stays. */
export function ownShipPower(ctx: ReadContext) {
  const actors = activeCharacterListFor(ctx.db, ctx.sender);
  return [...readableShips(ctx, "cabin", actors)].flatMap((id) => {
    const row = currentShipPower(ctx, id);
    if (!row) return [];
    const { shipId, instanceRevision, brownout, corePowered, supplyJson } = row;
    const reads =
      ctx.db.ship.id.find(id)?.owner.isEqual(ctx.sender) ||
      actors.some((actor) => isShipCrew(ctx, actor, id));
    // Guests see the room go dark and the screens go out. A negative
    // figure means unavailable, as for the two signal readings below.
    const dark = isDark(row);
    const pilot =
      !reads &&
      actors.some(
        (actor) => actor.shipId === id && mayAboard(ctx, actor.id, id, "fly"),
      );
    const { energyJ, generationW, demandW } =
      reads || pilot
        ? dark
          ? NOTHING
          : (shownGrid(ctx.db, id) ?? row)
        : { generationW: dark ? 0 : -1, energyJ: dark ? 0 : -1, demandW: -1 };
    const signal = reads ? powerSignal(ctx.db, id) : undefined;
    return [
      {
        shipId,
        instanceRevision,
        tick: reads ? ctx.db.shipPowerState.shipId.find(id)!.tick : 0n,
        energyJ,
        generationW,
        demandW,
        brownout,
        corePowered,
        networksJson: "[]",
        shortJson: reads ? shortOf(shipId, supplyJson) : "",
        signalThermal: signal?.thermal ?? -1,
        signalEm: signal?.em ?? -1,
      },
    ];
  });
}
/** What each store holds and how fast it fills, in the steps of `savePowerMeter`. Pilots read the whole grid. Other visitors read only
 * of the parts in sight, for a row says what its owner has built in (#493). */
export function ownShipPowerDevices(ctx: ReadContext) {
  const owned = ownedShips(ctx);
  const actors = activeCharacterListFor(ctx.db, ctx.sender);
  return [...readableShips(ctx, "cabin", actors)].flatMap((shipId) => {
    const shown = shownPower(ctx.db, shipId);
    const all = [
      ...(shown ? fittedDevices(ctx.db, shipId) : devicesOf(ctx.db, shipId)),
    ];
    const sees = owned.has(shipId) ? undefined : visitorSeesMount(ctx, shipId),
      pilot =
        sees &&
        actors.some(
          (actor) =>
            actor.shipId === shipId && mayAboard(ctx, actor.id, shipId, "fly"),
        ),
      rows = sees
        ? all.filter(
            (row) =>
              sees(row.mountId) ||
              (pilot &&
                /\/(?:capacitor|battery|reactor|solar-array)\./.test(
                  row.definition,
                )),
          )
        : all;
    return rows.map(({ id, mountId, definition, energyJ, running }) => {
      const store = shown?.get(id);
      return {
        id,
        shipId,
        mountId,
        definition,
        energyJ: store?.energyJ ?? energyJ,
        running,
        flowW: store?.flowW ?? 0,
      };
    });
  });
}

/** The ship's instruments are private. A watcher still sees the exhaust outside.
 * An admitted crew member loses these readings with either grant. */
export function ownShipInstruments(ctx: ReadContext) {
  return [...readableShips(ctx, "instruments")].flatMap((shipId) => {
    const all = [...fittedDevices(ctx.db, shipId)];
    const samples = readSamples(ctx.db, shipId);
    const air = airReadings(
      ctx.db,
      shipId,
      all,
      samples?.air,
      currentShipPower(ctx, shipId),
    );
    return all.flatMap(({ id, mountId, definition }) => {
      const plant = air?.get(id);
      const tank = samples?.tanks[id];
      // A sampled ship omits cold drives from the sparse heat map.
      // Before the first sample the meter has no reading at all.
      const drive =
        samples &&
        /\/(ion-drive|thrust-block|resonance-drive|rcs)\./.test(definition);
      if (!drive && !tank && !plant) return [];
      return [
        {
          id,
          shipId,
          mountId,
          heatPct: drive ? Math.round((samples.heat[id] ?? 0) / 10) : undefined,
          fuelMlS: tank?.flow,
          fuelL: tank && Math.floor(tank.ml / 1000),
          airLps:
            plant?.airLps === undefined
              ? undefined
              : Math.round(plant.airLps * 10) / 10,
          airOverCapacity: plant?.overCapacity ?? false,
          outletMlS: tank ? (tank.outletMlS ?? 0) : undefined,
          oxygenHours: plant?.oxygen,
          oxygenMax: plant?.capacity,
          oxygenDraw: plant?.draw,
          oxygenMade: plant?.made,
          filterWear: plant?.wear,
          waterL: plant?.water,
          waterMaxL: plant?.waterMax,
          motorC: plant?.rise === undefined ? undefined : AIR.room + plant.rise,
          motorLimitC:
            plant?.rise === undefined ? undefined : AIR.room + AIR.limit,
          airLow: plant?.low ?? false,
          airFlying: !!plant && !!samples?.air?.flying,
        },
      ];
    });
  });
}
/** Whether this reactor could make power now, whatever its switch says: whole, and with its fuel
 * line. The same rule as in every solve. */
export function reactorCanRun(
  ctx: Pick<Context, "db"> & { timestamp?: Context["timestamp"] },
  shipId: string,
  mountId: string,
) {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  if (!instance || !binding) return false;
  if (ctx.db.shipDisruption?.key) {
    const now = ctx.timestamp?.microsSinceUnixEpoch ?? 0n;
    const disrupted = ctx.db.shipDisruption.key.find(
      `${shipId}|${mountId.replace(/^mount:/, "")}`,
    );
    if (disrupted && disrupted.untilMicros > now) return false;
  }
  const { devices } = prepareShipPowerDevices(
    ctx.db,
    shipId,
    compile(ctx, { instance, binding }),
    [],
    "combat",
    false,
    { hasDeviceSwitch: false },
  );
  const reactor = devices.find((d) => d.id === mountId);
  return (
    !!reactor?.alive &&
    reactor.generationW > 0 &&
    reactor.generationW >= reactor.idleW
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
    priority: JUMP_DRIVE_PRIORITY,
    surge: true,
  };
}
/** Where the drive and the weapons stand when power is short (`shipPowerPriority`). */
const JUMP_DRIVE_PRIORITY = 3,
  WEAPON_PRIORITY = 5;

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

const SHORE_POWER_DEVICE_ID = "shore-power";
const SHORE_POWER_DEVICE: Omit<PowerDevice, "generationW"> = {
  id: SHORE_POWER_DEVICE_ID,
  definition: SHORE_POWER_DEVICE_ID,
  alive: true,
  demandW: 0,
  idleW: 0,
  capacityJ: 0,
  dischargeW: 0,
  chargeW: 0,
  priority: 0,
};
/** Whether nothing aboard gives power: no reactor runs and nothing is stored. A dead ship can wake
 * only while a reactor or a battery is still in one piece. */
export function shipPowerIsDead(ctx: Pick<Context, "db">, shipId: string) {
  const instance = ctx.db.constructionInstance.id.find(shipId),
    binding = instance && prefabBindingOf(instance);
  if (!instance || !binding) return { dead: false, canWake: false };
  const installed = devicesOf(ctx.db, shipId),
    { devices } = prepareShipPowerDevices(
      ctx.db,
      shipId,
      compile(ctx, { instance, binding }),
      installed,
      "combat",
      false,
      {},
    );
  return {
    dead:
      !solvedShipPower({ db: ctx.db }, shipId)?.corePowered &&
      installed.every((d) => !d.running && d.energyJ < 1),
    canWake: devices.some(
      (d) => d.alive && (d.generationW > 0 || (d.capacityJ > 0 && !d.reserve)),
    ),
  };
}
/** Draw once from live, switched-on stores. Keep the compact charge order,
 * including any isolated stores. A pulse is a peak load and can use capacitors. */
export function spendSensorCharge(
  ctx: Context,
  shipId: string,
  joules: number,
) {
  const { db } = ctx;
  const installed = devicesOf(db, shipId);
  const { devices, isolated } = prepareShipPowerDevices(
    db,
    shipId,
    compile(ctx, pinnedShip(ctx, shipId)),
    installed,
    "combat",
    false,
  );
  const usable = new Set(
    devices
      .filter((d) => d.alive && d.capacityJ > 0 && !isolated.has(d.id))
      .map((d) => d.id),
  );
  const stores = new Set(orderOf(db, shipId)?.stores);
  const next = installed
    .filter((d) => stores.has(d.id) || d.energyJ > 0)
    .map(({ id, mountId, energyJ }) => {
      const spent = usable.has(mountId) ? Math.min(energyJ, joules) : 0;
      joules -= spent;
      return { id, energyJ: energyJ - spent };
    });
  if (joules > 0) return false;
  saveCharge(db, shipId, next);
  wakeShipPower(db, shipId);
  return true;
}

/** The time of an emergency is over, and whatever a battery got meanwhile is gone with it. */
export function endEmergencyPower(ctx: Context, shipId: string) {
  ctx.db.emergencyPower.shipId.delete(shipId);
  const stores = devicesOf(ctx.db, shipId).filter((d) => d.energyJ > 0);
  saveCharge(
    ctx.db,
    shipId,
    stores.map(({ id }) => ({ id, energyJ: 0 })),
  );
  wakeShipPower(ctx.db, shipId);
}
/** While a berth holds the ship and none of its own reactors runs, the station feeds it (#1220). */
function shorePowerFor(
  db: Db,
  shipId: string,
  devices: readonly PowerDevice[],
  installed: readonly { mountId: string; energyJ: number; running: boolean }[],
  lines?: PowerDevice,
  jumpDrive?: PowerDevice,
): PowerDevice | undefined {
  // Emergency Restart (#1465): the same feed for a few seconds, without a berth. It charges nothing.
  if (db.emergencyPower?.count() && db.emergencyPower.shipId.find(shipId))
    return {
      ...SHORE_POWER_DEVICE,
      generationW: [...devices, lines, jumpDrive].reduce(
        (sum, d) =>
          sum + (d?.alive ? (d.generationW > 0 ? d.idleW : d.demandW) : 0),
        // One watt more, or the sum may miss the last device by a rounding.
        1,
      ),
    };
  if (!isShipClamped(db, shipId)) return undefined;
  const state = new Map(installed.map((r) => [r.mountId, r]));
  if (
    devices.some(
      (d) => d.alive && d.generationW > 0 && state.get(d.id)?.running,
    )
  )
    return undefined;
  return {
    ...SHORE_POWER_DEVICE,
    generationW:
      shorePowerW(devices, (id) => state.get(id)?.energyJ ?? 0) +
      (lines?.demandW ?? 0),
  };
}
/** The largest net of the ship: a cut cable keeps the rest without power, as always. */
function joinShorePower(networks: Parameters<typeof stepPower>[1]) {
  let best: (typeof networks)[number] | undefined;
  for (const net of networks)
    if (
      net.channel === "power" &&
      net.members.length > (best?.members.length ?? 0)
    )
      best = net;
  return networks.map((net) =>
    net === best
      ? { ...net, members: [...net.members, SHORE_POWER_DEVICE_ID] }
      : net,
  );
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
  mode: "combat" | "cruise" | "rest",
  fieldActive: boolean,
  flags?: {
    hasRunningDark?: boolean;
    hasDeviceSwitch?: boolean;
    /** Parting Shot: the weapons go before the jump drive, and the shields get nothing. */
    guns?: boolean;
  },
) {
  const meta = compiledMetaOf(compiled);
  const fuel = mode === "cruise" ? meta.cruiseFuel : meta.combatFuel;
  const baseDevices =
    mode === "cruise"
      ? meta.cruiseDevices
      : mode === "rest"
        ? meta.restDevices
        : meta.combatDevices;
  // A reactor needs a connected fuel source to start.
  // An intact but starved source is stopped without damaging any installed store.
  const devices = baseDevices.map((d) =>
    d.generationW > 0 && (fuel[d.id]?.fuel ?? 1) < 1
      ? { ...d, generationW: 0, demandW: 0, idleW: 0 }
      : { ...d },
  );
  // Settle the previous flight impulse even if a switch just opened.
  // Do not simulate destruction or discharge storage when a device is isolated.
  const isolated = new Set<string>();
  // Transit temporarily cuts the bus from spool-up through drop. Keep physical switch settings.
  // A dark ship gives its shields and weapons no power either.
  if (
    fieldActive ||
    (flags?.hasRunningDark !== false && isRunningDark(db, shipId))
  ) {
    for (const id of meta.combatMountIds) isolated.add(id);
  }
  if (flags?.hasDeviceSwitch !== false) {
    for (const sw of db.shipDeviceSwitch.by_ship.filter(shipId)) {
      if (!sw.enabled) {
        const device = installed.find((d) => d.id === sw.deviceId);
        if (device) isolated.add(device.mountId);
      }
    }
  }
  for (const { id, kind } of meta.lamps)
    if (!lampsAreOn(db, shipId, kind)) isolated.add(id);
  if (isolated.size > 0) {
    for (const d of devices) {
      if (!isolated.has(d.id)) continue;
      d.generationW = d.demandW = d.idleW = 0;
      d.chargeW = d.dischargeW = 0;
    }
  }
  if (flags?.guns)
    for (const d of devices)
      if (d.definition.startsWith("shield-")) d.demandW = d.idleW = 0;
      else if (d.priority === WEAPON_PRIORITY)
        d.priority = JUMP_DRIVE_PRIORITY - 0.5;
  const pushed = pushedParts(db, shipId);
  if (pushed.size)
    for (const d of devices)
      if (pushed.has(d.id)) d.generationW *= ABILITY_RULES.pushed;
  return { fuel, devices, isolated };
}

/**
 * Returns the exact power (kW) available to `shipId`'s jump drive right now.
 * Uses the live `stepShipPower` supply while charging/opening, or runs a pure
 * read-only `stepPower` trial through the shared `prepareShipPowerDevices` path.
 */
export function availableJumpDrivePowerKw(
  /** Without a clock, in a view, every disruption on record counts. */
  ctx: Pick<ReadContext, "db"> & { timestamp?: Context["timestamp"] },
  shipId: string,
  /** Reckon with Parting Shot. */
  guns = false,
): number {
  // Nothing here writes.
  const db = ctx.db as Db;
  if (db.shipSystemsDirty?.shipId.find(shipId)) return 0;
  const powerState = solvedShipPower(ctx, shipId);
  if (powerState) {
    if (!powerState.corePowered) return 0;
    const supply = JSON.parse(powerState.supplyJson) as Record<string, number>;
    if (JUMP_DRIVE_POWER_DEVICE_ID in supply) {
      return (
        Math.max(0, Math.min(1, supply[JUMP_DRIVE_POWER_DEVICE_ID] ?? 0)) *
        JUMP_DRIVE_NOMINAL_POWER_KW
      );
    }
  } else if (
    (db as Partial<Db>).shipPowerClock &&
    (db as Partial<Db>).shipSystemsState &&
    !shipPowerExpired(ctx, shipId)
  ) {
    // Only an otherwise valid, powered solve that aged out can be
    // recalculated below. Never use stale supply to authorize charging.
    return 0;
  }

  const instance = ctx.db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  if (!instance || !binding) return 0;
  const installed = devicesOf(ctx.db, shipId);
  if (installed.length === 0) return 0;

  const serviceRoutes = persistedServiceRoutesOf(db, shipId);
  const compiled = compile({ db }, { instance, binding }, serviceRoutes);
  const fieldActive = ctx.db.shipTransit.shipId.find(shipId)?.reason === "";
  const { devices, isolated } = prepareShipPowerDevices(
    db,
    shipId,
    compiled,
    installed,
    fieldActive ? "cruise" : "combat",
    fieldActive,
    { guns },
  );
  const now = ctx.timestamp?.microsSinceUnixEpoch ?? 0n;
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
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const trialCoreOnline = compiledMetaOf(compiled).coreIds.some((id) => {
    const device = deviceById.get(id);
    return (
      !!device?.alive &&
      !isolated.has(id) &&
      !disrupted.has(id.replace(/^mount:/, "")) &&
      (compiled.input.performance?.[id] ?? 1) > 0 &&
      (trial.supply[id] ?? 0) >= 1
    );
  });
  if (!trialCoreOnline) return 0;
  return (
    Math.max(0, Math.min(1, trial.supply[JUMP_DRIVE_POWER_DEVICE_ID] ?? 0)) *
    JUMP_DRIVE_NOMINAL_POWER_KW
  );
}

/** Generation counters report what the grid actually used. Try the extra
 * device on the live networks with no help from stored charge. */
export function roomForPad(ctx: Context, shipId: string) {
  const db = ctx.db,
    level = solvedShipPower(ctx, shipId);
  if (!level?.corePowered || level.brownout) return false;
  const compiled = compile(ctx, pinnedShip(ctx, shipId)),
    installed = devicesOf(db, shipId);
  const { devices } = prepareShipPowerDevices(
    db,
    shipId,
    compiled,
    installed,
    "rest",
    false,
  );
  const pad = padDevice(),
    lines = shipLinesDevice(ctx, shipId);
  const nets = joinPowerDevice(compiled.report.networks, devices, pad.id);
  const demand = lines ? [...devices, lines, pad] : [...devices, pad];
  const test = stepPower(
    demand,
    lines
      ? joinLines(
          nets,
          devices.filter((d) => d.alive && d.generationW > 0),
        )
      : nets,
    installed.map((r) => ({
      id: r.mountId,
      uuid: r.id,
      energyJ: 0,
      running: r.running,
    })),
  );
  return (
    (test.supply[pad.id] ?? 0) >= 0.999 &&
    !test.networks.some((n) => n.brownout)
  );
}

/** Exact joules already funded into an active railgun/laser charge row. */
export function railChargeFundedJ(
  db: Parameters<typeof pendingPulses>[0],
  shipId: string,
  row: {
    active: boolean;
    deviceId?: string;
    requiredJ?: number;
    fundedJ?: number;
  },
): number {
  const required = row.requiredJ ?? 0;
  if (!row.active || !(required > 0)) return 0;
  const pending = row.deviceId
    ? pendingPulses(db, shipId)?.get(row.deviceId)
    : 0;
  return Math.min(required, Math.max(row.fundedJ ?? 0, pending ?? 0));
}

export interface ChargeBankMountStatus {
  budgetId: string;
  connected: boolean;
  bankEnergyJ: number;
  committedJ: number;
  availableJ: number;
  exactAvailableJ: number;
  minShotJ: number;
}

export interface ChargeBankStatus {
  byMount: Map<string, ChargeBankMountStatus>;
  banks: Record<string, number>;
  minShotByBudget: Map<string, number>;
  railBanksJson: string;
}

/**
 * Authoritative per-mount uncommitted energy budgets for hold-to-charge weapons:
 * - Railguns: strictly connected, online, undamaged capacitors on the same power island
 *   ("cap:<sortedCapMountIds>", or "cap:none" if unbanked/offline).
 * - Lasers: connected capacitors first, then running reactor headroom + connected batteries
 *   on the same power island ("grid:<sortedStoreOrGenIds>", or "grid:none").
 *
 * When `useMeter` is true (views), reads remembered `ship_power_meter.railBanksJson` and
 * `fittedDevices` so `ownShipWeapons` never subscribes to 20 Hz `ship_charge` writes.
 */
export function chargeBankStatusFor(
  ctx: Pick<ReadContext, "db"> & { timestamp?: Context["timestamp"] },
  shipId: string,
  pre?: {
    compiled?: PrefabShipSystemsCompile;
    devices?: readonly PowerDevice[];
    installed?: readonly {
      id: string;
      mountId: string;
      energyJ: number;
      running: boolean;
    }[];
    isolated?: ReadonlySet<string>;
    disrupted?: ReadonlySet<string>;
    pending?: ReadonlyMap<string, number>;
    now?: bigint;
    useMeter?: boolean;
  },
): ChargeBankStatus {
  const byMount = new Map<string, ChargeBankMountStatus>();
  const banks: Record<string, number> = {};
  const minShotByBudget = new Map<string, number>();
  const empty = (): ChargeBankStatus => ({
    byMount,
    banks,
    minShotByBudget,
    railBanksJson: "",
  });

  const db = ctx.db as Db;
  const meterBanks = pre?.useMeter ? shownRailBanks(ctx.db, shipId) : undefined;
  let compiled = pre?.compiled;
  let devices = pre?.devices;
  let installed = pre?.installed;
  let isolated = pre?.isolated;
  let disrupted = pre?.disrupted;
  let pending = pre?.pending;
  const now = pre?.now ?? ctx.timestamp?.microsSinceUnixEpoch;

  if (!compiled || !devices || !installed || !isolated || !disrupted) {
    const instance =
      shipPlan(ctx.db, shipId) ?? ctx.db.constructionInstance?.id.find(shipId);
    const binding = instance && prefabBindingOf(instance);
    if (!instance || !binding) return empty();
    installed = meterBanks
      ? fittedDevices(ctx.db, shipId)
      : devicesOf(ctx.db, shipId);
    const serviceRoutes = ctx.db.shipServiceRoute
      ? persistedServiceRoutesOf(db, shipId)
      : [];
    compiled = compile({ db }, { instance, binding }, serviceRoutes, {
      hasDamage: !!ctx.db.shipComponentDamage,
      hasMountSlots: !!ctx.db.shipMountSlot,
      hasServiceRoutes: !!ctx.db.shipServiceRoute,
      hasServiceFeedthroughs: !!ctx.db.shipServiceFeedthrough,
    });
    const fieldActive = ctx.db.shipTransit?.shipId.find(shipId)?.reason === "";
    const prepared = prepareShipPowerDevices(
      db,
      shipId,
      compiled,
      installed,
      fieldActive ? "cruise" : "combat",
      fieldActive,
      {
        hasRunningDark: !!ctx.db.shipRunningDark,
        hasDeviceSwitch: !!ctx.db.shipDeviceSwitch,
      },
    );
    devices = prepared.devices;
    isolated = prepared.isolated;
    disrupted = ctx.db.shipDisruption
      ? new Set(
          [...ctx.db.shipDisruption.by_ship.filter(shipId)]
            .filter((r) => now === undefined || r.untilMicros > now)
            .map((r) => r.mountId.replace(/^mount:/, "")),
        )
      : EMPTY_STRINGS;
    if (!meterBanks) pending = pendingPulses(ctx.db, shipId);
  }

  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const installedByMount = new Map(installed.map((r) => [r.mountId, r]));
  const activeCharges = ctx.db.shipRailCharge
    ? [...ctx.db.shipRailCharge.by_ship.filter(shipId)].filter(
        (r) =>
          r.active &&
          (r.requiredJ ?? 0) > 0 &&
          (now === undefined || now < r.expiresMicros),
      )
    : [];
  const meta = compiledMetaOf(compiled);

  for (const net of compiled.report.networks) {
    if (net.channel !== "power") continue;
    const members = net.members;
    const railMounts: string[] = [];
    const laserMounts: string[] = [];
    const caps: string[] = [];
    const bats: string[] = [];
    const gens: string[] = [];
    for (const id of members) {
      const d = deviceById.get(id);
      if (!d) continue;
      const bare = id.replace(/^mount:/, "");
      const ok = d.alive && !isolated.has(id) && !disrupted.has(bare);
      if (d.onDemandPulse && id.startsWith("mount:")) {
        if (d.definition.startsWith("railgun.")) railMounts.push(id);
        else if (d.definition.startsWith("laser-cannon.")) laserMounts.push(id);
      }
      if (!ok) continue;
      if (d.reserve && d.capacityJ > 0 && d.dischargeW > 0) caps.push(id);
      else if (!d.reserve && d.capacityJ > 0 && d.dischargeW > 0) bats.push(id);
      else if (d.generationW > 0 && d.generationW >= d.idleW) gens.push(id);
    }
    if (!railMounts.length && !laserMounts.length) continue;
    caps.sort();
    bats.sort();
    gens.sort();

    const memberSet = new Set(members);
    let railCommittedJ = 0;
    let laserCommittedJ = 0;
    if (!meterBanks) {
      for (const row of activeCharges) {
        const mKey = "mount:" + row.mountId;
        if (!memberSet.has(mKey)) continue;
        const dev = installedByMount.get(mKey);
        if (dev && row.deviceId && dev.id !== row.deviceId) continue;
        const req = row.requiredJ ?? 0;
        const funded = Math.min(
          req,
          Math.max(
            row.fundedJ ?? 0,
            (row.deviceId ? pending?.get(row.deviceId) : 0) ?? 0,
          ),
        );
        const rem = Math.max(0, req - funded);
        if (row.component.startsWith("railgun.")) railCommittedJ += rem;
        else laserCommittedJ += rem;
      }
    }

    const capEnergyJ = caps.reduce(
      (sum, id) => sum + (installedByMount.get(id)?.energyJ ?? 0),
      0,
    );

    if (railMounts.length || laserMounts.length) {
      let maxChargeS = 0;
      let minLaserShotJ = Infinity;
      for (const id of laserMounts) {
        const d = deviceById.get(id)!;
        minLaserShotJ = Math.min(minLaserShotJ, d.pulseJ ?? Infinity);
        const comp = meta.componentById.get(componentOf(d.definition));
        const ms = comp?.weapon ? weaponCycle(comp).chargeMs : 600;
        maxChargeS = Math.max(maxChargeS, ms / 1000);
      }
      if (!(maxChargeS > 0)) maxChargeS = 0.6;
      const batDeliverableJ = bats.reduce((sum, id) => {
        const d = deviceById.get(id)!;
        const stored = installedByMount.get(id)?.energyJ ?? 0;
        return sum + Math.min(stored, d.dischargeW * maxChargeS);
      }, 0);
      const runningGenW = gens.reduce((sum, id) => {
        const d = deviceById.get(id)!;
        return installedByMount.get(id)?.running
          ? sum + Math.max(0, d.generationW - d.idleW)
          : sum;
      }, 0);
      const baseLoadW = members.reduce((sum, id) => {
        const d = deviceById.get(id);
        if (!d?.alive || d.generationW > 0 || isolated.has(id)) return sum;
        return sum + (d.onDemandPulse ? d.idleW + (d.mountW ?? 0) : d.demandW);
      }, 0);
      const genHeadroomJ = Math.max(0, runningGenW - baseLoadW) * maxChargeS;
      const nonCapGridJ = batDeliverableJ + genHeadroomJ;
      // When BOTH railguns and lasers share an island:
      // - If non-capacitor grid/battery capacity exists, keep `cap:` and `grid:` strictly
      //   disjoint so HUD & computer never double-count the same capacitor joules.
      // - If only capacitors have energy (nonCapGridJ === 0), both share the SAME `cap:` budget ID.
      const lasersShareCapBudget =
        railMounts.length > 0 &&
        laserMounts.length > 0 &&
        caps.length > 0 &&
        !(nonCapGridJ > 0);

      if (railMounts.length) {
        const minRailShotJ = railMounts.reduce(
          (min, id) => Math.min(min, deviceById.get(id)?.pulseJ ?? Infinity),
          Infinity,
        );
        const minSharedShotJ = lasersShareCapBudget
          ? Math.min(minRailShotJ, minLaserShotJ)
          : minRailShotJ;
        if (!caps.length) {
          for (const id of railMounts) {
            byMount.set(id.slice(6), {
              budgetId: "cap:none",
              connected: false,
              bankEnergyJ: 0,
              committedJ: 0,
              availableJ: 0,
              exactAvailableJ: 0,
              minShotJ: Number.isFinite(minRailShotJ) ? minRailShotJ : 0,
            });
          }
        } else {
          const budgetId = "cap:" + caps.join(",");
          const committedOnCap = lasersShareCapBudget
            ? railCommittedJ + laserCommittedJ
            : railCommittedJ;
          const exactAvailableJ = meterBanks
            ? (meterBanks[budgetId] ?? 0)
            : Math.max(0, capEnergyJ - committedOnCap);
          const availableJ = Math.floor(exactAvailableJ);
          banks[budgetId] = availableJ;
          if (Number.isFinite(minSharedShotJ) && minSharedShotJ > 0)
            minShotByBudget.set(budgetId, minSharedShotJ);
          for (const id of railMounts) {
            byMount.set(id.slice(6), {
              budgetId,
              connected: true,
              bankEnergyJ: capEnergyJ,
              committedJ: committedOnCap,
              availableJ,
              exactAvailableJ,
              minShotJ: Number.isFinite(minSharedShotJ) ? minSharedShotJ : 0,
            });
          }
          if (lasersShareCapBudget) {
            for (const id of laserMounts) {
              byMount.set(id.slice(6), {
                budgetId,
                connected: true,
                bankEnergyJ: capEnergyJ,
                committedJ: committedOnCap,
                availableJ,
                exactAvailableJ,
                minShotJ: Number.isFinite(minSharedShotJ) ? minSharedShotJ : 0,
              });
            }
          }
        }
      }

      if (laserMounts.length && !lasersShareCapBudget) {
        const disjointFromCap = railMounts.length > 0 && caps.length > 0;
        const storeTag = (disjointFromCap ? bats : [...caps, ...bats])
          .sort()
          .join(",");
        const genTag = gens.join(",");
        const tag = storeTag || genTag;
        if (!tag) {
          for (const id of laserMounts) {
            byMount.set(id.slice(6), {
              budgetId: "grid:none",
              connected: false,
              bankEnergyJ: 0,
              committedJ: 0,
              availableJ: 0,
              exactAvailableJ: 0,
              minShotJ: Number.isFinite(minLaserShotJ) ? minLaserShotJ : 0,
            });
          }
        } else {
          const budgetId = "grid:" + tag;
          const totalSourceJ = disjointFromCap
            ? nonCapGridJ
            : capEnergyJ + nonCapGridJ;
          const committedOnGrid = disjointFromCap
            ? laserCommittedJ
            : railCommittedJ + laserCommittedJ;
          const exactAvailableJ = meterBanks
            ? (meterBanks[budgetId] ?? 0)
            : Math.max(0, totalSourceJ - committedOnGrid);
          const availableJ = Math.floor(exactAvailableJ);
          banks[budgetId] = availableJ;
          if (Number.isFinite(minLaserShotJ) && minLaserShotJ > 0)
            minShotByBudget.set(budgetId, minLaserShotJ);
          for (const id of laserMounts) {
            byMount.set(id.slice(6), {
              budgetId,
              connected: true,
              bankEnergyJ: totalSourceJ,
              committedJ: committedOnGrid,
              availableJ,
              exactAvailableJ,
              minShotJ: Number.isFinite(minLaserShotJ) ? minLaserShotJ : 0,
            });
          }
        }
      }
    }
  }

  return {
    byMount,
    banks,
    minShotByBudget,
    railBanksJson: Object.keys(banks).length ? JSON.stringify(banks) : "",
  };
}

/** Immediately sync the remembered weapon charge-bank snapshot after charge start/release/cancel. */
export function syncRailBankMeter(
  ctx: Pick<ReadContext, "db"> & { timestamp?: Context["timestamp"] },
  shipId: string,
) {
  const status = chargeBankStatusFor(ctx, shipId);
  saveRailBanks(ctx.db, shipId, status.railBanksJson);
}
