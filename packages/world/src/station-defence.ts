/**
 * A plan station as a target of ship weapons (#490). It joins the ships that a
 * beam, shell or missile can meet, under the id `station:<id>`. A hit goes to the
 * shield of that wing and then to the installed equipment behind the place.
 * Walls and floors do not break. Only people who know the station can hit it.
 */
import type { Identity } from "spacetimedb";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  componentDamageState,
  componentHitDamage,
} from "@sidereal/sim/combat-damage";
import type { Contact } from "@sidereal/sim/ship-defense";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import type { StationOutsideItem } from "@sidereal/content/station-plan";
import {
  STATION_ARM_HEAD_M,
  stationServicesOf,
} from "@sidereal/content/station-services";
import { worldToShip } from "@sidereal/sim/eva";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  stationArmAt,
  stationBatteries,
  stationTargetModel,
  stationWingAt,
} from "@sidereal/sim/station-guns";
import { stationWingCentre } from "@sidereal/sim/station-shields";
import {
  STATION_DEFENCE,
  STATION_STRIKE_REACH_M,
  markAttacker,
  stationShot,
  strayShot,
} from "@sidereal/sim/station-defence";
import {
  stationDistanceM,
  wingToStation,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { poseOf, stationKnownTo, visibleStations } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import {
  changeStationFault,
  setStationMode,
  stationArmed,
  stationShieldsNow,
} from "./station-power";
import { stationShieldKey, strikeStationShield } from "./station-shield-rows";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type P2 = [number, number];
const PREFIX = "station:";
/** Farther than any ship weapon reaches. */
const NEAR_M = 10_000;

export const isStationContact = (id: string) => id.startsWith(PREFIX);

/** Stations of a system that weapons fired by `owner` can meet near a point. */
export function stationContacts(
  { db }: Pick<Context, "db">,
  systemId: string,
  owner: Identity | undefined,
  near: { x: number; y: number },
): (Contact & { omega: number })[] {
  if (!db.stationPlanHost || !owner) return [];
  return [...db.stationPlanHost.by_system.filter(systemId)].flatMap((host) => {
    if (host.stage === "off" || !stationKnownTo(db, host, owner)) return [];
    const station = stationStructureFor(db, host);
    if (!station || stationDistanceM(host, near, station) > NEAR_M) return [];
    return [
      {
        shipId: PREFIX + host.stationId,
        ...poseOf(host),
        vx: 0,
        vy: 0,
        omega: 0,
        hull: stationTargetModel(station),
      },
    ];
  });
}

/** `local`: station frame, metres. The answer has the shape of a ship's strike. */
export function applyStationStrike(
  ctx: Context,
  contactId: string,
  local: P2,
  amount: number,
  kind: string,
  outward: P2 = local,
) {
  const stationId = contactId.slice(PREFIX.length),
    host = ctx.db.stationPlanHost.stationId.find(stationId),
    station = host && stationStructureFor(ctx.db, host);
  if (!station || host.stage === "off") return "Blocked";
  const { plan } = station;
  const wing = stationWingAt(plan, local),
    arm = stationArmAt(plan, local)?.id;
  const now = stationShieldsNow(ctx, stationId);
  if (!wing || !now)
    return { damage: 0, offsetM: 0, structural: 0, cell: undefined };
  const { physical, offsetM } = strikeStationShield(
    ctx,
    stationId,
    wing.id,
    now.shields,
    local,
    amount,
    kind,
    outward,
  );
  const damage =
    physical > 0
      ? damageEquipment(
          ctx,
          stationId,
          wing,
          now,
          local,
          physical,
          (id) => plan.outside!.find((o) => o.id === id)!,
          arm,
        )
      : 0;
  return { damage, offsetM, structural: 0, cell: undefined };
}

function damageEquipment(
  ctx: Context,
  stationId: string,
  wing: Parameters<typeof wingToStation>[0],
  { net, broken }: NonNullable<ReturnType<typeof stationShieldsNow>>,
  [x, y]: P2,
  physical: number,
  batteryAt: (arm: string) => Pick<StationOutsideItem, "at" | "mount">,
  /** The strut it hit: its guns are all in reach, and nothing in the hull is. */
  arm?: string,
): number {
  const [hit] = net.services.equipment
    .filter(
      (e) =>
        e.wing === wing.id &&
        (e.arm && batteryAt(e.arm).mount ? e.arm : undefined) === arm &&
        !broken.has(e.id),
    )
    .map((e) => {
      const [ex, ey] = wingToStation(wing, e.at);
      const d = Math.hypot(ex - x, ey - y);
      let reach = d;
      if (e.arm) {
        // A battery on the roof is one target: a hit reaches all of it or nothing.
        const [bx, by] = batteryAt(e.arm).at;
        reach = Math.hypot(bx - x, by - y) - STATION_ARM_HEAD_M;
      }
      return { e, d, reach };
    })
    .filter(({ reach }) => arm || reach <= STATION_STRIKE_REACH_M)
    .sort((a, b) => a.d - b.d || (a.e.id < b.e.id ? -1 : 1));
  if (!hit) return 0;
  const catalog = shipComponentCatalogFor(net.services.catalog),
    { hp: fullHp, armor } = catalog.components.find(
      ({ id }) => id === hit.e.component,
    )!.integrity;
  const table = ctx.db.shipComponentDamage,
    shipId = PREFIX + stationId,
    objectId = `equipment:${hit.e.id}`,
    id = `${shipId}|${objectId}`,
    row = table.id.find(id),
    maxHp = row?.maxHp ?? fullHp,
    before = row?.hp ?? maxHp,
    hp = Math.max(0, before - componentHitDamage(physical, armor));
  if (hp === before) return 0;
  const state = componentDamageState(hp, maxHp, catalog.damageStates),
    next = {
      id,
      shipId,
      objectId,
      componentId: hit.e.component,
      catalog: net.services.catalog,
      hp,
      maxHp,
      state: state.state,
      performance: state.performance,
      revision: (row?.revision ?? 0n) + 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    };
  if (row) table.id.update(next);
  else table.insert(next);
  // From here the power network knows it: lights, lifts and shields follow.
  if (state.state === "destroyed")
    changeStationFault(ctx, stationId, "broken", hit.e.id, true);
  return before - hp;
}

// ------------------------------------------------------------------- attackers

/** What a shot of `shipId` from its place means for the stations it knows.
 * `hitId`: what it hit, if anything. `aimed`: it is on its way to somebody, whatever it hits.
 * Call `mark` once the shot has gone off. */
export function stationsShotAt(
  ctx: Context,
  shipId: string,
  systemId: string,
  from: { x: number; y: number },
  hitId = "",
  aimed = false,
): { blocked: boolean; mark(): void } {
  const { db } = ctx,
    owner = db.ship?.id.find(shipId)?.owner,
    offended: string[] = [],
    strayed: string[] = [];
  let blocked = false;
  for (const { shipId: contactId, x, y, heading } of stationContacts(
    ctx,
    systemId,
    owner,
    from,
  )) {
    const stationId = contactId.slice(PREFIX.length),
      host = db.stationPlanHost.stationId.find(stationId)!;
    const answer = stationShot(stationStructureFor(db, host)!.plan, {
      from: worldToShip({ x, y, heading, vx: 0, vy: 0, omega: 0 }, [
        from.x,
        from.y,
      ]),
      hitsStation: contactId === hitId,
      hitsNobody: !aimed && !hitId,
    });
    if (answer === "blocked") blocked = true;
    else if (answer === "attack") offended.push(contactId);
    else if (answer === "stray") strayed.push(contactId);
  }
  return {
    blocked,
    mark() {
      for (const id of offended) markStationAttack(ctx, id, shipId);
      for (const id of strayed) noteStrayShot(ctx, id, shipId);
    },
  };
}
/** A shot that hit nobody: the first one is only warned of, unless the ship is an attacker already. */
function noteStrayShot(ctx: Context, contactId: string, shipId: string) {
  const table = ctx.db.stationCaution,
    stationId = contactId.slice(PREFIX.length),
    id = `${stationId}/${shipId}`,
    now = ctx.timestamp.microsSinceUnixEpoch,
    fights = (ctx.db.stationAttacker?.id.find(id)?.untilMicros ?? 0n) > now,
    old = table?.id.find(id) ?? undefined,
    answer = fights || !table ? "attack" : strayShot(old?.warnedMicros, now);
  if (answer === "attack") return markStationAttack(ctx, contactId, shipId);
  if (answer === "same") return;
  const next = { id, stationId, shipId, warnedMicros: now };
  if (old) table.id.update(next);
  else table.insert(next);
}
/** `shipId` attacked the station with this contact id. */
export function markStationAttack(
  ctx: Context,
  contactId: string,
  shipId: string,
) {
  const table = ctx.db.stationAttacker;
  if (!table) return;
  const stationId = contactId.slice(PREFIX.length);
  const id = `${stationId}/${shipId}`,
    old = table.id.find(id) ?? undefined,
    now = ctx.timestamp.microsSinceUnixEpoch,
    next = { id, stationId, shipId, ...markAttacker(old, now) };
  if (!old) table.insert(next);
  if (!old || old.untilMicros <= now) setStationMode(ctx, stationId, "combat");
  // A burst does not write with every round: the mark lasts minutes.
  if (old && next.untilMicros - old.untilMicros >= 1_000_000n)
    table.id.update(next);
}

/** The last attacker is gone: back to work, and the magazines are filled from the
 * stores of the station. */
function standDown(ctx: Context, stationId: string) {
  setStationMode(ctx, stationId, "industry");
  const host = ctx.db.stationPlanHost.stationId.find(stationId),
    plan = host && stationStructureFor(ctx.db, host)?.plan;
  const services = plan && stationServicesOf(plan.id, plan.revision);
  if (!services) return;
  for (const { mounts } of stationBatteries(plan, services))
    for (const { id } of mounts) {
      const key = mountSlotKey(PREFIX + stationId, id);
      if (ctx.db.shipReserve?.key.find(key)) ctx.db.shipReserve.key.delete(key);
    }
}

/** Once per world step: forgets who has kept the peace long enough. */
export function stepStationDefence(ctx: Context) {
  const table = ctx.db.stationAttacker,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const calm = new Set<string>();
  for (const row of [...(table?.iter() ?? [])]) {
    if (row.untilMicros > now) continue;
    table.id.delete(row.id);
    calm.add(row.stationId);
  }
  const forgotten = now - BigInt(STATION_DEFENCE.strayS) * 1_000_000n;
  for (const row of [...(ctx.db.stationCaution?.iter() ?? [])])
    if (row.warnedMicros <= forgotten) ctx.db.stationCaution.id.delete(row.id);
  for (const stationId of calm) {
    if (![...table.by_station.filter(stationId)].length)
      standDown(ctx, stationId);
  }
}

function ownShipId({ db, sender }: ViewContext) {
  const session = db.activeCharacterSession.owner.find(sender),
    actor = session
      ? db.character.id.find(session.characterId)
      : activeCharacterFor(db, sender);
  return actor?.owner.isEqual(sender) ? actor.shipId : undefined;
}
/** Stray shots of the ship that the sender is aboard. */
export function ownStationCautions(ctx: ViewContext) {
  const shipId = ownShipId(ctx);
  return shipId === undefined
    ? []
    : [...ctx.db.stationCaution.by_ship.filter(shipId)].map(
        ({ stationId, warnedMicros }) => ({ stationId, shipId, warnedMicros }),
      );
}
/** The warning on the screens of the ship that the sender is aboard. */
export function ownStationWarnings(ctx: ViewContext) {
  const { db } = ctx,
    ownId = ownShipId(ctx);
  if (ownId === undefined) return [];
  const armed = (stationId: string) => {
    const host = db.stationPlanHost.stationId.find(stationId),
      station = host && stationStructureFor(db, host);
    return !!station && stationArmed(ctx, station, stationId);
  };
  return [...db.stationAttacker.by_ship.filter(ownId)].map(
    ({ stationId, shipId, sinceMicros, untilMicros }) => ({
      armed: armed(stationId),
      stationId,
      shipId,
      markMicros:
        untilMicros - BigInt(Math.round(STATION_DEFENCE.attackerS * 1e6)),
      hostileMicros:
        sinceMicros + BigInt(Math.round(STATION_DEFENCE.warningS * 1e6)),
      untilMicros,
    }),
  );
}

/** Flashes on the fields of the stations that the sender knows, station frame. */
export function visibleStationShieldImpacts(ctx: ViewContext) {
  return visibleStations(ctx).flatMap((host) => {
    const plan = stationStructureFor(ctx.db, host)?.plan;
    return (plan?.wings ?? []).flatMap((wing) => {
      const [cx, cy] = stationWingCentre(wing),
        shipId = stationShieldKey(host.stationId, wing.id);
      return [...ctx.db.shieldImpact.by_ship.filter(shipId)].map((row) => ({
        ...row,
        localX: row.localX + cx,
        localY: row.localY + cy,
      }));
    });
  });
}

/** Shots of the stations that the sender knows, and the barrel each came from.
 * In the rows of ship mounts, with `station:<id>` in place of a ship. */
export const visibleStationTraces = (ctx: ViewContext) =>
  visibleStations(ctx).flatMap(({ stationId }) => [
    ...ctx.db.shipMountTrace.by_ship.filter(PREFIX + stationId),
  ]);
export const visibleStationBarrels = (ctx: ViewContext) =>
  visibleStations(ctx).flatMap(({ stationId }) =>
    [...ctx.db.shipWeaponCycle.by_ship.filter(PREFIX + stationId)].map(
      ({ key, shipId, mountId, sequence, component, barrelMask }) => ({
        key,
        shipId,
        mountId,
        sequence,
        component,
        barrelMask,
      }),
    ),
  );
