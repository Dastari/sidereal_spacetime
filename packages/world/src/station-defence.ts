import { stationServicesOf } from "@sidereal/content/station-services";
import { writeShipWounds } from "@sidereal/sim/ship-wounds";
import { exteriorHealth } from "./ship-wounds";
import { shedStationGun } from "./scrap";
import { captainSawHit } from "./captain-memory";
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
import { DEPOT_IDS } from "@sidereal/content/service-depots";
import type { StationOutsideItem } from "@sidereal/content/station-plan";
import { STATION_ARM_HEAD_M } from "@sidereal/content/station-services";
import { worldToShip } from "@sidereal/sim/eva";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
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
  patienceEnds,
  stationHit,
} from "@sidereal/sim/station-defence";
import {
  stationDistanceM,
  wingToStation,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import { lockRules } from "@sidereal/content/station-panels";
import { shipIdentifies, stationIdentifies } from "./space-witness";
import { isShipDestroyed } from "./combat-damage";
import { reportStationAttack } from "./own-station-alerts";
import { isOwnStation } from "./own-station";
import { activeCharacterFor } from "./active-character";
import { berthClaimOf, isShipClamped } from "./station-berths";
import { distanceToStation } from "./station-near";
import { poseOf, stationKnownTo, visibleStations } from "./station-plan-host";
import { spaceObserver } from "./shared-world-views";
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
  aim?: P2,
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
  const gun =
    aim &&
    stationBatteries(plan, now.net.services)
      .flatMap((b) => b.guns)
      .map((g) => ({ g, d: Math.hypot(g.at[0] - aim[0], g.at[1] - aim[1]) }))
      .filter(({ d }) => d <= STATION_ARM_HEAD_M / 2)
      .sort((a, b) => a.d - b.d)[0]?.g;
  const damage =
    physical > 0 && (!aim || gun)
      ? damageEquipment(
          ctx,
          stationId,
          wing,
          now,
          local,
          physical,
          (id) => plan.outside!.find((o) => o.id === id)!,
          arm,
          gun?.mount,
        )
      : 0;
  return { damage, offsetM, aimed: !!gun, structural: 0, cell: undefined };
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
  exact?: string,
): number {
  const [hit] = net.services.equipment
    .filter(
      (e) =>
        (exact
          ? e.id === exact
          : e.wing === wing.id &&
            (e.arm && batteryAt(e.arm).mount ? e.arm : undefined) === arm) &&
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
    .filter(({ reach }) => exact || arm || reach <= STATION_STRIKE_REACH_M)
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
      vitalMicros: 0n,
    };
  if (row) table.id.update(next);
  else table.insert(next);
  // From here the power network knows it: lights, lifts and shields follow.
  if (state.state === "destroyed") {
    changeStationFault(ctx, stationId, "broken", hit.e.id, true);
    const host = ctx.db.stationPlanHost.stationId.find(stationId);
    const part = catalog.components.find((c) => c.id === hit.e.component);
    // Public piles may never disclose a place that is still hidden.
    if (
      host?.stage === "public" &&
      part?.weapon &&
      hit.e.arm &&
      ctx.db.salvageContainer
    )
      shedStationGun(ctx, host, part, batteryAt(hit.e.arm).at);
  }
  return before - hp;
}

// ------------------------------------------------------------------- attackers

/** The station that a hit on this contact is the business of: itself, or the one whose berth holds
 * the ship, or the one that waits for the goods of this supply ship (#1441). Ships elsewhere near a
 * station settle it among themselves. */
function stationStruck({ db }: Context, contactId: string) {
  if (isStationContact(contactId))
    return { stationId: contactId.slice(PREFIX.length), struck: "" };
  if (isShipClamped(db, contactId))
    return { stationId: berthClaimOf(db, contactId)!.stationId, struck: "" };
  // A player's own station speaks with the same patience.
  if (isOwnStation(db, contactId)) return { stationId: contactId, struck: "" };
  const supply = db.freighter?.shipId.find(contactId);
  if (supply && supply.stage !== "beaten")
    return { stationId: supply.stationId, struck: "supply ship" };
  // The patrol itself never shoots back. Its station has the words for this, too.
  const patrol = db.patrolShip?.shipId.find(contactId);
  return patrol && patrol.stage !== "beaten"
    ? { stationId: patrol.stationId, struck: "patrol ship" }
    : undefined;
}
/** A round of `shipId` has met this contact. Only that counts: whoever shoots near a station and hits
 * something else, or nothing, has done nothing to it. */
export function noteStationHit(
  ctx: Context,
  contactId: string,
  shipId: string,
) {
  const { db } = ctx,
    table = db.stationCaution;
  if (!table || isStationContact(shipId)) return;
  const { stationId, struck = "" } = stationStruck(ctx, contactId) ?? {},
    host = stationId && db.stationPlanHost.stationId.find(stationId),
    owner = db.ship.id.find(shipId)?.owner;
  // Words are for players. A pirate would not listen, and a patrol is one of their own.
  if (
    !stationId ||
    !owner ||
    db.pirateShip?.shipId.find(shipId) ||
    db.patrolShip?.shipId.find(shipId)
  )
    return;
  const own = isOwnStation(db, stationId);
  if (own && db.ship.id.find(stationId)?.owner.isEqual(owner)) return;
  // Everybody knows a depot in open space. It has words, but no guns.
  if (
    !own &&
    !DEPOT_IDS.has(stationId) &&
    (!host || host.stage === "off" || !stationKnownTo(db, host, owner))
  )
    return;
  if (struck) {
    if (!shipIdentifies(ctx, contactId, shipId)) return;
    captainSawHit(ctx, contactId, shipId);
    const id = JSON.stringify([stationId, contactId, shipId]);
    if (!db.shipWitness.id.find(id))
      db.shipWitness.insert({
        id,
        stationId,
        shipId,
        witnessId: contactId,
        struck,
        due:
          ctx.timestamp.microsSinceUnixEpoch +
          BigInt(lockRules.reportSeconds) * 1_000_000n,
      });
    return;
  }
  if (
    own
      ? shipIdentifies(ctx, stationId, shipId)
      : stationIdentifies(ctx, stationId, shipId)
  )
    warnShip(ctx, stationId, shipId, struck);
}
function warnShip(
  ctx: Context,
  stationId: string,
  shipId: string,
  struck: string,
) {
  const table = ctx.db.stationCaution;
  const id = `${stationId}/${shipId}`,
    now = ctx.timestamp.microsSinceUnixEpoch,
    old = table.id.find(id) ?? undefined,
    { patience, attack } = stationHit(old, now),
    next = { id, stationId, shipId, ...patience, struck };
  if (!old) table.insert(next);
  // A burst does not write with every round.
  else if (
    next.saidMicros !== old.saidMicros ||
    now - old.hitMicros >= 1_000_000n
  )
    table.id.update(next);
  if (attack) markStationAttack(ctx, stationId, shipId);
}
/** `shipId` goes on after the last warning. */
export function markStationAttack(
  ctx: Context,
  stationId: string,
  shipId: string,
) {
  const table = ctx.db.stationAttacker;
  if (!table) return;
  const id = `${stationId}/${shipId}`,
    old = table.id.find(id) ?? undefined,
    now = ctx.timestamp.microsSinceUnixEpoch,
    next = { id, stationId, shipId, ...markAttacker(old, now) };
  if (!old || old.untilMicros <= now) reportStationAttack(ctx, stationId);
  if (!old) table.insert(next);
  if (!old || old.untilMicros <= now) setStationMode(ctx, stationId, "combat");
  // A burst does not write with every round: the mark lasts minutes.
  if (old && next.untilMicros - old.untilMicros >= 1_000_000n)
    table.id.update(next);
}

/** Once per world step: forgets who has kept the peace long enough. */
export function stepStationDefence(ctx: Context) {
  const table = ctx.db.stationAttacker,
    now = ctx.timestamp.microsSinceUnixEpoch;
  for (const report of [...(ctx.db.shipWitness?.iter() ?? [])]) {
    if (report.due > now) continue;
    ctx.db.shipWitness.id.delete(report.id);
    const { stationId, shipId, witnessId, struck } = report;
    if (
      stationStruck(ctx, witnessId)?.stationId === stationId &&
      !isShipDestroyed(ctx, witnessId) &&
      ctx.db.ship.id.find(shipId)
    )
      warnShip(ctx, stationId, shipId, struck);
  }
  const calm = new Set<string>();
  for (const row of [...(table?.iter() ?? [])]) {
    if (row.untilMicros > now) continue;
    table.id.delete(row.id);
    calm.add(row.stationId);
  }
  for (const row of [...(ctx.db.stationCaution?.iter() ?? [])])
    if (patienceEnds(row, now)) ctx.db.stationCaution.id.delete(row.id);
  for (const stationId of calm) {
    if (![...table.by_station.filter(stationId)].length)
      // Back to work. The magazines fill by themselves: `station-gun-stores.ts`.
      setStationMode(ctx, stationId, "industry");
  }
}

function ownShipId({ db, sender }: ViewContext) {
  const session = db.activeCharacterSession.owner.find(sender),
    actor = session
      ? db.character.id.find(session.characterId)
      : activeCharacterFor(db, sender);
  return actor?.owner.isEqual(sender) ? actor.shipId : undefined;
}
/** What stations have said to the ship that the sender is aboard. */
export function ownStationCautions(ctx: ViewContext) {
  const shipId = ownShipId(ctx);
  return shipId === undefined
    ? []
    : [...ctx.db.stationCaution.by_ship.filter(shipId)].map(
        ({ stationId, step, saidMicros, struck }) => ({
          ...{ stationId, shipId, step, saidMicros, struck },
        }),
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

/** Which stations the sender sees fire or being hit (#1786): the one they are aboard of, and from
 * outside those in sight. Ask it for a station with something to show: it reads where they are. */
function stationsInSight(ctx: ViewContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  let origin: ReturnType<typeof spaceObserver>;
  return (host: ReturnType<typeof visibleStations>[number]) => {
    if (actor?.shipId === host.stationId) return true;
    origin ??= spaceObserver(ctx);
    return (
      !!origin &&
      distanceToStation(ctx.db, host, origin.point) <=
        SPACE_DISCOVERY_RADIUS_METERS &&
      origin.sees(host)
    );
  };
}

/** Flashes on the fields of the stations in sight, station frame. */
export function visibleStationShieldImpacts(ctx: ViewContext) {
  const sees = stationsInSight(ctx);
  return visibleStations(ctx).flatMap((host) => {
    const plan = stationStructureFor(ctx.db, host)?.plan;
    return (plan?.wings ?? []).flatMap((wing) => {
      const [cx, cy] = stationWingCentre(wing),
        shipId = stationShieldKey(host.stationId, wing.id);
      const flashes = [...ctx.db.shieldImpact.by_ship.filter(shipId)];
      if (!flashes.length || !sees(host)) return [];
      return flashes.map((row) => ({
        ...row,
        localX: row.localX + cx,
        localY: row.localY + cy,
      }));
    });
  });
}

/** Shots of the stations in sight, and the barrel each came from.
 * In the rows of ship mounts, with `station:<id>` in place of a ship. */
export function visibleStationTraces(ctx: ViewContext) {
  const sees = stationsInSight(ctx);
  return visibleStations(ctx).flatMap((host) => {
    const shots = [
      ...ctx.db.shipMountTrace.by_ship.filter(PREFIX + host.stationId),
    ];
    return shots.length && sees(host) ? shots : [];
  });
}
export function visibleStationBarrels(ctx: ViewContext) {
  const sees = stationsInSight(ctx);
  return visibleStations(ctx).flatMap((host) => {
    const barrels = [
      ...ctx.db.shipWeaponCycle.by_ship.filter(PREFIX + host.stationId),
    ];
    if (!barrels.length || !sees(host)) return [];
    return barrels.map(
      ({ key, shipId, mountId, sequence, component, barrelMask }) => ({
        key,
        shipId,
        mountId,
        sequence,
        component,
        barrelMask,
      }),
    );
  });
}

/** The same station and range checks as visible gunfire. No plant, switches
 * or other staff-only power information goes into an exterior reading. */
export function visibleStationGunWounds(ctx: ViewContext) {
  const sees = stationsInSight(ctx);
  return visibleStations(ctx).flatMap((host) => {
    const shipId = PREFIX + host.stationId,
      rows = [...ctx.db.shipComponentDamage.by_ship.filter(shipId)];
    if (!rows.length || !sees(host)) return [];
    const plan = stationStructureFor(ctx.db, host)?.plan,
      services = plan && stationServicesOf(plan.id, plan.revision);
    if (!plan || !services) return [];
    const guns = new Set(
      stationBatteries(plan, services).flatMap((b) =>
        b.guns.map((g) => "equipment:" + g.mount),
      ),
    );
    const outside = rows.filter((r) => guns.has(r.objectId));
    if (!outside.length) return [];
    return [
      {
        shipId,
        wounds: writeShipWounds(
          [],
          outside
            .filter((r) => r.hp <= 0)
            .map((r) => r.objectId.slice("equipment:".length)),
          false,
          exteriorHealth(outside),
        ),
      },
    ];
  });
}
