/**
 * Keeps a berth for the ship of a delivery and says where its crates stand (#999). Looks once a
 * minute; how the ship and its crates move is worked out from the time
 * (`@sidereal/sim/station-delivery-ship`). The goods do not depend on it: they come on time even when
 * no berth is free (`station-economy.ts`).
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import type { DeliveryRoute } from "@sidereal/content/shop-economy";
import { parseCargo } from "@sidereal/sim/station-economy";
import {
  DELIVERY_SHIP,
  deliveryBerth,
  deliveryCrates,
  deliveryShipRadiusM,
} from "@sidereal/sim/station-delivery-ship";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { berthTraffic } from "./station-berths";
import { floorCrates } from "./station-cargo";
import { obstructed } from "./station-docking";
import { robbed } from "./pirate-loot";
import { deliveriesOf, loseDelivery } from "./station-economy";
import { stationStructureFor } from "./station-plans";
import { stationKnownTo } from "./station-plan-host";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = ViewCtx<InferSchema<typeof world>>;
const MINUTE = 60_000_000n;

export function stepDeliveryShips(ctx: Context, previous: bigint | undefined) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, MINUTE)) return;
  const { stationDeliveryShip: ships, stationPlanHost } = ctx.db;
  const since = (arrivesMicros: bigint) => Number(now - arrivesMicros) / 1e6;
  for (const row of [...ships.iter()]) {
    const t = since(row.arrivesMicros);
    if (t >= DELIVERY_SHIP.cratesSeconds) ships.id.delete(row.id);
    else if (
      row.berthId &&
      t >= DELIVERY_SHIP.staySeconds + DELIVERY_SHIP.wayOutSeconds
    )
      ships.id.update({ ...row, berthId: "", sentMicros: now });
  }
  for (const host of stationPlanHost.iter())
    for (const delivery of deliveriesOf(ctx, host.stationId)) {
      const t = since(delivery.arrivesMicros);
      if (t >= 0 || t < -DELIVERY_SHIP.noticeSeconds) continue;
      if (ships.id.find(delivery.id)?.arrivesMicros !== delivery.arrivesMicros)
        send(ctx, host, delivery);
    }
}

function send(
  ctx: Context,
  host: Parameters<typeof obstructed>[1],
  delivery: ReturnType<typeof deliveriesOf>[number],
) {
  const { db } = ctx,
    { id, stationId, arrivesMicros } = delivery,
    route = delivery.route as DeliveryRoute,
    plan = stationStructureFor(db, host)?.plan;
  if (!plan) return;
  // Decide before anyone can see it dock. The berth row marks this visit as settled.
  if (robbed(ctx, delivery, plan.id)) {
    loseDelivery(ctx, id);
    return;
  }
  // The crates of its last visit make room.
  db.stationDeliveryShip.id.delete(id);
  const berth = deliveryBerth(
    plan,
    route,
    berthTraffic(db, stationId),
    (fit) => !obstructed(ctx, host, fit, "", deliveryShipRadiusM(route)),
  );
  const loads = new Map<string, number>();
  for (const [shopId, definitionId, , count] of parseCargo(delivery.goods))
    // Fuel goes through a hose and needs no crate.
    if (definitionId !== SHIP_FUEL_ID)
      loads.set(
        shopId,
        (loads.get(shopId) ?? 0) +
          count * (inventoryDefinition(definitionId)?.massKg ?? 0),
      );
  const crates = deliveryCrates(
    plan,
    route,
    berth,
    [...loads.values()],
    floorCrates(ctx, stationId, plan, stationDockDeck(plan)),
  );
  db.stationDeliveryShip.insert({
    id,
    stationId,
    route,
    berthId: berth?.berthId ?? "",
    x: berth?.pose.x ?? 0,
    y: berth?.pose.y ?? 0,
    heading: berth?.pose.heading ?? 0,
    collarM: berth?.collarM ?? 0,
    shiftM: berth?.shiftM ?? 0,
    arrivesMicros,
    crates: crates ? JSON.stringify(crates) : "",
    sentMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** For everybody in the system who knows the station, like its berths. */
export function visibleDeliveryShips(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    admission = actor && ctx.db.worldAdmission.characterId.find(actor.id);
  if (!admission) return [];
  return [
    ...ctx.db.stationPlanHost.by_system.filter(admission.systemId),
  ].flatMap((host) =>
    stationKnownTo(ctx.db, host, ctx.sender)
      ? [...ctx.db.stationDeliveryShip.by_station.filter(host.stationId)]
      : [],
  );
}
