import { roomForTraffic, nearAudience } from "./traffic-watch";
import { ENCOUNTERS } from "@sidereal/content/economy-private";
import { CAPTAIN_RULES } from "@sidereal/content/shop-economy";
import { lostCaptain, type Captain } from "./captains";
import { repairableMain } from "./flight-help";
import { cover, masterOf } from "./captain-memory";
/**
 * Supply ships that can be attacked (#1441, wiki `Design/Features/Proposed/Shop Stock and Deliveries`).
 * Near a player the ship of a delivery flies from the jump gate to its station itself, with the rules
 * of the other computer-flown ships; anywhere else it is only a time in `station_delivery`. It carries
 * the goods of that delivery and nothing else: they stay in that row until they are on the shelves, or
 * lie in crates beside its wreck. Off until an operator turns it on.
 */
import {
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Infer } from "spacetimedb";
import { shipName } from "@sidereal/content/display-names";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { prefabById } from "@sidereal/content/prefabs";
import { SHARED_SYSTEM_MAX_TOTAL_SHIPS } from "@sidereal/content/shared-system";
import {
  DELIVERY_ROUTES,
  type DeliveryRoute,
} from "@sidereal/content/shop-economy";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import {
  depotOf,
  STAR_SYSTEMS,
  type StarSystem,
} from "@sidereal/content/star-systems";
import { DEPOT_SHOP } from "@sidereal/content/service-depots";
import { shopOffers, STATION_SHOPS } from "@sidereal/content/station-shops";
import { ROCK_ROOM_M } from "@sidereal/sim/autopilot";
import {
  arrivesInS,
  FREIGHTER,
  freighterAt,
  freighterWay,
  givesUp,
  HANDOVER_S,
  haulSteering,
  wayLeft,
} from "@sidereal/sim/freighter";
import {
  CAPTAIN,
  convoyThrottle,
  cruisesFrom,
  fleeSteering,
  roundRocks,
} from "@sidereal/sim/ship-captain";
import {
  deliveryBerth,
  deliveryShipPose,
} from "@sidereal/sim/station-delivery-ship";
import { stationToWorld } from "@sidereal/sim/station-docking";
import { stationHullModel } from "@sidereal/sim/station-hull";
import type { Cargo } from "@sidereal/sim/station-economy";
import { rockInCircle, rocksOnTheWay } from "./asteroid-fields";
import { isShipDestroyed } from "./combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type { freighter } from "./freighter-tables";
import type world from "./index";
import {
  flownEnvelope,
  mainsLeft,
  type Players,
  playersIn,
  removeShip,
  slowWreck,
} from "./pirate-ships";
import { installPrefabShip, prepareShipDesign } from "./prefab-ship-authority";
import { layCargo } from "./salvage";
import { armCrewShip, takeRoundsOff } from "./crew-ship-rounds";
import { shipPrefabBinding } from "./ship-logic";
import { settleShipLoss } from "./ship-lost";
import {
  shipMotionOf,
  shipMotionsIn,
  shipPlacesIn,
  type ShipMotionRow,
} from "./ship-motion";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { prefabPowerReady } from "./ship-power";
import { noteShipWounds } from "./ship-wounds";
import { isShipClamped } from "./station-berths";
import { takePrize } from "./pirate-loot";
import { delayDelivery, deliveriesOf, loseDelivery } from "./station-economy";

import { stationStructureFor } from "./station-plans";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Pick<ViewCtx<InferSchema<typeof world>>, "db">["db"];
type Definition = ReturnType<typeof resolveShipFlightDefinition>;
type Freighter = Infer<typeof freighter.rowType>;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
/** A place that supply ships come to: a station with berths, or a depot in open space. */
type Place = Fix & { stationId: string; systemId: string } & (
    { host: Host } | { way: StarSystem["supplyWay"] }
  );
type Delivery = Pick<
  ReturnType<typeof deliveriesOf>[number],
  "id" | "stationId" | "route" | "loaded" | "flown" | "arrivesMicros"
> & { master?: Captain };
const crossing = (master: Captain): Delivery => ({
  id: master.id,
  stationId: master.stationId,
  route: "supply",
  loaded: true,
  flown: true,
  arrivesMicros: master.due,
  master,
});
const captainOf = (db: Db, id: string) =>
  id.startsWith("captain.") ? db.merchantCaptain.id.find(id) : undefined;
function voyage(db: Db, id: string): Delivery | null {
  const captain = captainOf(db, id);
  return captain ? crossing(captain) : db.stationDelivery.id.find(id);
}
type Fix = { x: number; y: number };

const SWITCH = "supply-ships";
const SECOND = 1_000_000n,
  LOOK = 200_000n;
const micros = (seconds: number) => BigInt(Math.round(seconds * 1e6));
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const apart = (a: Fix, b: Fix) => Math.hypot(a.x - b.x, a.y - b.y);
const isOn = (db: Db) => !!db.freighterSwitch.id.find(SWITCH)?.on;

/** The switch. Ships that are on their way when it goes off finish it. */
export function setFreighters(
  ctx: Context,
  args: { operationId: string; on: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-freighters",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const row = { id: SWITCH, on: args.on };
  if (db.freighterSwitch.id.find(SWITCH)) db.freighterSwitch.id.update(row);
  else db.freighterSwitch.insert(row);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(row),
    createdMicros: nowOf(ctx),
  });
}

/** The depots where they stand in the world: each goes where its gate goes. */
const depotsIn = (db: Db): Place[] =>
  STAR_SYSTEMS.map(({ id, depot, supplyWay: way }) => {
    const gates = db.transitGateStructure?.gateId,
      { x, y } = depotOf(id, (gate) => gates?.find(gate)) ?? depot;
    return { stationId: depot.id, systemId: id, x, y, way };
  });
const hosted = (host: Host): Place => ({
  ...{ stationId: host.stationId, systemId: host.systemId },
  ...{ x: host.x, y: host.y, host },
});
function placeOf(db: Db, stationId: string) {
  const host = db.stationPlanHost.stationId.find(stationId);
  return host
    ? hosted(host)
    : depotsIn(db).find((d) => d.stationId === stationId);
}

/** What the shops say about the ship of this visit, besides its time. */
export function freighterNews(db: Db, id: string, arrivesMicros: bigint) {
  const trip = db.freighterTrip?.id.find(id);
  return trip?.arrivesMicros === arrivesMicros ? trip.news : "";
}

/** The end of the way of a supply ship, and what stands in it. */
interface Course {
  to: Fix;
  station: Fix & { radius: number };
}
const courses = new Map<string, Course | undefined>();
function courseOf(
  db: Db,
  place: Place,
  delivery: Delivery,
): Course | undefined {
  if (!("host" in place))
    return {
      to: from(place, place.way.to),
      station: { x: place.x, y: place.y, radius: DEPOT_CLEAR_M },
    };
  const { host } = place;
  const route = delivery.route as DeliveryRoute,
    kept = db.stationDeliveryShip.id.find(delivery.id),
    berthed =
      kept?.arrivesMicros === delivery.arrivesMicros && kept.berthId
        ? kept
        : undefined;
  const key = JSON.stringify([
    ...[host.stationId, host.planId, String(host.planRevision)],
    ...[host.x, host.y, host.heading, route, berthed?.berthId ?? ""],
  ]);
  if (!courses.has(key)) {
    if (courses.size > 200) courses.clear();
    courses.set(key, plot());
  }
  return courses.get(key);
  function plot() {
    const structure = stationStructureFor(db, host);
    if (!structure) return;
    // Until a berth is kept for it, it makes for the first one that is wide enough.
    const fit = berthed
        ? { berthId: berthed.berthId, pose: berthed }
        : deliveryBerth(structure.plan, route, {
            taken: new Set(),
            closed: new Set(),
          }),
      seen =
        fit &&
        deliveryShipPose(structure.plan, fit.berthId, fit.pose, -HANDOVER_S);
    if (!seen) return;
    const [x, y] = stationToWorld(host, [seen.x, seen.y]);
    return {
      to: { x, y },
      station: {
        ...{ x: host.x, y: host.y },
        radius: stationHullModel(structure).radiusM + FREIGHTER.clearanceM,
      },
    };
  }
}
/** From the middle of a depot. */
const from = ({ x, y }: Fix, by: Fix) => ({ x: x + by.x, y: y + by.y });
/** The gate where a depot stands, without the ship itself. */
const DEPOT_CLEAR_M = 110;
/** Its station, with room for a ship this wide. */
const roundStation = ({ station }: Course, wide: number) => ({
  ...station,
  radius: station.radius + wide,
});
/** From the jump gate it comes through. A system without one has only the scenery. The ship of a depot
 * comes from the rest of the system. */
function wayOf(db: Db, place: Place, course: Course) {
  if (!("host" in place))
    return freighterWay(from(place, place.way.from), course.to, [
      roundStation(course, 25),
    ]);
  const { host } = place;
  let gate: Fix | undefined;
  for (const row of db.transitGateStructure.by_system.filter(host.systemId))
    if (
      row.destinationSystemId !== host.systemId &&
      // The road of the haulers, not the one that nobody talks about.
      db.stationPlanHost.stationId.find(`${row.gateId}-1`)?.stage !== "found" &&
      (!gate || apart(row, host) < apart(gate, host))
    )
      gate = row;
  if (!gate) return;
  const far = apart(gate, course.to) || 1,
    out = FREIGHTER.gateM / far;
  return freighterWay(
    {
      x: gate.x + (course.to.x - gate.x) * out,
      y: gate.y + (course.to.y - gate.y) * out,
    },
    course.to,
    [roundStation(course, 25)],
  );
}

/** Everything of one step, for the physics. Undefined: no supply ship is flying. */
export function freightersAtTheHelm(ctx: Context) {
  const { db } = ctx;
  if (db.freighter.count() === 0n) return undefined;
  const flying = new Map<string, Freighter>();
  for (const row of db.freighter.iter())
    if (row.stage !== "beaten") flying.set(row.shipId, row);
  if (!flying.size) return undefined;
  return {
    ordered: (shipId: string) => flying.has(shipId),
    powerLost(shipId: string) {
      const row = flying.get(shipId);
      if (row && !row.stuckMicros)
        db.freighter.shipId.update({
          ...row,
          stuckMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
    },
    steer(ship: ShipMotionRow, definition: Definition) {
      const row = flying.get(ship.shipId);
      if (!row) return;
      const envelope = flownEnvelope(db, ship.shipId, definition);
      if (!!envelope === row.stuckMicros > 0n)
        db.freighter.shipId.update({
          ...row,
          stuckMicros: envelope ? 0n : nowOf(ctx),
        });
      if (!envelope) return;
      if (row.stage === "adrift")
        return { turn: 0, throttle: 0, sprint: false };
      const place = placeOf(db, row.stationId),
        delivery = voyage(db, row.deliveryId),
        course = place && delivery && courseOf(db, place, delivery);
      const wide = shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? 30,
        round = (goal: Fix) =>
          roundRocks(
            ship,
            goal,
            [
              ...rocksOnTheWay(
                db,
                ship.systemId,
                ship,
                goal,
                CAPTAIN.seesM,
                wide + ROCK_ROOM_M,
              ),
              ...(course ? [course.station] : []),
            ],
            wide,
          );
      if (row.stage !== "hauling")
        return fleeSteering(ship, fledFrom(db, row), envelope, round);
      if (!course) return;
      const order = haulSteering(ship, course.to, envelope, round);
      for (const other of flying.values()) {
        if (other.shipId === ship.shipId || other.stationId !== row.stationId)
          continue;
        const lead = shipMotionOf<ShipMotionRow>(db, other.shipId);
        if (
          !lead ||
          lead.systemId !== ship.systemId ||
          apart(ship, lead) > CAPTAIN.seesM
        )
          continue;
        const width = shipPrefabBinding(db, lead.shipId)?.eva.radiusM ?? 30;
        order.throttle = Math.min(
          order.throttle,
          convoyThrottle(ship, lead, wide + width + ROCK_ROOM_M, envelope),
        );
      }
      return order;
    },
  };
}
const fledFrom = (db: Context["db"], row: Freighter): Fix =>
  shipMotionOf<ShipMotionRow>(db, row.threatShipId) ??
  placeOf(db, row.stationId) ?? { x: 0, y: 0 };
/** For the power of the ship: guns and shields rest in cruise. */
export function freighterCruises(db: Context["db"], row: Freighter) {
  const ship =
    row.stage === "fleeing" || row.stage === "leaving"
      ? shipMotionOf<ShipMotionRow>(db, row.shipId)
      : undefined;
  return !!ship && cruisesFrom(ship, fledFrom(db, row));
}

/** Once per world step, after the physics. */
export function stepFreighters(ctx: Context, previous: bigint | undefined) {
  const { db } = ctx,
    now = nowOf(ctx),
    look = periodStarts(previous, now, LOOK),
    second = periodStarts(previous, now, SECOND);
  if (!look && !second) return;
  const seen = new Map<string, Players>(),
    players = (systemId: string) => {
      const known = seen.get(systemId) ?? playersIn(ctx, systemId);
      seen.set(systemId, known);
      return known;
    };
  if (db.freighter.count() > 0n)
    for (const row of [...db.freighter.iter()])
      if (row.stage !== "beaten") think(ctx, row, players);
      else if (second) clearWreck(ctx, row, players);
  if (!second) return;
  if (db.freighterTrip.count() > 0n)
    for (const trip of [...db.freighterTrip.iter()])
      if (
        db.stationDelivery.id.find(trip.id)?.arrivesMicros !==
        trip.arrivesMicros
      )
        db.freighterTrip.id.delete(trip.id);
  // A restricted station must never be betrayed by an approaching ship.
  // The private account can keep trading while the last leg stays abstract.
  if (db.connectionPresence.count() > 0n)
    for (const captain of db.merchantCaptain.by_stage.filter("flight")) {
      if (db.freighter.count() >= BigInt(CAPTAIN_RULES.awake)) break;
      const host = db.stationPlanHost.stationId.find(captain.stationId);
      if (host?.stage === "public")
        wake(ctx, hosted(host), crossing(captain), players);
    }
  if (!isOn(db)) return;
  const hosts = [...db.stationPlanHost.iter()].filter((h) => h.stage !== "off");
  for (const place of [...hosts.map(hosted), ...depotsIn(db)])
    for (const delivery of deliveriesOf(ctx, place.stationId))
      wake(ctx, place, delivery, players);
}

/** The ship of a delivery becomes a real one, when a player comes near its place. */
function wake(
  ctx: Context,
  place: Place,
  delivery: Delivery,
  players: (systemId: string) => Players,
) {
  const { db } = ctx,
    { id, arrivesMicros, stationId } = delivery,
    beforeS = Number(arrivesMicros - nowOf(ctx)) / 1e6;
  // No way is longer than this. It is the cheap question, so it comes first.
  if (!delivery.loaded || beforeS < 0 || beforeS > 1_800) return;
  for (const other of db.freighter.by_delivery.filter(id))
    if (other.stage !== "beaten") return;
  // Whoever stays in the station or at its berth sees the drawn ship, as before.
  const all = players(place.systemId).all.filter(
    (p) => !("shipId" in p && isShipClamped(db, p.shipId as string)),
  );
  if (!all.length) return;
  const course = courseOf(db, place, delivery),
    way = course && wayOf(db, place, course),
    at = way && freighterAt(way, beforeS);
  if (!at) return;
  const nearest = Math.min(...all.map((p) => apart(p, at)));
  if (nearest > FREIGHTER.callM || nearest < FREIGHTER.outOfSightM) return;
  if (shipPlacesIn(db, place.systemId) >= SHARED_SYSTEM_MAX_TOTAL_SHIPS - 6)
    return;
  if (
    !roomForTraffic(db, place.systemId) ||
    !nearAudience(ctx, players(place.systemId), at) ||
    rockInCircle(db, place.systemId, at, 40)
  )
    return;
  for (const other of shipMotionsIn<ShipMotionRow>(db, place.systemId))
    if (apart(other, at) < 80) return;
  const rule = DELIVERY_ROUTES[delivery.route as DeliveryRoute],
    design = prefabById(delivery.master?.small ? "fed.s.wren-plan" : rule.ship);
  // The work for its design is spread over the seconds before.
  if (!design || !prepareShipDesign(design.id)) return;
  const { x, y, heading } = at;
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: design.id,
      name: masterOf(id)?.ship ?? `${rule.name} ${shipName(design)}`,
      pose: { kind: "at", systemId: place.systemId, x, y, heading },
    },
    { boardActor: false, unowned: true },
  );
  // It hauls and flees and does not fight, so it needs no more than what its guns hold.
  armCrewShip(ctx, shipId, false);
  if (delivery.master?.damage) putDamage(ctx, shipId, delivery.master.damage);
  const trip = db.freighterTrip.id.find(id);
  if (trip?.arrivesMicros === arrivesMicros)
    putDamage(ctx, shipId, trip.damage);
  if (!delivery.flown)
    db.stationDelivery.id.update({
      ...db.stationDelivery.id.find(id)!,
      flown: true,
    });
  db.freighter.insert({
    ...{ shipId, deliveryId: id, stationId, arrivesMicros },
    ...{ stage: "hauling", stageMicros: nowOf(ctx), threatShipId: "" },
    ...{ stuckMicros: 0n, aloneMicros: 0n },
  });
}

/** Five times a second: whether it still flies, whether somebody is after it, whether it is there. */
function think(
  ctx: Context,
  row: Freighter,
  players: (systemId: string) => Players,
) {
  const { db } = ctx,
    { shipId } = row,
    now = nowOf(ctx),
    ship = shipMotionOf<ShipMotionRow>(db, shipId);
  if (!ship) return void db.freighter.shipId.delete(shipId);
  const mains = mainsLeft(ctx, ship);
  if (
    isShipDestroyed(ctx, shipId) ||
    givesUp(row.stuckMicros ? Number(now - row.stuckMicros) / 1e6 : 0, mains)
  )
    return lost(ctx, row, ship);

  const computerOnline = prefabPowerReady(ctx, shipId);
  const seen = nearAudience(ctx, players(ship.systemId), ship);
  const master = captainOf(db, row.deliveryId);
  // The captain can shut down to patch a damaged main. Losing the last
  // main still settles the wreck, and detached engines need replacement.
  if (seen && master?.stage === "flight" && row.stage !== "leaving") {
    const problem = repairableMain(ctx, ship);
    if (row.stage === "adrift") {
      if (
        problem &&
        now - row.stageMicros < micros(ENCOUNTERS.grace) &&
        players(ship.systemId).all.some(
          (p) => apart(ship, p) < FREIGHTER.aloneM,
        )
      )
        return;
      return put(row, { stage: "hauling", stageMicros: now, threatShipId: "" });
    }
    if (
      computerOnline &&
      !master.called &&
      problem &&
      master.credits >= master.fee + BigInt(ENCOUNTERS.repair)
    ) {
      const next = delayed(
        ctx,
        row,
        now + micros(ENCOUNTERS.grace + FREIGHTER.delayS),
      );
      db.merchantCaptain.id.update({
        ...db.merchantCaptain.id.find(master.id)!,
        called: true,
      });
      return put(next, {
        stage: "adrift",
        stageMicros: now,
        threatShipId: db.shipDefense.shipId.find(shipId)?.attacker ?? "",
      });
    }
    if (computerOnline) cover(ctx, master, ship, players(ship.systemId).ships);
  }
  const hits = db.shipDefense.shipId.find(shipId),
    shooter = hits && hits.untilMicros > now ? hits.attacker : "",
    fleeing = row.stage !== "hauling",
    near = fleeing ? FREIGHTER.lostSightM : FREIGHTER.aloneM;
  const busy =
      !!shooter ||
      players(ship.systemId).all.some((p) => apart(p, ship) < near),
    aloneMicros = busy ? 0n : row.aloneMicros || now;
  // A stray round changes nothing. Whoever goes on after the first word means it.
  const threat = shooter && meansIt(db, row.stationId, shooter) ? shooter : "";
  if (seen && computerOnline && threat && row.stage === "hauling") {
    return put(delayed(ctx, row, now + micros(FREIGHTER.lateS)), {
      ...{ stage: "fleeing", stageMicros: now, threatShipId: threat },
      aloneMicros,
    });
  }
  const aloneS = fleeing ? FREIGHTER.lostSightS : FREIGHTER.aloneS;
  if (!seen || (!busy && now - aloneMicros >= micros(aloneS))) {
    const kept = fleeing ? row : inTime(ctx, row, ship);
    // Its damage stays for the rest of its trip.
    const damage = damageOf(db, shipId);
    if (removeShip(ctx, shipId)) {
      const asleep = captainOf(db, row.deliveryId);
      if (asleep) {
        if (asleep.damage !== damage)
          db.merchantCaptain.id.update({ ...asleep, damage });
      } else if (damage && row.stage !== "leaving")
        noteTrip(ctx, kept.deliveryId, { damage });
      return;
    }
    return put(kept, { aloneMicros: now });
  }
  if (!fleeing && atItsEnd(ctx, row, ship, !!shooter)) return;
  const current = db.freighter.shipId.find(shipId);
  if (current && current.aloneMicros !== aloneMicros)
    db.freighter.shipId.update({ ...current, aloneMicros });
  function put(of: Freighter, change: Partial<Freighter>) {
    db.freighter.shipId.update({ ...of, ...change });
  }
}
/** The station has told this ship to stop, and it has not. A pirate never means anything else. */
function meansIt(db: Context["db"], stationId: string, shipId: string) {
  if (db.pirateShip.shipId.find(shipId)) return true;
  const id = `${stationId}/${shipId}`;
  return (
    (db.stationCaution.id.find(id)?.step ?? 0) >= 2 ||
    !!db.stationAttacker.id.find(id)
  );
}

function leftOf(ctx: Context, row: Freighter, ship: ShipMotionRow) {
  const { db } = ctx,
    place = placeOf(db, row.stationId),
    delivery = voyage(db, row.deliveryId),
    course = place && delivery && courseOf(db, place, delivery);
  if (!course) return;
  const wide = shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? 30;
  return wayLeft(freighterWay(ship, course.to, [roundStation(course, wide)]));
}
/** Its goods come later when it cannot be there in time. */
function inTime(ctx: Context, row: Freighter, ship: ShipMotionRow) {
  const left = leftOf(ctx, row, ship);
  if (left === undefined) return row;
  const arrives = nowOf(ctx) + micros(arrivesInS(left));
  // A few seconds it makes up for.
  return arrives > row.arrivesMicros + micros(FREIGHTER.spareS)
    ? delayed(ctx, row, arrives)
    : row;
}
/** The row for the new time. The delivery itself knows how late a ship may be. */
function delayed(ctx: Context, row: Freighter, arrivesMicros: bigint) {
  const { db } = ctx,
    before = voyage(db, row.deliveryId);
  if (before?.arrivesMicros !== row.arrivesMicros) return row;
  if (before.master) {
    if (arrivesMicros <= row.arrivesMicros) return row;
    db.merchantCaptain.id.update({ ...before.master, due: arrivesMicros });
    return { ...row, arrivesMicros };
  }
  delayDelivery(ctx, row.deliveryId, arrivesMicros);
  const { arrivesMicros: arrives } = db.stationDelivery.id.find(
    row.deliveryId,
  )!;
  if (arrives !== row.arrivesMicros)
    noteTrip(ctx, row.deliveryId, { news: "late" });
  return { ...row, arrivesMicros: arrives };
}
/** The berth takes it over, where the drawn ship begins (`station-delivery-ship.ts`). At a depot, or when
 * every berth is taken, it waits until its goods are on the shelves, and leaves. True: this look is
 * done. */
function atItsEnd(
  ctx: Context,
  row: Freighter,
  ship: ShipMotionRow,
  underFire: boolean,
) {
  const { db } = ctx,
    now = nowOf(ctx),
    delivery = voyage(db, row.deliveryId),
    kept = db.stationDeliveryShip.id.find(row.deliveryId),
    berthed =
      !!delivery?.master ||
      (kept?.arrivesMicros === row.arrivesMicros && !!kept.berthId);
  if (!delivery) return false;
  if (delivery.arrivesMicros > row.arrivesMicros && !berthed) {
    db.freighter.shipId.update({
      ...{ ...row, stage: "leaving", stageMicros: now },
      ...{ threatShipId: "", aloneMicros: 0n },
    });
    return true;
  }
  if (delivery.arrivesMicros > row.arrivesMicros)
    // Its goods are on the shelves already: the world stood still meanwhile.
    return removeShip(ctx, row.shipId);
  if (delivery.arrivesMicros < row.arrivesMicros) {
    // A tester has called it.
    db.freighter.shipId.update({
      ...row,
      arrivesMicros: delivery.arrivesMicros,
    });
    return true;
  }
  const beforeS =
    Number(row.arrivesMicros - now) / 1e6 - (berthed ? HANDOVER_S : 0);
  if (beforeS > FREIGHTER.checkS) return false;
  const left = leftOf(ctx, row, ship) ?? 0,
    there = left <= FREIGHTER.atM && !underFire;
  if (there && (beforeS > 0 || !berthed)) return false;
  // Whoever holds on to it, or shoots at it, holds up its goods too.
  if (there && removeShip(ctx, row.shipId)) {
    db.freighterTrip.id.delete(row.deliveryId);
    return true;
  }
  const next = delayed(ctx, row, now + micros(arrivesInS(left)));
  db.freighter.shipId.update({ ...next, aloneMicros: 0n });
  return true;
}

/** Shot down: nothing of this visit arrives, and what it carried lies beside it. */
function lost(ctx: Context, row: Freighter, ship: ShipMotionRow) {
  const { db } = ctx,
    { shipId, deliveryId } = row,
    now = nowOf(ctx),
    due = voyage(db, deliveryId);
  db.freighter.shipId.update({ ...row, stage: "beaten", stageMicros: now });
  settleShipLoss(ctx, shipId, { causationId: "gave-up:" + shipId });
  // Cargo can still be captured. A lost ship cannot finish a radio report.
  const shooter = db.shipDefense.shipId.find(shipId)?.attacker;
  const goods =
    due?.arrivesMicros === row.arrivesMicros
      ? due.master
        ? lostCaptain(ctx, due.master)
        : loseDelivery(ctx, deliveryId)
      : [];
  if (goods.length && !due?.master)
    noteTrip(ctx, deliveryId, { news: "lost", damage: "" });
  const captured =
    shooter &&
    goods.length &&
    takePrize(ctx, shooter, due?.master?.from || row.stationId, goods);
  const hull = shipPrefabBinding(db, shipId);
  layCargo(
    ctx,
    {
      ...{ shipId, systemId: ship.systemId, x: ship.x, y: ship.y },
      theme: hull?.doc.theme ?? "",
      name: `${due ? DELIVERY_ROUTES[due.route as DeliveryRoute].name : "Ship"} crate`,
      besideM: (hull?.eva.radiusM ?? 20) + 12,
    },
    [...crateGoods(captured ? [] : goods), ...takeRoundsOff(ctx, shipId)],
  );
}
/** Fuel is in tanks and goes with the ship. */
const crateGoods = (goods: Cargo) =>
  goods.flatMap(([shopId, definitionId, quality, count]) => {
    if (definitionId === SHIP_FUEL_ID || !inventoryDefinition(definitionId))
      return [];
    const shop = [...STATION_SHOPS, DEPOT_SHOP].find((s) => s.id === shopId),
      level =
        shop &&
        shopOffers(shop).find(
          (o) => o.definitionId === definitionId && o.quality === quality,
        )?.level;
    return [{ definitionId, quality, level, count }];
  });
function clearWreck(
  ctx: Context,
  row: Freighter,
  players: (systemId: string) => Players,
) {
  slowWreck(ctx.db, row.shipId);
  if (nowOf(ctx) - row.stageMicros < micros(FREIGHTER.wreckS)) return;
  const ship = shipMotionOf<ShipMotionRow>(ctx.db, row.shipId);
  if (
    !ship ||
    !players(ship.systemId).all.some((p) => apart(p, ship) < CAPTAIN.seesM)
  )
    removeShip(ctx, row.shipId);
}

/** Written for the visit that its delivery has now. */
function noteTrip(
  { db }: Context,
  id: string,
  change: { news?: string; damage?: string },
) {
  const delivery = db.stationDelivery.id.find(id),
    old = db.freighterTrip.id.find(id);
  if (!delivery) return;
  const row = {
    ...{ news: "", damage: "" },
    ...old,
    ...change,
    ...{ id, arrivesMicros: delivery.arrivesMicros },
  };
  if (old) db.freighterTrip.id.update(row);
  else db.freighterTrip.insert(row);
}
/** What is broken aboard, without the ship: a new one gets a new id. */
function damageOf(db: Context["db"], shipId: string) {
  const parts = [...db.shipComponentDamage.by_ship.filter(shipId)]
      .filter((d) => d.hp < d.maxHp)
      .map(
        ({
          objectId,
          componentId,
          catalog,
          hp,
          maxHp,
          state,
          performance,
        }) => ({
          ...{ objectId, componentId, catalog, hp, maxHp, state, performance },
        }),
      ),
    cells = [...db.shipVoxelDamage.by_ship.filter(shipId)].map((c) => [
      ...[c.deckIndex, c.vx, c.vy, c.vz, c.integrity],
    ]);
  return parts.length || cells.length ? JSON.stringify({ parts, cells }) : "";
}
export function putDamage(ctx: Context, shipId: string, damage: string) {
  if (!damage) return;
  const { db } = ctx,
    { parts, cells } = JSON.parse(damage) as {
      parts: Omit<
        Parameters<typeof db.shipComponentDamage.insert>[0],
        "id" | "shipId" | "revision" | "updatedMicros" | "vitalMicros"
      >[];
      cells: [number, number, number, number, number][];
    },
    now = { revision: 1n, updatedMicros: nowOf(ctx) };
  for (const part of parts)
    db.shipComponentDamage.insert({
      ...{ ...part, ...now, vitalMicros: 0n },
      ...{ id: `${shipId}|${part.objectId}`, shipId },
    });
  for (const [deckIndex, vx, vy, vz, integrity] of cells)
    db.shipVoxelDamage.insert({
      ...{ id: [shipId, deckIndex, vx, vy, vz].join(":"), shipId },
      ...{ deckIndex, vx, vy, vz, integrity, ...now },
    });
  noteShipWounds(ctx, shipId);
  markShipSystemsDirty(ctx, shipId, "damage");
  markShipFlightDirty(ctx, shipId);
}
