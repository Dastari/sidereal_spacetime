import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { PrefabShipSystemsCompile } from "@sidereal/sim/prefab-ship-systems";
import { POWER_STEP_SECONDS, type PowerDevice } from "@sidereal/sim/ship-power";
import { serviceStation } from "./ship-service-station";
import { effectsOf } from "./progression";
import { fuelIsShown, syncFuel } from "./shown-figures";
import { SIDE, saveFuel, tanksOf, type Tank } from "./ship-running";
import { lastBurn } from "./construction-flight-consumption";
import { overdriveLoad, type OverdriveMode } from "@sidereal/sim/afterburner";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];

/** Physical drives take the impulse of all their nozzles before their rated load curve applies. */
function delivered(
  db: Db,
  shipId: string,
  lastSolve: bigint,
  lateralRcsMultiplier = 1,
) {
  const impulses = new Map<string, number>();
  if (!lastSolve) return impulses;
  const sample = lastBurn(db, shipId, lastSolve);
  if (!sample) return impulses;
  for (const [key, impulse] of sample.burns) {
    // Convert the side nozzle to equivalent axial impulse before summing
    // cluster load. A half-throttle side burn must not saturate the meter.
    const side = key.endsWith(SIDE),
      id = side ? key.slice(0, -SIDE.length) : key;
    impulses.set(
      id,
      (impulses.get(id) ?? 0) + impulse / (side ? lateralRcsMultiplier : 1),
    );
  }
  return impulses;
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
) {
  const impulses = delivered(
    db,
    shipId,
    lastSolve,
    compiled.lateralRcsMultiplier,
  );
  const tanks = new Map<string, Tank>();
  const rates = new Map<string, { used: number; budget: number }>();
  const defs = new Map(compiled.input.catalog.components.map((d) => [d.id, d]));
  const stores = new Map(tanksOf(db, shipId).map((t) => [t.id, t]));
  let refilling: boolean | undefined;
  let needsRefill = false;
  const mode = (db.shipAfterburner?.shipId.find(shipId)?.mode ??
    "") as OverdriveMode;
  const { jetUse } = effectsOf(db, db.station?.shipId.find(shipId)?.occupantId);
  let changed = !fuelIsShown(db, shipId);
  for (const d of devices) {
    const part = defs.get(d.definition.split("@")[0])!;
    if (part.fluids.fuelCapacityL > 0) {
      const device = installed.find((r) => r.mountId === d.id);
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
      if (remainingL < capacityL) {
        if ((refilling ??= !!serviceStation(db, shipId))) {
          if (tick / 20n !== lastSolve / 20n)
            remainingL = Math.min(capacityL, remainingL + capacityL / 10);
          if (remainingL < capacityL) needsRefill = true;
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
    const load = overdriveLoad(
      (impulses.get(d.id) ?? 0) / (drive.thrustKn * 1000 * POWER_STEP_SECONDS),
      mode,
      d.alive && !isolated.has(d.id) && !d.definition.startsWith("rcs"),
    );
    d.demandW =
      Math.min(d.idleW, d.demandW) +
      Math.max(0, d.demandW - d.idleW) * load.energy;
    // Ion drives use the grid. Chemical blocks and propellant-fed RCS use the
    // installed reservoir on their own fuel island, even during automated burns.
    if (part.kind === "ion-drive" || part.fluids.fuelActiveLps <= 0) continue;
    const budget = part.fluids.fuelActiveLps * POWER_STEP_SECONDS;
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
  if (changed) {
    saveFuel(db, shipId, [...stores.values()]);
    syncFuel(db, shipId);
  }
  const fn = (d: PowerDevice, connected: number) =>
    d.definition.startsWith("ion-drive.")
      ? 1
      : rates.has(d.id)
        ? Math.min(connected, supply.get(d.id) ?? 0)
        : connected;
  return Object.assign(fn, {
    steady: !changed && !needsRefill && impulses.size === 0 && !mode,
  });
}
