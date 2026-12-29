import { missilesOfShip } from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import { isBackdrop } from "@sidereal/content/shared-system";
import { fieldRocksForShot } from "./asteroid-fields";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type { ShipWeaponStats } from "@sidereal/content/ship-components";
import type {
  PrefabMountArc,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
  SOLAR_SYSTEM_BODY_LIMIT,
} from "@sidereal/content/shared-system";
import {
  mountOrigin,
  mountTraceRange,
  mountDamageFactor,
  type MissileVariant,
  type Contact,
  MISSILE_VARIANTS,
} from "@sidereal/sim/ship-defense";
import {
  castCircleBeam,
  castEvaHullBeam,
  hullEdgeDistance,
  shipToWorld,
  worldToShip,
  rotate,
  type P2,
  type ShipPose,
} from "@sidereal/sim/eva";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import type { ShipMotionRow } from "./shared-world";
import {
  ownWorldAdmission,
  spaceObserver,
  visibleShipIds,
} from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shootRock } from "./rock-shots";
import { applyShipStrike, keepLastShot } from "./ship-strike";
import {
  applyStationStrike,
  isStationContact,
  noteStationHit,
  stationContacts,
} from "./station-defence";
import { isShipLockedInTransit } from "./transit-gate";
import { isShipLost } from "./ship-lost";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import { areaOf } from "./ship-area";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Impact = Omit<
  NonNullable<ReturnType<Context["db"]["shipOrdnanceImpact"]["id"]["find"]>>,
  "area"
>;
type Flight = NonNullable<
  ReturnType<Context["db"]["shipMissileFlight"]["id"]["find"]>
>;
export type Payload = "he" | "emp" | "cluster";
const MAX_ACTIVE = 192,
  MAX_TOTAL = 384;
const TTL = 1200000n;

// Individual rockets leave their rack in parallel lanes. Their target and
// damage remain private. All launch parameters come from the fitted weapon.
export function spawnMissiles(
  ctx: Context,
  source: ShipPose & { shipId: string; systemId: string },
  doc: ShipPrefabDocumentV1,
  arc: PrefabMountArc,
  heading: number,
  sequence: bigint,
  weapon: ShipWeaponStats,
  variant: MissileVariant,
  targetShipId: string,
  payload: Payload,
  aimM?: number,
  locked?: Contact,
  operator?: string,
) {
  const n = weapon.projectilesPerShot;
  const flights = ctx.db.shipMissileFlight,
    due = ctx.db.shipMissileDue;
  const size = Number(flights.count() + due.count()) + n;
  if (
    size > MAX_ACTIVE ||
    size + Number(ctx.db.shipOrdnanceImpact.count()) > MAX_TOTAL
  )
    return "Missile capacity reached";
  let own = n;
  for (const table of [flights, due])
    for (const flight of table.iter())
      if (flight.shipId === source.shipId) own++;
  if (own > missilesOfShip.read(economyFactors()))
    return "Too many missiles of this ship are in flight";
  const [x, y] = shipToWorld(source, mountOrigin(doc, arc));
  const angle = source.heading + heading;
  // Combat-space motor gearing. Preserve the catalogue ratio between
  // missiles and torpedoes, including replacements fitted to larger sockets.
  const speed = weapon.projectileSpeedMps * 0.4;
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 12 ||
    !(speed > 0) ||
    !source.systemId ||
    ![x, y, angle, speed].every(Number.isFinite)
  )
    return "Invalid launcher";
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const [aimX, aimY] =
    locked && aimM
      ? worldToShip(locked, [
          x - Math.sin(angle) * aimM,
          y + Math.cos(angle) * aimM,
        ])
      : [0, 0];
  for (let i = 0; i < n; i++) {
    const lane = (i - (n - 1) / 2) * 0.16;
    const id = ctx.newUuidV4().toString();
    ownOrdnance(ctx, id, source.shipId, operator);
    due.insert({
      id,
      shipId: source.shipId,
      mountId: arc.mount,
      systemId: source.systemId,
      sequence,
      component: arc.component,
      variant,
      payload,
      x: x + Math.cos(angle) * lane,
      y: y + Math.sin(angle) * lane,
      vx: -Math.sin(angle) * speed,
      vy: Math.cos(angle) * speed,
      launchedMicros: now,
      updatedMicros: now,
      targetShipId,
      damage: weapon.damagePerShot,
      radiusM:
        weapon.areaRadiusM *
        (payload === "he" ? 1 : payload === "emp" ? 2.5 : 2),
      travelM: 0,
      rangeM: mountTraceRange(arc, variant),
      aimX,
      aimY,
      aimM: aimM && aimM <= mountTraceRange(arc, variant) ? aimM : 0,
      area: "",
    });
  }
}

function fieldFor(ctx: Context, systemId: string) {
  const ships: Contact[] = [];
  let count = 0;
  for (const row of shipMotionsIn(ctx.db, systemId)) {
    if (++count > SHARED_SYSTEM_MAX_TOTAL_SHIPS) return;
    const binding = shipPrefabBinding(ctx.db, row.shipId);
    if (binding && !isShipLockedInTransit(ctx.db, row.shipId))
      ships.push({ ...row, hull: binding.eva });
  }
  const scenery: {
    id: string;
    radius: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
  }[] = [];
  count = 0;
  for (const row of ctx.db.bodyWorldMotion.by_system.filter(systemId)) {
    if (++count > SOLAR_SYSTEM_BODY_LIMIT) return;
    const body = ctx.db.systemBody.id.find(row.bodyId);
    if (body && !isBackdrop(body.kind))
      scenery.push({ ...row, id: body.id, radius: body.radius });
  }
  ships.sort((a, b) =>
    a.shipId < b.shipId ? -1 : a.shipId > b.shipId ? 1 : 0,
  );
  return { ships, scenery, guidance: new Map<string, Contact | undefined>() };
}
type Field = NonNullable<ReturnType<typeof fieldFor>>;

// The private vector keeps the fitted round's terminal speed and direction,
// even if its launcher is later swapped out. Public velocity and swept travel
// use v² = u² + 2as so a delayed tick cannot skip the acceleration phase.
function motor(vx: number, vy: number, travelM: number) {
  const top = Math.hypot(vx, vy);
  const initial = Math.min(top, 14);
  const acceleration = (top - initial) / 2.4;
  const speed = Math.min(
    top,
    Math.sqrt(initial * initial + 2 * acceleration * travelM),
  );
  const rampSeconds = acceleration > 0 ? (top - speed) / acceleration : 0;
  return { top, acceleration, speed, rampSeconds };
}

function steer(
  row: Flight,
  target: Contact | undefined,
  seconds: number,
  engine: ReturnType<typeof motor>,
) {
  if (!target) return { vx: row.vx, vy: row.vy };
  // Lead uses the same acceleration and terminal limit as the sweep.
  const { speed, acceleration, top, rampSeconds } = engine;
  const distance = Math.hypot(target.x - row.x, target.y - row.y);
  const rampDistance = ((speed + top) * rampSeconds) / 2;
  const lead = Math.min(
    1.25,
    distance > rampDistance
      ? rampSeconds + (distance - rampDistance) / top
      : (2 * distance) /
          (speed + Math.sqrt(speed * speed + 2 * acceleration * distance)),
  );
  const [x, y] = shipToWorld(target, [row.aimX ?? 0, row.aimY ?? 0]);
  const desired = Math.atan2(
    y + target.vy * lead - row.y,
    x + target.vx * lead - row.x,
  );
  const current = Math.atan2(row.vy, row.vx);
  const delta = Math.atan2(
    Math.sin(desired - current),
    Math.cos(desired - current),
  );
  const limit = (row.variant === "seeker" ? Math.PI : Math.PI / 2) * seconds;
  const angle = current + Math.max(-limit, Math.min(limit, delta));
  return { vx: Math.cos(angle) * top, vy: Math.sin(angle) * top };
}

// Sweep in each obstacle's moving frame. A fast crossing hull can miss both
// endpoint samples and still intercept a rocket during the 50 ms step.
function sweep(
  row: Flight,
  field: Field,
  vx: number,
  vy: number,
  seconds: number,
  frameSeconds: number,
) {
  const origin: P2 = [row.x, row.y];
  let fraction = Infinity;
  let victim: Contact | undefined;
  let local: P2 | undefined;
  let blockedBy: string | undefined;
  for (const b of field.scenery) {
    const dx = vx - b.vx,
      dy = vy - b.vy,
      range = Math.hypot(dx, dy) * seconds;
    if (
      Math.hypot(b.x - row.x, b.y - row.y) >
      b.radius + range + Math.hypot(b.vx, b.vy) * frameSeconds
    )
      continue;
    const hit = castCircleBeam(origin, Math.atan2(dx, dy), range, [
      {
        id: b.id,
        radius: b.radius,
        x: b.x - b.vx * frameSeconds,
        y: b.y - b.vy * frameSeconds,
      },
    ]);
    if (hit && hit.distanceM / range < fraction) {
      fraction = hit.distanceM / range;
      blockedBy = b.id;
    }
  }
  for (const c of field.ships) {
    if (c.shipId === row.shipId) continue;
    const dx = vx - c.vx,
      dy = vy - c.vy,
      range = Math.hypot(dx, dy) * seconds;
    const x = c.x - c.vx * frameSeconds,
      y = c.y - c.vy * frameSeconds;
    const reach = c.hull.radiusM + range + 1;
    if ((x - row.x) ** 2 + (y - row.y) ** 2 > reach * reach) continue;
    const start = {
      x,
      y,
      heading: c.heading - c.omega * (frameSeconds - seconds / 2),
    };
    const hit = castEvaHullBeam(
      c.hull,
      start,
      origin,
      Math.atan2(dx, dy),
      range,
    );
    if (hit && hit.distanceM / range < fraction) {
      fraction = hit.distanceM / range;
      victim = c;
      blockedBy = undefined;
      local = rotate([hit.point[0] - x, hit.point[1] - y], -start.heading);
    }
  }
  return {
    fraction: Math.min(1, fraction),
    hit: Number.isFinite(fraction),
    victim,
    local,
    /** The rock or heavenly body that it met before any ship. */
    blockedBy,
  };
}

function detonate(
  ctx: Context,
  row: Flight,
  field: Field,
  contact: ReturnType<typeof sweep>,
  remainingSeconds: number,
  launcherPresent: boolean,
) {
  const variant = row.variant as MissileVariant;
  const fullRange =
    row.rangeM / MISSILE_VARIANTS.find((p) => p.id === variant)!.rangeFactor;
  const power =
    row.damage * mountDamageFactor({ rangeM: fullRange }, row.travelM, variant);
  const targets: { ship: Contact; local: P2; distance: number }[] = [];
  for (const ship of field.ships) {
    if (ship.shipId === row.shipId) continue;
    if (ship === contact.victim && contact.local) {
      targets.push({ ship, local: contact.local, distance: 0 });
      continue;
    }
    const x = ship.x - ship.vx * remainingSeconds,
      y = ship.y - ship.vy * remainingSeconds;
    if (Math.hypot(row.x - x, row.y - y) > ship.hull.radiusM + row.radiusM)
      continue;
    const local = worldToShip(
      { ...ship, x, y, heading: ship.heading - ship.omega * remainingSeconds },
      [row.x, row.y],
    );
    const edge = hullEdgeDistance(ship.hull, local);
    if (edge && edge.distance < row.radiusM)
      targets.push({ ship, local: edge.point, distance: edge.distance });
  }
  const cluster = row.payload === "cluster";
  let offset = 0,
    damage = 0;
  for (const { ship, local, distance } of targets
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 5)) {
    const splash =
      distance === 0
        ? cluster
          ? 0.72
          : 1
        : (cluster ? 0.8 : 0.5) * (1 - distance / row.radiusM);
    const amount = power * splash,
      damageKind = row.payload === "emp" ? "emp" : "explosive",
      outward =
        ship === contact.victim
          ? rotate([-row.vx, -row.vy], -ship.heading)
          : undefined;
    // The actual incoming trajectory, including the offset of each rack,
    // determines where the intended depth falls on the first hull.
    const extra = row.aimM - row.travelM,
      length = outward && Math.hypot(...outward);
    const locked = ship.shipId === row.targetShipId && row.aimM > 0;
    const aim: P2 | undefined =
      outward && length && row.aimM > 0
        ? locked
          ? [row.aimX, row.aimY]
          : extra >= 0 && extra <= 2 * ship.hull.radiusM
            ? [
                local[0] - (outward[0] * extra) / length,
                local[1] - (outward[1] * extra) / length,
              ]
            : local
        : undefined;
    const operator = ctx.db.shipOrdnanceOwner?.id.find(row.id)?.operator;
    const strike = isStationContact(ship.shipId)
      ? applyStationStrike(
          ctx,
          ship.shipId,
          local,
          amount,
          damageKind,
          outward,
          aim,
        )
      : applyShipStrike(
          ctx,
          row.shipId,
          ship.shipId,
          local,
          amount,
          damageKind,
          "missile:" + row.id + ":" + ship.shipId,
          outward,
          aim,
          operator,
        );
    if (typeof strike === "string") continue;
    if (!("wreck" in strike))
      noteStationHit(ctx, ship.shipId, row.shipId, operator);
    if (ship === contact.victim) offset = strike.offsetM;
    damage += strike.damage;
    if (strike.damage > 0) field.guidance.delete(ship.shipId);
  }
  if (contact.blockedBy)
    shootRock(ctx, {
      ...{ shipId: row.shipId, systemId: row.systemId },
      ...{ rockId: contact.blockedBy, x: row.x, y: row.y, damage: power },
      kind: row.payload === "emp" ? "emp" : "explosive",
    });
  // A salvo can outlive its launcher. Do not recreate the helm state after removal.
  if (damage > 0 && launcherPresent)
    keepLastShot(ctx, row.shipId, { lastDamage: Math.round(damage) });
  return offset;
}

/** Whoever is aboard this ship may know that it is theirs. */
export function ownOrdnance(
  { db }: Context,
  id: string,
  shipId: string,
  operator = "",
) {
  db.shipOrdnanceOwner?.insert({ id, shipId, operator });
}
const forget = ({ db }: Context, id: string) =>
  void db.shipOrdnanceOwner?.id.delete(id);
/** What a gun shot down. It is gone for every other gun at once, and for the eye with the next step. */
export function shootDown({ db }: Context, impact: Impact) {
  db.shipOrdnanceDown.insert(impact);
}
/** The missiles of a system that can still be hit. */
export function flightsIn({ db }: Pick<Context, "db">, systemId: string) {
  const flights = [...db.shipMissileFlight.by_system.filter(systemId)];
  return db.shipOrdnanceDown?.count()
    ? flights.filter(({ id }) => !db.shipOrdnanceDown.id.find(id))
    : flights;
}
function land(ctx: Context, impact: Impact) {
  ctx.db.shipOrdnanceImpact.insert({
    ...impact,
    area: areaOf(ctx.db, impact.systemId, impact),
  });
}

export function stepMissileFlights(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const flights = ctx.db.shipMissileFlight,
    impacts = ctx.db.shipOrdnanceImpact;
  for (const row of [...impacts.iter()])
    if (now - row.impactMicros >= TTL) {
      impacts.id.delete(row.id);
      forget(ctx, row.id);
    } else if (!row.area) {
      // Passes may have been switched on since it burst.
      const area = areaOf(ctx.db, row.systemId, row);
      if (area) impacts.id.update({ ...row, area });
    }
  for (const down of [...(ctx.db.shipOrdnanceDown?.iter() ?? [])]) {
    ctx.db.shipOrdnanceDown.id.delete(down.id);
    flights.id.delete(down.id);
    land(ctx, down);
  }
  const systems = new Map<string, Field | undefined>();
  for (const row of [...ctx.db.shipMissileDue.iter()]) {
    ctx.db.shipMissileDue.id.delete(row.id);
    flights.insert({ ...row, area: areaOf(ctx.db, row.systemId, row) });
  }
  for (const row of [...flights.iter()]) {
    if (now <= row.updatedMicros) continue;
    if (
      now - row.launchedMicros > 10000000n ||
      now - row.updatedMicros > 5000000n
    ) {
      flights.id.delete(row.id);
      forget(ctx, row.id);
      continue;
    }
    if (!systems.has(row.systemId))
      systems.set(row.systemId, fieldFor(ctx, row.systemId));
    const field = systems.get(row.systemId);
    if (!field) {
      flights.id.delete(row.id);
      forget(ctx, row.id);
      continue;
    }
    const dt = Math.min(0.05, Number(now - row.updatedMicros) / 1e6);
    // Seekers in one salvo share the same sensor sample. Recheck once a
    // strike has changed the target, never cache across physics ticks.
    if (row.targetShipId && !field.guidance.has(row.targetShipId)) {
      const contact = field.ships.find((s) => s.shipId === row.targetShipId);
      field.guidance.set(
        row.targetShipId,
        contact && !isShipLost(ctx, contact.shipId) ? contact : undefined,
      );
    }
    const target = field.guidance.get(row.targetShipId);
    const engine = motor(row.vx, row.vy, row.travelM);
    const heading = steer(row, target, dt, engine);
    const ramp = Math.min(dt, engine.rampSeconds);
    const distance =
      engine.speed * ramp +
      (engine.acceleration * ramp * ramp) / 2 +
      engine.top * (dt - ramp);
    const speed = distance / dt;
    const vx = (heading.vx * speed) / engine.top,
      vy = (heading.vy * speed) / engine.top;
    const seconds = Math.min(dt, (row.rangeM - row.travelM) / speed);
    // A station is there only for those who know it.
    const launcher = ctx.db.ship?.id.find(row.shipId),
      stations = stationContacts(ctx, row.systemId, launcher?.owner, row),
      rocks = fieldRocksForShot(ctx.db, row.systemId, row, {
        x: row.x + vx * seconds,
        y: row.y + vy * seconds,
      }),
      met =
        stations.length || rocks.length
          ? {
              ...field,
              ships: [...field.ships, ...stations],
              scenery: [
                ...field.scenery,
                ...rocks.map((rock) => ({ ...rock, vx: 0, vy: 0 })),
              ],
            }
          : field;
    const contact = sweep(row, met, vx, vy, seconds, dt);
    const elapsed = seconds * contact.fraction;
    const next = {
      ...row,
      ...heading,
      x: row.x + vx * elapsed,
      y: row.y + vy * elapsed,
      updatedMicros: now,
      travelM: Math.min(row.rangeM, row.travelM + elapsed * speed),
      targetShipId: target?.shipId ?? "",
    };
    if (!contact.hit && next.travelM + 1e-6 < row.rangeM) {
      flights.id.update({
        ...next,
        area: areaOf(ctx.db, next.systemId, next),
      });
      continue;
    }
    const offset = contact.hit
      ? detonate(ctx, next, met, contact, dt - elapsed, !!launcher)
      : 0;
    const { id, shipId, mountId, sequence, systemId, payload, radiusM } = next;
    land(ctx, {
      id,
      shipId,
      mountId,
      sequence,
      systemId,
      payload,
      radiusM,
      x: next.x - (offset * vx) / speed,
      y: next.y - (offset * vy) / speed,
      hit: contact.hit,
      impactMicros: now,
    });
    flights.id.delete(row.id);
  }
}

const NOBODY = { shipId: "", mountId: "", sequence: 0n };
/** A missile as everybody within sight sees it: not whose it is, nor whom it is after. */
export function shownMissile(row: Flight) {
  const { id, systemId, payload, component, variant, x, y } = row,
    { launchedMicros, updatedMicros } = row,
    { speed, top } = motor(row.vx, row.vy, row.travelM);
  return {
    ...NOBODY,
    ...{ id, systemId, payload, component, variant, x, y },
    vx: (row.vx * speed) / top,
    vy: (row.vy * speed) / top,
    ...{ launchedMicros, updatedMicros },
  };
}
/** Before release 79 the id of a drone hit named the ship and the gun. Such a row can still be there for a
 * second after the update, and is told to nobody. */
export const tellable = ({ id }: { id: string }) =>
  !id.startsWith("drone-hit:");
/** An impact in the same way. */
export function shownImpact(row: Impact) {
  const { id, systemId, x, y, payload, radiusM, hit, impactMicros } = row;
  return {
    ...NOBODY,
    ...{ id, systemId, x, y, payload, radiusM, hit, impactMicros },
  };
}
function missilesInSight(ctx: Reader) {
  const observer = spaceObserver(ctx);
  if (!observer) return [];
  const flights = [
    ...ctx.db.shipMissileFlight.by_system.filter(observer.admitted.systemId),
  ];
  if (!flights.length) return [];
  // The point is read only when there is something to measure (shared-world-views.ts).
  const { point } = observer;
  return flights.filter(
    ({ x, y }) =>
      Math.hypot(x - point.x, y - point.y) <= SPACE_DISCOVERY_RADIUS_METERS &&
      observer.sees({ x, y }),
  );
}
/** For pages opened before release 79, as `visibleOrdnanceImpacts`: with the shooter, where its ship is in
 * sight. */
export function visibleMissiles(ctx: Reader) {
  const flights = missilesInSight(ctx);
  if (!flights.length) return [];
  const known = new Set(visibleShipIds(ctx));
  return flights.map((row) => ({
    ...shownMissile(row),
    sequence: row.sequence,
    ...(known.has(row.shipId)
      ? { shipId: row.shipId, mountId: row.mountId }
      : {}),
  }));
}
export const nearbyMissiles = (ctx: Reader) =>
  missilesInSight(ctx).map(shownMissile);
/** Which missiles and impacts are those of the ship that the caller is aboard. */
export function ownShipOrdnance(ctx: Reader) {
  const { shipId, characterId } = ownWorldAdmission(ctx)[0] ?? {};
  if (
    !shipId ||
    // On a station nobody is aboard, though the ship is still theirs.
    ctx.db.stationVisit?.characterId.find(characterId!) ||
    activeCharacterFor(ctx.db, ctx.sender)?.shipId !== shipId ||
    !visibleShipIds(ctx).includes(shipId)
  )
    return [];
  return [...ctx.db.shipOrdnanceOwner.by_ship.filter(shipId)].map(({ id }) => ({
    id,
    shipId,
  }));
}
function impactsInSight(ctx: Reader) {
  const observer = spaceObserver(ctx);
  if (!observer) return [];
  const recent = [
    ...ctx.db.shipOrdnanceImpact.by_system.filter(observer.admitted.systemId),
  ].filter(tellable);
  if (!recent.length) return [];
  const { point } = observer;
  return recent.filter(
    ({ x, y }) =>
      Math.hypot(x - point.x, y - point.y) <= SPACE_DISCOVERY_RADIUS_METERS &&
      observer.sees({ x, y }),
  );
}
export function visibleOrdnanceImpacts(ctx: Reader) {
  const impacts = impactsInSight(ctx);
  if (!impacts.length) return [];
  const known = new Set(visibleShipIds(ctx));
  return impacts.map((row) => ({
    ...shownImpact(row),
    sequence: row.sequence,
    ...(known.has(row.shipId)
      ? { shipId: row.shipId, mountId: row.mountId }
      : {}),
  }));
}
export const nearbyImpacts = (ctx: Reader) =>
  impactsInSight(ctx).map(shownImpact);

/**
 * Authoritative incoming-missile warning for people aboard (or piloting) the
 * targeted ship only. Checks the `by_target_ship` index before touching any
 * motion table so ships with no missile after them never trigger view
 * recomputation on ship steps. Uses the same same-system +
 * `SPACE_DISCOVERY_RADIUS_METERS` detection rule as `visibleMissiles` (there
 * is no separate running-dark blind rule for passive missile detection).
 */
export function ownIncomingMissiles(ctx: Reader) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.shipId) return [];
  const targeted = [
    ...ctx.db.shipMissileFlight.by_target_ship.filter(actor.shipId),
  ];
  if (!targeted.length) return [];
  const admitted = ownWorldAdmission(ctx)[0];
  if (!admitted || admitted.shipId !== actor.shipId) return [];
  if (
    ctx.db.evaBody?.characterId.find(admitted.characterId) ||
    ctx.db.stationVisit?.characterId.find(admitted.characterId)
  )
    return [];
  const center = shipMotionOf<ShipMotionRow>(ctx.db, admitted.shipId);
  if (!center || center.systemId !== admitted.systemId) return [];
  let count = 0;
  for (const row of targeted) {
    if (
      row.systemId === admitted.systemId &&
      Math.hypot(row.x - center.x, row.y - center.y) <=
        SPACE_DISCOVERY_RADIUS_METERS
    )
      count++;
  }
  return count > 0 ? [{ shipId: admitted.shipId, count }] : [];
}
