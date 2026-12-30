import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { itemTags } from "@sidereal/content/item-tags";
import { FUEL_RULES, spareFuelL } from "@sidereal/content/ship-fuel";
import type { PrefabShipSystemsCompile } from "@sidereal/sim/prefab-ship-systems";
import {
  POWER_STEP_SECONDS,
  componentOf,
  type PowerDevice,
} from "@sidereal/sim/ship-power";
import { stepWork } from "./ship-instruments";
import { serviceStation } from "./ship-service-station";
import { effectsOf } from "./ability-state";
import { fuelIsShown, syncFuel } from "./shown-figures";
import {
  REVERSE_BURN,
  SIDE,
  saveFuel,
  tanksOf,
  type Tank,
} from "./ship-running";
import { lastBurn } from "./construction-flight-consumption";
import { overdriveLoad, type OverdriveMode } from "@sidereal/sim/afterburner";
import { EMERGENCY_BRAKE_LOAD_CAP } from "@sidereal/sim/space-brake";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { isShipCrew } from "./ship-crew-access";
import { bumpShipContainer } from "./hull-plans";
import { transaction } from "./inventory";
import { reachableCargoItems } from "./scoped-inventory-authority";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
export const MIN_FUEL_L = 1e-6;

/** Physical drives take the impulse of all their nozzles before their rated load curve applies. */
function delivered(
  db: Db,
  shipId: string,
  lastSolve: bigint,
  lateralRcsMultiplier = 1,
) {
  const impulses = new Map<string, number>();
  const reverse = new Map<string, number>();
  if (!lastSolve) return { impulses, reverse };
  const sample = lastBurn(db, shipId, lastSolve);
  if (!sample) return { impulses, reverse };
  for (const [key, impulse] of sample.burns) {
    if (key.endsWith(REVERSE_BURN)) {
      const base = key.slice(0, -REVERSE_BURN.length);
      const side = base.endsWith(SIDE);
      const id = side ? base.slice(0, -SIDE.length) : base;
      reverse.set(
        id,
        (reverse.get(id) ?? 0) + impulse / (side ? lateralRcsMultiplier : 1),
      );
      continue;
    }
    // Convert the side nozzle to equivalent axial impulse before summing
    // cluster load. A half-throttle side burn must not saturate the meter.
    const side = key.endsWith(SIDE),
      id = side ? key.slice(0, -SIDE.length) : key;
    impulses.set(
      id,
      (impulses.get(id) ?? 0) + impulse / (side ? lateralRcsMultiplier : 1),
    );
  }
  return { impulses, reverse };
}

export function applyPropulsionLoad(
  db: Db,
  shipId: string,
  compiled: PrefabShipSystemsCompile,
  devices: PowerDevice[],
  installed: readonly { id: string; mountId: string }[],
  lastSolve: bigint,
  tick: bigint,
  isolated: ReadonlySet<string>,
  preRead?: {
    occupantId?: string;
    afterburnerMode?: OverdriveMode;
    motion?: { systemId: string; x: number; y: number; vx: number; vy: number };
    componentById?: ReadonlyMap<
      string,
      PrefabShipSystemsCompile["input"]["catalog"]["components"][number]
    >;
    deferFuelSave?: boolean;
    /** Add up what each unit does, for the instruments. */
    measured?: boolean;
  },
) {
  const { impulses, reverse } = delivered(
    db,
    shipId,
    lastSolve,
    compiled.lateralRcsMultiplier,
  );
  const tanks = new Map<string, Tank>();
  const rates = new Map<string, { used: number; budget: number }>();
  const defs =
    preRead?.componentById ??
    new Map(compiled.input.catalog.components.map((d) => [d.id, d]));
  const installedByMount = new Map(installed.map((r) => [r.mountId, r]));
  const stores = new Map(tanksOf(db, shipId).map((t) => [t.id, t]));
  let refilling: boolean | undefined;
  let needsRefill = false;
  const burnerRow =
    preRead?.afterburnerMode === undefined
      ? db.shipAfterburner?.shipId.find(shipId)
      : undefined;
  const mode = (preRead?.afterburnerMode ??
    burnerRow?.mode ??
    "") as OverdriveMode;
  const emergencyBrake = burnerRow?.brakeMode === "emergency";
  const occupantId =
    preRead && "occupantId" in preRead
      ? preRead.occupantId
      : db.station?.shipId.find(shipId)?.occupantId;
  const { jetUse } = effectsOf(db, occupantId);
  let work: ReturnType<typeof stepWork> | null = null;
  const workNow = () =>
    preRead?.measured
      ? (work = work === null ? stepWork(shipId, tick) : work)
      : undefined;
  let changed = false;
  for (const d of devices) {
    const part = defs.get(componentOf(d.definition))!;
    if (part.fluids.fuelCapacityL > 0) {
      const device = installedByMount.get(d.id);
      if (!device) continue;
      const capacityL = part.fluids.fuelCapacityL;
      // Pinned tanks that predate fuel accounting start at their former nominal load.
      const store = stores.get(device.id);
      changed ||= !store;
      const row: Tank =
        store ??
        db.shipPropellant.insert({
          id: device.id,
          shipId,
          capacityL,
          remainingL: capacityL,
        });
      if (!d.alive) continue;
      let remainingL = Math.min(row.remainingL, capacityL);
      // The rest is for sale (`ship-fuel-sale.ts`).
      const freeL = capacityL * FUEL_RULES.free;
      if (remainingL < freeL) {
        if ((refilling ??= !!serviceStation(db, shipId, preRead?.motion))) {
          if (tick / 20n !== lastSolve / 20n)
            remainingL = Math.min(
              freeL,
              remainingL + capacityL * FUEL_RULES.refill,
            );
          if (remainingL < freeL) needsRefill = true;
        }
      }
      changed ||= remainingL !== row.remainingL || capacityL !== row.capacityL;
      const tank = { ...row, capacityL, remainingL };
      if (capacityL !== row.capacityL) db.shipPropellant.id.update(tank);
      stores.set(tank.id, tank);
      tanks.set(d.id, tank);
    }
    const drive = part.propulsion;
    if (!drive || drive.thrustKn <= 0) continue;
    const rated = drive.thrustKn * 1000 * POWER_STEP_SECONDS;
    const ordinary = (impulses.get(d.id) ?? 0) / rated;
    const lit =
      mode === "burn" &&
      d.alive &&
      !isolated.has(d.id) &&
      (reverse.size ? reverse.has(d.id) : !d.definition.startsWith("rcs"));
    const boosted = reverse.get(d.id);
    const load = overdriveLoad(
      boosted === undefined ? ordinary : boosted / rated,
      mode,
      lit,
      boosted === undefined ? 0 : ordinary,
      emergencyBrake ? EMERGENCY_BRAKE_LOAD_CAP : undefined,
    );
    if (load.energy > 0) {
      const device = installedByMount.get(d.id),
        drives = device && workNow()?.drives;
      if (drives) {
        const done = drives.get(device.id) ?? { load: 0, lit: 0 };
        if (lit) done.lit++;
        else done.load += Math.min(1, load.energy);
        drives.set(device.id, done);
      }
    }
    d.demandW =
      Math.min(d.idleW, d.demandW) +
      Math.max(0, d.demandW - d.idleW) * load.energy;
    // Ion drives use the grid. Chemical blocks and propellant-fed RCS use the
    // installed reservoir on their own fuel island, even during automated burns.
    if (part.kind === "ion-drive" || part.fluids.fuelActiveLps <= 0) continue;
    const budget =
      part.fluids.fuelActiveLps * POWER_STEP_SECONDS * FUEL_RULES.use;
    rates.set(d.id, {
      used: budget * load.fuel * (d.definition.startsWith("rcs") ? jetUse : 1),
      budget: d.alive && !isolated.has(d.id) ? budget : 0,
    });
  }
  const supply = new Map<string, number>();
  for (const net of compiled.report.networks) {
    if (net.channel !== "fuel") continue;
    let used = 0,
      budget = 0,
      available = 0;
    for (const id of net.members) {
      const r = rates.get(id);
      if (r) {
        used += r.used;
        budget += r.budget;
      }
    }
    for (const id of net.members) {
      const tank = tanks.get(id);
      if (!tank) continue;
      const draw = Math.min(used, tank.remainingL);
      if (draw > 0) {
        tank.remainingL -= draw;
        // Measure the same draw we actually delivered, after the tank limit.
        // Net tank change also includes sales, hand transfers and refilling.
        const outlets = workNow()?.outlets;
        outlets?.set(tank.id, (outlets.get(tank.id) ?? 0) + draw * 1000);
        changed = true;
      }
      used -= draw;
      available += tank.remainingL;
    }
    // Reserve enough for one full step without charging undelivered thrust.
    for (const id of net.members)
      if (rates.has(id))
        supply.set(id, budget > 0 ? Math.min(1, available / budget) : 0);
  }
  let pendingFuel: Tank[] | undefined;
  const needsSync = changed || !fuelIsShown(db, shipId);
  if (needsSync) {
    const banks = [...stores.values()];
    const mountById = new Map(installed.map((r) => [r.id, r.mountId]));
    if (preRead?.deferFuelSave) {
      pendingFuel = banks;
    } else {
      saveFuel(db, shipId, banks);
    }
    syncFuel(db, shipId, { banks, mountById });
  }
  const fn = (d: PowerDevice, connected: number) =>
    d.definition.startsWith("ion-drive.")
      ? 1
      : rates.has(d.id)
        ? Math.min(connected, supply.get(d.id) ?? 0)
        : connected;
  return Object.assign(fn, {
    steady: !needsSync && !needsRefill && impulses.size === 0 && !mode,
    pendingFuel,
  });
}

export function tankWorks(db: Db, tank: Tank) {
  const device = db.shipPowerDevice.id.find(tank.id);
  return (
    !device ||
    db.shipComponentDamage?.id.find(`${tank.shipId}|${device.mountId}`)?.hp !==
      0
  );
}

export interface RefuelShipFromCanisterArgs {
  containerId: string;
  /** Optional tank UUID; empty string selects the first non-full alive tank. */
  tankId: string;
  litres: number;
  expectedRevision: bigint;
  operationId: string;
}

function fail(message: string): never {
  throw new SenderError(message);
}

type Access = Parameters<Parameters<typeof transaction>[4]>[0];
/** A fuel canister that the character carries, or that lies in a storage in reach: the place at
 * the tank, or any other. */
function fuelCanister(ctx: Context, a: Access, containerId: string) {
  const { db } = ctx,
    container = db.inventoryContainer.id.find(containerId),
    item =
      container?.parentItemId &&
      db.inventoryItem.id.find(container.parentItemId),
    stored =
      !!item &&
      !a.canContainer(containerId) &&
      reachableCargoItems(ctx).some(({ id }) => id === item.id);
  if (!stored && !a.canContainer(containerId))
    fail("Fuel canister is out of reach");
  if (
    container?.kind !== "liquid" ||
    (container.liquidType || "fuel") !== "fuel" ||
    !item ||
    !itemTags(inventoryDefinition(item.definitionId)!).has("fuel.engine")
  )
    fail("A fuel canister is required");
  return {
    container,
    set(amountLitres: number) {
      db.inventoryContainer.id.update({
        ...container,
        amountLitres,
        liquidType: "fuel",
      });
      if (!stored) return;
      bumpShipContainer(ctx, containerId);
      bumpShipContainer(ctx, item.containerId);
    },
  };
}
/** The ship that the character stands in and may work on. A friend with the right to its cargo may
 * give it fuel; what is in the tanks stays with the owner. */
function shipAtHand(ctx: Context, a: Access, refusal: string, gives = false) {
  const { shipId } = a.actor,
    location = ctx.db.constructionLocation.characterId.find(a.actor.id);
  if (
    !shipId ||
    location?.instanceId !== shipId ||
    !ctx.db.ship.id.find(shipId)
  )
    fail("Board a ship to refuel it");
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !ownedGameShipAccess(ctx, shipId, location.deckId, now).useObjects &&
    !(gives && isShipCrew(ctx, a.actor, shipId, now))
  )
    fail(refusal);
  return shipId;
}

/** Pour fuel from a reachable fuel canister reservoir into an installed ship propellant tank. */
export function refuelShipFromCanister(
  ctx: Context,
  args: RefuelShipFromCanisterArgs,
) {
  transaction(
    ctx,
    args,
    "ship-refuel",
    [args.containerId, args.tankId, args.litres],
    (a) => {
      if (!Number.isFinite(args.litres) || args.litres <= 0)
        fail("Transfer volume must be a positive finite number");
      const shipId = shipAtHand(ctx, a, "You cannot refuel this ship", true),
        canister = fuelCanister(ctx, a, args.containerId),
        { container } = canister;
      if (container.amountLitres <= MIN_FUEL_L) fail("Fuel canister is empty");

      const tanks = tanksOf(ctx.db, shipId);
      const aliveTank = (tank: Tank) => tankWorks(ctx.db, tank);
      const target = args.tankId
        ? tanks.find((t) => t.id === args.tankId)
        : tanks.find(
            (t) => aliveTank(t) && t.capacityL - t.remainingL > MIN_FUEL_L,
          );
      if (!target)
        fail(
          args.tankId
            ? "Fuel tank not found aboard this ship"
            : tanks.length
              ? "Fuel tanks are already full"
              : "No fuel tank aboard this ship",
        );
      if (!aliveTank(target)) fail("Fuel tank is destroyed");
      const needL = target.capacityL - target.remainingL;
      if (needL <= MIN_FUEL_L) fail("Fuel tank is already full");

      const movedL = Math.min(args.litres, container.amountLitres, needL);
      canister.set(Math.max(0, container.amountLitres - movedL));
      const nextTanks = tanks.map((t) =>
        t.id === target.id
          ? { ...t, remainingL: Math.min(t.capacityL, t.remainingL + movedL) }
          : t,
      );
      saveFuel(ctx.db, shipId, nextTanks);
      syncFuel(ctx.db, shipId);
      markShipFlightDirty(ctx, shipId);
    },
  );
}

export interface FillCanisterFromShipArgs {
  containerId: string;
  expectedRevision: bigint;
  operationId: string;
}
/** Fill a fuel canister from the tanks of the ship, as far as it goes. The share that every
 * station gives for nothing stays in the tank, so nobody is stranded by it and nobody sells it. */
export function fillCanisterFromShip(
  ctx: Context,
  args: FillCanisterFromShipArgs,
) {
  transaction(ctx, args, "canister-fill", [args.containerId], (a) => {
    const { db } = ctx,
      shipId = shipAtHand(
        ctx,
        a,
        "Only the owner can take fuel out of this ship",
      ),
      canister = fuelCanister(ctx, a, args.containerId),
      { amountLitres, capacityLitres } = canister.container;
    let room = capacityLitres - amountLitres;
    if (room <= MIN_FUEL_L) fail("Fuel canister is already full");
    const tanks = tanksOf(db, shipId).map((tank) => {
        const drawn = tankWorks(db, tank)
          ? Math.min(room, spareFuelL(tank.capacityL, tank.remainingL))
          : 0;
        room -= drawn;
        return { ...tank, remainingL: tank.remainingL - drawn };
      }),
      drawnL = capacityLitres - amountLitres - room;
    if (drawnL <= MIN_FUEL_L) fail("The ship needs the fuel it has left");
    canister.set(amountLitres + drawnL);
    saveFuel(db, shipId, tanks);
    syncFuel(db, shipId);
    markShipFlightDirty(ctx, shipId);
  });
}
