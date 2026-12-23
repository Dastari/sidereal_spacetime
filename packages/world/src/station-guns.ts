/**
 * The guns of a plan station (#490) shoot at the ships that attacked it, by the
 * ship's own fire control: cooldown, heat, turning speed, ammunition and the first
 * hull in the way. They need power, a working station computer, and somebody who
 * has switched them on. They never shoot at people on foot, at ships that only
 * pass, across the lanes and berths that the plan keeps clear, or without warning.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { stationServicesOf } from "@sidereal/content/station-services";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import {
  laserPulseJ,
  mountOrigin,
  mountTraceRange,
  scanBearing,
} from "@sidereal/sim/ship-defense";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import {
  attackerState,
  stationGunMayShoot,
} from "@sidereal/sim/station-defence";
import { stationBatteries, stationLaserJ } from "@sidereal/sim/station-guns";
import { stationHullModel } from "@sidereal/sim/station-hull";
import type world from "./index";
import { isShipDestroyed } from "./combat-damage";
import { fieldAround, resolve, type WeaponRig } from "./ship-mount-activation";
import { shipMotionsIn } from "./ship-motion";
import { stationStructureFor } from "./station-plans";
import { FULL_SUPPLY, stepStationPower } from "./station-power";
import { poseOf } from "./station-plan-host";
import { isShipLockedInTransit } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Mark = NonNullable<
  ReturnType<Context["db"]["stationAttacker"]["id"]["find"]>
>;
/** Not a ship: the shot counts only if it meets a missile. */
const ORDNANCE = "ordnance";

/** Once per world step. A station at peace costs nothing. */
export function stepStationGuns(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    hostile = new Set<string>();
  for (const mark of ctx.db.stationAttacker?.iter() ?? [])
    if (attackerState(mark, now) === "hostile") hostile.add(mark.stationId);
  for (const stationId of hostile) defend(ctx, stationId);
}

function defend(ctx: Context, stationId: string) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    host = db.stationPlanHost.stationId.find(stationId),
    station = host && stationStructureFor(db, host);
  if (!station || host.stage === "off") return;
  const { plan } = station,
    services = stationServicesOf(plan.id, plan.revision),
    shipId = `station:${stationId}`;
  if (!services) return;
  // Most steps end here: every gun is still loading.
  const batteries = stationBatteries(plan, services).flatMap((battery) => {
    const guns = battery.guns.filter(
      ({ mount }) =>
        (db.shipWeaponCycle.key.find(mountSlotKey(shipId, mount))
          ?.nextFireMicros ?? 0n) <= now,
    );
    return guns.length ? [{ ...battery, guns }] : [];
  });
  if (
    !batteries.length ||
    stepStationPower(ctx, stationId)?.row.mode !== "combat"
  )
    return;
  // Read after the power: if that has just come back, everybody is warned again.
  const marks: Mark[] = [
    ...db.stationAttacker.by_station.filter(stationId),
  ].filter((mark) => attackerState(mark, now) === "hostile");
  if (!marks.length) return;

  const supply = new Map(
      [...db.stationPowerDevice.by_station.filter(stationId)].map((d) => [
        d.deviceId,
        d.supply,
      ]),
    ),
    dead = new Set(
      [...db.stationPowerFault.by_station.filter(stationId)]
        .filter(({ kind }) => kind === "off" || kind === "broken")
        .map(({ targetId }) => targetId),
    ),
    ready = (id: string) =>
      !dead.has(id) && (supply.get(id) ?? 0) >= FULL_SUPPLY;
  if (
    !services.equipment.some(
      ({ id, component }) =>
        component.startsWith("computer-core.") && ready(id),
    )
  )
    return;
  const armed = batteries.flatMap((battery) => {
    const guns = battery.guns.filter(({ mount }) => ready(mount));
    return guns.length ? [{ ...battery, guns }] : [];
  });
  if (!armed.length) return;

  const source = {
      shipId,
      systemId: host.systemId,
      ...poseOf(host),
      vx: 0,
      vy: 0,
      omega: 0,
    },
    nearby = [...shipMotionsIn(db, host.systemId)],
    markOf = new Map(marks.map((mark) => [mark.shipId, mark])),
    targets = nearby.filter(
      (row) =>
        markOf.has(row.shipId) &&
        !isShipLockedInTransit(db, row.shipId) &&
        !isShipDestroyed(ctx, row.shipId),
    ),
    missiles = [...db.shipMissileFlight.by_system.filter(host.systemId)].filter(
      (m) => markOf.has(m.shipId),
    );
  if (!targets.length && !missiles.length) return;
  let field: ReturnType<typeof fieldAround> | null = null;
  const look = () => {
    if (field === null) {
      field = fieldAround(ctx, source, nearby);
      // Its own walls are in the way as well.
      field?.contacts.push({ ...source, hull: stationHullModel(station) });
    }
    return field;
  };

  for (const battery of armed) {
    const rig: WeaponRig = {
      shipId,
      definitions: battery.catalog,
      mounts: battery.mounts,
      installed: (id) => battery.components.get(id),
      ready,
    };
    for (const gun of battery.guns) {
      const component = battery.components.get(gun.mount)!,
        arc = { ...gun, rangeM: mountTraceRange(gun) },
        [gx, gy] = shipToWorld(source, mountOrigin(undefined, gun)),
        nearest = <T extends { x: number; y: number }>(rows: readonly T[]) =>
          rows
            .map((row) => ({ row, d: Math.hypot(row.x - gx, row.y - gy) }))
            .sort((a, b) => a.d - b.d)
            .map(({ row }) => row);
      const at = [
        // Point defence looks for missiles first.
        ...(component.kind === "point-defense"
          ? nearest(missiles).map((m) => ({
              x: m.x,
              y: m.y,
              mark: markOf.get(m.shipId)!,
              id: ORDNANCE,
            }))
          : []),
        ...nearest(targets).map((s) => ({
          x: s.x,
          y: s.y,
          mark: markOf.get(s.shipId)!,
          id: s.shipId,
        })),
      ];
      const pulseJ = laserPulseJ(component),
        key = mountSlotKey(shipId, gun.mount);
      for (const { x, y, mark, id } of at) {
        const bearing = scanBearing(source, undefined, arc, { x, y });
        if (
          bearing === undefined ||
          // The first hull in the way must be the target, so no shot flies on.
          !stationGunMayShoot(
            plan,
            battery.arm,
            mark,
            now,
            worldToShip(source, [x, y]),
          )
        )
          continue;
        if (pulseJ) {
          const since = db.shipWeaponCycle.key.find(key)?.updatedMicros ?? 0n,
            from = since > mark.sinceMicros ? since : mark.sinceMicros,
            energyJ = stationLaserJ(
              component,
              pulseJ,
              Number(now - from) / 1e6,
              supply.get(gun.mount) ?? 0,
            );
          if (energyJ < pulseJ) break;
          const old = db.shipWeaponCharge.key.find(key),
            row = { key, deviceId: `${shipId}/${gun.mount}`, energyJ };
          if (!old) db.shipWeaponCharge.insert(row);
          else if (old.energyJ !== energyJ) db.shipWeaponCharge.key.update(row);
        }
        const error = resolve(
          ctx,
          rig,
          { shotsLeft: -1, lastDamage: 0 },
          gun,
          look,
          bearing,
          "",
          id,
        );
        if (error !== "Blocked" && error !== "Disabled contact") break;
      }
    }
  }
}
